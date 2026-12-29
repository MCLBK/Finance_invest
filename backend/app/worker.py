"""Background work: research jobs, source synchronisation, alerts and retention.

The queue is the `reports` table, so no broker is needed. A job is claimed with a
conditional UPDATE, which lets several workers run side by side. Run standalone with
`python -m app.worker`, or inside the API process with WORKER_IN_PROCESS=true.
"""
import logging
import threading
import time
from datetime import timedelta

from sqlalchemy import select, update

from .config import get_settings
from .db import SessionLocal
from .i18n import using
from .models import Report, utcnow
from .services import alerts, ingest, research

log = logging.getLogger(__name__)


def claim_report() -> str | None:
    with SessionLocal() as db:
        rid = db.scalar(select(Report.id).where(Report.status == "queued").order_by(Report.created_at).limit(1))
        if not rid:
            return None
        won = db.execute(update(Report).where(Report.id == rid, Report.status == "queued").values(status="running")).rowcount
        db.commit()
        return rid if won else None


def run_report(rid: str) -> None:
    def step(message: str) -> None:
        with SessionLocal() as s:
            s.execute(update(Report).where(Report.id == rid).values(progress=message))
            s.commit()

    values: dict = {}
    try:
        with SessionLocal() as db:
            job = db.get(Report, rid).request
            with using(job.get("language")):
                content, engine = research.build(db, job["question"], step)
        values = {"status": "ready", "content": content, "engine": engine, "progress": ""}
    except research.ResearchError as exc:
        values = {"status": "failed", "progress": str(exc)}
    except Exception:
        log.exception("research job %s failed", rid)
        values = {"status": "failed", "progress": "The report could not be completed because of an internal error."}
    with SessionLocal() as db:
        db.execute(update(Report).where(Report.id == rid).values(completed_at=utcnow(), **values))
        r = db.get(Report, rid)
        if r:
            ok = values["status"] == "ready"
            alerts.notify(db, r.user_id, f"report:{rid}", ("Report ready: {0}" if ok else "Report failed: {0}").format(r.title),
                          "" if ok else values["progress"], f"/reports/{rid}")
        db.commit()


def jobs_loop(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            rid = claim_report()
            if rid:
                run_report(rid)
                continue
        except Exception:
            log.exception("job loop error")
        stop.wait(1)


def sync_loop(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            ingest.run_due()
            with SessionLocal() as db:
                alerts.run(db)
                alerts.purge_expired_documents(db)
        except Exception:
            log.exception("synchronisation loop error")
        stop.wait(300)


def start(stop: threading.Event) -> list[threading.Thread]:
    # Jobs interrupted by a restart go back to the queue. With several workers, only
    # old ones do, because a recent job may be running elsewhere.
    age = timedelta(0) if get_settings().worker_in_process else timedelta(hours=1)
    with SessionLocal() as db:
        db.execute(update(Report).where(Report.status == "running", Report.created_at < utcnow() - age).values(status="queued", progress=""))
        db.commit()
    threads = [threading.Thread(target=f, args=(stop,), daemon=True, name=f.__name__) for f in (jobs_loop, sync_loop)]
    for t in threads:
        t.start()
    return threads


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    event = threading.Event()
    start(event)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        event.set()
