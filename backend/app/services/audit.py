from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog, User


def record(db: Session, actor: User | None, action: str, target_type: str | None = None,
           target_id: Any = None, detail: dict | None = None, ip: str | None = None) -> None:
    """Append-only audit trail. Written in the same transaction as the change it describes."""
    db.add(AuditLog(
        actor_id=actor.id if actor else None,
        actor_label=actor.email if actor else "system",
        action=action,
        target_type=target_type,
        target_id=str(target_id) if target_id is not None else None,
        detail=detail,
        ip=ip,
    ))
