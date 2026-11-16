// 检查规则自测：用故意做坏 / 故意做对的小页面跑 inspect，确认该报的报、不该报的不报。
// 用法：node selftest.mjs（CI 在真正检查页面之前先跑它）
import { chromium } from 'playwright';
import { inspect } from './inspect.mjs';

const BASE_CSS = 'body{margin:0;font:16px sans-serif} .pad{padding:0 16px}';
const CASES = [
  { name: '正常的手机页', mobile: true, html: '<div class="pad"><p>你好，曹宇航</p></div>', expect: [] },
  { name: '白屏', mobile: false, html: '<div></div>', expect: ['白屏'] },
  { name: '文字贴左边', mobile: true, html: '<p>贴边的一段字</p>', expect: ['文字贴边'] },
  {
    name: '省略号截断的长字不算贴边',
    mobile: true,
    html:
      '<div class="pad"><p style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">' +
      '租的房子合同到期搬走了，房东说押金要扣一半，理由是墙上有钉子眼，这样合理吗，我该怎么要回来</p></div>',
    expect: [],
  },
  {
    name: '裁剪区里的字真贴边照样报',
    mobile: true,
    html: '<div style="overflow:hidden"><p>没留间距的一段字</p></div>',
    expect: ['文字贴边'],
  },
  {
    name: '电脑页不查贴边',
    mobile: false,
    html: '<p>后台表格的字可以靠左</p>',
    expect: [],
  },
  {
    name: '横向溢出',
    mobile: true,
    html: '<div class="pad"><div style="width:600px">很宽的卡片</div></div>',
    expect: ['横向溢出'],
  },
  {
    name: '滚动区显示出滚动条',
    mobile: false,
    html: '<div style="height:100px;overflow:auto"><div style="height:400px">长列表</div></div>',
    expect: ['显示出滚动条'],
  },
  {
    name: '隐藏了滚动条的滚动区',
    mobile: false,
    html: '<style>*{scrollbar-width:none}</style><div style="height:100px;overflow:auto"><div style="height:400px">长列表</div></div>',
    expect: [],
  },
  {
    name: '横向滑动的标签露出半个',
    mobile: true,
    html:
      '<style>*{scrollbar-width:none}</style><div class="pad"><p>标题</p></div>' +
      '<div style="display:flex;gap:8px;overflow-x:auto;padding:0 16px">' +
      '<span style="flex:none;width:150px">拍照报修</span><span style="flex:none;width:150px">查快递</span>' +
      '<span style="flex:none;width:150px">领补贴</span></div>',
    expect: [],
  },
  {
    name: '移出屏幕的抽屉',
    mobile: true,
    html: '<div class="pad"><p>首页</p></div><aside style="position:fixed;left:0;top:0;transform:translateX(-100%)">侧边栏</aside>',
    expect: [],
  },
  {
    name: '压在主页面底下的侧边栏',
    mobile: true,
    html:
      '<aside style="position:fixed;left:0;top:0;z-index:1">搜索服务、聊天记录</aside>' +
      '<main style="position:fixed;inset:0;z-index:2;background:#fff"><div class="pad"><p>首页</p></div></main>',
    expect: [],
  },
];

const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
let failed = 0;
for (const c of CASES) {
  const page = await browser.newPage({
    viewport: c.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${BASE_CSS}</style>${c.html}`);
  const { problems } = await page.evaluate(inspect, { mobile: c.mobile, edge: 8 });
  await page.close();
  const got = problems.map((p) => p.split('：')[0].replace(/（.*$/, ''));
  const ok = got.length === c.expect.length && c.expect.every((e) => got.includes(e));
  if (!ok) failed += 1;
  console.log(
    `${ok ? '✓' : '✗'} ${c.name}${ok ? '' : `\n    期望 [${c.expect.join('、')}]，实际 [${problems.join('；')}]`}`,
  );
}
await browser.close();
console.log(failed ? `\n自测 ${failed} 项不对` : '\n自测全部通过');
process.exit(failed ? 1 : 0);
