export type PlanTask = { title: string; done: boolean };

const MAX_TASKS = 20;
const MAX_TASK_TEXT = 200;

/** Local demo only: turn explicit lines or semicolon-separated items into a preview, not an AI result. */
export function draftTasks(content: string, previous: readonly PlanTask[] = []): PlanTask[] {
  const titles = content
    .split(/[\r\n；;]+/u)
    .map((part) =>
      Array.from(part.trim().replace(/^(?:[-•]\s*|\d+[.、)）]\s*|\[[ xX]\]\s*)/u, ''))
        .slice(0, MAX_TASK_TEXT)
        .join('')
        .trim(),
    )
    .filter(Boolean);
  const known = new Map(previous.map(({ title, done }) => [title, done]));
  return [...new Set(titles)].slice(0, MAX_TASKS).map((title) => ({ title, done: known.get(title) === true }));
}
