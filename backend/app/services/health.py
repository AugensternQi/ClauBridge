"""Node health checks.

`tcp` nodes get a real TCP connect with latency measurement.
`simulated` nodes report the state an operator configured (clearly labelled as simulated
everywhere it is shown) so incident workflows can be rehearsed without real infrastructure.
"""

import socket
import time
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Node, NodeCheck
from app.models.base import utcnow

NODE_STATUS_LABELS = {"online": "正常", "degraded": "性能下降", "offline": "不可用", "maintenance": "维护中"}


def _tcp_check(host: str, port: int, timeout: float = 3.0) -> tuple[bool, int | None, str | None]:
    start = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True, int((time.perf_counter() - start) * 1000), None
    except OSError as e:
        return False, None, str(e)[:200]


def check_node(db: Session, node: Node) -> NodeCheck:
    if node.check_method == "tcp" and node.host and node.port:
        ok, latency, err = _tcp_check(node.host, node.port)
        status = ("degraded" if latency and latency > 800 else "online") if ok else "offline"
    else:
        status = node.simulated_state if node.simulated_state in ("online", "degraded", "offline") else "online"
        ok, latency, err = status != "offline", None, None
    check = NodeCheck(node_id=node.id, ok=ok, status=status, latency_ms=latency, method=node.check_method, error=err)
    db.add(check)
    node.last_checked_at, node.last_latency_ms = utcnow(), latency
    node.status = "maintenance" if node.maintenance else status
    return check


def check_all(db: Session) -> int:
    nodes = db.scalars(select(Node).where(Node.retired_at.is_(None))).all()  # retired nodes are not checked
    for n in nodes:
        check_node(db, n)
    # keep 30 days of history
    db.execute(delete(NodeCheck).where(NodeCheck.created_at < utcnow() - timedelta(days=30)))
    db.commit()
    return len(nodes)


def uptime(db: Session, node_id: int, days: int = 7) -> float | None:
    rows = db.scalars(select(NodeCheck.ok).where(NodeCheck.node_id == node_id,
                                                 NodeCheck.created_at >= utcnow() - timedelta(days=days))).all()
    if not rows:
        return None
    return round(100 * sum(1 for r in rows if r) / len(rows), 2)
