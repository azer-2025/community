# 修复、上色样例的出处

`restore/`、`colorize/` 各 10 张，是 `docs/prototype/album/img/` 里同名的演示照片（Unsplash，按 [Unsplash License](https://unsplash.com/license) 免费使用，出处见那边的 `CREDITS.md`）用程序做旧出来的，不是真的老照片：

- `restore/`：转黑白、褪色、发黄、颗粒，再加划痕、一道折痕、几个霉点（老照片修复 A4-31 用）；
- `colorize/`：只转黑白、褪色、轻微颗粒（黑白上色 A4-32 用）。

重新生成：`cd backend && python -m app.services.album make-fix-samples`（固定随机种子，出来一样）。
真跑百炼出前后对比图：`python -m app.services.album fix-samples`（要 `DASHSCOPE_API_KEY`，20 张约 3～5 元），对比图在 `backend/data/ai/album-fix-samples/`，打开里面的 `index.html` 一页看完。

不放居民或同事的真实照片。
