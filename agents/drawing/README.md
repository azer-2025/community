# AI 绘画的风格与样图

AI 绘画（`drawing`，B）不是对话智能体，这里放生图用的风格配置和出样图用的人像，由绘画接口读取：

| 文件 | 用在 | 计划表 |
|---|---|---|
| `avatar-styles.toml` | 卡通头像：照片 → 卡通风格头像，每种风格是万相人像风格重绘的一个预置编号（D-205） | B1-53 风格，B2-43 接口，B3-37 加了黏土、徽章 2 种 |
| `samples/` | 出样图用的人像（Unsplash，出处见 `samples/CREDITS.md`） | B1-53 |
| `avatar-samples-2026-11-04.jpg` | B1-53 验收的 10 张样图（每组上原图、下结果） | B1-53 |
| `card-templates.toml` | 节日贺卡：春节、元旦、生日 3 套模板，每套是一个预置风格编号 + 贺卡大字、颜色、默认祝福语 | B2-47 模板，B3-31 合成贺卡 |
| `animate-motions.toml` | 画作变动画：孩子的画 → 5 秒视频，3 种动法，每种是给万相图生视频的提示词 | B3-32 |

三个文件都由 `backend/app/services/drawing.py` 读取（`load_styles()`、`load_templates()`、`load_motions()`），写错了服务启动后第一次用绘画就报错，`backend/tests/test_drawing.py` 也会失败。

## 调试与样图

- 出 10 张样图（要 `DASHSCOPE_API_KEY`，`backend/` 下运行；风格和人像的搭配写在 `backend/app/services/drawing.py` 的 `SAMPLES`）。已出过的图会跳过，换了风格要重出先删旧图：

  ```powershell
  python -m app.services.drawing samples      # 存到 backend/data/ai/avatar-samples/，每张 0.12 元
  ```

- 单独试一种风格用 A 的命令行：`python -m app.ai.cli repaint <照片> --style 37`，编号见 `backend/app/ai/image.py` 的 `PORTRAIT_STYLES`。
- 人像只用 `samples/` 里的 Unsplash 照片，不用居民或同事的真实照片。
- 换了风格编号，在对应风格的 `note` 里记一句效果和为什么换。
- 万相人像风格重绘同一时间只能跑 1 个任务（整个账号），样图是一张一张顺序出的；B2-43 接口要排队。
