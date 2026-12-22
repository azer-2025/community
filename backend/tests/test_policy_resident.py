"""惠民政策助手居民端与定时任务：画像授权与撤回（B3-44）、为我推荐（B3-46）、政策详情与材料清单（B4-38）、
协助填表（B4-39）、上架推送（B4-40）、我的申请与提醒（B5-44）、到期下架（B5-43）、原文链接巡检（B3-48）。

测试库里有演示数据：首批居民政策已上架（seed/policy.py）。各用例用自己的居民（演示画像之外的已绑定居民）、自己的政策编号（R95xx）。
"""

import io
import itertools
from datetime import date, datetime, timedelta

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.notify import NotifyMessage
from app.models.policy import Policy, PolicyChannel, PolicyCondition, PolicyConsent, PolicyPush
from app.models.staff import OperationLog
from app.security import create_resident_token
from app.services import jobs, notify
from app.services import policy as svc
from app.timeutil import cn_today, utcnow

PASSWORD = "Hys@2026"
CODES = itertools.count(9501)
FRESH = itertools.count(40)  # 演示画像用了前十几位已绑定居民，测试从后面取


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def mgr(c):
    token = c.post("/api/auth/login", json={"username": "guanjia", "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def fresh_resident() -> Resident:
    """一位还没授权过任何信息的已绑定居民。"""
    with SessionLocal() as db:
        granted = set(db.scalars(select(PolicyConsent.resident_id)))
        rows = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()
        free = [r for r in rows if r.id not in granted]
        r = free[next(FRESH) % len(free)]
        db.expunge(r)
        return r


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def make_policy(status: str = "上架", conditions=(), **changes) -> Policy:
    code = f"R{next(CODES)}"
    with SessionLocal() as db:
        p = Policy(
            code=code,
            name=changes.pop("name", f"测试政策{code}"),
            audience="居民",
            topic=changes.pop("topic", "补贴"),
            summary="测试用政策",
            eligibility="测试条件",
            benefit="每月 100 元",
            effective_from=date(2026, 1, 1),
            region="武汉市",
            issuer="武汉市民政局",
            source="S08",
            url=changes.pop("url", "https://mzj.wuhan.gov.cn/test"),
            validity="测试",
            compiled_by="A",
            compiled_on=date(2026, 11, 11),
            review="测试已核对",
            status=status,
            **changes,
        )
        p.conditions = [PolicyCondition(group_no=g, field=f, op=o, value=v) for g, f, o, v in conditions]
        p.channels = [PolicyChannel(mode="线下", name="社区党群服务中心")]
        db.add(p)
        db.commit()
        return p


# ---------- B3-44 画像授权 ----------


def test_profile_grant_and_revoke_stops_matching(c):
    r = fresh_resident()
    h = auth(r)
    p = make_policy(conditions=[("", "年龄", "≥", "80")])
    got = c.get("/api/policy/profile", headers=h).json()
    assert not any(i["granted"] for i in got["items"]) and got["hints"]["姓名"] == r.name

    r1 = c.put("/api/policy/profile", json={"values": {"年龄": "1940-05", "姓名": ""}}, headers=h)
    assert r1.status_code == 200, r1.text
    items = {i["field"]: i for i in r1.json()["items"]}
    assert items["年龄"]["granted"] and items["年龄"]["value"] == "1940-05"
    assert items["姓名"]["value"] == r.name  # 填表字段取档案
    detail = c.get(f"/api/policy/p/{p.code}", headers=h).json()
    assert detail["match"]["result"] == "符合"

    assert c.delete("/api/policy/profile/年龄", headers=h).status_code == 200
    detail = c.get(f"/api/policy/p/{p.code}", headers=h).json()
    assert detail["match"]["result"] == "缺信息"  # 撤回后不再比对
    with SessionLocal() as db:
        rows = db.scalars(select(PolicyConsent).where(PolicyConsent.resident_id == r.id, PolicyConsent.field == "年龄"))
        row = rows.one()
        assert row.revoked_at and row.value == ""  # 撤回清掉值，只留时间
    assert c.delete("/api/policy/profile/年龄", headers=h).status_code == 404


def test_profile_validation_and_disability_level(c):
    r = fresh_resident()
    h = auth(r)
    bad = c.put("/api/policy/profile/年龄", json={"value": "1940"}, headers=h)
    assert bad.status_code == 400 and "出生年月" in bad.json()["detail"]
    assert c.put("/api/policy/profile/身份", json={"value": "无"}, headers=h).status_code == 200
    r2 = c.put("/api/policy/profile/残疾等级", json={"value": "二级"}, headers=h)
    assert r2.status_code == 400 and "残疾" in r2.json()["detail"]
    # 一次授权身份（含残疾）和残疾等级；之后身份去掉残疾，残疾等级跟着撤回
    ok = c.put("/api/policy/profile", json={"values": {"残疾等级": "二级", "身份": "残疾"}}, headers=h)
    assert ok.status_code == 200, ok.text
    after = c.put("/api/policy/profile/身份", json={"value": "低保"}, headers=h).json()
    assert not {i["field"]: i for i in after["items"]}["残疾等级"]["granted"]
    assert c.get("/api/policy/profile", headers={}).status_code == 401


def test_profile_hints_from_elders(c):
    """老人档案里同户老人的年龄、本人是老人时登记的年龄只作提示，不自动授权。"""
    from app.models.elders import Elder

    me, other = fresh_resident(), fresh_resident()
    with SessionLocal() as db:
        db.add(Elder(house_id=me.house_id, name="同户老人", age=88))
        db.add(Elder(house_id=other.house_id, resident_id=other.id, name=other.name, age=76))
        db.commit()
    got = c.get("/api/policy/profile", headers=auth(me)).json()
    assert "88 岁" in got["hints"]["家里有老人"]
    assert not any(i["granted"] for i in got["items"])
    assert "76 岁" in c.get("/api/policy/profile", headers=auth(other)).json()["hints"]["年龄"]


# ---------- B3-46 为我推荐 ----------


def test_recommend_groups_with_reasons(c):
    r = fresh_resident()
    h = auth(r)
    c.put("/api/policy/profile", json={"values": {"年龄": "1944-03", "户籍": "汉阳区"}}, headers=h)
    data = c.get("/api/policy/recommend", headers=h).json()
    assert data["authorized"] == 2
    fit = {p["code"]: p for p in data["groups"]["符合"]}
    assert "R0001" in fit and "82 周岁" in fit["R0001"]["match"]["reason"]
    maybe = {p["code"]: p for p in data["groups"]["可能符合"]}
    assert "家庭人均月收入" in maybe["R0002"]["match"]["missing"]
    assert data["top_missing"]
    assert "R0036" in {p["code"] for p in data["groups"]["缺信息"]}  # 住房、公积金都没授权
    assert "R0004" in {p["code"] for p in data["groups"]["请自己确认"]}
    c.put("/api/policy/profile/家里有孩子", json={"value": "无"}, headers=h)
    data = c.get("/api/policy/recommend", headers=h).json()
    shown = {p["code"] for g in data["groups"].values() for p in g}
    assert "R0041" not in shown and data["not_matched"] >= 1  # 育儿补贴不符合：不推荐
    everything = c.get("/api/policy/all", headers=h).json()["items"]
    assert {p["code"]: p["match"]["result"] for p in everything}["R0041"] == "不符合"  # 不符合的只在全部里
    assert all(p["status"] == "上架" for p in everything)


def test_draft_and_enterprise_not_visible(c):
    r = fresh_resident()
    draft = make_policy(status="待核对")
    assert c.get(f"/api/policy/p/{draft.code}", headers=auth(r)).status_code == 404
    assert c.get("/api/policy/p/E0001", headers=auth(r)).status_code == 404
    codes = {p["code"] for p in c.get("/api/policy/all", headers=auth(r)).json()["items"]}
    assert draft.code not in codes and not any(x.startswith("E") for x in codes)


# ---------- B4-38 材料清单（详情里） ----------


def test_detail_materials_by_situation(c):
    r = fresh_resident()
    h = auth(r)
    d = c.get("/api/policy/p/R0001", headers=h).json()
    mats = {m["name"]: m["need"] for m in d["materials"]}
    assert mats["代办人身份证原件"] == "不要" and mats["本人身份证原件"] == "要"
    d = c.get("/api/policy/p/R0001?proxy=1", headers=h).json()
    assert {m["name"]: m["need"] for m in d["materials"]}["代办人身份证原件"] == "要"
    assert d["form"] == "高龄津贴申请表" and d["channels"] and d["url"].startswith("http")


# ---------- B4-39 协助填表 ----------


def docx_text(data: bytes) -> str:
    doc = Document(io.BytesIO(data))
    cells = [cell.text for t in doc.tables for row in t.rows for cell in row.cells]
    return "\n".join([p.text for p in doc.paragraphs] + cells)


@pytest.mark.parametrize(
    ("code", "form", "values", "filled", "blank"),
    [
        (
            "R0001",
            "高龄津贴申请表",
            {"年龄": "1940-05", "户籍": "汉阳区", "姓名": ""},
            ["1940 年 5 月", "汉阳区"],
            "住址",
        ),
        (
            "R0008",
            "残疾人两项补贴申请表",
            {"身份": "残疾、低保", "残疾等级": "一级"},
            ["一级", "重度残疾人护理补贴"],
            "姓名",
        ),
        ("R0041", "育儿补贴申请表", {"家里有孩子": "1、6", "联系电话": ""}, ["1 个（1 周岁）"], "姓名"),
    ],
)
def test_three_forms(c, code, form, values, filled, blank):
    r = fresh_resident()
    h = auth(r)
    c.put("/api/policy/profile", json={"values": values}, headers=h)
    pv = c.get(f"/api/policy/p/{code}/form", headers=h).json()
    assert pv["form"] == form
    cells = {cell["label"]: cell for row in pv["rows"] for cell in row}
    blank_label = next(k for k in cells if blank in k)
    assert cells[blank_label]["source"] == "blank"  # 没授权的留空
    resp = c.post(f"/api/policy/p/{code}/form", json={"身份证号": "42010519400512123X"}, headers=h)
    assert resp.status_code == 200 and resp.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert "filename*=UTF-8''" in resp.headers["content-disposition"]
    text = docx_text(resp.content)
    assert form in text and "以办理窗口提供的正式表格" in text
    for word in filled:
        assert word in text
    assert "42010519400512123X" in text
    with SessionLocal() as db:  # 身份证号不落库（D-203）
        assert not db.scalar(select(func.count()).where(PolicyConsent.value.like("%42010519400512123X%")))
        assert not db.scalar(select(func.count()).where(OperationLog.detail.like("%42010519400512123X%")))


def test_form_errors(c):
    r = fresh_resident()
    h = auth(r)
    assert c.get("/api/policy/p/R0002/form", headers=h).status_code == 404  # 没有申请表的政策
    bad = c.post("/api/policy/p/R0001/form", json={"身份证号": "123"}, headers=h)
    assert bad.status_code == 400 and "18 位" in bad.json()["detail"]


# ---------- B5-44 我的申请 ----------


def test_application_flow_and_reminder(c):
    r = fresh_resident()
    h = auth(r)
    tomorrow = (cn_today() + timedelta(days=1)).isoformat()
    body = {"status": "准备材料", "ready": ["本人身份证原件"], "remind_on": tomorrow, "note": "下周去社区"}
    a = c.put("/api/policy/applications/R0001", json=body, headers=h)
    assert a.status_code == 200, a.text
    assert a.json()["ready"] == ["本人身份证原件"] and a.json()["remind_on"] == tomorrow
    assert c.put("/api/policy/applications/R0001", json={**body, "status": "已批"}, headers=h).status_code == 400
    assert c.put("/api/policy/applications/R0001", json={**body, "ready": ["不存在"]}, headers=h).status_code == 400
    past = {**body, "remind_on": "2020-01-01"}
    assert c.put("/api/policy/applications/R0001", json=past, headers=h).status_code == 400
    listed = c.get("/api/policy/applications", headers=h).json()["items"]
    assert [x["code"] for x in listed] == ["R0001"]
    assert c.get("/api/policy/p/R0001", headers=h).json()["application"]["status"] == "准备材料"

    # 明天北京时间 9 点跑提醒：发一条站内信，同一天再跑不重复
    run_at = datetime.combine(cn_today() + timedelta(days=1), datetime.min.time()) + timedelta(hours=1)
    jobs.run("policy.remind", run_at)
    jobs.run("policy.remind", run_at)
    with SessionLocal() as db:
        sent = notify.sent_to(db, "policy", resident_id=r.id)
        assert len(sent) == 1 and "高龄津贴" in sent[0].title and sent[0].channel == "app"
    # 改了日期重新算；已通过的不再提醒
    later = (cn_today() + timedelta(days=3)).isoformat()
    assert (
        c.put("/api/policy/applications/R0001", json={**body, "remind_on": later}, headers=h).json()["reminded"]
        is False
    )
    c.put("/api/policy/applications/R0001", json={**body, "status": "已通过", "remind_on": later}, headers=h)
    jobs.run("policy.remind", run_at + timedelta(days=3))
    with SessionLocal() as db:
        assert len(notify.sent_to(db, "policy", resident_id=r.id)) == 1
    assert c.delete("/api/policy/applications/R0001", headers=h).status_code == 200
    assert c.delete("/api/policy/applications/R0001", headers=h).status_code == 404


# ---------- B5-43 到期下架 ----------


def test_expired_policy_goes_offline_but_application_stays(c):
    r = fresh_resident()
    h = auth(r)
    p = make_policy(effective_to=(cn_today() + timedelta(days=1)))
    assert c.put(f"/api/policy/applications/{p.code}", json={"status": "已提交"}, headers=h).status_code == 200
    jobs.run("policy.expire", utcnow())
    with SessionLocal() as db:
        assert db.get(Policy, p.id).status == "上架"  # 还没过期
    later = utcnow() + timedelta(days=3)
    jobs.run("policy.expire", later)
    with SessionLocal() as db:
        row = db.get(Policy, p.id)
        assert row.status == "下架" and "自动下架" in row.review
    apps = c.get("/api/policy/applications", headers=h).json()["items"]
    assert apps[0]["policy_status"] == "下架"  # 申请保留，显示已下架
    assert c.get(f"/api/policy/p/{p.code}", headers=h).status_code == 200
    other = fresh_resident()
    assert c.get(f"/api/policy/p/{p.code}", headers=auth(other)).status_code == 404
    new = c.put(f"/api/policy/applications/{p.code}", json={"status": "准备材料"}, headers=auth(other))
    assert new.status_code == 404


# ---------- B4-40 上架推送 ----------


def test_publish_pushes_to_matching_authorized_residents_once(c, mgr):
    fit, maybe, wrong, silent = (fresh_resident() for _ in range(4))
    c.put("/api/policy/profile", json={"values": {"年龄": "1940-01", "户籍": "汉阳区"}}, headers=auth(fit))
    c.put("/api/policy/profile", json={"values": {"年龄": "1940-01"}}, headers=auth(maybe))
    c.put("/api/policy/profile", json={"values": {"年龄": "1990-01", "户籍": "汉阳区"}}, headers=auth(wrong))
    p = make_policy(status="待核对", conditions=[("", "年龄", "≥", "80"), ("", "户籍", "=", "汉阳区")])
    r = c.post(f"/api/policies/{p.id}/status", json={"status": "上架"}, headers=mgr)
    assert r.status_code == 200, r.text
    assert r.json()["pushed"] >= 2
    hall = c.get("/api/policy/all", headers=auth(silent)).json()["items"]
    assert hall[0]["code"] == p.code
    with SessionLocal() as db:
        got = {x.resident_id: x.result for x in db.scalars(select(PolicyPush).where(PolicyPush.policy_id == p.id))}
        assert got[fit.id] == "符合" and got[maybe.id] == "可能符合"
        assert wrong.id not in got and silent.id not in got  # 不符合的、没授权的不推
        msg = db.scalars(
            select(NotifyMessage).where(NotifyMessage.target_id == fit.id, NotifyMessage.biz == "policy")
        ).all()
        assert any(p.name in m.title and m.link == f"/s/policy/p/{p.code}" for m in msg)
    # 下架再上架不重推
    c.post(f"/api/policies/{p.id}/status", json={"status": "下架"}, headers=mgr)
    c.post(f"/api/policies/{p.id}/status", json={"status": "待核对"}, headers=mgr)
    again = c.post(f"/api/policies/{p.id}/status", json={"status": "上架"}, headers=mgr).json()
    assert again["pushed"] == 0


def test_no_push_without_conditions():
    with SessionLocal() as db:
        p = db.get(Policy, make_policy().id)
        assert svc.push_policy(db, p) == 0


# ---------- B3-48 原文链接巡检 ----------


def fake_site(request: httpx.Request) -> httpx.Response:
    if "gone" in request.url.path:
        return httpx.Response(404)
    if "blocked" in request.url.path:
        return httpx.Response(412)
    if "down" in request.url.path:
        raise httpx.ConnectError("refused", request=request)
    return httpx.Response(200, text="ok")


def test_link_check_reports_broken_links(c, mgr, monkeypatch):
    monkeypatch.setattr(svc, "LINK_TRANSPORT", httpx.MockTransport(fake_site))
    gone = make_policy(url="https://mzj.wuhan.gov.cn/gone.html")
    down = make_policy(url="https://mzj.wuhan.gov.cn/down.html")
    blocked = make_policy(url="https://rsj.wuhan.gov.cn/blocked.html")
    hubei = make_policy(url="https://www.hubei.gov.cn/zfwj/x.shtml")
    fine = make_policy()
    now = utcnow()
    run = jobs.run("policy.links", now)
    assert run.ok, run.result
    report = c.get("/api/policies/links/report", headers=mgr).json()
    by_code = {i["code"]: i for i in report["items"]}
    assert by_code[gone.code]["result"] == "链接失效" and by_code[gone.code]["http_status"] == 404
    assert by_code[down.code]["result"] == "链接失效" and "连不上" in by_code[down.code]["detail"]
    assert by_code[blocked.code]["result"] == "无法自动检查"
    assert by_code[hubei.code]["result"] == "无法自动检查"
    assert by_code[fine.code]["result"] == "正常"
    assert report["items"][0]["result"] == "链接失效"  # 失效的排前面
    with SessionLocal() as db:
        staff_msgs = db.scalars(
            select(NotifyMessage).where(NotifyMessage.target == "staff", NotifyMessage.biz == "policy")
        )
        assert any(gone.code in m.body for m in staff_msgs)
        assert db.get(Policy, gone.id).status == "上架"  # 不自动下架
    # 7 天内不重查；7 天后再查一次仍失效，标「请人工确认」
    jobs.run("policy.links", now + timedelta(days=1))
    assert c.get("/api/policies/links/report", headers=mgr).json()["counts"]["链接失效"] >= 2
    jobs.run("policy.links", now + timedelta(days=8))
    again = {i["code"]: i for i in c.get("/api/policies/links/report", headers=mgr).json()["items"]}
    assert again[gone.code]["fail_streak"] == 2 and again[gone.code]["confirm"] is True
    assert again[fine.code]["fail_streak"] == 0
    detail = c.get(f"/api/policy/p/{gone.code}", headers=auth(fresh_resident())).json()
    assert detail["link"]["result"] == "链接失效"


def test_link_report_needs_manager(c):
    assert c.get("/api/policies/links/report").status_code == 401
