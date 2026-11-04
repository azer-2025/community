"""AI 绘画的头像风格文件（agents/drawing/avatar-styles.toml，B1-53）。"""

import pytest

from app.services import drawing


def test_styles_file() -> None:
    styles = drawing.load_styles()
    assert len(styles) >= 3, "B1-53 要 3 种卡通风格"
    for style in styles.values():
        assert 0 < len(style.name) <= 6, f"{style.key} 的显示名要 1～6 个字"
        assert "保留" in style.prompt, f"{style.key} 的提示词要写明保留本人哪些特征"


def test_samples_use_known_styles_and_photos() -> None:
    styles = drawing.load_styles()
    assert len(drawing.SAMPLES) == 10, "B1-53 验收要 10 张样图"
    for key, photo in drawing.SAMPLES:
        assert key in styles
        assert (drawing.SAMPLE_PHOTOS / f"{photo}.jpg").is_file()


def test_bad_style_rejected(tmp_path) -> None:
    bad = tmp_path / "styles.toml"
    bad.write_text(
        '[[style]]\nkey = "x"\nname = "x"\nfunction = "repaint"\nstrength = 0.5\nprompt = "保留"\n', encoding="utf-8"
    )
    with pytest.raises(ValueError, match="function"):
        drawing.load_styles(bad)
