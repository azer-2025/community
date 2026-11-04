# AI 绘画的提示词

AI 绘画（`drawing`，B）不是对话智能体，这里只放给通义万相生图用的提示词，由绘画接口读取：

| 文件 | 用在 | 计划表 |
|---|---|---|
| `avatar-styles.toml` | 卡通头像：照片 → 卡通风格头像 | B1-53 提示词，B2-43 接口，B3-37 再加 2 种风格 |

节日贺卡模板（B2-47）、画作变动画（B3-32）的提示词做到时再加文件。

## 调试与样图

- 出 10 张样图（B1-53 验收，要 `DASHSCOPE_API_KEY`，`backend/` 下运行；风格和照片的搭配写在 `backend/app/services/drawing.py` 的 `SAMPLES`）：

  ```powershell
  python -m app.services.drawing samples      # 存到 backend/data/ai/avatar-samples/
  ```

- 单独试一种写法用 A 的命令行：`python -m app.ai.cli edit <照片> "<prompt>" --function stylization_all --strength 0.6`。
- 样图用 `docs/prototype/album/img/` 里的 Unsplash 人像（`f-*.jpg`，出处见同目录 `CREDITS.md`），不用居民或同事的真实照片。
- 改了提示词或 `strength`，在对应风格的 `note` 里记一句改了什么、为什么。
