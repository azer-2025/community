"""多模态模型命令行（A1-43～A1-47），在 backend 目录运行：

    python -m app.ai.cli vision 药盒.jpg "这是什么药？一天吃几次？"
    python -m app.ai.cli ocr 药盒.jpg
    python -m app.ai.cli image "社区花园里老人在下棋，水彩风格" --size 1024*1024 -n 1
    python -m app.ai.cli edit 照片.jpg "把背景换成春天的公园"
    python -m app.ai.cli repaint 照片.jpg --style 35
    python -m app.ai.cli video 照片.jpg "镜头缓慢推进，树叶随风摆动" --resolution 480P
    python -m app.ai.cli asr 会议录音.wav --speakers 3
    python -m app.ai.cli usage --days 7

需要环境变量 DASHSCOPE_API_KEY；数据库要先迁移到最新（python -m alembic upgrade head），每次调用记一条用量。
生成的图片、视频、识别文字存到 --out 目录（默认 backend/data/ai/）。
"""

import argparse
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import case, func, select

from ..config import BASE_DIR
from ..db import SessionLocal
from ..models.ai import AiCall
from ..schema import ensure_up_to_date
from ..timeutil import CN, cn_day_start, cn_today
from . import asr, client, image, vision

DEFAULT_OUT = BASE_DIR / "data" / "ai"


def _save(http, url: str, out: Path, name: str) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    path = out / name
    path.write_bytes(client.download(http, url))
    return path


def _cost(yuan: float) -> str:
    return f"约 {yuan:.4f} 元"


def _stamp() -> str:
    return datetime.now(CN).strftime("%Y%m%d-%H%M%S")


def _usage(db, days: int) -> None:
    """最近 days 天（北京时间，含今天）按模型汇总。"""
    since = cn_day_start(cn_today() - timedelta(days=days - 1))
    rows = db.execute(
        select(
            AiCall.model,
            func.count(),
            func.sum(case((AiCall.ok, 1), else_=0)),
            func.sum(AiCall.input_tokens),
            func.sum(AiCall.output_tokens),
            func.sum(AiCall.images),
            func.sum(AiCall.seconds),
            func.sum(AiCall.cost_yuan),
        )
        .where(AiCall.at >= since)
        .group_by(AiCall.model)
        .order_by(AiCall.model)
    ).all()
    print(f"最近 {days} 天（北京时间）")
    print(
        f"{'模型':<20}{'次数':>6}{'成功':>6}{'输入Token':>11}{'输出Token':>11}{'张数':>6}{'秒数':>9}{'估算费用(元)':>14}"
    )
    for model, calls, ok, tin, tout, images, seconds, cost in rows:
        print(f"{model:<20}{calls:>6}{ok:>6}{tin:>11}{tout:>11}{images:>6}{seconds:>9.0f}{cost:>14.4f}")
    print(f"合计估算费用 {sum(r[-1] for r in rows):.4f} 元（以百炼账单为准）")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m app.ai.cli", description="百炼多模态模型：看图、生图、语音识别")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("vision", help="看图回答问题（中转 AI_VISION_MODEL）")
    p.add_argument("image", type=Path)
    p.add_argument("prompt", nargs="?", default="请描述这张图片里有什么。")
    p = sub.add_parser("ocr", help="识别图中文字（中转 AI_OCR_MODEL）")
    p.add_argument("image", type=Path)
    p = sub.add_parser("image", help="文生图（中转 AI_IMAGE_MODEL）")
    p.add_argument("prompt")
    p.add_argument("--size", default="1024*1024")
    p.add_argument("-n", type=int, default=1, choices=range(1, 5))
    p = sub.add_parser("edit", help="图生图（wanx2.1-imageedit）")
    p.add_argument("image", type=Path)
    p.add_argument("prompt")
    p.add_argument("--function", default="description_edit", choices=image.EDIT_FUNCTIONS)
    p.add_argument("--strength", type=float, default=0.5, help="修改幅度 0～1，默认 0.5 改动很小")
    p = sub.add_parser("repaint", help="人像风格重绘（wanx-style-repaint-v1）")
    p.add_argument("image", type=Path)
    p.add_argument("--style", type=int, required=True, choices=sorted(image.PORTRAIT_STYLES), help="预置风格编号")
    p = sub.add_parser("video", help="图生视频，5 秒（wan2.2-i2v-flash）")
    p.add_argument("image", type=Path)
    p.add_argument("prompt")
    p.add_argument("--resolution", default="480P", choices=image.RESOLUTIONS)
    p = sub.add_parser("asr", help="录音文件转文字（paraformer-v2）")
    p.add_argument("audio", type=Path)
    p.add_argument("--speakers", type=int, help="说话人数，给了就区分说话人")
    p = sub.add_parser("usage", help="按模型汇总调用次数和估算费用")
    p.add_argument("--days", type=int, default=7)
    for name, sp in sub.choices.items():
        if name != "usage":
            sp.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)

    ensure_up_to_date()
    with SessionLocal() as db, client.new_http() as http:
        if args.cmd == "usage":
            _usage(db, args.days)
        elif args.cmd in ("vision", "ocr"):
            result = (
                vision.describe(http, db, args.image, args.prompt)
                if args.cmd == "vision"
                else vision.ocr(http, db, args.image)
            )
            print(result.text)
            print(f"\n[{result.input_tokens} + {result.output_tokens} Token，{_cost(result.cost_yuan)}]")
        elif args.cmd in ("image", "edit", "repaint"):
            if args.cmd == "image":
                result = image.text_to_image(http, db, args.prompt, size=args.size, n=args.n)
            elif args.cmd == "edit":
                result = image.edit_image(
                    http, db, args.image, args.prompt, function=args.function, strength=args.strength
                )
            else:
                result = image.style_repaint(http, db, args.image, args.style)
            for i, url in enumerate(result.urls, 1):
                print(_save(http, url, args.out, f"{args.cmd}-{_stamp()}-{i}.png"))
            print(f"[{len(result.urls)} 张，{_cost(result.cost_yuan)}]")
        elif args.cmd == "video":
            result = image.image_to_video(http, db, args.image, args.prompt, resolution=args.resolution)
            print(_save(http, result.url, args.out, f"{args.image.stem}-video-{_stamp()}.mp4"))
            print(f"[{result.seconds:.0f} 秒，{_cost(result.cost_yuan)}]")
        elif args.cmd == "asr":
            result = asr.transcribe(http, db, args.audio, speakers=args.speakers)
            args.out.mkdir(parents=True, exist_ok=True)
            out = args.out / f"{args.audio.stem}.txt"
            lines = [
                f"[{s['begin_time'] / 1000:7.1f}s]{' 说话人' + str(s['speaker_id']) if 'speaker_id' in s else ''} {s['text']}"
                for s in result.sentences
            ]
            out.write_text("\n".join(lines) + "\n", encoding="utf-8")
            print(result.text)
            print(f"\n[{out}；计费时长 {result.seconds:.0f} 秒，{_cost(result.cost_yuan)}]")


if __name__ == "__main__":
    main()
