# D-127 PR 带证据：完成标准自动贴出、页面自动截图检查；周计划拆任务上看板

- 日期：2026-11-12
- 决定：
  - **PR 完成标准**（`pr-standard`，每个 PR 都跑）：按 PR 标题和描述「编号」一栏，从周计划 issue 取每一项 ✅ 后面的完成标准贴到 PR 评论里，审核时逐条对照。编号写错、没编号又没写完成标准、「怎么测的」为空，检查失败。完成标准以周计划 issue 为准，写得不清楚就改周计划那一行。
  - **页面自动检查**（`ui-check`，改到管理后台、居民端、商户端、`backend/`、`operator/backend/` 时跑）：用演示数据起中台和运营端，顺着导航把页面逐个打开截图，查白屏、页面报错、接口 5xx、横向溢出、显示出滚动条、手机端文字贴边（< 8px），截图和问题贴到 PR 评论，截图存 `ci-shots` 分支。页面不登记，从入口顺着链接找。
  - 管理后台和居民端一样，所有滚动区不显示滚动条（`web/admin/src/styles/base.css`），否则 `ui-check` 过不了。
  - **任务看板**：周计划照旧是总清单；`plan-split` 把一周还没勾的项拆成任务 issue（标签「任务」，挂周计划子任务，指派负责人），GitHub Projects 看板一项一张卡片，五列 Todo / Working / Blocked / Ready for Review / Done。PR 描述里由 CI 写 `Closes #任务`：PR 关联后卡片进 Ready for Review，合并后任务关闭进 Done；`plan-sync` 让任务关闭和周计划打勾双向同步，不用再手动去周计划勾。
  - 只用 Actions 自带的 `GITHUB_TOKEN`，不建个人令牌；看板的自动移动用 Projects 自带的 Workflows。
- 理由：要让 AI 夜里并行做小 PR、人早上只做「合不合」的决定，前提是每个 PR 自带「做到了什么」的证据，审核人不用一个个拉代码、开页面；同时要有一个能看出「谁在做、卡在哪、等谁审」的地方，issue 复选框只有勾和没勾两种状态。
  没选：周计划全部 1099 项一次拆成 issue（太多，拆当周和下周就够）；页面清单手工登记（新页面容易忘，顺着导航找不用维护）；看板状态用 Actions 写（个人项目的 Projects 不认 `GITHUB_TOKEN`，要另建长期个人令牌放进仓库密钥，风险大于收益）。
- 谁同意：用户（2026-11-12）、A；待 B 确认（`web/admin/src/styles/base.css` 归 B，PR 模板改了「完成标准」「截图」两栏的说明）
- 关联：`.github/plan/README.md`、`.github/ui-check/README.md`、`.github/pull_request_template.md`、CLAUDE.md 第 2 节；Issue #7～#14
