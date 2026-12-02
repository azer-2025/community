"""模型单价（北京地域，元），用来估算每次调用的费用；实际以百炼账单为准。

单价抄自百炼官方定价页（2026-11-04），改价时改这里和 docs/ai-models.md。
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class TokenTier:
    """按 Token 计费：单次请求输入 Token ≤ max_input 时用这一档，单价是元 / 百万 Token。"""

    max_input: int
    input: float
    output: float


VISION_MODEL = "qwen3-vl-plus"
OCR_MODEL = "qwen-vl-ocr"
TEXT_TO_IMAGE_MODEL = "wan2.2-t2i-flash"
IMAGE_EDIT_MODEL = "wanx2.1-imageedit"
STYLE_REPAINT_MODEL = "wanx-style-repaint-v1"
IMAGE_TO_VIDEO_MODEL = "wan2.2-i2v-flash"
ASR_MODEL = "paraformer-v2"

TOKEN_PRICES: dict[str, tuple[TokenTier, ...]] = {
    VISION_MODEL: (TokenTier(32_000, 1.0, 10.0), TokenTier(128_000, 1.5, 15.0), TokenTier(256_000, 3.0, 30.0)),
    OCR_MODEL: (TokenTier(10**9, 0.3, 0.5),),
}
PER_IMAGE = {TEXT_TO_IMAGE_MODEL: 0.14, IMAGE_EDIT_MODEL: 0.14, STYLE_REPAINT_MODEL: 0.12}
# 图生视频按输出视频秒数计费，单价随分辨率（usage.SR）变；1080P 单价没查到，所以不开放 1080P
VIDEO_PER_SECOND = {IMAGE_TO_VIDEO_MODEL: {480: 0.10, 720: 0.20}}
AUDIO_PER_SECOND = {ASR_MODEL: 0.00008}  # 只计有人声的时长
# 文本模型（DeepSeek，D-009）：官方公开价，输入 2 元、输出 8 元 / 百万 Token。改价时改这里和 docs/ai-models.md，
# 实际以账单为准；这里只用于估算每次调用花了多少（D-243）
TEXT_PRICE = TokenTier(10**9, 2.0, 8.0)


def text_cost(input_tokens: int, output_tokens: int) -> float:
    return (input_tokens * TEXT_PRICE.input + output_tokens * TEXT_PRICE.output) / 1_000_000


def token_cost(model: str, input_tokens: int, output_tokens: int) -> float:
    tiers = TOKEN_PRICES[model]
    tier = next((t for t in tiers if input_tokens <= t.max_input), tiers[-1])
    return (input_tokens * tier.input + output_tokens * tier.output) / 1_000_000


def image_cost(model: str, images: int) -> float:
    return images * PER_IMAGE[model]


def video_cost(model: str, seconds: float, resolution: int) -> float:
    return seconds * VIDEO_PER_SECOND[model][resolution]


def audio_cost(model: str, seconds: float) -> float:
    return seconds * AUDIO_PER_SECOND[model]
