"""docs/rules/idphoto.md 与 app/rules/idphoto.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import idphoto as rules
from app.storage.buckets import BUCKETS

DOC = RulesDoc("idphoto")


def test_specs():
    rows = DOC.table("规格")
    names = {k: n for k, (n, *_rest) in rules.SPECS.items()}
    assert [r[0] for r in rows] == list(names.values())
    for (name, px, mm, bgs), (n, w, h, wm, hm, keys) in zip(rows, rules.SPECS.values(), strict=True):
        assert name == n
        assert px == f"{w}×{h}" and mm == f"{wm}×{hm}"
        assert bgs.split("、") == [rules.BACKGROUNDS[k][0] for k in keys]


def test_backgrounds():
    rows = DOC.table("底色")
    assert {n: c for n, c in rows} == dict(rules.BACKGROUNDS.values())


def test_sheet():
    table = {row[0]: row[1] for row in DOC.table("冲印版")}
    assert table["相纸"] == f"6 寸（{rules.SHEET_PX[0]}×{rules.SHEET_PX[1]} 像素）"
    assert table["间隔"] == f"{rules.SHEET_GAP_PX} 像素"


def test_pro():
    table = {row[0]: row[1] for row in DOC.table("职业形象照")}
    assert table["服装"].split("、") == list(rules.OUTFITS.values())
    assert table["尺寸"] == f"{rules.PRO_SIZE_PX[0]}×{rules.PRO_SIZE_PX[1]} 像素"


def test_quota_and_upload():
    assert DOC.table("次数")[0][1] == f"{rules.DAILY_MAX} 张"
    assert f"短边不到 {rules.PHOTO_MIN_SIDE} 像素" in DOC.section("怎么生成")
    assert BUCKETS["idphoto"].max_mb == rules.PHOTO_MAX_MB
