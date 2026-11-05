"""政策库规则（docs/rules/policy.md）：对象、主题、区域、发放方式、状态流转、结构化条件的字段与比较方式。

条目格式见 docs/policy.md；这里是代码要用来校验的取值。
"""

from dataclasses import dataclass

# 对象 → 编号前缀：R0001（居民）、E0001（企业）
AUDIENCES = {"居民": "R", "企业": "E"}

TOPICS = {
    "居民": ("补贴", "医保", "社保", "公积金", "养老", "残疾人", "就业", "教育", "住房", "其他"),
    "企业": ("资质认定", "稳岗就业", "人才", "科技创新", "融资", "税费", "其他"),
}
REGIONS = ("全国", "湖北省", "武汉市", "汉阳区")
PAYOUTS = ("一次性", "按月", "按年", "报销", "减免", "其他")
SOURCES = tuple(f"S{i:02d}" for i in range(1, 15))  # docs/policy.md 第 1 节来源清单
CHANNEL_MODES = ("线上", "线下")
IMPORT_MAX_MB = 5  # 政策 Excel 导入（B2-39）

# 状态 → 可以改成的状态
STATUS_FLOW = {
    "草稿": ("待核对",),
    "待核对": ("上架", "草稿"),
    "上架": ("下架",),
    "下架": ("待核对",),
}
PUBLISHED = "上架"  # 只有这个状态在居民端、企业端显示，写进知识库

# 结构化条件的比较方式
OPS = {
    "=": "等于",
    "≠": "不等于",
    "≥": "不小于",
    "≤": "不大于",
    "在其中": "是其中之一，值用「、」分隔",
    "有": "有这一项，值空表示有任意一项",
    "没有": "没有这一项，值空表示一项都没有",
}


@dataclass(frozen=True)
class ConditionField:
    kind: str  # 数字 / 单选 / 多选 / 文字
    ops: tuple[str, ...]
    values: str  # 数字是单位；单选、多选是可选的值，用「、」分隔；文字是说明

    @property
    def options(self) -> tuple[str, ...]:
        return tuple(self.values.split("、")) if self.kind in ("单选", "多选") else ()


NUMBER = ("≥", "≤", "=", "≠")
CHOICE = ("=", "≠", "在其中")
MULTI = ("有", "没有", "在其中")

FIELDS = {
    "居民": {
        "年龄": ConditionField("数字", NUMBER, "周岁"),
        "户籍": ConditionField("单选", CHOICE, "汉阳区、武汉市其他区、湖北省其他市、省外"),
        "家里有老人": ConditionField("数字", ("≥", "≤"), "周岁"),
        "家里有孩子": ConditionField("数字", ("≥", "≤", "有", "没有"), "周岁"),
        "医保": ConditionField("单选", CHOICE, "职工医保、居民医保、没参保、不清楚"),
        "养老保险": ConditionField("单选", CHOICE, "职工养老、居民养老、已退休领取、没参保、不清楚"),
        "身份": ConditionField(
            "多选", MULTI, "低保、低收入、特困、残疾、优抚对象、退役军人、独生子女父母、失业登记、灵活就业"
        ),
        "残疾等级": ConditionField("单选", CHOICE, "一级、二级、三级、四级"),
        "家庭人均月收入": ConditionField("单选", CHOICE, "低于低保标准、低保标准～2 倍、2 倍以上、不填"),
        "住房": ConditionField("单选", CHOICE, "自有住房、租房、无房"),
        "公积金": ConditionField("单选", CHOICE, "在缴、没缴、不清楚"),
    },
    "企业": {
        "注册地": ConditionField("单选", CHOICE, "汉阳区、武汉市其他区、武汉市外"),
        "成立年限": ConditionField("数字", NUMBER, "年"),
        "行业": ConditionField("文字", CHOICE, "国民经济行业分类门类"),
        "职工人数": ConditionField("数字", NUMBER, "人"),
        "上年营业收入": ConditionField("数字", NUMBER, "万元"),
        "研发费用占比": ConditionField("数字", NUMBER, "%"),
        "知识产权": ConditionField("多选", MULTI, "发明专利、实用新型、软件著作权"),
        "已有资质": ConditionField(
            "多选", MULTI, "高新技术企业、科技型中小企业、专精特新中小企业、专精特新小巨人、创新型中小企业"
        ),
        "信用": ConditionField("单选", CHOICE, "正常、有失信记录"),
    },
}
