// PR 完成标准检查（D-127）：PR 做的是计划里哪几项、每项的完成标准是什么，贴到 PR 评论里给审核人对照；
// 并把 PR 关联到对应的任务 issue（描述里写 Closes #N，合并后任务自动关闭、看板进 Done、周计划自动打勾）。
// 不通过的情况：
//   - 编号在周计划 issue 里找不到；
//   - 没有计划编号的 PR（标题「类型: 摘要」）没在描述里写「完成标准」；
//   - 描述里「怎么测的」是空的。
import { codesIn, event, gh, parseWeek, taskIssues, weekIssues } from './plan.mjs';

const MARK = '<!-- pr-standard -->';
const LINK_START = '<!-- 关联任务（CI 自动维护，不用手改） -->';
const LINK_END = '<!-- /关联任务 -->';

const { pull_request: pr } = await event();
const body = pr.body ?? '';
const lines = body.split('\n');
const field = (name) =>
  lines
    .find((l) => l.replace(/^[-*]\s*/, '').startsWith(name))
    ?.replace(/^[-*]\s*/, '')
    .slice(name.length)
    .replace(/^[（(][^）)]*[）)]/, '')
    .replace(/^[:：]\s*/, '')
    .trim() ?? '';

function section(title) {
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end))
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*-\s*$/gm, '')
    .trim();
}

// 编号只认标题和描述里「编号」那一行：描述别处提到的编号（比如「影响到 B3-01 的页面」）不算本 PR 做的
const codes = codesIn(`${pr.title}\n${field('编号')}`);
const errors = [];
const rows = [];
const links = [];

if (codes.length) {
  const weeks = await weekIssues();
  const items = Object.fromEntries(
    Object.values(weeks).flatMap((w) => parseWeek(w.body).map((i) => [i.code, { ...i, week: w.number }])),
  );
  const tasks = await taskIssues();
  for (const code of codes) {
    const item = items[code];
    if (!item) {
      errors.push(`编号 \`${code}\` 在周计划 issue 里找不到，检查是不是写错了`);
      continue;
    }
    const task = tasks[code];
    if (task?.state === 'open') links.push(task.number);
    const where = task ? `#${task.number}` : `#${item.week}`;
    rows.push(`| ${code} | ${item.title} | ${item.standard} | ${item.done ? '已勾' : '未勾'} · ${where} |`);
  }
} else {
  const standard = field('完成标准');
  if (!standard) errors.push('这个 PR 没有计划编号，要在描述的「完成标准」一栏写清做到什么算完成');
  else rows.push(`| — | ${pr.title} | ${standard} | — |`);
}
if (!section('怎么测的'))
  errors.push('描述里「怎么测的」是空的：写跑了哪些命令、点了哪些页面、结果如何，没测的写明没测');

// 描述里维护一段 Closes #N，把 PR 关联到任务 issue
const block = links.length ? `${LINK_START}\n${links.map((n) => `Closes #${n}`).join('\n')}\n${LINK_END}` : '';
const stripped = body.replace(new RegExp(`\\n*${LINK_START}[\\s\\S]*?${LINK_END}`), '').trimEnd();
const newBody = block ? `${stripped}\n\n${block}\n` : `${stripped}\n`;
if (newBody.trim() !== body.trim()) await gh('PATCH', `/{repo}/pulls/${pr.number}`, { body: newBody });

const comment = [
  MARK,
  '## 完成标准',
  '',
  errors.length ? `❌ ${errors.join('\n❌ ')}` : '审核时逐条对照：每一项的完成标准都要在「怎么测的」或截图里看得到。',
  '',
  ...(rows.length ? ['| 编号 | 功能点 | ✅ 完成标准 | 计划 |', '|---|---|---|---|', ...rows] : []),
  '',
  '<sub>编号取自 PR 标题和描述里「编号」一栏；完成标准取自周计划 issue 里 ✅ 后面那句，要改就改周计划。</sub>',
].join('\n');
const comments = await gh('GET', `/{repo}/issues/${pr.number}/comments?per_page=100`);
const old = comments.find((c) => c.body.startsWith(MARK));
if (old) await gh('PATCH', `/{repo}/issues/comments/${old.id}`, { body: comment });
else await gh('POST', `/{repo}/issues/${pr.number}/comments`, { body: comment });

console.log(comment);
if (errors.length) {
  for (const e of errors) console.log(`::error::${e}`);
  process.exit(1);
}
