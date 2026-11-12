// 周计划复选框 ↔ 任务 issue 双向同步（D-127）：
//   - 任务 issue 关闭（PR 合并自动关闭，或手动关闭为「完成」）→ 周计划里对应一项打勾；重新打开 → 去掉勾；
//   - 在周计划里手动勾上 / 去掉某项 → 对应的任务 issue 关闭 / 重新打开（看板跟着进 Done / 回 Todo）。
// 用 GITHUB_TOKEN 改的东西不会再触发 workflow，所以两边互相改不会来回打转。
import { event, gh, markInWeeks, PLAN_LABEL, parseWeek, TASK_LABEL, taskCode, taskIssues } from './plan.mjs';

const ev = await event();
const { action, issue } = ev;
const labels = issue.labels.map((l) => l.name);

if (labels.includes(TASK_LABEL) && (action === 'closed' || action === 'reopened')) {
  const code = taskCode(issue.title);
  if (!code) {
    console.log(`#${issue.number} 标题不以编号开头，不同步`);
  } else if (action === 'closed' && issue.state_reason === 'not_planned') {
    console.log(`${code} 关闭为「不做」，周计划不打勾`);
  } else {
    const changed = await markInWeeks([code], action === 'closed');
    console.log(
      changed.length
        ? `周计划里 ${code} 已${action === 'closed' ? '打勾' : '去掉勾'}`
        : `${code} 周计划里已经是这个状态`,
    );
  }
} else if (labels.includes(PLAN_LABEL) && action === 'edited' && ev.changes?.body) {
  const before = Object.fromEntries(parseWeek(ev.changes.body.from).map((i) => [i.code, i.done]));
  const flipped = parseWeek(issue.body).filter((i) => i.code in before && before[i.code] !== i.done);
  if (!flipped.length) {
    console.log('没有勾选变化');
  } else {
    const tasks = await taskIssues();
    for (const item of flipped) {
      const task = tasks[item.code];
      if (!task) continue;
      if (item.done && task.state === 'open') {
        await gh('PATCH', `/{repo}/issues/${task.number}`, { state: 'closed', state_reason: 'completed' });
        console.log(`${item.code} 在周计划里勾上了，关闭 #${task.number}`);
      } else if (!item.done && task.state === 'closed') {
        await gh('PATCH', `/{repo}/issues/${task.number}`, { state: 'open' });
        console.log(`${item.code} 在周计划里去掉了勾，重新打开 #${task.number}`);
      }
    }
  }
} else {
  console.log(`#${issue.number} ${action}：不需要同步`);
}
