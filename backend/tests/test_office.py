"""AI 办公助手 · 会议录音（A2-60、A2-61）：企业端令牌、上传检查、分片上传与续传、转码、转写结果分段、失败重试。

不连存储的部分每次都跑；分片上传和整条流程要 STORAGE_TEST_ENDPOINT（同 tests/test_storage.py）。
转写不连百炼：换成假的 asr.transcribe，只看中台怎么用它的结果。
"""

import math
import os
import struct
import wave
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.ai import asr
from app.ai.client import AiError
from app.db import SessionLocal
from app.main import app
from app.models.enterprise import Department, Enterprise, Member
from app.models.office import DONE, FAILED, TRANSCODING, TRANSCRIBING, UPLOADING, Meeting, MeetingSentence
from app.models.storage import UPLOAD_DONE, StoredFile
from app.rules import office as rules
from app.rules.enterprise import ADMIN, MEMBER
from app.security import create_enterprise_token, create_resident_token
from app.services import office
from app.storage import client as storage
from app.storage.buckets import BUCKETS

needs_storage = pytest.mark.skipif(
    not os.getenv("STORAGE_TEST_ENDPOINT"), reason="要连 RustFS：CI 的 backend-test 里跑，本地设 STORAGE_TEST_ENDPOINT"
)


def tone_wav(path: Path, seconds: float, rate: int = 44100, channels: int = 2) -> Path:
    """一段 440 Hz 的正弦波录音（双声道 44.1 kHz，像手机录的 WAV）。"""
    frames = int(seconds * rate)
    one = [int(8000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(rate)]
    with wave.open(str(path), "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        second = b"".join(struct.pack("<" + "h" * channels, *([v] * channels)) for v in one)
        whole, rest = divmod(frames, rate)
        w.writeframes(second * whole + second[: rest * 2 * channels])
    return path


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Member]:
    """两家企业：甲有管理员、成员、停用的成员；乙企业已停用。"""
    with SessionLocal() as db:
        a = Enterprise(name="办公测试甲", credit_code="91420105OFFICE0001")
        b = Enterprise(name="办公测试乙", credit_code="91420105OFFICE0002", active=False)
        db.add_all([a, b])
        db.flush()
        dept = Department(enterprise_id=a.id, name="研发部")
        rows = {
            "admin": Member(enterprise_id=a.id, name="甲管理员", phone="19922220001", role=ADMIN, department=dept),
            "member": Member(enterprise_id=a.id, name="甲成员", phone="19922220002", role=MEMBER, department=dept),
            "off": Member(enterprise_id=a.id, name="甲停用", phone="19922220003", active=False),
            "closed": Member(enterprise_id=b.id, name="乙成员", phone="19922220001"),  # 同一个手机号在乙企业
        }
        db.add_all(rows.values())
        db.commit()
        for m in rows.values():
            db.refresh(m)
        db.expunge_all()
        return rows


def auth(m: Member) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_enterprise_token(m.id, m.enterprise_id)}"}


@pytest.fixture
def inline(monkeypatch):
    """后台线程换成当场处理；转写换成假的，记下收到的参数。"""
    calls = []

    def fake_transcribe(http, db, audio, *, speakers=None, diarize=False, caller="cli"):
        calls.append({"audio": audio.name, "speakers": speakers, "diarize": diarize, "caller": caller})
        sentences = [
            {"begin_time": 0, "end_time": 2000, "text": "大家好，", "speaker_id": 0},
            {"begin_time": 2000, "end_time": 5000, "text": "今天说电梯维修。", "speaker_id": 0},
            {"begin_time": 5000, "end_time": 9000, "text": "费用走维修基金。", "speaker_id": 1},
            {"begin_time": 3_725_000, "end_time": 3_730_000, "text": "散会。", "speaker_id": 0},
        ]
        return asr.Transcript("", sentences, 9.0, 0.00072)

    monkeypatch.setattr(office, "enqueue", office.process)
    monkeypatch.setattr(asr, "transcribe", fake_transcribe)
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    return calls


# ---- 企业端身份 ----


def test_needs_enterprise_token(c, people):
    assert c.get("/api/office/config").status_code == 401
    staff = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
    resident = create_resident_token(people["admin"].id, people["admin"].enterprise_id)  # 编号一样的居民令牌
    for token in (staff, resident):
        assert c.get("/api/office/config", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    assert c.get("/api/office/config", headers=auth(people["off"])).status_code == 401  # 成员停用
    assert c.get("/api/office/config", headers=auth(people["closed"])).status_code == 401  # 企业停用
    other = people["closed"].enterprise_id
    wrong = {"Authorization": f"Bearer {create_enterprise_token(people['member'].id, other)}"}
    assert c.get("/api/office/config", headers=wrong).status_code == 401  # 令牌里的企业对不上
    r = c.get("/api/office/config", headers=auth(people["member"]))
    assert r.status_code == 200
    assert r.json()["part_size"] == rules.PART_MB * 1024 * 1024
    assert r.json()["types"] == {".wav": "WAV", ".mp3": "MP3", ".m4a": "M4A", ".mp4": "MP4"}


# ---- 上传前检查（不连存储） ----


def create(c, who: Member, filename="周例会.m4a", size=50_000_000, **extra):
    return c.post("/api/office/meetings", json={"filename": filename, "size": size, **extra}, headers=auth(who))


def test_checks_format_size_and_speakers(c, people):
    who = people["member"]
    for name in ("会议.amr", "会议.ogg", "会议", "会议.m4a.exe"):
        assert create(c, who, name).json()["detail"] == "只能上传WAV、MP3、M4A、MP4格式的录音"
    assert create(c, who, size=rules.FILE_MAX_MB * 1024 * 1024 + 1).json()["detail"] == "文件不能超过 2000 MB"
    assert create(c, who, size=0).json()["detail"] == "文件是空的"
    for n in (1, 11):
        assert create(c, who, speakers=n).json()["detail"] == "说话人数填 2～10，不确定就不填"


def test_content_type_by_extension_not_browser():
    assert office.content_type_of("录音 2026-11-05.M4A") == "audio/mp4"
    assert office.content_type_of("a.wav") == "audio/wav"
    assert office.content_type_of("屏幕录制.mp4") == "video/mp4"


# ---- 转码（ffmpeg，不连存储） ----


def test_transcode_to_mono_16k(tmp_path):
    src = tone_wav(tmp_path / "会议.wav", 3.5)
    out = tmp_path / "out.mp3"
    seconds = office.transcode(src, out)
    assert seconds == pytest.approx(3.5, abs=0.1)
    assert out.stat().st_size < src.stat().st_size / 10  # 32 kbps 单声道比 1411 kbps 的 WAV 小得多


def test_transcode_rejects_broken_file(tmp_path):
    bad = tmp_path / "坏.m4a"
    bad.write_bytes(b"\x00\x00\x00\x20ftypM4A " + os.urandom(2000))
    with pytest.raises(office.TranscodeError, match="转码失败"):
        office.transcode(bad, tmp_path / "out.mp3")


# ---- 转写结果给人看 ----


def test_paragraphs_merge_same_speaker():
    rows = [
        MeetingSentence(seq=0, begin_ms=0, end_ms=2000, speaker=0, text="大家好，"),
        MeetingSentence(seq=1, begin_ms=2000, end_ms=5000, speaker=0, text="今天说电梯。"),
        MeetingSentence(seq=2, begin_ms=5000, end_ms=9000, speaker=1, text="我同意。"),
        MeetingSentence(seq=3, begin_ms=3_725_000, end_ms=3_730_000, speaker=0, text="散会。"),
        MeetingSentence(seq=4, begin_ms=3_730_000, end_ms=3_731_000, speaker=None, text="（掌声）"),
    ]
    out = office.paragraphs(rows)
    assert [(p["speaker"], p["start"], p["text"]) for p in out] == [
        ("说话人 1", "00:00:00", "大家好，今天说电梯。"),
        ("说话人 2", "00:00:05", "我同意。"),
        ("说话人 1", "01:02:05", "散会。"),
        ("", "01:02:10", "（掌声）"),
    ]
    assert out[0]["end_ms"] == 5000


def test_duration_text():
    assert office.duration_text(45.6) == "45 秒"
    assert office.duration_text(725) == "12 分 05 秒"
    assert office.duration_text(3725) == "1 小时 02 分"


# ---- 分片上传与整条流程（连存储） ----


def put_parts(plan: dict, data: bytes, only: list[int] | None = None) -> None:
    size = plan["part_size"]
    for n, url in plan["links"].items():
        n = int(n)
        if only is None or n in only:
            r = httpx.put(url, content=data[(n - 1) * size : n * size], timeout=60)
            assert r.status_code == 200, r.text


@needs_storage
def test_upload_in_parts_resume_then_transcribe(c, people, inline, tmp_path, monkeypatch):
    storage.ensure_buckets(BUCKETS)
    monkeypatch.setattr(office, "PART_BYTES", 5 * 1024 * 1024)  # 存储端允许的最小分片，测试文件小一点
    who = people["member"]
    data = tone_wav(tmp_path / "例会.wav", 70).read_bytes()  # 约 12 MB → 3 片
    r = create(c, who, "例会.wav", len(data), speakers=2)
    assert r.status_code == 200, r.text
    meeting, plan = r.json()["meeting"], r.json()["upload"]
    assert (meeting["title"], meeting["status"], meeting["speakers"]) == ("例会", UPLOADING, 2)
    assert (plan["parts"], plan["done"], sorted(plan["links"], key=int)) == (3, [], ["1", "2", "3"])

    put_parts(plan, data, only=[1, 3])  # 传到一半断了
    early = c.post(f"/api/office/meetings/{meeting['id']}/uploaded", headers=auth(who))
    assert early.json()["detail"] == "还有 1 片没传完，请接着上传"
    again = c.get(f"/api/office/meetings/{meeting['id']}/upload", headers=auth(who)).json()
    assert (again["done"], list(again["links"])) == ([1, 3], ["2"])  # 只给没传的那片
    put_parts(again, data)

    done = c.post(f"/api/office/meetings/{meeting['id']}/uploaded", headers=auth(who))
    assert done.status_code == 200, done.text
    assert inline == [{"audio": "audio.mp3", "speakers": 2, "diarize": True, "caller": "office"}]
    detail = c.get(f"/api/office/meetings/{meeting['id']}", headers=auth(who)).json()
    assert (detail["status"], detail["duration"], detail["speaker_count"]) == (DONE, "1 分 10 秒", 2)
    assert [(p["speaker"], p["start"], p["text"]) for p in detail["paragraphs"]] == [
        ("说话人 1", "00:00:00", "大家好，今天说电梯维修。"),
        ("说话人 2", "00:00:05", "费用走维修基金。"),
        ("说话人 1", "01:02:05", "散会。"),
    ]
    with SessionLocal() as db:
        m = db.get(Meeting, meeting["id"])
        f = db.get(StoredFile, m.file_id)
        assert (f.status, f.multipart_id, f.uploader) == (UPLOAD_DONE, None, f"member:{who.id}")
        assert storage.read(BUCKETS["office"], f.key) == data  # 分片按顺序合并，和原文件一字不差
        audio = storage.inspect(BUCKETS["office"], m.audio_key)
        assert audio.content_type == "audio/mpeg" and audio.size < len(data) / 10
    assert httpx.get(detail["audio"]).status_code == 200  # 边听边看的音频链接

    # 只有上传的人自己能看；重复确认不重复处理
    assert c.get(f"/api/office/meetings/{meeting['id']}", headers=auth(people["admin"])).status_code == 404
    assert [m["id"] for m in c.get("/api/office/meetings", headers=auth(people["admin"])).json()] == []
    assert c.post(f"/api/office/meetings/{meeting['id']}/uploaded", headers=auth(who)).json()["status"] == DONE
    assert len(inline) == 1
    assert c.get(f"/api/office/meetings/{meeting['id']}/upload", headers=auth(who)).json()["detail"] == "录音已经传完了"


@needs_storage
def test_file_not_audio_is_rejected(c, people, inline):
    who = people["member"]
    fake = b"<html>" + b"x" * 1000  # 改名成 .mp3 的网页
    r = create(c, who, "冒充.mp3", len(fake)).json()
    put_parts(r["upload"], fake)
    bad = c.post(f"/api/office/meetings/{r['meeting']['id']}/uploaded", headers=auth(who))
    assert bad.json()["detail"] == "文件内容不是 MP3 录音，已删除，请重新选择"
    detail = c.get(f"/api/office/meetings/{r['meeting']['id']}", headers=auth(who)).json()
    assert (detail["status"], detail["error"]) == (FAILED, "文件内容不是 MP3 录音，已删除，请重新选择")
    retry = c.post(f"/api/office/meetings/{r['meeting']['id']}/retry", headers=auth(who))
    assert retry.json()["detail"] == "录音没有传成功，请重新上传"
    assert inline == []


@needs_storage
def test_transcribe_failure_then_retry_skips_transcode(c, people, inline, tmp_path, monkeypatch):
    who = people["admin"]
    data = tone_wav(tmp_path / "a.wav", 2, rate=16000, channels=1).read_bytes()
    r = create(c, who, "a.wav", len(data)).json()
    put_parts(r["upload"], data)
    real = asr.transcribe

    def broken(*args, **kwargs):
        raise AiError("识别失败：FILE_DOWNLOAD_FAILED: 下载不到文件")

    monkeypatch.setattr(asr, "transcribe", broken)
    meeting_id = r["meeting"]["id"]
    assert c.post(f"/api/office/meetings/{meeting_id}/uploaded", headers=auth(who)).json()["status"] == TRANSCODING
    out = c.get(f"/api/office/meetings/{meeting_id}", headers=auth(who)).json()  # 后台处理完再看
    assert (out["status"], out["error"]) == (FAILED, "识别失败：FILE_DOWNLOAD_FAILED: 下载不到文件")
    with SessionLocal() as db:
        audio_key = db.get(Meeting, meeting_id).audio_key
    assert audio_key  # 转码已经做完并存好

    monkeypatch.setattr(asr, "transcribe", real)  # 恢复成 inline 夹具里的假转写
    monkeypatch.setattr(office, "transcode", lambda *a: pytest.fail("重试不该再转码"))
    assert c.post(f"/api/office/meetings/{meeting_id}/retry", headers=auth(who)).json()["status"] == TRANSCRIBING
    assert c.get(f"/api/office/meetings/{meeting_id}", headers=auth(who)).json()["status"] == DONE
    assert (
        c.post(f"/api/office/meetings/{meeting_id}/retry", headers=auth(who)).json()["detail"] == "只有失败的会议能重试"
    )


@needs_storage
def test_missing_dashscope_key_is_told(c, people, inline, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "")
    who = people["admin"]
    data = tone_wav(tmp_path / "b.wav", 1.5, rate=16000, channels=1).read_bytes()
    r = create(c, who, "b.wav", len(data)).json()
    put_parts(r["upload"], data)
    c.post(f"/api/office/meetings/{r['meeting']['id']}/uploaded", headers=auth(who))
    out = c.get(f"/api/office/meetings/{r['meeting']['id']}", headers=auth(who)).json()
    assert out["error"] == "服务器没有配语音识别的密钥（DASHSCOPE_API_KEY），请联系运营方"


def test_resume_unfinished_requeues_working_meetings(people, monkeypatch):
    who = people["admin"]
    ids = []
    with SessionLocal() as db:
        for i, status in enumerate((TRANSCODING, TRANSCRIBING, DONE)):
            f = StoredFile(
                service="office", key=f"t/r{i}.wav", filename="r.wav", content_type="audio/wav", size=1, uploader="t"
            )
            db.add(f)
            db.flush()
            m = Meeting(enterprise_id=who.enterprise_id, member_id=who.id, title=status, file_id=f.id, status=status)
            db.add(m)
            db.flush()
            ids.append(m.id)
        db.commit()
    queued = []
    monkeypatch.setattr(office, "enqueue", queued.append)
    office.resume_unfinished()
    assert ids[0] in queued and ids[1] in queued and ids[2] not in queued
    with SessionLocal() as db:
        for m in db.scalars(select(Meeting).where(Meeting.id.in_(ids[:2]))):
            m.status = FAILED  # 别留给其他测试的 TestClient 启动时又接着做
        db.commit()
