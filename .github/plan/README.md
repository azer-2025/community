# 周计划、任务看板与 PR 完成标准（D-127）

周计划 issue（标签「计划」，#7～#14）照旧是总清单。下面三件事由 CI 自动做，脚本都在本目录，只用 Node 自带的功能，不装依赖。

## 1. 拆任务：周计划一项 → 一个任务 issue（`plan-split`）

Actions → `plan-split` → Run workflow → 填周次。这一周还没勾的项各建一个任务 issue：

- 标题「编号 功能 · 功能点」，正文是做法、✅ 完成标准、工时、依赖；
- 标签「任务」，指派给周计划里那一段的负责人，挂成周计划 issue 的子任务；
- 已经拆过的编号跳过，可以重复运行。

看板「汉阳澍任务看板」（GitHub Projects）自动收进所有标签为「任务」的 issue，一项一张卡片。

## 2. 看板怎么动

| 列 | 怎么进去 |
|---|---|
| Todo | 拆出来的任务自动进 |
| Working | 开工时手动拖进来；或者开草稿 PR |
| Blocked | 打上「卡住」标签、评论里写原因，再拖进来 |
| Ready for Review | PR 关联到任务时自动进（CI 在 PR 描述里写了 Closes #任务） |
| Done | PR 合并进 main，任务自动关闭后自动进 |

自动移动靠看板自带的 Workflows（看板右上角 ⋯ → Workflows），要开这几条：Auto-add to project（过滤 `is:issue label:任务`）、Item closed、Pull request linked to issue、Pull request merged、Item reopened。

## 3. 周计划和任务双向同步（`plan-sync`）

- 任务 issue 关闭（PR 合并自动关闭，或手动关闭为「完成」）→ 周计划里那一项自动打勾；重新打开 → 去掉勾。关闭为「不做」（not planned）不打勾。
- 在周计划里手动勾上或去掉某一项 → 对应的任务 issue 跟着关闭或重新打开。

## 4. PR 完成标准（`pr-standard`）

PR 标题或描述「编号」一栏写了编号（`A3-07`，区间写 `A3-07～A3-09`），CI 就去周计划里找每一项 ✅ 后面的完成标准，贴到 PR 评论里给审核人逐条对照，并在描述末尾写上 `Closes #任务`。以下情况失败：

- 编号在周计划里找不到；
- 没有编号的 PR（标题「类型: 摘要」）没在描述里写「完成标准」；
- 描述里「怎么测的」是空的。

完成标准写得不清楚（比如「清单完整」），就直接改周计划 issue 里那一行，下次 PR 更新时评论跟着变。
