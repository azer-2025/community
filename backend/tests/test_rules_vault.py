from pathlib import Path

from app.rules import vault as rules
from app.rules.eldercare import ALERT_KIND
from app.storage.buckets import BUCKETS
from app.storage.kinds import KINDS

DOC = (Path(__file__).resolve().parents[2] / "docs" / "rules" / "vault.md").read_text(encoding="utf-8")


def test_vault_rules_match_documentation():
    limits = {
        "健康信息单独同意书版本": str(rules.CONSENT_VERSION),
        "血型": "、".join(t or "空" for t in rules.BLOOD_TYPES),
        "过敏原、基础病、植入物每项清单最多": f"{rules.LIST_MAX} 条",
        "单个过敏原最多": f"{rules.ALLERGY_MAX} 字",
        "单个基础病或植入物最多": f"{rules.CONDITION_MAX} 字",
        "急救药存放位置最多": f"{rules.MED_LOCATION_MAX} 字",
        "应急入户指引最多": f"{rules.ENTRY_GUIDE_MAX} 字",
        "紧急联系人姓名最多": f"{rules.CONTACT_NAME_MAX} 字",
        "紧急联系人关系最多": f"{rules.CONTACT_RELATION_MAX} 字",
        "紧急联系人电话最多": f"{rules.CONTACT_PHONE_MAX} 字",
        "每次最多": f"{rules.OCR_IMAGE_COUNT} 张",
        "单张大小最多": f"{rules.OCR_IMAGE_BYTES // (1024 * 1024)} MB",
        "单张长边最多": f"{rules.OCR_IMAGE_SIDE} 像素",
        "静态照片格式": "、".join(rules.OCR_IMAGE_FORMATS),
        "告警类型": "、".join(ALERT_KIND[kind] for kind in rules.EMERGENCY_KINDS),
        "授权最长有效期": f"{rules.EMERGENCY_TTL.total_seconds() / 3600:g} 小时",
        "调阅渠道": "、".join(rules.EMERGENCY_CHANNELS.values()),
        "可调阅字段": "、".join(rules.EMERGENCY_FIELDS.values()),
        "证件原件大小最多": f"{rules.DOCUMENT_MAX_MB} MB",
        "每个房屋住户组配额": f"{rules.DOCUMENT_QUOTA_BYTES // 1024**3} GB",
        "证件类型": "、".join(KINDS[kind].label.split()[0] for kind in BUCKETS["vault"].kinds),
        "证件分类键": "、".join(rules.DOCUMENT_CATEGORIES),
        "证件标题最多": f"{rules.DOCUMENT_TITLE_MAX} 字",
        "证件备注最多": f"{rules.DOCUMENT_NOTE_MAX} 字",
    }
    for label, value in limits.items():
        assert f"| {label} | {value} |" in DOC
