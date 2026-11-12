"""hys-ticket 建单契约测试（A2-25）：正常建单、未绑定、非法参数、幂等。

前三类直接调服务（像网关一样带身份，`hys.testing.call`）；幂等是网关做的（A2-21），所以真起网关和服务，经网关调两次。
"""

import re
import uuid
from collections.abc import Iterator

import pytest
from sqlalchemy import func, select

from gateway import server as gateway
from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call, connect, serve
from hys_ticket.server import server

pytestmark = pytest.mark.anyio

ARGS = {
    "category": "管道漏水",
    "urgency": "urgent",
    "title": "厨房水管漏水",
    "description": "水槽下面的软管一直滴水，下午在家",
    "idempotency_key": "repair-1",
}


def first_resident(backend, activated: bool):
    from app.models.houses import Resident

    return backend.db.scalars(select(Resident).where(Resident.activated.is_(activated)).order_by(Resident.id)).first()


def other_resident(backend, me):
    """另一户已绑定的居民。"""
    from app.models.houses import Resident

    return backend.db.scalars(
        select(Resident).where(Resident.activated.is_(True), Resident.house_id != me.house_id).order_by(Resident.id)
    ).first()


def uploaded_photo(backend, r) -> int:
    """居民传好、确认过的一张报修照片（存储里的文件这里用不到，只建记录），返回 file_id。"""
    from app.models.storage import UPLOAD_DONE, StoredFile
    from app.models.tickets import TicketPhoto

    owner = f"resident:{r.id}"
    files = [
        StoredFile(
            service="tickets",
            key=f"t/{uuid.uuid4().hex}",
            filename="a.jpg",
            content_type="image/jpeg",
            size=1,
            uploader=owner,
            status=UPLOAD_DONE,
        )
        for n in range(3)
    ]
    backend.db.add_all(files)
    backend.db.flush()
    photo = TicketPhoto(
        file_id=files[0].id, large_id=files[1].id, thumb_id=files[2].id, width=4, height=3, uploader=owner
    )
    backend.db.add(photo)
    backend.db.commit()
    return photo.file_id


def identity(r) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-ticket", user_id=r.id, household_id=r.house_id)


def tickets(backend) -> int:
    from app.models.tickets import Ticket

    backend.db.expire_all()
    return backend.db.scalar(select(func.count()).select_from(Ticket))


def ticket(backend, no: str):
    from app.models.tickets import Ticket

    backend.db.expire_all()
    return backend.db.scalar(select(Ticket).where(Ticket.no == no))


# ---- 1. 正常建单（A2-23）----


async def test_creates_ticket_for_current_house(backend):
    r = first_resident(backend, True)
    photo = uploaded_photo(backend, r)
    data = assert_ok(await call(server, "create_ticket", {**ARGS, "photos": [photo]}, identity=identity(r)))
    assert set(data) == {"ticket_no", "title", "category", "urgency", "due_at"}
    assert re.fullmatch(r"T\d{9}", data["ticket_no"])
    row = ticket(backend, data["ticket_no"])
    # 房屋、居民取自网关注入的身份；来源记「ai」，照片记在建单这条处理记录上
    assert (row.house_id, row.resident_id, row.source, row.category, row.urgency) == (
        r.house_id,
        r.id,
        "ai",
        "管道漏水",
        "urgent",
    )
    assert [p.file_id for p in row.events[0].photos] == [photo]


async def test_photo_must_be_own_and_unused(backend):
    r = first_resident(backend, True)
    photo = uploaded_photo(backend, r)
    stranger = assert_error(
        await call(server, "create_ticket", {**ARGS, "photos": [photo]}, identity=identity(other_resident(backend, r))),
        "invalid_argument",
    )
    assert "第 1 张照片" in stranger["message"]
    assert_ok(await call(server, "create_ticket", {**ARGS, "photos": [photo]}, identity=identity(r)))
    again = {**ARGS, "photos": [photo], "idempotency_key": "another"}
    assert (
        "已经用在别的报修里"
        in assert_error(await call(server, "create_ticket", again, identity=identity(r)), "invalid_argument")["message"]
    )


async def test_photos_optional(backend):
    data = assert_ok(await call(server, "create_ticket", ARGS, identity=identity(first_resident(backend, True))))
    assert ticket(backend, data["ticket_no"]).events[0].photos == []


# ---- 2. 未绑定 ----


async def test_unbound_resident_cannot_create(backend):
    before = tickets(backend)
    err = assert_error(
        await call(server, "create_ticket", ARGS, identity=identity(first_resident(backend, False))), "not_bound"
    )
    assert "绑定" in err["message"]
    assert tickets(backend) == before


async def test_no_resident_in_identity(backend):
    """不是居民对话（网关没收到居民会话令牌）：不调中台，直接说要先绑定。"""
    who = Identity(agent="contract-test", trace_id="t")
    assert_error(await call(server, "create_ticket", ARGS, identity=who), "not_bound")


async def test_without_gateway_is_error(backend):
    result = await call(server, "create_ticket", ARGS, identity=None)
    assert result.is_error
    assert "只能经网关调用" in result.content[0].text


# ---- 3. 非法参数（A2-24）----


@pytest.mark.parametrize(
    ("changes", "says"),
    [
        ({"category": "下水道"}, "报修分类只能是"),
        ({"urgency": "high"}, "紧急度只能是"),
        ({"title": "漏"}, "标题"),
    ],
)
async def test_invalid_arguments(backend, changes, says):
    before = tickets(backend)
    who = identity(first_resident(backend, True))
    err = assert_error(await call(server, "create_ticket", {**ARGS, **changes}, identity=who), "invalid_argument")
    assert says in err["message"]
    assert tickets(backend) == before


def test_descriptions_match_rules():
    """参数说明里给模型列的分类、紧急度要和规则一致（规则改了这里会失败，提醒同步改说明）。"""
    from app.rules.tickets import CATEGORIES, URGENCY

    params = server._tool_manager.get_tool("create_ticket").parameters["properties"]
    listed = params["category"]["description"].split("：", 1)[1].split("、")
    assert listed == list(CATEGORIES)
    for key, label in URGENCY.items():
        assert f"{key}（{label}）" in params["urgency"]["description"]


# ---- 4. 幂等：经网关（A2-21）----


@pytest.fixture
def gateway_url(backend) -> Iterator[str]:
    """真起工单服务和网关；注册表里的 hys-ticket 指向这个服务、只登记 create_ticket。"""
    from app.models.audit import McpService

    base, ticket_srv, ticket_thread = serve(server.streamable_http_app())
    row = backend.db.scalar(select(McpService).where(McpService.name == "hys-ticket"))
    row.url, row.enabled = f"{base}/mcp", True
    row.tool_specs = [{"name": "create_ticket", "title": "建报修单", "description": "", "risk": "write", "params": []}]
    backend.db.commit()
    gw, gw_srv, gw_thread = serve(gateway.create_app())
    yield f"{gw}/mcp"
    for srv, thread in [(gw_srv, gw_thread), (ticket_srv, ticket_thread)]:
        srv.should_exit = True
        thread.join(10)


async def test_same_key_creates_one_ticket(backend, gateway_url):
    from app.security import create_resident_token
    from app.services.audit import issue_client

    r = first_resident(backend, True)
    token = issue_client(backend.db, "报修幂等测试", ["hys-ticket"])
    before = tickets(backend)
    async with connect(gateway_url, token, create_resident_token(r.id, r.house_id)) as client:
        first = assert_ok(await client.call_tool("create_ticket", ARGS))
        again = assert_ok(await client.call_tool("create_ticket", ARGS))
        assert again == first  # 网络重试用同一个键：返回同一张单
        assert tickets(backend) == before + 1
        other = assert_ok(await client.call_tool("create_ticket", {**ARGS, "idempotency_key": "repair-2"}))
    assert other["ticket_no"] != first["ticket_no"]  # 换了键是另一次报修
    assert tickets(backend) == before + 2
    assert ticket(backend, first["ticket_no"]).resident_id == r.id


# ---- 评测脚本的模拟建单要和真工具一模一样（模型看到的参数说明相同，评测才算数）----


async def test_eval_tool_same_as_real(backend):
    from mcp import Client

    from app.agent import evalrun

    async def schema(srv):
        async with Client(srv) as client:
            tool = next(t for t in (await client.list_tools()).tools if t.name == "create_ticket")
        return tool.description, tool.input_schema

    fake = evalrun.eval_server({}, lambda case, query: [], [], [])
    assert await schema(fake) == await schema(server)
