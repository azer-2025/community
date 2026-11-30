"""多模态模型（A1-43～A1-47）：看图、文生图走 OpenAI 兼容中转，图生图/重绘/视频/语音识别仍是百炼。
接口都用 httpx.MockTransport 模拟，不连外网、不花钱。"""

import json

import httpx
import pytest
from sqlalchemy import select

from app.ai import asr, client, image, relay, vision
from app.ai.pricing import token_cost
from app.db import SessionLocal
from app.models.ai import AiCall

PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000")  # 只用来编码，内容无所谓


@pytest.fixture
def db():
    with SessionLocal() as session:
        session.query(AiCall).delete()
        session.commit()
        yield session


@pytest.fixture(autouse=True)
def fake_env(monkeypatch):
    # 图画、生图：走中转
    monkeypatch.setattr(relay, "AI_API_KEY", "test-key")
    monkeypatch.setattr(relay, "AI_BASE_URL", "https://relay.test/v1")
    monkeypatch.setattr(relay, "sleep", lambda seconds: None)
    monkeypatch.setattr(vision, "AI_VISION_MODEL", "test-vl")
    monkeypatch.setattr(vision, "AI_OCR_MODEL", "test-vl-ocr")
    monkeypatch.setattr(image, "AI_IMAGE_MODEL", "test-image")
    # 图生图、重绘、视频、语音识别：还是百炼
    monkeypatch.setattr(client, "DASHSCOPE_API_KEY", "test-key")
    monkeypatch.setattr(client, "DASHSCOPE_BASE_URL", "https://dashscope.test")
    monkeypatch.setattr(client, "sleep", lambda seconds: None)


@pytest.fixture
def photo(tmp_path):
    path = tmp_path / "药盒.png"
    path.write_bytes(PNG)
    return path


class Fake:
    """按路径返回预设响应；responses 里是列表的，按调用次数依次返回。记下每个请求。"""

    def __init__(self, routes):
        self.routes = routes
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        key = f"{request.method} {request.url.host}{request.url.path}"
        handler = self.routes[key]
        if isinstance(handler, list):
            handler = handler.pop(0)
        if isinstance(handler, Exception):
            raise handler
        return handler if isinstance(handler, httpx.Response) else httpx.Response(200, json=handler)

    def http(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self))


CHAT = "POST relay.test/v1/chat/completions"  # 看图（config.AI_PROTOCOL 测试里固定 chat）
IMAGES = "POST relay.test/v1/images/generations"  # 文生图
TASK = "GET dashscope.test/api/v1/tasks/t-1"


def chat_reply(text="阿莫西林胶囊，一日三次", prompt_tokens=1200, completion_tokens=80):
    return {
        "choices": [{"message": {"content": text}}],
        "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens},
    }


def calls(db):
    return db.scalars(select(AiCall).order_by(AiCall.id)).all()


def test_vision_sends_image_and_records_usage(db, photo):
    fake = Fake({CHAT: chat_reply()})
    result = vision.describe(fake.http(), db, photo, "这是什么药？")
    assert result.text == "阿莫西林胶囊，一日三次"
    body = json.loads(fake.requests[0].content)
    assert body["model"] == "test-vl"
    assert body["messages"][0]["content"][0]["image_url"]["url"].startswith("data:image/png;base64,")
    assert fake.requests[0].headers["Authorization"] == "Bearer test-key"
    [call] = calls(db)
    assert (call.capability, call.ok, call.model, call.input_tokens, call.output_tokens) == (
        "vision",
        True,
        "test-vl",
        1200,
        80,
    )
    assert call.cost_yuan == 0  # 中转的模型单价在服务商那边结算，中台不估算


def test_ocr_uses_ocr_model(db, photo):
    fake = Fake({CHAT: chat_reply("阿莫西林胶囊\n0.25g×24粒")})
    assert vision.ocr(fake.http(), db, photo).text.startswith("阿莫西林")
    assert json.loads(fake.requests[0].content)["model"] == "test-vl-ocr"


def test_token_price_tiers():
    assert token_cost("qwen3-vl-plus", 32_000, 0) == pytest.approx(0.032)
    assert token_cost("qwen3-vl-plus", 40_000, 1_000) == pytest.approx(40_000 * 1.5 / 1e6 + 1_000 * 15 / 1e6)


def test_retries_rate_limit_then_succeeds(db, photo):
    fake = Fake({CHAT: [httpx.Response(429, json={"code": "Throttling"}), httpx.ConnectError("down"), chat_reply()]})
    vision.describe(fake.http(), db, photo, "看看")
    assert len(fake.requests) == 3
    assert calls(db)[0].ok


def test_no_retry_when_request_may_have_been_processed(db, photo):
    # 读超时：不知道对方处理没有，重试可能重复扣费 → 直接报错，记一条失败
    fake = Fake({CHAT: [httpx.ReadTimeout("slow"), chat_reply()]})
    with pytest.raises(httpx.ReadTimeout):
        vision.describe(fake.http(), db, photo, "看看")
    assert len(fake.requests) == 1
    [call] = calls(db)
    assert not call.ok and call.error.startswith("ReadTimeout")


def test_client_error_is_not_retried(db, photo):
    fake = Fake({CHAT: [httpx.Response(400, json={"error": {"message": "图片太大"}})]})
    with pytest.raises(relay.RelayError, match="图片太大"):
        vision.describe(fake.http(), db, photo, "看看")
    assert len(fake.requests) == 1


def test_gives_up_after_three_attempts(db, photo):
    fake = Fake({CHAT: [httpx.Response(503, json={})] * 3})
    with pytest.raises(relay.RelayError, match="503"):
        vision.describe(fake.http(), db, photo, "看看")
    assert len(fake.requests) == 3


def test_missing_key(monkeypatch, db, photo):
    monkeypatch.setattr(relay, "AI_API_KEY", "")
    with pytest.raises(RuntimeError, match="AI_API_KEY"):
        vision.describe(Fake({}).http(), db, photo, "看看")


def submitted():
    return {"output": {"task_id": "t-1", "task_status": "PENDING"}}


def test_text_to_image_uses_images_api(db):
    fake = Fake({IMAGES: {"data": [{"url": "https://oss.test/a.png"}]}})
    result = image.text_to_image(fake.http(), db, "社区花园", n=1)
    assert result.urls == ["https://oss.test/a.png"]
    body = json.loads(fake.requests[0].content)
    assert body == {"model": "test-image", "prompt": "社区花园", "n": 1, "size": "1024x1024"}
    assert fake.requests[0].headers["Authorization"] == "Bearer test-key"
    [call] = calls(db)
    assert (call.capability, call.images, call.cost_yuan) == ("text_to_image", 1, 0)


def test_text_to_image_accepts_b64(db):
    fake = Fake({IMAGES: {"data": [{"b64_json": "aGVsbG8="}]}})
    [url] = image.text_to_image(fake.http(), db, "社区花园").urls
    assert url.startswith("data:image/png;base64,")
    assert client.download(fake.http(), url) == b"hello"


def test_failed_task_is_error(db, photo):
    failed = {"output": {"task_status": "FAILED", "code": "DataInspectionFailed", "message": "内容不合规"}}
    fake = Fake({"POST dashscope.test/api/v1/services/aigc/image2image/image-synthesis": submitted(), TASK: [failed]})
    with pytest.raises(client.AiError, match="DataInspectionFailed"):
        image.edit_image(fake.http(), db, photo, "换成春天")
    assert not calls(db)[0].ok


def test_task_timeout(monkeypatch, db, photo):
    monkeypatch.setattr(image, "IMAGE_TIMEOUT", 9.0)  # 每 3 秒查一次，查 3 次
    fake = Fake(
        {
            "POST dashscope.test/api/v1/services/aigc/image2image/image-synthesis": submitted(),
            TASK: [{"output": {"task_status": "RUNNING"}}] * 3,
        }
    )
    with pytest.raises(client.AiError, match="超过 9 秒"):
        image.edit_image(fake.http(), db, photo, "换成春天")
    assert len(fake.requests) == 4


def test_image_to_video_cost_by_resolution(db, photo):
    done = {
        "output": {"task_status": "SUCCEEDED", "video_url": "https://oss.test/v.mp4"},
        "usage": {"duration": 5, "SR": 480, "video_count": 1},
    }
    fake = Fake(
        {"POST dashscope.test/api/v1/services/aigc/video-generation/video-synthesis": submitted(), TASK: [done]}
    )
    result = image.image_to_video(fake.http(), db, photo, "树叶摆动")
    assert (result.url, result.seconds, result.cost_yuan) == ("https://oss.test/v.mp4", 5.0, pytest.approx(0.5))
    with pytest.raises(ValueError):
        image.image_to_video(fake.http(), db, photo, "树叶摆动", resolution="1080P")


def test_asr_uploads_then_transcribes(db, tmp_path):
    audio = tmp_path / "会议.wav"
    audio.write_bytes(b"RIFF....WAVE")
    policy = {
        "data": {
            "upload_host": "https://upload.test",
            "upload_dir": "dashscope-instant/abc/2026-11-04/x",
            "policy": "p",
            "signature": "s",
            "oss_access_key_id": "id",
            "x_oss_object_acl": "private",
            "x_oss_forbid_overwrite": "true",
        }
    }
    done = {
        "output": {
            "task_status": "SUCCEEDED",
            "results": [{"subtask_status": "SUCCEEDED", "transcription_url": "https://result.test/r.json"}],
        },
        "usage": {"duration": 600},
    }
    transcript = {
        "transcripts": [
            {
                "text": "大家好。今天说电梯维修。",
                "sentences": [
                    {"begin_time": 0, "end_time": 900, "text": "大家好。", "speaker_id": 0},
                    {"begin_time": 900, "end_time": 2500, "text": "今天说电梯维修。", "speaker_id": 1},
                ],
            }
        ]
    }
    fake = Fake(
        {
            "GET dashscope.test/api/v1/uploads": policy,
            "POST upload.test/": httpx.Response(200),
            "POST dashscope.test/api/v1/services/audio/asr/transcription": submitted(),
            TASK: [done],
            "GET result.test/r.json": transcript,
        }
    )
    result = asr.transcribe(fake.http(), db, audio, speakers=2)
    assert result.text == "大家好。今天说电梯维修。"
    assert [s["speaker_id"] for s in result.sentences] == [0, 1]
    by_host = {r.url.host + r.url.path: r for r in fake.requests}
    assert by_host["dashscope.test/api/v1/uploads"].url.params["model"] == "paraformer-v2"
    assert b"dashscope-instant/abc/2026-11-04/x/" in by_host["upload.test/"].content
    submit = by_host["dashscope.test/api/v1/services/audio/asr/transcription"]
    assert submit.headers["X-DashScope-OssResourceResolve"] == "enable"
    body = json.loads(submit.content)
    assert body["input"]["file_urls"] == ["oss://dashscope-instant/abc/2026-11-04/x/会议.wav"]
    assert body["parameters"]["diarization_enabled"] is True
    # 上传和下载结果用的是签好名的地址，不能带百炼密钥
    assert "Authorization" not in by_host["upload.test/"].headers
    assert "Authorization" not in by_host["result.test/r.json"].headers
    [call] = calls(db)
    assert (call.capability, call.seconds, call.cost_yuan) == ("asr", 600.0, pytest.approx(0.048))


def test_rejects_wrong_file_types(db, tmp_path):
    with pytest.raises(ValueError, match="不是图片"):
        vision.describe(Fake({}).http(), db, tmp_path / "会议.wav", "看看")
    with pytest.raises(ValueError, match="不支持的音频格式"):
        asr.transcribe(Fake({}).http(), db, tmp_path / "药盒.png")


def test_edit_strength_only_for_description_and_style(db, photo):
    done = {
        "output": {"task_status": "SUCCEEDED", "results": [{"url": "https://oss.test/e.png"}]},
        "usage": {"image_count": 1},
    }
    edit = "POST dashscope.test/api/v1/services/aigc/image2image/image-synthesis"
    fake = Fake({edit: [submitted(), submitted()], TASK: [done, dict(done)]})
    image.edit_image(fake.http(), db, photo, "换成春天", strength=0.9)
    image.edit_image(fake.http(), db, photo, "", function="super_resolution")
    bodies = [json.loads(r.content) for r in fake.requests if r.method == "POST"]
    assert bodies[0]["parameters"] == {"n": 1, "strength": 0.9}
    assert bodies[1]["parameters"] == {"n": 1}  # 高清放大不收 strength
    with pytest.raises(ValueError):
        image.edit_image(fake.http(), db, photo, "换成春天", strength=1.5)


def test_style_repaint_sends_style_index_and_records_usage(db, photo):
    done = {
        "output": {"task_status": "SUCCEEDED", "results": [{"url": "https://oss.test/r.png"}]},
        "usage": {"image_count": 1},
    }
    repaint = "POST dashscope.test/api/v1/services/aigc/image-generation/generation"
    fake = Fake({repaint: submitted(), TASK: [done]})
    result = image.style_repaint(fake.http(), db, photo, 35, caller="drawing")
    assert result.urls == ["https://oss.test/r.png"]
    body = json.loads(fake.requests[0].content)
    assert body["model"] == "wanx-style-repaint-v1"
    assert body["input"]["style_index"] == 35
    assert body["input"]["image_url"].startswith("data:image/png;base64,")
    [call] = calls(db)
    assert (call.capability, call.caller, call.images, call.cost_yuan) == (
        "style_repaint",
        "drawing",
        1,
        pytest.approx(0.12),
    )
    with pytest.raises(ValueError, match="style_index"):
        image.style_repaint(fake.http(), db, photo, -1)  # 参考图风格要另传风格图，没开放
