from rules_doc import RulesDoc

from app.rules import health_archive as rules


def test_archive_fields():
    assert dict(RulesDoc("health_archive").table("字段限制")) == {
        "性别选项": "、".join(rules.SEXES.values()),
        "血型选项": "、".join(rules.BLOOD_TYPES.values()),
        "身高": f"{rules.HEIGHT_MIN}～{rules.HEIGHT_MAX} 厘米",
        "体重": f"{rules.WEIGHT_MIN}～{rules.WEIGHT_MAX} 千克",
        "过敏史": f"最多 {rules.SHORT_MAX} 字",
        "既往病史及用药": f"每项最多 {rules.TEXT_MAX} 字",
    }
