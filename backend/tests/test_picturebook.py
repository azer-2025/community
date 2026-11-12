"""绘本伴读（D-135）：生成一本（后台写故事 → 每页画插图加「AI 生成」标识存进存储）、读后答题、补画、删书、
内容安全（主角命中词表、故事命中词表整本不出）、书架、家长查看、别人的看不到。"""

import io

import pytest
from kids_kit import FakeModel, auth, c, daytime, files, keys, kid, lock_up, make_people  # noqa: F401
from PIL import Image

from app.ai import label
from app.routers import picturebook as router
from app.rules import children as child_rules
from app.rules import kids_learning as rules
from app.services import picturebook


def story(pages: int = 6) -> dict:
    return {
        "title": "勇敢的小恐龙",
        "hero_look": "绿色的小恐龙，戴黄色帽子",
        "pages": [{"text": f"第{i}页：小恐龙往前走。", "scene": f"小恐龙在第{i}个地方"} for i in range(1, pages + 1)],
        "questions": [
            {"q": f"问题{i}", "options": ["甲", "乙", "丙"], "answer": i % 3, "why": "因为"} for i in range(3)
        ],
    }


@pytest.fixture(scope="module")
def people():
    return make_people("绘本")


@pytest.fixture
def model(monkeypatch, keys):  # noqa: F811
    state = {"story": story()}
    fake = FakeModel({"儿童绘本作家": lambda m: state["story"]})
    fake.state = state
    monkeypatch.setattr(router, "_complete", fake)
    return fake


@pytest.fixture
def painter(monkeypatch):
    prompts: list[str] = []

    def draw(http, db, prompt, caller):
        prompts.append(prompt)
        if "第3个地方" in prompt and painter_fail["on"]:
            raise picturebook.client.AiError("生图失败")
        out = io.BytesIO()
        Image.new("RGB", (1024, 1024), (120, 180, 220)).save(out, "PNG")
        return out.getvalue()

    painter_fail = {"on": False}
    monkeypatch.setattr(picturebook, "draw_page", draw)
    return prompts, painter_fail


def test_make_read_and_answer(c, people, model, painter, files):  # noqa: F811
    prompts, _ = painter
    child_id, kid_h = kid(c, people["parent"])
    home = c.get("/api/picturebook/kids/home", headers=kid_h).json()
    assert home["age"] == 9 and "勇气" in home["themes"]
    r = c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "小恐龙", "age": 8}, headers=kid_h)
    assert r.status_code == 200, r.text
    bid = r.json()["id"]
    book = c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).json()
    assert book["status"] == "done" and book["title"] == "勇敢的小恐龙"
    assert len(book["pages"]) == 6 and all(p["image"] for p in book["pages"]) and book["drawn"] == 6
    assert "answer" not in book["questions"][0]  # 答完才给答案
    assert all("绿色的小恐龙" in p and "水彩" in p for p in prompts)
    # 插图带看得见的标识（画了）和隐式标识
    data = next(iter(files.values()))
    assert label.read_aigc(data)["Label"] == "1"
    assert "8 岁" in model.calls[-1][0]["content"] or "8 岁的" in model.calls[-1][0]["content"]

    r = c.post(f"/api/picturebook/kids/books/{bid}/answers", json={"answers": [0, 1, 0]}, headers=kid_h)
    assert r.status_code == 200 and r.json()["right"] == 2 and r.json()["questions"][0]["answer"] == 0
    assert c.post(f"/api/picturebook/kids/books/{bid}/answers", json={"answers": [0]}, headers=kid_h).status_code == 400

    shelf = c.get(f"/api/picturebook/children/{child_id}/books", headers=auth(people["parent"])).json()
    assert [b["id"] for b in shelf["books"]] == [bid] and shelf["books"][0]["read"]
    assert c.get(f"/api/picturebook/children/{child_id}/books/{bid}", headers=auth(people["other"])).status_code == 404
    _, other_h = kid(c, people["other"])
    assert c.get(f"/api/picturebook/kids/books/{bid}", headers=other_h).status_code == 404

    assert c.delete(f"/api/picturebook/kids/books/{bid}", headers=kid_h).status_code == 200
    assert files == {}
    assert c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).status_code == 404


def test_failed_page_can_be_redrawn(c, people, model, painter, files):  # noqa: F811
    _, fail = painter
    fail["on"] = True
    _, kid_h = kid(c, people["parent"])
    bid = c.post("/api/picturebook/kids/books", json={"theme": "友谊", "hero": "小兔", "age": 6}, headers=kid_h).json()[
        "id"
    ]
    book = c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).json()
    assert book["status"] == "done" and [p["status"] for p in book["pages"]].count("failed") == 1
    fail["on"] = False
    r = c.post(f"/api/picturebook/kids/books/{bid}/redraw", headers=kid_h)
    assert r.status_code == 200
    book = c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).json()
    assert book["drawn"] == 6
    assert c.post(f"/api/picturebook/kids/books/{bid}/redraw", headers=kid_h).status_code == 400


def test_content_safety_and_checks(c, people, model, painter, monkeypatch):  # noqa: F811
    _, kid_h = kid(c, people["parent"])
    r = c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "赌场老板", "age": 8}, headers=kid_h)
    assert r.status_code == 400 and r.json()["message"] == child_rules.BLOCK_REPLY
    assert (
        c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "", "age": 8}, headers=kid_h).status_code
        == 400
    )
    assert (
        c.post(
            "/api/picturebook/kids/books", json={"theme": "勇气", "hero": "猫", "age": 20}, headers=kid_h
        ).status_code
        == 400
    )

    bad = story()
    bad["pages"][2]["text"] = "他们去了赌场"
    model.state["story"] = bad
    bid = c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "小猫", "age": 8}, headers=kid_h).json()[
        "id"
    ]
    book = c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).json()
    assert book["status"] == "blocked" and book["error"] == rules.BOOK_BLOCKED_TEXT and book["pages"] == []

    model.state["story"] = story(pages=3)  # 页数不够算失败
    bid = c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "小狗", "age": 8}, headers=kid_h).json()[
        "id"
    ]
    assert c.get(f"/api/picturebook/kids/books/{bid}", headers=kid_h).json()["status"] == "failed"

    assert c.get("/api/picturebook/kids/home", headers=auth(people["parent"])).status_code == 401
    lock_up(monkeypatch)
    r = c.post("/api/picturebook/kids/books", json={"theme": "勇气", "hero": "小鸟", "age": 8}, headers=kid_h)
    assert r.status_code == 423
