"""定时任务框架（A4-25、A4-26，D-119）。

各功能在自己的 services/<域>.py 里注册：

    @jobs.every("medication.remind", minutes=1)
    def remind(db: Session, now: datetime) -> str | int | None: ...

    @jobs.daily("health.purge", "03:10")  # 北京时间每天 3:10
    def purge(db, now): ...

返回值记进执行记录：int 当作「处理了几条」，str 当作一句话结果。
- 后台线程每 TICK_SECONDS 秒看一次哪些任务到点了（main.py 启动时 start()）；测试里不起线程，直接 run(name, now)。
- 单实例锁：到点的任务先在 job_state 上抢锁（条件更新），多个进程同时起也只有一个在跑。
- 每次执行写一条 JobRun（开始时间、耗时、结果或出错信息）；出错的任务照常排下一次，其他任务不受影响。
"""

import logging
import threading
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models.jobs import JobRun, JobState
from ..timeutil import utcnow

log = logging.getLogger(__name__)

TICK_SECONDS = 20
LOCK_MINUTES = 30  # 一次执行最多锁这么久；进程跑到一半挂了，过了这个时间别的进程可以接着跑

Fn = Callable[[Session, datetime], object]


@dataclass
class Job:
    name: str
    fn: Fn
    interval: timedelta | None = None  # 每隔多久
    at: str = ""  # 或每天北京时间几点（"HH:MM"）
    doc: str = ""

    def next_after(self, now: datetime) -> datetime:
        if self.interval:
            return now + self.interval
        hh, mm = (int(x) for x in self.at.split(":"))
        local = now.replace(tzinfo=None) + timedelta(hours=8)  # UTC → 北京时间（不带时区）
        target = local.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if target <= local:
            target += timedelta(days=1)
        return target - timedelta(hours=8)


JOBS: dict[str, Job] = {}


def _register(name: str, interval: timedelta | None = None, at: str = "") -> Callable[[Fn], Fn]:
    def deco(fn: Fn) -> Fn:
        if name in JOBS:
            raise ValueError(f"定时任务重名：{name}")
        doc = (fn.__doc__ or "").strip().splitlines()
        JOBS[name] = Job(name, fn, interval, at, doc[0] if doc else "")
        return fn

    return deco


def every(name: str, *, minutes: float = 0, hours: float = 0) -> Callable[[Fn], Fn]:
    interval = timedelta(minutes=minutes, hours=hours)
    if interval <= timedelta(0):
        raise ValueError("every 要给 minutes 或 hours")
    return _register(name, interval=interval)


def daily(name: str, at: str) -> Callable[[Fn], Fn]:
    hh, mm = at.split(":")
    if not (0 <= int(hh) < 24 and 0 <= int(mm) < 60):
        raise ValueError(f"时间写错了：{at}")
    return _register(name, at=at)


def _claim(db: Session, job: Job, now: datetime, force: bool) -> bool:
    """抢到锁返回 True。第一次见到的任务先建状态行：间隔任务马上跑，每天的任务等到点。"""
    state = db.get(JobState, job.name)
    if state is None:
        first = now if job.interval else job.next_after(now)
        db.add(JobState(name=job.name, next_at=first))
        db.commit()
    cond = [JobState.name == job.name, or_(JobState.locked_until.is_(None), JobState.locked_until < now)]
    if not force:
        cond.append(JobState.next_at <= now)
    got = db.execute(update(JobState).where(*cond).values(locked_until=now + timedelta(minutes=LOCK_MINUTES)))
    db.commit()
    return got.rowcount == 1


def _execute(job: Job, now: datetime, db: Session) -> JobRun:
    started = time.monotonic()
    run = JobRun(name=job.name, started_at=utcnow())
    try:
        out = job.fn(db, now)
        db.commit()
        run.count = out if isinstance(out, int) and not isinstance(out, bool) else 0
        run.result = out if isinstance(out, str) else (f"处理了 {out} 条" if run.count else "")
    except Exception:
        # 任务出错要留下记录、照常排下一次，不能让一个任务把整个调度线程带崩；错误原文写进执行记录并打日志
        db.rollback()
        run.ok = False
        run.result = traceback.format_exc()[-2000:]
        log.exception("定时任务 %s 出错", job.name)
    run.seconds = round(time.monotonic() - started, 3)
    return run


def run(name: str, now: datetime | None = None, *, db: Session | None = None, force: bool = True) -> JobRun | None:
    """执行一个任务。force=True（测试、后台手动执行）不管到没到点都跑；没抢到锁（别人在跑）返回 None。"""
    job = JOBS.get(name)
    if job is None:
        raise KeyError(f"没有这个定时任务：{name}")
    now = now or utcnow()
    own = db is None
    db = db or SessionLocal()
    try:
        if not _claim(db, job, now, force):
            return None
        result = _execute(job, now, db)
        db.add(result)
        state = db.get(JobState, job.name)
        state.next_at = job.next_after(now)
        state.locked_until = None
        db.commit()
        return result
    finally:
        if own:
            db.close()


def due(now: datetime | None = None) -> list[JobRun]:
    """把到点的任务都跑一遍（调度线程每轮调一次）。"""
    now = now or utcnow()
    out = []
    for name in sorted(JOBS):
        r = run(name, now, force=False)
        if r:
            out.append(r)
    return out


def runs(db: Session, name: str | None = None, limit: int = 50) -> list[JobRun]:
    q = select(JobRun)
    if name:
        q = q.where(JobRun.name == name)
    return list(db.scalars(q.order_by(JobRun.id.desc()).limit(limit)))


_thread: threading.Thread | None = None
_stop = threading.Event()


def _loop() -> None:
    while not _stop.wait(TICK_SECONDS):
        due()


def start() -> None:
    """main.py 启动时调用；JOBS_ENABLED=0 时不起（测试、只跑一次性命令时）。"""
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="jobs", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
