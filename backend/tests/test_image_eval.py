"""配图评测的判分逻辑（D-237）：关键词判定不能让「认成别的东西」混过去，也不能把「认不出」当成对。"""

from app.agent import image_eval


def test_judge_accepts_expected_word():
    ok, hits = image_eval.judge("一节藕", ["藕"], ["萝卜", "山药"])
    assert ok and hits == ["藕"]


def test_judge_rejects_confusion_even_if_must_also_hits():
    """「藕片和萝卜拼盘」这种回答同时命中两边：认成了别的东西就算错，must_not 优先。"""
    ok, hits = image_eval.judge("切好的藕片和白萝卜", ["藕"], ["萝卜"])
    assert not ok and hits == ["萝卜"]


def test_judge_rejects_unidentified():
    ok, hits = image_eval.judge("看不出来是什么", ["藕"], ["萝卜"])
    assert not ok and hits == []


def test_judge_is_substring_based_on_purpose():
    """判分是粗筛：只要出现「面」就算认成了面，具体对不对由人看报告复议。"""
    assert image_eval.judge("一碗拌面", ["面"], ["粥"])[0]
    assert not image_eval.judge("一碗粥", ["面"], ["粥"])[0]


def test_load_items_reads_repo_dataset():
    """评测集要能读进来，并且每题都写了 must / must_not，否则判分无从下手。"""
    items = image_eval.load_items()
    assert len(items) >= 15
    assert len({i["id"] for i in items}) == len(items)  # 题号不能重复
    for item in items:
        assert item["must"] and item["must_not"], item["id"]
        assert item["product"] and item["category"], item["id"]


def test_dry_run_prompt_uses_production_function():
    """评测用的提示词必须和商户端点「配图」是同一个函数产的，否则量出来的不是线上的东西。"""
    item = image_eval.load_items()[0]
    prompt = image_eval.prompt_of(item)
    assert "写实摄影风格" in prompt and "画面主体" in prompt
    assert item["product"] not in prompt  # 提示词里不该出现商品名（画不准的根源）
