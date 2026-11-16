// 在页面里跑的检查（check.mjs 逐页调用，selftest.mjs 用故意做坏的页面自测）。
// 函数会被 Playwright 序列化后放进浏览器执行：里面不能引用外面的变量。

/** 在页面里跑：找出所有问题，返回中文描述的列表 */
export function inspect({ mobile, edge }) {
  const problems = [];
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
  };
  const label = (el) => {
    const cls =
      typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : '';
    return el.tagName.toLowerCase() + cls;
  };

  // biome-ignore lint/performance/useDomNodeTextContent: 白屏要看渲染出来、看得见的字，隐藏元素里的字不算
  const text = document.body.innerText.trim();
  const media = [...document.querySelectorAll('img,svg,canvas,video')].some(visible);
  if (!text && !media) problems.push('白屏：页面上没有任何文字和图片');

  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1)
    problems.push(`横向溢出：页面宽 ${doc.scrollWidth}px，超出屏幕 ${window.innerWidth}px`);

  // 显示出来的滚动条：元素可滚动、且滚动条占了宽度（检查时浏览器按真实方式画滚动条）
  if (window.innerWidth - doc.clientWidth > 0) problems.push('显示出滚动条：整页');
  const bars = new Set();
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY + s.overflowX)) continue;
    const border = Number.parseFloat(s.borderLeftWidth) + Number.parseFloat(s.borderRightWidth);
    const vbar = el.offsetWidth - el.clientWidth - border > 0 && el.scrollHeight > el.clientHeight;
    const hbar =
      el.offsetHeight - el.clientHeight - Number.parseFloat(s.borderTopWidth) - Number.parseFloat(s.borderBottomWidth) >
        0 && el.scrollWidth > el.clientWidth;
    if ((vbar || hbar) && visible(el)) bars.add(label(el));
  }
  if (bars.size) problems.push(`显示出滚动条：${[...bars].slice(0, 5).join('、')}`);

  // 手机端文字贴边：可见文字离屏幕左右边缘不到 edge px（横向滑动的列表里的不算，那是故意露出一半的）
  if (mobile) {
    const inScroller = (el) => {
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true;
      }
      return false;
    };
    // 省略号截断、overflow 裁掉的那截看不见：文字框左右和每层裁剪的祖先取交集，只量露出来的部分
    const shownSpan = (el, r) => {
      let { left, right } = r;
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        if (/(hidden|clip)/.test(getComputedStyle(p).overflowX)) {
          const b = p.getBoundingClientRect();
          left = Math.max(left, b.left);
          right = Math.min(right, b.right);
        }
      }
      return { left, right };
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const hits = new Set();
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim() || !n.parentElement || !visible(n.parentElement)) continue;
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      // 移出屏幕的（收起的侧边栏、抽屉）不算
      if (r.width === 0 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth)
        continue;
      // 被别的层盖住的（收起时压在主页面底下的侧边栏）看不见，也不算
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
      const cy = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
      const top = document.elementFromPoint(cx, cy);
      const shown = top && (n.parentElement.contains(top) || top.contains(n.parentElement));
      const span = shownSpan(n.parentElement, r);
      if (shown && (span.left < edge || span.right > window.innerWidth - edge) && !inScroller(n.parentElement))
        hits.add(`「${n.textContent.trim().slice(0, 12)}」`);
    }
    if (hits.size) problems.push(`文字贴边（离屏幕边缘不到 ${edge}px）：${[...hits].slice(0, 5).join('、')}`);
  }
  return { problems, title: document.title, text: text.slice(0, 40) };
}
