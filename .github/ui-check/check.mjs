// 页面自动检查（截图 + 机器能判的问题）：PR 改到哪个端，就把那个端的页面逐个打开、截图、检查。
// 用法：node check.mjs --base http://127.0.0.1:8100 --apps admin,resident,merchant --out shots
// 页面不用登记：从入口页出发，顺着导航（左侧菜单、底部标签）里的链接逐个打开；居民端另加每个服务的 /r/s/<目录>/。
// 检查项（任何一项不过就算失败，退出码 1）：
//   白屏、页面脚本报错、控制台报错、接口 5xx、横向溢出、显示出滚动条、手机端文字贴边（左右没留间距）。
// 结果写到 <out>/result.json，截图 <out>/<端>/<序号>.png。
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { inspect } from './inspect.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PASSWORD = 'Hys@2026'; // 演示账号密码（backend/app/seed/_common.py），只在 DEV_MODE=1 的库里有
const MERCHANT_PHONE = '13900000101'; // 演示数据里第一家已入驻商户的店长（backend/app/seed/merchant.py）
const MAX_PAGES = 40; // 每个端最多看几页，防止链接越找越多
const EDGE = 8; // 手机端文字离屏幕左右边缘至少多少 px（页面要留左右间距）

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((s) => s.trim().split(/\s+/)),
);
const BASE = args.base ?? 'http://127.0.0.1:8100';
const OUT = resolve(args.out ?? 'shots');
const APPS = (args.apps ?? 'admin,resident,merchant').split(',').filter(Boolean);

async function post(path, body) {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path} 返回 ${r.status}：${await r.text()}`);
  return r.json();
}

/** 每个端：入口、手机还是电脑尺寸、怎么拿令牌、令牌存在 localStorage 的哪个键、哪些地址算本端 */
const APP_DEFS = {
  admin: {
    name: '管理后台',
    mobile: false,
    entries: () => ['/'],
    tokenKey: 'hys-admin-token',
    own: (p) => !/^\/(r|m|api)\//.test(p),
    login: async () => (await post('/api/auth/login', { username: 'admin', password: PASSWORD })).token,
  },
  resident: {
    name: '居民端',
    mobile: true,
    entries: () => {
      const dir = join(REPO, 'web/resident/src/services');
      const services = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
      return ['/r/demo/', ...services.map((d) => `/r/s/${d.name}/`)];
    },
    tokenKey: 'hys-resident-token',
    own: (p) => p.startsWith('/r/'),
    login: async () => {
      const html = await (await fetch(`${BASE}/api/dev/demo-login`)).text();
      const token = html.match(/"hys-resident-token",\s*"([^"]+)"/)?.[1];
      if (!token) throw new Error(`/api/dev/demo-login 没给出居民令牌：${html.slice(0, 200)}`);
      return token;
    },
  },
  merchant: {
    name: '商户端',
    mobile: true,
    entries: () => ['/m/'],
    tokenKey: 'hys-merchant-token',
    own: (p) => p.startsWith('/m/'),
    login: async () => {
      const { dev_code } = await post('/api/merchant/auth/code', { phone: MERCHANT_PHONE, purpose: 'login' });
      return (await post('/api/merchant/auth/login', { phone: MERCHANT_PHONE, code: dev_code })).token;
    },
  },
};

async function checkApp(browser, key) {
  const def = APP_DEFS[key];
  const token = await def.login();
  const context = await browser.newContext({
    viewport: def.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: def.mobile,
    hasTouch: def.mobile,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  await context.addInitScript(([k, t]) => localStorage.setItem(k, t), [def.tokenKey, token]);
  const page = await context.newPage();
  let events = [];
  // 「Failed to load resource」是请求失败的回显，5xx 由下面的接口检查报，4xx 多是页面按设计处理的（没权限、没数据）
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
      events.push(`控制台报错：${m.text().slice(0, 160)}`);
  });
  page.on('pageerror', (e) => events.push(`页面脚本报错：${e.message.slice(0, 160)}`));
  page.on('response', (r) => {
    if (r.status() >= 500 && r.url().startsWith(BASE))
      events.push(`接口 ${r.status()}：${r.request().method()} ${r.url().slice(BASE.length)}`);
  });

  const dir = join(OUT, key);
  mkdirSync(dir, { recursive: true });
  const queue = def.entries();
  const seen = new Set(queue);
  const pages = [];
  while (queue.length && pages.length < MAX_PAGES) {
    const path = queue.shift();
    events = [];
    let problems = [];
    let info = { title: '', text: '' };
    try {
      await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 20000 });
      await page.waitForTimeout(600); // 等进场动画、骨架屏换成内容
      ({ problems, ...info } = await page.evaluate(inspect, { mobile: def.mobile, edge: EDGE }));
      const links = await page.$$eval('nav a[href], aside a[href], [role="tablist"] a[href]', (as) =>
        as.map((a) => new URL(a.href).pathname),
      );
      for (const l of links)
        if (def.own(l) && !seen.has(l)) {
          seen.add(l);
          queue.push(l);
        }
    } catch (e) {
      problems.push(`打不开：${e.message.split('\n')[0].slice(0, 160)}`);
    }
    const file = `${String(pages.length + 1).padStart(2, '0')}.png`;
    await page.screenshot({ path: join(dir, file) }).catch(() => {});
    const all = [...new Set([...events, ...problems])];
    pages.push({ path, file: `${key}/${file}`, ok: all.length === 0, problems: all, ...info });
    console.log(`${all.length ? '✗' : '✓'} ${def.name} ${path}${all.length ? `\n    ${all.join('\n    ')}` : ''}`);
  }
  await context.close();
  return { key, name: def.name, pages };
}

// 不加 --hide-scrollbars：要和真实浏览器一样把滚动条画出来，才能查出「显示出滚动条」
const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
const apps = [];
for (const key of APPS) {
  if (!APP_DEFS[key]) throw new Error(`不认识的端：${key}（可选 ${Object.keys(APP_DEFS).join('、')}）`);
  apps.push(await checkApp(browser, key));
}
await browser.close();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'result.json'), `${JSON.stringify({ base: BASE, apps }, null, 2)}\n`);
const bad = apps.flatMap((a) => a.pages).filter((p) => !p.ok).length;
const total = apps.reduce((n, a) => n + a.pages.length, 0);
console.log(`\n共 ${total} 页，${bad} 页有问题`);
process.exit(bad ? 1 : 0);
