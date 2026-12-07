"""Periodic jobs. Run in-process by a background thread; a Postgres advisory lock makes sure
only one API instance executes a cycle at a time. Also callable from the admin UI and CLI."""

import logging
import threading

from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.models.base import utcnow
from app.services import announcements, billing, health, notify, site_settings
from app.services import subscriptions as subs

log = logging.getLogger("claubridge.jobs")
_JOB_LOCK = 424242


def run_cycle() -> dict:
    # The advisory lock is session-scoped in Postgres, so it must live on one dedicated
    # connection for the whole cycle (the ORM session below commits and returns its connection
    # to the pool several times).
    with engine.connect() as lock_conn:
        if not lock_conn.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": _JOB_LOCK}):
            return {"skipped": "another instance is running jobs"}
        try:
            with SessionLocal() as db:
                now = utcnow()
                cfg = site_settings.load(db)
                result = {
                    "orders_expired": billing.expire_stale_orders(db),
                    "subscriptions_expired": subs.expire_due(db, now),
                    "services_terminated": subs.terminate_after_retention(db, now, cfg.retention_days),
                    "reminders_sent": subs.send_reminders(db, now, cfg.reminder_days),
                    "nodes_checked": health.check_all(db),
                    "announcements_sent": announcements.notify_due(db, now),
                    "emails_retried": notify.retry_failed(db),
                    "ran_at": now.isoformat(),
                }
            log.info("job cycle: %s", result)
            return result
        except Exception:
            log.exception("job cycle failed")
            raise
        finally:
            lock_conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": _JOB_LOCK})
            lock_conn.commit()


class Scheduler:
    def __init__(self) -> None:
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        interval = get_settings().scheduler_interval_seconds

        def loop() -> None:
            delay = 5  # first cycle shortly after boot, then every `interval` seconds
            while not self._stop.wait(delay):
                delay = interval
                try:
                    run_cycle()
                except Exception:  # noqa: BLE001 - keep the loop alive
                    pass

        self._thread = threading.Thread(target=loop, name="pc-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()


scheduler = Scheduler()
