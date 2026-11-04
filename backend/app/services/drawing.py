"""AI 绘画（B）：卡通头像风格。风格的提示词在 agents/drawing/avatar-styles.toml（B1-53），头像接口（B2-43）用 load_styles() 读。

出样图（要 DASHSCOPE_API_KEY，backend/ 下运行，图片用 docs/prototype/album/img/ 里的 Unsplash 人像）：

    python -m app.services.drawing samples                 # 存到 data/ai/avatar-samples/
"""

import argparse
import tomllib
from dataclasses import dataclass
from pathlib import Path

from ..ai import client, image
from ..config import AGENTS_DIR, BASE_DIR, REPO_DIR
from ..db import SessionLocal
from ..schema import ensure_up_to_date

STYLES_FILE = AGENTS_DIR / "drawing" / "avatar-styles.toml"
SAMPLE_PHOTOS = REPO_DIR / "docs" / "prototype" / "album" / "img"
# 10 张样图（B1-53）：每种风格配不同年龄的人像
SAMPLES = [
    ("cartoon3d", "f-dad"),
    ("cartoon3d", "f-girl"),
    ("cartoon3d", "f-grandma"),
    ("cartoon3d", "f-u1"),
    ("watercolor", "f-girl"),
    ("watercolor", "f-grandpa"),
    ("watercolor", "f-u2"),
    ("guochao", "f-grandma"),
    ("guochao", "f-dad"),
    ("guochao", "f-gm"),
]


@dataclass(frozen=True)
class Style:
    key: str
    name: str
    function: str
    strength: float
    prompt: str


def load_styles(path: Path = STYLES_FILE) -> dict[str, Style]:
    """读风格文件。缺字段、功能名或修改幅度不对直接报错。"""
    styles = {}
    for item in tomllib.loads(path.read_text(encoding="utf-8"))["style"]:
        style = Style(item["key"], item["name"], item["function"], float(item["strength"]), item["prompt"])
        if style.function not in image.EDIT_FUNCTIONS:
            raise ValueError(f"风格 {style.key} 的 function 只能是 {image.EDIT_FUNCTIONS}")
        if not 0 <= style.strength <= 1:
            raise ValueError(f"风格 {style.key} 的 strength 要在 0～1 之间")
        if style.key in styles:
            raise ValueError(f"风格编号 {style.key} 重复")
        styles[style.key] = style
    return styles


def make_samples(out: Path) -> None:
    ensure_up_to_date()
    styles = load_styles()
    out.mkdir(parents=True, exist_ok=True)
    total = 0.0
    with SessionLocal() as db, client.new_http() as http:
        for key, photo in SAMPLES:
            style = styles[key]
            result = image.edit_image(
                http,
                db,
                SAMPLE_PHOTOS / f"{photo}.jpg",
                style.prompt,
                function=style.function,
                strength=style.strength,
                caller="drawing-samples",
            )
            target = out / f"{key}-{photo}.png"
            target.write_bytes(client.download(http, result.urls[0]))
            total += result.cost_yuan
            print(f"{style.name} {photo} → {target}")
    print(f"{len(SAMPLES)} 张，约 {total:.2f} 元")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.services.drawing", description="AI 绘画：出头像样图")
    parser.add_argument("cmd", choices=["samples"])
    parser.add_argument("--out", type=Path, default=BASE_DIR / "data" / "ai" / "avatar-samples")
    args = parser.parse_args()
    make_samples(args.out)
