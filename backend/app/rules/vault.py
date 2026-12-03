"""家庭私档与急救卡规则（docs/rules/vault.md）。"""

from datetime import timedelta

CONSENT_VERSION = 1
BLOOD_TYPES = ("", "A型", "B型", "AB型", "O型", "Rh阴性", "暂不清楚")
LIST_MAX = 20
ALLERGY_MAX = 30
CONDITION_MAX = 40
MED_LOCATION_MAX = 80
ENTRY_GUIDE_MAX = 100
CONTACT_NAME_MAX = 24
CONTACT_RELATION_MAX = 16
CONTACT_PHONE_MAX = 20
OCR_IMAGE_COUNT = 2
OCR_IMAGE_BYTES = 4 * 1024 * 1024
OCR_IMAGE_SIDE = 4096
OCR_IMAGE_FORMATS = ("JPEG", "PNG", "WEBP")
DOCUMENT_MAX_MB = 20
DOCUMENT_QUOTA_BYTES = 2 * 1024**3
DOCUMENT_CATEGORIES = ("property", "identity", "insurance", "utility")
DOCUMENT_TITLE_MAX = 100
DOCUMENT_NOTE_MAX = 500
DOCUMENT_FILENAME_MAX = 200
PASSCODE_MIN_DIGITS = 4
PASSCODE_MAX_DIGITS = 12
PASSCODE_KDF_ITERATIONS = 600_000
PASSCODE_FAILURE_THRESHOLD = 3
PASSCODE_BACKOFF_INITIAL = 15
PASSCODE_BACKOFF_MAX = 300
PASSCODE_SESSION_MINUTES = 15

EMERGENCY_KINDS = ("sos", "fall")
EMERGENCY_TTL = timedelta(hours=2)
EMERGENCY_FIELDS = {
    "blood_type": "血型",
    "allergies": "严重过敏原",
    "no_known_allergy": "过敏情况",
    "conditions": "重要基础病",
    "implants": "体内植入物",
    "emergency_med_location": "急救药位置",
    "entry_guide": "应急入户指引",
    "emergency_contact": "紧急联系人",
    "active_medications": "本地在服药物",
}
EMERGENCY_CHANNELS = {"family": "家属应急授权", "duty": "本人预授权 · 当班实名调阅"}
EMERGENCY_END = {
    "closed": "告警已结案或解除",
    "expired": "两小时有效期已满",
    "withdrawn": "应急查看权限已收回",
    "consent": "本人已撤回健康信息同意",
}
