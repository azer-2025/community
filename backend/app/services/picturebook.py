"""绘本伴读（D-135，docs/rules/kids_learning.md「绘本伴读」）：孩子选主题、主角、年龄 → 模型写 6～8 页故事和 3 个读后问题 →
每页用万相文生图（ai.image）画插图，画上「AI 生成」标识（ai.label）存进对象存储 → 翻页阅读、浏览器朗读、读完答题。

生成在后台做（BackgroundTasks，sync 函数跑在线程池里）：writing → drawing（画好一页存一页，页面轮询）→ done。
故事文字过内容安全词表，命中就整本不出（blocked）。
"""

import asyncio
import io
import json
import logging
import re
from datetime import timedelta

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, UnidentifiedImageError
from sqlalchemy.orm import Session

from ..ai import client, image, label
from ..db import SessionLocal
from ..models.picturebook import Picturebook, PicturebookPage
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules import kids_learning as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from .study import Complete, blocked_category, record_block

logger = logging.getLogger(__name__)
BUCKET = BUCKETS["picturebook"]
STALE = timedelta(minutes=20)  # 写故事、画插图超过这么久还没好，多半是中途服务重启了
IMAGE_SIDE = 896  # 存的插图长边，手机上看够了
THEMES = ("勇气", "友谊", "分享", "好习惯", "大自然", "太空探险", "海底世界", "动物朋友", "节日", "科学小发现")


class ModelError(RuntimeError):
    """模型没按格式回。"""


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


STORY = """你是儿童绘本作家，给一个 {age} 岁的中国孩子写一本原创绘本。
主题：{theme}。主角：{hero}。
要求：
- {pages_min}～{pages_max} 页，每页 1～3 句话、不超过 {page_max} 个字，用 {age} 岁孩子听得懂的词，温暖、有趣、积极，结尾有一点小道理但不说教。
- 不出现暴力、恐怖、危险模仿的情节，不出现广告、商品、网址、真实人名和地名。
- 每页写一句插图画面描述（scene），写清画面里有谁、在哪、在做什么，不要写字。
- hero_look 写主角的外形（颜色、衣服、特征），每页插图都按它画，保证主角前后一样。
- 再出 {questions} 个读后选择题，考故事内容或里面的小道理，每题 3 个选项，answer 写正确选项的序号（从 0 起），why 用一句话解释。
只输出一个 JSON 对象，不要别的文字：
{{"title": "书名", "hero_look": "主角外形", "pages": [{{"text": "这页的文字", "scene": "插图画面"}}],
  "questions": [{{"q": "问题", "options": ["", "", ""], "answer": 0, "why": ""}}]}}"""

STYLE = "儿童绘本插画，温暖柔和的水彩手绘风格，色彩明亮，构图简洁，画面里不要出现任何文字，适合{age}岁孩子。"


async def write(complete: Complete, book: Picturebook) -> dict:
    """写故事：返回 {"title","hero_look","pages":[{"text","scene"}],"questions":[...]}，页数、题数、字数不合格抛 ModelError。"""
    messages = [
        {
            "role": "system",
            "content": STORY.format(
                age=book.age,
                theme=book.theme,
                hero=book.hero,
                pages_min=rules.BOOK_PAGES_MIN,
                pages_max=rules.BOOK_PAGES_MAX,
                page_max=rules.BOOK_PAGE_TEXT_MAX,
                questions=rules.BOOK_QUESTIONS,
            ),
        },
        {"role": "user", "content": f"请写一本关于「{book.theme}」、主角是「{book.hero}」的绘本。"},
    ]
    data = parse_json((await complete(messages, [])).get("content") or "")
    pages = [
        {
            "text": str(p.get("text") or "").strip()[: rules.BOOK_PAGE_TEXT_MAX],
            "scene": str(p.get("scene") or "").strip(),
        }
        for p in data.get("pages") or []
        if isinstance(p, dict) and str(p.get("text") or "").strip()
    ][: rules.BOOK_PAGES_MAX]
    if len(pages) < rules.BOOK_PAGES_MIN:
        raise ModelError(f"故事只有 {len(pages)} 页")
    questions = []
    for q in data.get("questions") or []:
        if not isinstance(q, dict):
            continue
        options = [str(o).strip() for o in q.get("options") or [] if str(o).strip()][:3]
        try:
            answer = int(q.get("answer"))
        except (TypeError, ValueError):
            continue
        if str(q.get("q") or "").strip() and len(options) == 3 and 0 <= answer < 3:
            questions.append(
                {"q": str(q["q"]).strip(), "options": options, "answer": answer, "why": str(q.get("why") or "")}
            )
    if len(questions) < rules.BOOK_QUESTIONS:
        raise ModelError(f"读后问题只有 {len(questions)} 个")
    return {
        "title": str(data.get("title") or f"{book.hero}的故事").strip()[:40],
        "hero_look": str(data.get("hero_look") or book.hero).strip()[:100],
        "pages": pages,
        "questions": questions[: rules.BOOK_QUESTIONS],
    }


def draw_page(http: httpx.Client, db: Session, prompt: str, *, caller: str) -> bytes:
    """万相文生图画一页，返回图片字节。测试里整个换成假的。"""
    result = image.text_to_image(http, db, prompt, size="1024*1024", caller=caller)
    return client.download(http, result.urls[0])


def content_id(page: PicturebookPage) -> str:
    """写进图片隐式标识的内容编号（GB 45438），从文件能追到是哪本绘本哪一页。"""
    return f"hys-picturebook-{page.book_id}-{page.no}"


def store_image(db: Session, page: PicturebookPage, data: bytes) -> StoredFile:
    """插图加「AI 生成」标识（看得见的 + 隐式），缩到手机够用的大小，存成 WebP。"""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise client.AiError("生图返回的不是图片") from e
    img = img.convert("RGB")
    img.thumbnail((IMAGE_SIDE, IMAGE_SIDE))
    body = label.webp(label.stamp(img), content_id(page))
    f = StoredFile(
        service=BUCKET.domain,
        key=storage.new_key("image/webp"),
        filename=f"book-{page.book_id}-{page.no}.webp",
        content_type="image/webp",
        size=len(body),
        uploader="system:picturebook",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    storage.put_bytes(BUCKET, f.key, body, "image/webp")
    db.add(f)
    db.flush()
    return f


def prompt_of(book: Picturebook, hero_look: str, page: PicturebookPage) -> str:
    return f"{STYLE.format(age=book.age)}主角：{book.hero}，{hero_look}。画面：{page.scene or page.text}"


def draw_pages(db: Session, book: Picturebook, hero_look: str) -> None:
    """一页页画插图，画好一页提交一页（页面上就能先看到）。某一页画失败只记这一页，别的页照画。"""
    with client.new_http() as http:
        for page in book.pages:
            if page.status == "done":
                continue
            try:
                data = draw_page(http, db, prompt_of(book, hero_look, page), caller=f"picturebook:{book.child_id}")
                page.image_file_id = store_image(db, page, data).id
                page.status = "done"
            except (client.AiError, httpx.HTTPError, BotoCoreError, ClientError) as e:
                db.rollback()
                logger.error("绘本插图失败：%s %s", type(e).__name__, str(e)[:300])
                page.status = "failed"
            db.commit()


def run(book_id: int, complete: Complete) -> None:
    """后台生成一本（自己开数据库会话）：写故事 → 过内容安全 → 存页 → 画插图。"""
    with SessionLocal() as db:
        book = db.get(Picturebook, book_id)
        if book is None:
            return
        if book.status == "writing":
            try:
                story = asyncio.run(write(complete, book))
            except (httpx.HTTPError, ModelError) as e:
                logger.error("绘本故事失败：%s %s", type(e).__name__, str(e)[:300])
                book.status, book.error, book.done_at = "failed", "故事没写出来，换个主题再试一次吧", utcnow()
                db.commit()
                return
            shown = " ".join(
                [
                    story["title"],
                    *(p["text"] for p in story["pages"]),
                    json.dumps(story["questions"], ensure_ascii=False),
                ]
            )
            if category := blocked_category(shown):
                record_block(db, book.child_id, "out", category)
                book.status, book.error, book.done_at = "blocked", rules.BOOK_BLOCKED_TEXT, utcnow()
                db.commit()
                return
            book.title, book.questions = story["title"], story["questions"]
            book.hero_look = story["hero_look"]
            book.pages = [
                PicturebookPage(no=i, text=p["text"], scene=p["scene"]) for i, p in enumerate(story["pages"], 1)
            ]
            book.status = "drawing"
            db.commit()
        if book.status == "drawing":
            draw_pages(db, book, book.hero_look)
            book.status, book.done_at = "done", utcnow()
            db.commit()


def expire_stale(db: Session, books: list[Picturebook]) -> None:
    """写故事、画插图太久的（服务重启留下的）：故事没写完记失败；插图没画完的页记失败，书算做好（能读，能补画）。"""
    cutoff = utcnow() - STALE
    changed = False
    for b in books:
        if b.status == "writing" and b.created_at < cutoff:
            b.status, b.error, b.done_at = "failed", "故事写到一半断了，换个主题再试一次吧", utcnow()
            changed = True
        elif b.status == "drawing" and b.created_at < cutoff:
            for p in b.pages:
                if p.status == "queued":
                    p.status = "failed"
            b.status, b.done_at = "done", utcnow()
            changed = True
    if changed:
        db.commit()


def delete_book(db: Session, book: Picturebook) -> None:
    """删一本：插图文件从对象存储删掉、上传记录删掉，再删书（页跟着删）。"""
    files = [db.get(StoredFile, p.image_file_id) for p in book.pages if p.image_file_id]
    db.delete(book)
    db.flush()
    for f in files:
        if f:
            storage.delete(BUCKET, f.key)
            db.delete(f)
