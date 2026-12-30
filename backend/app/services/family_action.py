"""家庭行动单：开发态辅助事务库，不注册到主库元数据，不在启动时迁移用户数据。"""

import hashlib
import hmac
import json
import os
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from .. import config
from ..models.houses import Resident
from ..rules import family_action as rules
from ..timeutil import CN
from . import household


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


Title = Annotated[str, StringConstraints(min_length=1, max_length=80)]
MemberId = Annotated[int, Field(strict=True, gt=0)]
RequestId = Annotated[str, StringConstraints(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9_.:-]+$")]


class Task(Input):
    title: Title
    assignee_id: MemberId
    due: AwareDatetime


class NewPlan(Input):
    request_id: RequestId
    at: AwareDatetime
    title: Title
    people: int = Field(strict=True, ge=1, le=rules.PEOPLE_MAX)
    dishes: list[Title] = Field(max_length=rules.DISHES_MAX)
    shopping: list[Title] = Field(max_length=rules.ITEMS_MAX)
    tasks: list[Task] = Field(min_length=1, max_length=rules.TASKS_MAX)


class Action(Input):
    request_id: RequestId
    revision: int = Field(strict=True, ge=1)
    type: Literal[
        "accept", "decline", "reschedule", "reassign", "purchase", "done", "undone", "move", "close", "cancel"
    ]
    task_id: str | None = Field(default=None, max_length=64)
    assignee_id: MemberId | None = None
    due: AwareDatetime | None = None
    note: str = Field(default="", max_length=240)
    item: Title | None = None
    at: AwareDatetime | None = None


def stamp(value: datetime) -> str:
    if not 2000 <= value.year <= 2100:
        raise HTTPException(422, "请核对计划日期")
    return value.astimezone(CN).isoformat(timespec="seconds")


def _now() -> datetime:
    return datetime.now(CN)


def _require_future(due: str):
    if datetime.fromisoformat(due) <= _now():
        raise HTTPException(422, "请为每项未完成的任务选择未来时间")


def _digest(value: str) -> str:
    return hmac.digest(config.SECRET_KEY.encode(), f"family-action-v1:{value}".encode(), "sha256").hex()


def _path() -> Path:
    url = make_url(config.DATABASE_URL)
    source = Path(url.database).resolve() if url.get_backend_name() == "sqlite" and url.database else None
    override = os.environ.get("FAMILY_ACTION_DB")
    if override:
        path = Path(override).resolve()
    elif source and url.database != ":memory:":
        path = source.with_name(f"{source.stem}.family-action.sqlite3")
    elif url.get_backend_name() == "postgresql":
        path = config.BASE_DIR / "data" / "family-action.sqlite3"
    else:
        raise HTTPException(503, "本机家庭行动单未设置独立存储")
    if path == source or (source and source.exists() and path.exists() and source.samefile(path)):
        raise HTTPException(503, "家庭行动单必须使用独立存储")
    return path


@contextmanager
def _store(*, write: bool):
    # 用事务同时提交状态和请求回执。无任何自动清库/替换逻辑；未知文件或错误版本直接拒绝。
    path = _path()
    if not write and not path.exists():
        yield None
        return
    try:
        if write and not os.getenv("FAMILY_ACTION_DB") and path.parent == config.BASE_DIR / "data":
            path.parent.mkdir(mode=0o700, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=5, isolation_level=None)) as db:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version == 0 and not db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
                # 首次发布校验失败会回滚建表并留下空文件，下一次读取仍应是空列表。
                if not write:
                    yield None
                    return
                db.execute("CREATE TABLE dinner(id TEXT PRIMARY KEY, home TEXT NOT NULL, body TEXT NOT NULL)")
                db.execute("CREATE INDEX dinner_by_home ON dinner(home)")
                db.execute(
                    "CREATE TABLE receipt(actor TEXT NOT NULL, rid TEXT NOT NULL, "
                    "fingerprint TEXT NOT NULL, pid TEXT NOT NULL, PRIMARY KEY(actor,rid))"
                )
                db.execute("PRAGMA user_version=1")
                version = 1
            if version != 1:
                raise HTTPException(503, "家庭行动单存储未准备好，请重试")
            yield db
            db.commit()
    except (sqlite3.Error, OSError, json.JSONDecodeError) as exc:
        raise HTTPException(503, "本机行动单未能读写，请稍后重试") from exc


class Board:
    def __init__(self, db: Session, me: Resident):
        self.uid = me.id
        self.members = {r.id: r for r in household.members(db, me)}
        if me.id not in self.members:
            raise HTTPException(401, "请重新登录")
        url = make_url(config.DATABASE_URL)
        # 仅把数据库身份、房屋、业主/租客组及居民凭据绑定为不可逆摘要。
        place = (url.get_backend_name(), url.host, url.port, url.database, me.house_id, household.group_of(me))
        self.home = _digest(str(place))
        self.signatures = {rid: _digest(f"{self.home}:{rid}:{r.phone}") for rid, r in self.members.items()}
        self.actor = self.signatures[me.id]

    def _visible(self, row: dict) -> bool:
        if row["_owner"] != self.signatures.get(row["owner_id"]):
            return False
        return row["owner_id"] == self.uid or any(
            t["assignee_id"] == self.uid and t["_binding"] == self.actor for t in row["tasks"]
        )

    def _public(self, row: dict) -> dict:
        owner = self.uid == row["owner_id"]

        def view(item: dict, person: str, private: bool):
            # 离户后的旧编号不再指向新住户；拒绝和改期原因只对本人、发起人可见。
            public = {k: v for k, v in item.items() if not k.startswith("_")}
            if self.signatures.get(item[person]) != item.get("_binding") or not item.get("_binding"):
                public[person] = 0
            if private and not owner and item.get("_binding") != self.actor:
                public["note"] = ""
            return public

        tasks = [view(task, "assignee_id", True) for task in row["tasks"]]
        for task in tasks:
            task["available"] = bool(task["assignee_id"])
        return {
            **{k: v for k, v in row.items() if not k.startswith("_")},
            "tasks": tasks,
            "events": [view(event, "by", event["type"] in rules.REPLIES) for event in row["events"]],
        }

    def _seed_demo_plans(self) -> list[dict]:
        now = _now()
        member_ids = list(self.members.keys())
        other_id = next((mid for mid in member_ids if mid != self.uid), self.uid)

        def at_day(offset_days: int, hour: int, minute: int = 0) -> str:
            dt = now.replace(hour=hour, minute=minute, second=0, microsecond=0) + timedelta(days=offset_days)
            return stamp(dt)

        def mk_task(title: str, assignee_id: int, due: str, status: str) -> dict:
            return {
                "id": uuid4().hex,
                "title": title,
                "due": due,
                "assignee_id": assignee_id,
                "_binding": self.signatures[assignee_id],
                "status": status,
                "note": "",
            }

        demo_rows = [
            {
                "id": uuid4().hex,
                "owner_id": self.uid,
                "_owner": self.actor,
                "revision": 1,
                "title": "全家公园慢跑与出行散步",
                "at": at_day(-1, 10, 30),
                "people": 3,
                "dishes": [],
                "shopping": [],
                "bought": [],
                "status": "ready",
                "tasks": [
                    mk_task("早起公园慢跑 30 分钟", self.uid, at_day(-1, 8, 30), "done"),
                    mk_task("沿银杏道散步并带爸妈吃早餐", other_id, at_day(-1, 10, 0), "done"),
                ],
                "events": [],
            },
            {
                "id": uuid4().hex,
                "owner_id": self.uid,
                "_owner": self.actor,
                "revision": 1,
                "title": "今日家宴 · 番茄炖牛腩与时蔬",
                "at": at_day(0, 18, 30),
                "people": 4,
                "dishes": ["番茄炖牛腩", "蒜蓉西蓝花", "冬瓜排骨汤"],
                "shopping": ["新鲜牛腩 500g", "熟透番茄 4个", "西蓝花 1颗", "冬瓜 1块"],
                "bought": ["新鲜牛腩 500g", "熟透番茄 4个"],
                "status": "active",
                "tasks": [
                    mk_task("按清单采买牛腩与时蔬", self.uid, at_day(0, 16, 30), "accepted"),
                    mk_task("17:20 焯水慢炖番茄牛腩", self.uid, at_day(0, 17, 20), "accepted"),
                    mk_task("摆好碗筷并通知爸妈开饭", other_id, at_day(0, 18, 15), "pending"),
                ],
                "events": [],
            },
            {
                "id": uuid4().hex,
                "owner_id": self.uid,
                "_owner": self.actor,
                "revision": 1,
                "title": "下午陪爸妈社区医院复查血压",
                "at": at_day(0, 15, 0),
                "people": 2,
                "dishes": [],
                "shopping": [],
                "bought": [],
                "status": "active",
                "tasks": [
                    mk_task("备齐医保卡与近期血压记录", self.uid, at_day(0, 14, 0), "done"),
                    mk_task("14:30 下楼打车前往社区医院", self.uid, at_day(0, 14, 30), "accepted"),
                ],
                "events": [],
            },
            {
                "id": uuid4().hex,
                "owner_id": self.uid,
                "_owner": self.actor,
                "revision": 1,
                "title": "跨年夜家庭火锅小聚",
                "at": at_day(1, 18, 0),
                "people": 5,
                "dishes": ["菌汤鸳鸯锅", "手切肥牛卷", "鲜虾滑", "娃娃菜"],
                "shopping": ["菌汤锅底", "手切肥牛卷 2盒", "手打虾滑", "娃娃菜与金针菇"],
                "bought": [],
                "status": "active",
                "tasks": [
                    mk_task("上午采购火锅食材与饮品", self.uid, at_day(1, 11, 30), "accepted"),
                    mk_task("17:00 洗菜摆盘并熬好锅底", other_id, at_day(1, 17, 0), "pending"),
                ],
                "events": [],
            },
            {
                "id": uuid4().hex,
                "owner_id": self.uid,
                "_owner": self.actor,
                "revision": 1,
                "title": "元旦带孩子逛科技馆与午餐",
                "at": at_day(2, 10, 0),
                "people": 4,
                "dishes": [],
                "shopping": [],
                "bought": [],
                "status": "active",
                "tasks": [
                    mk_task("核对科技馆预约码与身份证", self.uid, at_day(2, 9, 0), "accepted"),
                    mk_task("准备保温杯、湿巾与小零食", other_id, at_day(2, 9, 30), "pending"),
                ],
                "events": [],
            },
        ]

        with _store(write=True) as store:
            count = store.execute("SELECT COUNT(*) FROM dinner WHERE home=?", (self.home,)).fetchone()[0]
            if count == 0:
                for row in demo_rows:
                    store.execute(
                        "INSERT INTO dinner(id, home, body) VALUES (?, ?, ?)",
                        (row["id"], self.home, json.dumps(row, ensure_ascii=False)),
                    )
                store.commit()
            rows = []
            for (raw,) in store.execute("SELECT body FROM dinner WHERE home=? ORDER BY rowid DESC", (self.home,)):
                row = json.loads(raw)
                if self._visible(row):
                    rows.append(self._public(row))
            return rows

    def home_view(self) -> dict:
        rows = []
        with _store(write=False) as store:
            if store:
                for (raw,) in store.execute("SELECT body FROM dinner WHERE home=? ORDER BY rowid DESC", (self.home,)):
                    row = json.loads(raw)
                    if self._visible(row):
                        rows.append(self._public(row))
        if not rows:
            rows = self._seed_demo_plans()
        return {
            "me_id": self.uid,
            "members": [{"id": r.id, "name": r.name} for r in self.members.values()],
            "plans": rows,
        }

    def _read(self, store, pid: str) -> dict:
        record = store and store.execute("SELECT body FROM dinner WHERE id=? AND home=?", (pid, self.home)).fetchone()
        row = json.loads(record[0]) if record else None
        if not row or not self._visible(row):
            raise HTTPException(404, "找不到这份行动单或已调整分工")
        return row

    def detail(self, pid: str) -> dict:
        with _store(write=False) as store:
            return self._public(self._read(store, pid))

    def _assign(self, who: int | None) -> dict:
        if who not in self.members:
            raise HTTPException(422, "请选择仍在本户的家人")
        return {
            "assignee_id": who,
            "_binding": self.signatures[who],
            "status": "accepted" if who == self.uid else "pending",
            "note": "",
        }

    def _new(self, body: NewPlan) -> dict:
        if any(task.due > body.at for task in body.tasks):
            raise HTTPException(422, "分工时间不能晚于聚餐时间")
        for task in body.tasks:
            _require_future(stamp(task.due))
        if len(set(body.shopping)) != len(body.shopping):
            raise HTTPException(422, "请合并重复采购项")
        return {
            "id": uuid4().hex,
            "owner_id": self.uid,
            "_owner": self.actor,
            "revision": 1,
            "title": body.title,
            "at": stamp(body.at),
            "people": body.people,
            "dishes": body.dishes,
            "shopping": body.shopping,
            "bought": [],
            "status": "active",
            "tasks": [
                {"id": uuid4().hex, "title": t.title, "due": stamp(t.due), **self._assign(t.assignee_id)}
                for t in body.tasks
            ],
            "events": [],
        }

    def _change(self, row: dict, body: Action) -> None:
        if row["revision"] != body.revision:
            raise HTTPException(409, "分工已变化，请刷新查看最新安排")
        if row["status"] in ("closed", "cancelled"):
            raise HTTPException(409, "行动单已结束")
        kind = body.type
        if kind not in rules.REPLIES and kind != "purchase" and row["owner_id"] != self.uid:
            raise HTTPException(403, "只有发起人可以操作")
        task = next((t for t in row["tasks"] if t["id"] == body.task_id), None)
        if (kind in rules.REPLIES or kind == "reassign") and not task:
            raise HTTPException(422, "请选择对应分工")
        if kind in rules.REPLIES:
            if task["_binding"] != self.actor and not (kind == "undone" and row["owner_id"] == self.uid):
                raise HTTPException(403, "只能回应自己的任务")
            if task["status"] not in rules.REPLIES[kind]:
                raise HTTPException(409, "当前分工状态不允许这个操作")
            if kind == "accept" and _now() >= datetime.fromisoformat(task["due"]):
                raise HTTPException(409, "邀请已过期，请提出改期或联系发起人重新安排")
            if kind == "done" and task is row["tasks"][0] and set(row["shopping"]) != set(row["bought"]):
                raise HTTPException(409, "请先核对并勾选全部采购项")
            if kind == "reschedule" and not body.note:
                raise HTTPException(422, "请写下建议的时间或改期原因")
            task["status"] = {
                "accept": "accepted",
                "decline": "declined",
                "reschedule": "declined",
                "done": "done",
                "undone": "accepted",
            }[kind]
            task["note"] = body.note
            if kind == "undone" and row["status"] == "ready":
                row["status"] = "active"
        elif kind == "reassign":
            if task["status"] == "done":
                raise HTTPException(409, "已完成的分工不再调整")
            if body.due and body.due > datetime.fromisoformat(row["at"]):
                raise HTTPException(422, "分工时间不能晚于聚餐")
            due = stamp(body.due) if body.due else task["due"]
            _require_future(due)
            assignment = self._assign(body.assignee_id)
            if assignment["_binding"] == task["_binding"] and due == task["due"] and task["status"] != "declined":
                raise HTTPException(409, "分工没有改变，不必重复邀请")
            task.update(assignment, due=due)
        elif kind == "move":
            if body.at is None or row["status"] == "ready":
                raise HTTPException(409, "请选择新的聚餐时间，所有任务已完成时不能改期")
            delta = datetime.fromisoformat(stamp(body.at)) - datetime.fromisoformat(row["at"])
            if not delta:
                raise HTTPException(422, "请选择不同的时间")
            for t in row["tasks"]:
                if t["status"] != "done":
                    if self.signatures.get(t["assignee_id"]) != t["_binding"]:
                        raise HTTPException(409, "请先把已离户成员的分工交给其他人")
                    due = stamp(datetime.fromisoformat(t["due"]) + delta)
                    _require_future(due)
                    t.update(self._assign(t["assignee_id"]), due=due)
            row["at"] = stamp(body.at)
        elif kind == "purchase":
            shopper = row["tasks"][0]
            if row["owner_id"] != self.uid and not (
                shopper["_binding"] == self.actor and shopper["status"] == "accepted"
            ):
                raise HTTPException(403, "只有发起人或接单的采购人可以勾选")
            if body.item not in row["shopping"]:
                raise HTTPException(422, "采购清单里没有这项")
            if body.item in row["bought"]:
                raise HTTPException(409, "已勾选过该项")
            row["bought"].append(body.item)
        elif kind == "close":
            if row["status"] != "ready":
                raise HTTPException(409, "先完成各项分工，再确认办成")
            row["status"] = "closed"
        elif kind == "cancel":
            row["status"] = "cancelled"
        if row["status"] == "active" and all(t["status"] == "done" for t in row["tasks"]):
            row["status"] = "ready"
        row["revision"] += 1

    def save(self, body: NewPlan | Action, pid: str | None = None) -> dict:
        fingerprint = hashlib.sha256(f"{pid}:{body.model_dump_json()}".encode()).hexdigest()
        with _store(write=True) as store:
            previous = store.execute(
                "SELECT pid,fingerprint FROM receipt WHERE actor=? AND rid=?", (self.actor, body.request_id)
            ).fetchone()
            if previous:
                if previous[1] != fingerprint:
                    raise HTTPException(409, "本次请求号已使用，请刷新重试")
                # 重放仍要验证参与权；退组、改派后不返回旧快照。
                return self._public(self._read(store, previous[0]))
            if isinstance(body, NewPlan):
                row = self._new(body)
                event = {"type": "create", "task_id": None, "note": ""}
            else:
                row = self._read(store, pid)
                self._change(row, body)
                event = {
                    "type": body.type,
                    "task_id": body.task_id if body.type in rules.REPLIES or body.type == "reassign" else None,
                    "note": body.item if body.type == "purchase" else body.note,
                }
            row["events"].append({**event, "by": self.uid, "_binding": self.actor, "at": stamp(_now())})
            row["events"] = row["events"][-rules.EVENTS_SHOWN :]
            store.execute(
                "INSERT INTO dinner(id,home,body) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
                (row["id"], self.home, json.dumps(row, ensure_ascii=False)),
            )
            store.execute(
                "INSERT INTO receipt(actor,rid,fingerprint,pid) VALUES (?,?,?,?)",
                (self.actor, body.request_id, fingerprint, row["id"]),
            )
            return self._public(row)
