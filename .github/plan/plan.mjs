// 周计划 issue（标签「计划」，#7～#14）与任务 issue（标签「任务」）的共用工具（D-127）。
// 周计划每一项一行：- [ ] **A3-07** 功能 · 功能点 — 具体做法；✅ 完成标准；工时；⛓ 依赖
// 分三段，段标题里写负责人：### 成员 A …（@azer-2025）、### 成员 B …（@hshadccca）、### 两人协同 …（@… @…）
// 只用 Node 自带的 fetch，不装依赖；令牌用 Actions 自带的 GITHUB_TOKEN。

export const PLAN_LABEL = '计划';
export const TASK_LABEL = '任务';

const ITEM = /^(\s*- \[)( |x)(\] \*\*)((?:AB|A|B)[1-8]-\d{2})(\*\*)(.*)$/;

/** 计划表编号：A3-07、B5-24、AB4-02 */
export const CODE = /(?<![A-Za-z0-9])(AB|A|B)([1-8])-(\d{2})(?:\s*[～~–]\s*(?:(?:AB|A|B)[1-8]-)?(\d{2}))?/g;

/** 从 PR 标题、描述里找出所有编号；「A2-53～A2-55」「A3-47～50」展开成每一项 */
export function codesIn(text) {
  const out = new Set();
  for (const m of text.matchAll(CODE)) {
    const [, who, week, from, to] = m;
    const last = to ? Number(to) : Number(from);
    for (let n = Number(from); n <= Math.max(last, Number(from)); n += 1)
      out.add(`${who}${week}-${String(n).padStart(2, '0')}`);
  }
  return [...out];
}

const plainText = (s) => s.replace(/\\([\\_*`[\]#|~>-])/g, '$1').trim();

/** 解析一行计划项；不是计划项返回 null */
export function parseItem(line) {
  const m = line.match(ITEM);
  if (!m) return null;
  const rest = plainText(m[6]);
  const [head, ...tail] = rest.split('；');
  const [what, how = ''] = head.split(' — ');
  const field = (mark) =>
    tail
      .find((t) => t.trim().startsWith(mark))
      ?.trim()
      .slice(mark.length)
      .trim() ?? '';
  return {
    code: m[4],
    done: m[2] === 'x',
    title: what.trim(),
    how: how.trim(),
    standard: field('✅'),
    hours: tail.find((t) => /^\s*[\d.]+h/.test(t))?.trim() ?? '',
    deps: field('⛓'),
  };
}

/** 一个周计划正文里的全部计划项，带上所在段落的负责人（@账号） */
export function parseWeek(body) {
  const items = [];
  let owners = [];
  for (const line of body.split('\n')) {
    if (line.startsWith('### ')) owners = [...line.matchAll(/@([A-Za-z0-9-]+)/g)].map((m) => m[1]);
    const item = parseItem(line);
    if (item) items.push({ ...item, owners });
  }
  return items;
}

/** 把正文里某些编号改成勾上 / 不勾；返回新正文（没变化就原样返回） */
export function setDone(body, codes, done) {
  const want = new Set(codes);
  return body
    .split('\n')
    .map((line) => {
      const m = line.match(ITEM);
      if (!m || !want.has(m[4])) return line;
      return `${m[1]}${done ? 'x' : ' '}${m[3]}${m[4]}${m[5]}${m[6]}`;
    })
    .join('\n');
}

/** 任务 issue 的标题以编号开头：「A3-07 居民端接口约定 · 接口清单」 */
export const taskCode = (title) => title.match(/^((?:AB|A|B)[1-8]-\d{2})\s/)?.[1] ?? null;

/** 编号属于第几周（周计划标题以「W3（」开头） */
export const weekOf = (code) => Number(code.match(/[1-8]/)[0]);

// ---------- GitHub 接口 ----------

const API = process.env.GITHUB_API_URL ?? 'https://api.github.com'; // Actions 里自带这个变量
const REPO = process.env.GITHUB_REPOSITORY;

export async function gh(method, path, body) {
  const r = await fetch(`${API}${path.replace('{repo}', `repos/${REPO}`)}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} 返回 ${r.status}：${await r.text()}`);
  return r.status === 204 ? null : r.json();
}

/** 按标签取全部 issue（不含 PR），open 和 closed 都要 */
export async function issuesWithLabel(label) {
  const out = [];
  for (let page = 1; ; page += 1) {
    const rows = await gh(
      'GET',
      `/{repo}/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&page=${page}`,
    );
    out.push(...rows.filter((i) => !i.pull_request));
    if (rows.length < 100) return out;
  }
}

/** 周计划 issue：{ 周次: issue } */
export async function weekIssues() {
  const weeks = {};
  for (const i of await issuesWithLabel(PLAN_LABEL)) {
    const w = i.title.match(/^W([1-8])（/)?.[1];
    if (w) weeks[Number(w)] = i;
  }
  return weeks;
}

/** 任务 issue：{ 编号: issue } */
export async function taskIssues() {
  const tasks = {};
  for (const i of await issuesWithLabel(TASK_LABEL)) {
    const code = taskCode(i.title);
    if (code) tasks[code] = i;
  }
  return tasks;
}

/** 在周计划里勾上 / 去掉若干编号；返回实际改了的编号 */
export async function markInWeeks(codes, done) {
  const weeks = await weekIssues();
  const changed = [];
  for (const [w, issue] of Object.entries(weeks)) {
    const mine = codes.filter((c) => weekOf(c) === Number(w));
    if (!mine.length) continue;
    const body = setDone(issue.body, mine, done);
    if (body === issue.body) continue;
    await gh('PATCH', `/{repo}/issues/${issue.number}`, { body });
    changed.push(...mine.filter((c) => parseWeek(issue.body).find((i) => i.code === c)?.done !== done));
  }
  return changed;
}

export async function event() {
  const { readFileSync } = await import('node:fs');
  return JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
}
