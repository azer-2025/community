// 把 check.mjs 的 result.json 写成 PR 评论（Markdown）：先列有问题的页，再按端折叠放全部截图。
// 用法：node report.mjs <result.json> <截图网址前缀> <提交号>  → 输出到标准输出
import { readFileSync } from 'node:fs';

const [file, imgBase, sha] = process.argv.slice(2);
const { apps } = JSON.parse(readFileSync(file, 'utf8'));
const pages = apps.flatMap((a) => a.pages.map((p) => ({ ...p, app: a.name })));
const bad = pages.filter((p) => !p.ok);
const img = (p, width) => `<img src="${imgBase}/${p.file}?raw=true" width="${width}">`;

const out = ['<!-- ui-check -->', `## 页面自动检查 · ${sha.slice(0, 7)}`, ''];
out.push(
  bad.length
    ? `❌ 共 ${pages.length} 页，**${bad.length} 页有问题**，改好后再请对方审。`
    : `✅ 共 ${pages.length} 页，全部通过（白屏、页面报错、接口 5xx、横向溢出、滚动条、手机端文字贴边）。`,
  '',
);
if (bad.length) {
  out.push('| 端 | 页面 | 问题 |', '|---|---|---|');
  for (const p of bad) out.push(`| ${p.app} | \`${p.path}\` | ${p.problems.join('<br>').replaceAll('|', '\\|')} |`);
  out.push('');
  for (const p of bad) out.push(`**${p.app} \`${p.path}\`**`, '', img(p, 360), '');
}
for (const a of apps) {
  out.push(`<details><summary>${a.name} · ${a.pages.length} 页截图</summary>`, '');
  for (const p of a.pages) out.push(`${p.ok ? '✅' : '❌'} \`${p.path}\``, '', img(p, 300), '');
  out.push('</details>', '');
}
out.push('<sub>本地重跑：见 `.github/ui-check/README.md`。截图存在 `ci-shots` 分支，PR 合并后可以删。</sub>');
console.log(out.join('\n'));
