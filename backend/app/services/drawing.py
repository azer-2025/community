"""AI 绘画（B）：卡通头像风格。风格在 agents/drawing/avatar-styles.toml（B1-53，D-205），头像接口（B2-43）用 load_styles() 读。

出样图（要 DASHSCOPE_API_KEY，backend/ 下运行，人像在 agents/drawing/samples/）：

    python -m app.services.drawing samples                 # 存到 data/ai/avatar-samples/
"""

import argparse
import tomllib
from dataclasses import dataclass
from pathlib import Path

from ..ai import client, image
from ..config import AGENTS_DIR, BASE_DIR
from ..db import SessionLocal
from ..schema import ensure_up_to_date

STYLES_FILE = AGENTS_DIR / "drawing" / "avatar-styles.toml"
SAMPLE_PHOTOS = AGENTS_DIR / "drawing" / "samples"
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
    style_index: int


def load_styles(path: Path = STYLES_FILE) -> dict[str, Style]:
    """读风格文件。缺字段、风格编号不是万相的预置风格直接报错。"""
    styles = {}
    for item in tomllib.loads(path.read_text(encoding="utf-8"))["style"]:
        style = Style(item["key"], item["name"], item["style_index"])
        if style.style_index not in image.PORTRAIT_STYLES:
            raise ValueError(f"风格 {style.key} 的 style_index 只能是 {sorted(image.PORTRAIT_STYLES)}")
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
            target = out / f"{key}-{photo}.png"
            if target.exists():  # 中途断了重跑时，已出的不再花钱；换了风格要重出就先删掉旧图
                print(f"{style.name} {photo} 已有，跳过")
                continue
            result = image.style_repaint(
                http, db, SAMPLE_PHOTOS / f"{photo}.jpg", style.style_index, caller="drawing-samples"
            )
            target.write_bytes(client.download(http, result.urls[0]))
            total += result.cost_yuan
            print(f"{style.name} {photo} → {target}")
    print(f"本次花费约 {total:.2f} 元，样图在 {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.services.drawing", description="AI 绘画：出头像样图")
    parser.add_argument("cmd", choices=["samples"])
    parser.add_argument("--out", type=Path, default=BASE_DIR / "data" / "ai" / "avatar-samples")
    args = parser.parse_args()
    make_samples(args.out)
