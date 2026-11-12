"""hys-health 契约测试（A3-49）：查科室、查排班各一组成功和业务失败；排班里的余号和中台预约算法一致。"""

from datetime import timedelta

import pytest

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_health.server import server

pytestmark = pytest.mark.anyio
WHO = Identity(agent="contract-test", trace_id="trace-health")


async def test_list_depts(backend):
    from app.rules.health import CENTER, DEPTS

    data = assert_ok(await call(server, "list_depts", {}, identity=WHO))
    assert data["center"] == CENTER
    assert [d["dept"] for d in data["depts"]] == list(DEPTS)
    doctors = {doc["name"]: (row["dept"], doc["family"]) for row in data["depts"] for doc in row["doctors"]}
    assert doctors["刘敏"] == ("全科", True) and doctors["赵磊"] == ("口腔科", False)
    assert set(data["depts"][0]["doctors"][0]) == {"id", "name", "dept", "title", "good_at", "family"}


async def test_schedule_all_and_filters(backend):
    from app.rules.health import BOOK_DAYS, HALF_DAYS
    from app.services import health as service
    from app.timeutil import cn_date, utcnow

    data = assert_ok(await call(server, "doctor_schedule", {}, identity=WHO))
    assert data["book_days"] == BOOK_DAYS
    today = cn_date(utcnow())
    allowed = {(today + timedelta(days=i)).isoformat() for i in range(BOOK_DAYS)}
    assert data["days"] and {d["day"] for d in data["days"]} <= allowed
    for d in data["days"]:
        for doc in d["doctors"]:
            for h in doc["halves"]:
                assert h["half"] in HALF_DAYS and h["time"] == "-".join(HALF_DAYS[h["half"]]) and h["left"] >= 0

    # 只看口腔科：赵磊工作日上午出诊
    dental = assert_ok(await call(server, "doctor_schedule", {"dept": "口腔科"}, identity=WHO))
    assert {doc["name"] for d in dental["days"] for doc in d["doctors"]} == {"赵磊"}
    assert all(h["half"] == "am" for d in dental["days"] for doc in d["doctors"] for h in doc["halves"])

    # 一位医生、一天：余号和预约页的号源一样算（2 小时以后、没约满的）
    first = data["days"][0]
    doc = first["doctors"][0]
    one = assert_ok(await call(server, "doctor_schedule", {"doctor_id": doc["id"], "day": first["day"]}, identity=WHO))
    assert [d["day"] for d in one["days"]] == [first["day"]]
    want = sum(
        s["left"]
        for s in service.slots(
            backend.db, service.doctor_of(backend.db, doc["id"]), today.fromisoformat(first["day"]), utcnow()
        )
        if s["open"]
    )
    assert sum(h["left"] for h in one["days"][0]["doctors"][0]["halves"]) == want


@pytest.mark.parametrize(
    ("args", "code", "says"),
    [
        ({"dept": "心内科"}, "invalid_argument", "本中心没有心内科"),
        ({"doctor_id": 99999}, "not_found", "没有这位医生"),
        ({"day": "2020-01-01"}, "invalid_argument", "天内的排班"),
    ],
)
async def test_schedule_errors(backend, args, code, says):
    err = assert_error(await call(server, "doctor_schedule", args, identity=WHO), code)
    assert says in err["message"]
