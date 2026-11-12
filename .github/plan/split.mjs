// 把某一周还没勾的计划项拆成任务 issue（D-127），看板上一项一张卡片。手动运行：Actions → plan-split → 填周次。
// 任务 issue：标题「编号 功能 · 功能点」，正文是做法、✅ 完成标准、工时、依赖；指派给该段负责人；
// 挂成周计划 issue 的子任务。已经拆过的编号（有同编号的任务 issue）跳过，可以重复运行。
import { gh, parseWeek, TASK_LABEL, taskIssues, weekIssues } from './plan.mjs';

const BLOCKED_LABEL = '卡住';
const LABELS = [
  { name: TASK_LABEL, color: '3370ff', description: '周计划拆出来的一项（看板卡片），PR 合并后自动关闭' },
  { name: BLOCKED_LABEL, color: 'e5484d', description: '做不下去了：在评论里写原因，看板拖到 Blocked' },
];

const week = Number(process.env.WEEK);
if (!(week >= 1 && week <= 8)) throw new Error(`周次要填 1～8，现在是「${process.env.WEEK}」`);

const existing = new Set((await gh('GET', '/{repo}/labels?per_page=100')).map((l) => l.name));
for (const label of LABELS) if (!existing.has(label.name)) await gh('POST', '/{repo}/labels', label);

const weekIssue = (await weekIssues())[week];
if (!weekIssue) throw new Error(`找不到 W${week} 的周计划 issue（标签「计划」、标题以「W${week}（」开头）`);
const tasks = await taskIssues();
const todo = parseWeek(weekIssue.body).filter((i) => !i.done && !tasks[i.code]);
console.log(`W${week}（#${weekIssue.number}）要拆 ${todo.length} 项`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const item of todo) {
  const body = [
    `**所属**：#${weekIssue.number}`,
    '',
    `**做法**：${item.how || '见周计划'}`,
    '',
    `**✅ 完成标准**：${item.standard}`,
    '',
    `**工时**：${item.hours || '—'}${item.deps ? `　**依赖**：${item.deps}` : ''}`,
    '',
    '---',
    `开 PR 时标题或描述「编号」一栏写 \`${item.code}\`，CI 会把 PR 关联到这里：PR 合并后本 issue 自动关闭，`,
    `周计划里这一项自动打勾。做不下去了就打上「${BLOCKED_LABEL}」标签并在评论里写原因。`,
  ].join('\n');
  const issue = await gh('POST', '/{repo}/issues', {
    title: `${item.code} ${item.title}`,
    body,
    labels: [TASK_LABEL],
    assignees: item.owners,
  });
  await gh('POST', `/{repo}/issues/${weekIssue.number}/sub_issues`, { sub_issue_id: issue.id });
  console.log(`#${issue.number} ${item.code} ${item.title}`);
  await sleep(1500); // GitHub 对连续建 issue 有频率限制
}
