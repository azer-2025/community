"""AI 绘画的头像风格文件（agents/drawing/avatar-styles.toml，B1-53）。"""

import pytest

from app.ai import image
from app.services import drawing


def test_styles_file() -> None:
    styles = drawing.load_styles()
    assert len(styles) >= 3, "B1-53 要 3 种卡通风格"
    for style in styles.values():
        assert 0 < len(style.name) <= 6, f"{style.key} 的显示名要 1～6 个字"
        assert style.style_index in image.PORTRAIT_STYLES


def test_samples_use_known_styles_and_photos() -> None:
    styles = drawing.load_styles()
    assert len(drawing.SAMPLES) == 10, "B1-53 验收要 10 张样图"
    for key, photo in drawing.SAMPLES:
        assert key in styles
        assert (drawing.SAMPLE_PHOTOS / f"{photo}.jpg").is_file()


def test_bad_style_rejected(tmp_path) -> None:
    bad = tmp_path / "styles.toml"
    bad.write_text('[[style]]\nkey = "x"\nname = "x"\nstyle_index = -1\n', encoding="utf-8")
    with pytest.raises(ValueError, match="style_index"):
        drawing.load_styles(bad)


def test_templates_file() -> None:
    templates = drawing.load_templates()
    assert [t.name for t in templates.values()] == ["春节", "元旦", "生日"], "B2-47 要春节、元旦、生日 3 套"
    for t in templates.values():
        assert t.style_index in image.PORTRAIT_STYLES


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (("style_index = 14", "style_index = -1"), "style_index"),
        (('paper = "#f6e3dc"', 'paper = "red"'), "#rrggbb"),
        (('name = "春节"', 'name = "中国传统春节"'), "1～4 个字"),
        (('  "给您拜年啦！祝您福气满满，笑口常开。",\n', ""), "3 句"),
    ],
)
def test_bad_template_rejected(tmp_path, change, message) -> None:
    text = drawing.TEMPLATES_FILE.read_text(encoding="utf-8")
    assert change[0] in text
    bad = tmp_path / "templates.toml"
    bad.write_text(text.replace(change[0], change[1], 1), encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        drawing.load_templates(bad)
