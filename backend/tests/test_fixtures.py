"""联调数据（A2-08）：固定编号、和演示数据分开、一条命令重置。"""

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app import fixtures
from app.db import SessionLocal
from app.models.album import Album, AlbumFace, AlbumPerson, AlbumPhoto, AlbumPhotoTag
from app.models.audit import AuditLog, IdempotencyRecord
from app.models.elders import Elder
from app.models.enterprise import Member
from app.models.houses import Building, House, Resident
from app.models.storage import StoredFile
from app.models.tickets import Ticket, TicketEvent
from app.models.workers import Worker
from app.rules.tickets import CATEGORIES
from app.timeutil import utcnow

FIRST = fixtures.FIRST_ID


@pytest.fixture
def db():
    """每个用例前重置一次，结束后把联调数据清掉，不影响别的测试文件。"""
    with SessionLocal() as session:
        fixtures.reset(session)
        yield session
        session.rollback()
        fixtures.clear(session, fixtures.load_data()["building"])
        session.commit()


def snapshot(db) -> list[tuple]:
    db.expire_all()
    residents = db.scalars(select(Resident).where(Resident.id >= FIRST).order_by(Resident.id)).all()
    elders = db.scalars(select(Elder).where(Elder.id >= FIRST).order_by(Elder.id)).all()
    workers = db.scalars(select(Worker).where(Worker.id >= FIRST).order_by(Worker.id)).all()
    members = db.scalars(select(Member).where(Member.id >= FIRST).order_by(Member.id)).all()
    return (
        [(r.id, r.name, r.phone, r.house_id, r.house.label, r.activated) for r in residents]
        + [(e.id, e.name, e.house_id, [(c.name, c.priority) for c in e.contacts]) for e in elders]
        + [(w.id, w.name, w.phone, w.skills, w.on_duty) for w in workers]
        + [
            (m.id, m.name, m.enterprise_id, m.enterprise.name, m.department and m.department.name, m.role, m.active)
            for m in members
        ]
    )


def test_reset_is_repeatable(db):
    first = snapshot(db)
    assert first[0] == (900001, "张联调", "19900090001", 900001, "联调楼1单元0101", True)
    summary = fixtures.reset(db)
    assert (summary.houses, summary.residents, summary.elders, summary.workers) == (5, 5, 2, 3)
    assert (summary.enterprises, summary.members) == (2, 4)
    # 上一轮的 5 户、5 居民、2 老人、3 家属、3 师傅、1 栋楼、2 家企业、2 个部门、4 位成员
    assert summary.removed == 27
    assert snapshot(db) == first  # 重置多少次，编号、手机号、房屋都不变
    assert db.scalar(select(func.count()).select_from(Building).where(Building.name == "联调楼")) == 1


def test_reset_removes_records_pointing_at_fixtures_and_keeps_demo(db):
    demo_residents = db.scalar(select(func.count()).select_from(Resident).where(Resident.id < FIRST))
    demo_logs = db.scalar(select(func.count()).select_from(AuditLog))
    # 联调时产生的记录：张联调报了一单派给联调水电师傅、网关记了审计和幂等键
    ticket = Ticket(
        no="T-FIXTURE-1",
        house_id=900001,
        resident_id=900001,
        worker_id=900001,
        category="水电",
        title="厨房跳闸",
        due_at=utcnow() + timedelta(hours=4),
    )
    ticket.events = [TicketEvent(actor="张联调", action="created")]
    db.add(ticket)
    db.add(AuditLog(trace_id="fixture", agent="联调", resident_id=900001, service="", tool="", risk="", duration_ms=0))
    db.add(IdempotencyRecord(agent="联调", resident_id=900001, tool="create_ticket", key="k", result={"ok": True}))
    db.commit()

    fixtures.reset(db)
    db.expire_all()
    assert db.scalar(select(Ticket).where(Ticket.no == "T-FIXTURE-1")) is None
    assert db.scalar(select(AuditLog).where(AuditLog.trace_id == "fixture")) is None
    assert db.scalar(select(IdempotencyRecord).where(IdempotencyRecord.agent == "联调")) is None
    # 演示数据一条没动
    assert db.scalar(select(func.count()).select_from(Resident).where(Resident.id < FIRST)) == demo_residents
    assert db.scalar(select(func.count()).select_from(AuditLog)) == demo_logs


def test_reset_removes_album_of_fixture_house(db):
    """相册挂在房屋上，照片和人物、标签之间是联合主键的联结表：重置时一起删掉，不卡外键。"""
    album = Album(house_id=900001, household="owner")
    db.add(album)
    db.flush()
    f = StoredFile(
        service="album",
        key="fixture/a.jpg",
        filename="a.jpg",
        content_type="image/jpeg",
        size=1,
        uploader="resident:900001",
    )
    db.add(f)
    db.flush()
    at = utcnow()
    photo = AlbumPhoto(
        album_id=album.id,
        file_id=f.id,
        thumb_key="fixture/a_thumb.jpg",
        thumb_size=1,
        size=1,
        width=1,
        height=1,
        sort_at=at,
        uploader_id=900001,
        uploader_name="张联调",
    )
    db.add(photo)
    db.flush()
    person = AlbumPerson(album_id=album.id, name="囡囡", cover_photo_id=photo.id)
    db.add(person)
    db.flush()
    face = AlbumFace(
        album_id=album.id, photo_id=photo.id, person_id=person.id, x=0, y=0, w=1, h=1, score=1, embedding=b"\0" * 4
    )
    db.add_all([face, AlbumPhotoTag(photo_id=photo.id, tag="春节")])
    db.commit()

    album_id, photo_id, person_id, face_id = album.id, photo.id, person.id, face.id
    fixtures.reset(db)
    db.expire_all()
    left = [
        db.get(Album, album_id),
        db.get(AlbumPhoto, photo_id),
        db.get(AlbumPerson, person_id),
        db.get(AlbumFace, face_id),
        db.get(AlbumPhotoTag, (photo_id, "春节")),
    ]
    assert left == [None] * 5


def test_fixture_rows_cover_test_cases(db):
    residents = {r.id: r for r in db.scalars(select(Resident).where(Resident.id >= FIRST))}
    assert {r.activated for r in residents.values()} == {True, False}  # 已绑定、未绑定都有
    assert {r.relation for r in residents.values()} == {"业主", "家属", "租户"}
    houses = db.scalars(select(House).where(House.id >= FIRST)).all()
    assert any(not h.residents for h in houses)  # 有空房
    elders = db.scalars(select(Elder).where(Elder.id >= FIRST)).all()
    assert {(e.consent_at is not None, e.health_consent) for e in elders} == {(True, True), (False, False)}
    workers = db.scalars(select(Worker).where(Worker.id >= FIRST)).all()
    skills = {s for w in workers for s in w.skills.split(",")}
    assert skills <= set(CATEGORIES.values())  # 技能取值和报修规则一致
    assert {w.on_duty for w in workers} == {True, False}


def test_ids_must_start_from_first_id(tmp_path):
    bad = fixtures.DATA.read_text(encoding="utf-8").replace("id = 900003\nname", "id = 3\nname")
    path = tmp_path / "data.toml"
    path.write_text(bad, encoding="utf-8")
    with pytest.raises(ValueError, match="900001"):
        fixtures.load_data(path)


def test_refuses_outside_dev_mode(monkeypatch):
    monkeypatch.setattr(fixtures, "DEV_MODE", False)
    with SessionLocal() as session, pytest.raises(RuntimeError, match="DEV_MODE"):
        fixtures.reset(session)
