import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BASE_DIR.parent

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'data' / 'community.db'}")
TOKEN_TTL_HOURS = int(os.getenv("TOKEN_TTL_HOURS", "12"))
RESIDENT_TOKEN_TTL_HOURS = int(
    os.getenv("RESIDENT_TOKEN_TTL_HOURS", "720")
)  # 居民会话令牌 30 天，过期后居民端重新授权（A3-06）
# 企业端令牌 7 天（和商户端一样，D-201）；成员、企业停用靠每次请求查状态立即生效，不靠令牌过期
ENTERPRISE_TOKEN_TTL_HOURS = int(os.getenv("ENTERPRISE_TOKEN_TTL_HOURS", "168"))
# 商户令牌 7 天（D-201）；商户账号、商户停用靠每次请求查库立即生效，不靠令牌过期
MERCHANT_TOKEN_TTL_HOURS = int(os.getenv("MERCHANT_TOKEN_TTL_HOURS", "168"))
SEED_DEMO_DATA = os.getenv("SEED_DEMO_DATA", "0") == "1"
# 开发模式：开放 /api/dev/* 模拟接口（呼救、转人工）。生产环境必须关掉。
DEV_MODE = os.getenv("DEV_MODE", "1") == "1"


# 开发模式允许登录的号码：配置里写的 + 联调数据里的居民（测试里会 monkeypatch 这个常量）
def _configured_demo_phones() -> frozenset[str]:
    return frozenset(phone.strip() for phone in os.getenv("RESIDENT_LOGIN_DEMO_PHONES", "").split(",") if phone.strip())


def _fixture_phones() -> frozenset[str]:
    """联调数据（backend/app/fixtures/data.toml）里的居民手机号。

    开发模式允许「配置的演示号码 + 联调居民」登录：测试服务器加一个联调账号不用再改 .env，
    也不会把线上任何一个真实居民放进来。
    """
    import tomllib

    path = Path(__file__).with_name("fixtures") / "data.toml"
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return frozenset()
    phones: set[str] = set()
    for house in data.get("houses", []):
        for person in house.get("residents", []):
            phone = str(person.get("phone", "")).strip()
            if phone:
                phones.add(phone)
    return frozenset(phones)


RESIDENT_LOGIN_DEMO_PHONES = _configured_demo_phones() | _fixture_phones()
RESIDENT_CODE_SMS_TEMPLATE = os.getenv("RESIDENT_CODE_SMS_TEMPLATE", "").strip()
FAMILY_CARE_DEMO = os.getenv("FAMILY_CARE_DEMO", "0") == "1"
VAULT_MASTER_KEY = os.getenv("VAULT_MASTER_KEY", "")
VAULT_LOCAL_VLM_URL = os.getenv("VAULT_LOCAL_VLM_URL", "").strip()
VAULT_LOCAL_VLM_MODEL = os.getenv("VAULT_LOCAL_VLM_MODEL", "").strip()
VAULT_LOCAL_VLM_API_KEY = os.getenv("VAULT_LOCAL_VLM_API_KEY", "").strip()
JOBS_ENABLED = os.getenv("JOBS_ENABLED", "1") == "1"  # 定时任务线程（A4-25）；测试里关掉，直接调 jobs.run

# 后台登录令牌的签名密钥。开发默认值是公开的，非开发模式下必须在 .env 里换掉（A1-28）。
DEV_SECRET_KEY = "dev-only-change-me"
SECRET_KEY = os.getenv("SECRET_KEY", DEV_SECRET_KEY)
PLACEHOLDER_SECRET_KEYS = {"", DEV_SECRET_KEY, "change-me-to-a-long-random-string"}  # 后者是 .env.example 里的
if not DEV_MODE and SECRET_KEY in PLACEHOLDER_SECRET_KEYS:
    raise RuntimeError("DEV_MODE=0 时必须在 .env 里把 SECRET_KEY 设成随机长字符串，不能留空或用示例值")
ADMIN_DIST = Path(os.getenv("ADMIN_DIST", str(REPO_DIR / "web" / "admin" / "dist")))
RESIDENT_DIST = Path(os.getenv("RESIDENT_DIST", str(REPO_DIR / "web" / "resident" / "dist")))  # 居民端构建产物（A3-01）
MERCHANT_DIST = Path(os.getenv("MERCHANT_DIST", str(REPO_DIR / "web" / "merchant" / "dist")))  # 商户端构建产物（D-215）
MERCHANT_ADMIN_DIST = Path(
    os.getenv("MERCHANT_ADMIN_DIST", str(REPO_DIR / "web" / "merchant-admin" / "dist"))
)  # 商户端后台构建产物（三端后台 V2.0）

# 智能体运行时（D-013）。密钥只放环境变量，不进仓库（A1-28）。
# 所有文本生成、规划和工具调用统一走 ICTrek；DEEPSEEK_* 是现有业务代码沿用的兼容名。
ICTREK_API_KEY = os.getenv("ICTREK_API_KEY", "").strip()
ICTREK_BASE_URL = os.getenv("ICTREK_BASE_URL", "https://ai.ictrek.com/v1").rstrip("/")
ICTREK_MODEL = os.getenv("ICTREK_TEXT_MODEL", os.getenv("ICTREK_MODEL", "glm-5.3/pro")).strip()
ICTREK_VISION_MODEL = os.getenv("ICTREK_VISION_MODEL", "gpt-5.6-terra/fast").strip()
# The default keeps existing ICTrek text + DashScope multimedia settings unchanged.
AI_PROVIDER = os.getenv("AI_PROVIDER", "legacy").strip().lower()
if AI_PROVIDER not in {"legacy", "ictrek"}:
    raise RuntimeError("AI_PROVIDER 只能是 legacy 或 ictrek")
if AI_PROVIDER == "ictrek" and ICTREK_BASE_URL != "https://ai.ictrek.com/v1":
    raise RuntimeError("ICTrek-only 模式不能将凭据发送到其他域名")

AGENTS_DIR = Path(os.getenv("AGENTS_DIR", str(REPO_DIR / "agents")))
DEEPSEEK_API_KEY = ICTREK_API_KEY
DEEPSEEK_BASE_URL = ICTREK_BASE_URL
DEEPSEEK_MODEL = ICTREK_MODEL

# 家庭守护简报使用单独的内网模型配置，缺省走规则文案。
CARE_BRIEF_MODEL_URL = os.getenv("CARE_BRIEF_MODEL_URL", "").strip()
CARE_BRIEF_MODEL = os.getenv("CARE_BRIEF_MODEL", "").strip()
CARE_BRIEF_MODEL_TOKEN = os.getenv("CARE_BRIEF_MODEL_TOKEN", "").strip()
MCP_GATEWAY_URL = os.getenv("MCP_GATEWAY_URL", "http://127.0.0.1:8200/mcp")
MCP_GATEWAY_TOKEN = os.getenv("MCP_GATEWAY_TOKEN", "")  # 智能体令牌（A2-13），没有时网关返回 401
# 商户端「AI 店长」对话用的智能体令牌（后台「智能体」给 shop-manager 签发，范围含 hys-shop；B，D-216）。没配时对话返回 503
SHOP_MANAGER_TOKEN = os.getenv("SHOP_MANAGER_TOKEN", "")
AGENT_MAX_TURNS = int(os.getenv("AGENT_MAX_TURNS", "6"))  # 每句话最多调几次模型
AGENT_TIMEOUT_SECONDS = float(os.getenv("AGENT_TIMEOUT_SECONDS", "60"))  # 每句话的总时限
IDEMPOTENCY_TTL_HOURS = int(os.getenv("IDEMPOTENCY_TTL_HOURS", "24"))  # 写类工具的幂等键保留多久（A2-21）

# 知识库检索：阿里云百炼（D-010）。向量维度是表结构的一部分，见 models.EMBEDDING_DIM。
# Never send an ICTrek key to the legacy media/embedding APIs.
DASHSCOPE_API_KEY = "" if AI_PROVIDER == "ictrek" else os.getenv("DASHSCOPE_API_KEY", "")
DASHSCOPE_BASE_URL = os.getenv("DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com")
DASHSCOPE_TEXT_MODEL = os.getenv("DASHSCOPE_TEXT_MODEL", "qwen-plus").strip()
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "text-embedding-v4")
RERANK_MODEL = os.getenv("RERANK_MODEL", "qwen3-rerank")

# 对象存储：兼容 S3 的 RustFS（A1-48，D-100），用法见 docs/storage.md。
# 中台用 STORAGE_ENDPOINT 读写；给浏览器的直传表单和临时链接用 STORAGE_PUBLIC_URL（手机能访问到的地址），
# 临时链接把主机名算进了签名，这个地址必须和浏览器实际访问的一致。
STORAGE_ENDPOINT = os.getenv("STORAGE_ENDPOINT", "http://127.0.0.1:9000")
STORAGE_PUBLIC_URL = os.getenv("STORAGE_PUBLIC_URL", STORAGE_ENDPOINT)
STORAGE_REGION = os.getenv("STORAGE_REGION", "us-east-1")
STORAGE_ACCESS_KEY = os.getenv("STORAGE_ACCESS_KEY", "hysdev")
DEV_STORAGE_SECRET_KEY = "hysdev-secret"
STORAGE_SECRET_KEY = os.getenv("STORAGE_SECRET_KEY", DEV_STORAGE_SECRET_KEY)
if not DEV_MODE and STORAGE_SECRET_KEY in {"", DEV_STORAGE_SECRET_KEY}:
    raise RuntimeError("DEV_MODE=0 时必须在 .env 里把 STORAGE_SECRET_KEY 设成随机长字符串")
STORAGE_BUCKET_PREFIX = os.getenv("STORAGE_BUCKET_PREFIX", "hys-")
# 允许直传的网页来源（存储桶的跨域设置），逗号分隔，如 http://139.155.70.5:8100；* 表示不限
STORAGE_CORS_ORIGINS = [o.strip() for o in os.getenv("STORAGE_CORS_ORIGINS", "*").split(",") if o.strip()]
if not DEV_MODE and "*" in STORAGE_CORS_ORIGINS:
    raise RuntimeError(
        "DEV_MODE=0 时必须在 .env 里把 STORAGE_CORS_ORIGINS 设成具体的网页来源，如 https://h5.example.com，不能用 *"
    )

# 服务令牌（A2-06，D-110）：MCP 网关和业务 MCP 调中台内部接口（/api/internal/*）时带上，中台只认这一个值。
# 中台和各 MCP 服务配同一个 SERVICE_TOKEN；开发默认值是公开的，非开发模式下必须换掉。
DEV_SERVICE_TOKEN = "dev-service-token"
SERVICE_TOKEN = os.getenv("SERVICE_TOKEN", DEV_SERVICE_TOKEN)
if not DEV_MODE and SERVICE_TOKEN in {"", DEV_SERVICE_TOKEN}:
    raise RuntimeError("DEV_MODE=0 时必须在 .env 里把 SERVICE_TOKEN 设成随机长字符串，MCP 服务配同一个值")

# 运营端（operator/，D-115）：生活助手的服务目录、下单、订单都在运营端，中台带着居民身份转调它的开放接口 /api/open/*。
# OPERATOR_TOKEN 两边配同一个值；OPERATOR_COMMUNITY 是这个社区在运营端里的小区名。
OPERATOR_URL = os.getenv("OPERATOR_URL", "http://127.0.0.1:8300")
DEV_OPERATOR_TOKEN = "dev-operator-token"
OPERATOR_TOKEN = os.getenv("OPERATOR_TOKEN", DEV_OPERATOR_TOKEN)
OPERATOR_COMMUNITY = os.getenv("OPERATOR_COMMUNITY", "澍园小区")
if not DEV_MODE and OPERATOR_TOKEN in {"", DEV_OPERATOR_TOKEN}:
    raise RuntimeError("DEV_MODE=0 时必须在 .env 里把 OPERATOR_TOKEN 设成随机长字符串，运营端配同一个值")

# 人物识别（A3-31）：insightface buffalo_s 的检测和特征模型，本机 CPU 跑，人脸特征不出社区服务器（D-101）
FACE_MODEL_DIR = Path(os.getenv("FACE_MODEL_DIR", str(BASE_DIR / "data" / "face-models")))
FACE_MODEL_URL = os.getenv(
    "FACE_MODEL_URL", "https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_s.zip"
)

# AI 生成内容标识（A2-63，docs/rules/ai_label.md）：图片、视频上的「AI 生成」用思源黑体画，镜像里装 fonts-noto-cjk；
# 文件元数据里的服务提供者名称，运营主体定了改 .env
FONT_DIR = Path(os.getenv("FONT_DIR", "/usr/share/fonts/opentype/noto"))
AIGC_PRODUCER = os.getenv("AIGC_PRODUCER", "汉阳澍数字社区")

# 支付（A2-45～A2-47）：一期只有模拟支付（只在 DEV_MODE=1 时能用）；微信支付商户号下来后接 wechat 渠道（A2-48）
PAYMENT_CHANNEL = os.getenv("PAYMENT_CHANNEL", "mock")
WECHAT_PAY_PRINT_ENABLED = os.getenv("WECHAT_PAY_PRINT_ENABLED", "0") == "1"
WECHAT_PAY_APPID = os.getenv("WECHAT_PAY_APPID", "").strip()
WECHAT_PAY_APP_APPID = os.getenv("WECHAT_PAY_APP_APPID", "").strip()
WECHAT_PAY_APP_SECRET = os.getenv("WECHAT_PAY_APP_SECRET", "").strip()
WECHAT_PAY_MCHID = os.getenv("WECHAT_PAY_MCHID", "").strip()
WECHAT_PAY_CERT_SERIAL = os.getenv("WECHAT_PAY_CERT_SERIAL", "").strip()
WECHAT_PAY_PRIVATE_KEY_FILE = os.getenv("WECHAT_PAY_PRIVATE_KEY_FILE", "").strip()
WECHAT_PAY_PUBLIC_KEY_ID = os.getenv("WECHAT_PAY_PUBLIC_KEY_ID", "").strip()
WECHAT_PAY_PUBLIC_KEY_FILE = os.getenv("WECHAT_PAY_PUBLIC_KEY_FILE", "").strip()
WECHAT_PAY_APIV3_KEY = os.getenv("WECHAT_PAY_APIV3_KEY", "")
WECHAT_PAY_NOTIFY_URL = os.getenv("WECHAT_PAY_NOTIFY_URL", "").strip()
RESIDENT_NATIVE_WEB_ENABLED = os.getenv("RESIDENT_NATIVE_WEB_ENABLED", "0") == "1"

# 营销 AI 配图的模式（D-237）：product 只出商品图、scene 只出场景图、auto 先试商品图不行退场景图。
# 取值见 rules/marketing.py 的 IMAGE_MODES，写错按 auto 处理。
MARKETING_IMAGE_MODE = os.getenv("MARKETING_IMAGE_MODE", "auto")


# 消息通知的真发通道（A3-25、A3-28、A3-29）：短信、语音外呼走阿里云短信，公众号模板消息走居民端授权那个服务号。
# 相关配置为空时**不假装发出**，仍记「只记录没发出」，原因写清缺什么（docs/notify-providers.md）。
# 阿里云短信和语音共用同一组 AccessKey（建议单独给一个 RAM 子账号，只授 dysmsapi 的 SendSms、SingleCallByTts）。
SMS_PROVIDER = os.getenv("SMS_PROVIDER", "")  # aliyun；空 = 没有短信通道
ALIYUN_SMS_ENDPOINT = os.getenv("ALIYUN_SMS_ENDPOINT", "https://dysmsapi.aliyuncs.com/")
ALIYUN_ACCESS_KEY_ID = os.getenv("ALIYUN_ACCESS_KEY_ID", "")
ALIYUN_ACCESS_KEY_SECRET = os.getenv("ALIYUN_ACCESS_KEY_SECRET", "")
# 短信签名，必须是阿里云控制台审核通过的签名名称，如「汉阳澍数字社区」
SMS_SIGN_NAME = os.getenv("SMS_SIGN_NAME", "")
# 短信模板：biz=模板编号，逗号分隔，如 shop=SMS_111,medication=SMS_222；没单独配的用 SMS_DEFAULT_TEMPLATE
SMS_TEMPLATES = os.getenv("SMS_TEMPLATES", "")
SMS_DEFAULT_TEMPLATE = os.getenv("SMS_DEFAULT_TEMPLATE", "")
# 报备模板里那个正文变量的名字（阿里云模板形如「${content}」，见 docs/notify-providers.md）
SMS_TEMPLATE_PARAM = os.getenv("SMS_TEMPLATE_PARAM", "content")
VOICE_TEMPLATE_PARAM = os.getenv("VOICE_TEMPLATE_PARAM", "content")
# 语音外呼：TtsCode 是报备过的语音模板编号，CalledShowNumber 是控制台绑定的主叫号码
VOICE_TTS_CODE = os.getenv("VOICE_TTS_CODE", "")
VOICE_CALLED_SHOW = os.getenv("VOICE_CALLED_SHOW", "")
# 家属主动提醒总发站内信，可额外开启一个外部渠道。IVR 开场音引导老人按 1 报平安。
FAMILY_CHECKIN_REMINDER_CHANNEL = os.getenv("FAMILY_CHECKIN_REMINDER_CHANNEL", "").strip()
CHECKIN_VOICE_START_CODE = os.getenv("CHECKIN_VOICE_START_CODE", "").strip()
ALIYUN_VOICE_ENDPOINT = os.getenv("ALIYUN_VOICE_ENDPOINT", "https://dyvmsapi.aliyuncs.com/")
# 测试环境白名单（A3-25）：填了就只有这些号码真发，其余号码仍只记录，避免给真实居民发到测试短信
SMS_TEST_WHITELIST = os.getenv("SMS_TEST_WHITELIST", "")
# 公众号模板消息（A3-27）：居民要先走过公众号授权才有 openid。授权没做之前这个渠道发不出去。
WECHAT_APP_ID = os.getenv("WECHAT_APP_ID", "")
WECHAT_APP_SECRET = os.getenv("WECHAT_APP_SECRET", "")
WECHAT_TEMPLATE_ID = os.getenv("WECHAT_TEMPLATE_ID", "")


# 邻里社区、附近商圈演示照片（D-118，不进仓库；没放照片时演示数据不带照片）。测试服务器上放在仓库的
# backend/data/demo-photos/，deploy/compose/app.yml 只读挂进容器，重建容器不丢（D-234）
DEMO_PHOTOS_DIR = Path(os.getenv("DEMO_PHOTOS_DIR", str(BASE_DIR / "data" / "demo-photos")))


def has_demo_photos(folder: Path) -> bool:
    """演示照片放好了没有：目录里有 .jpg 才算。compose 挂载时目录总在，没放照片就是个空目录。"""
    return any(folder.glob("*.jpg"))

# 微信支付 v3 真实通道凭据（通过 .env 与挂载目录注入）
WECHAT_PAY_APP_ID = os.getenv("WECHAT_PAY_APP_ID", "").strip()
WECHAT_PAY_MCH_ID = os.getenv("WECHAT_PAY_MCH_ID", "").strip()
WECHAT_PAY_MCH_SERIAL_NO = os.getenv("WECHAT_PAY_MCH_SERIAL_NO", "").strip()
WECHAT_PAY_APIV3_KEY = os.getenv("WECHAT_PAY_APIV3_KEY", "").strip()
WECHAT_PAY_PRIVATE_KEY_PATH = os.getenv("WECHAT_PAY_PRIVATE_KEY_PATH", "").strip()
WECHAT_PAY_PUBLIC_KEY_ID = os.getenv("WECHAT_PAY_PUBLIC_KEY_ID", "").strip()
WECHAT_PAY_PUBLIC_KEY_PATH = os.getenv("WECHAT_PAY_PUBLIC_KEY_PATH", "").strip()
WECHAT_PAY_NOTIFY_URL = os.getenv("WECHAT_PAY_NOTIFY_URL", "https://app.aiszjt.com/api/payments/notify/wechat").strip()
