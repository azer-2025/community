import { useEffect, useState } from 'react';
import i18n, { EN_NAMESPACES, ensureEnResources, subscribeLanguage, useAppLanguage } from './index';

const CJK_RE = /[\u4e00-\u9fff]/;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ATTRS = ['placeholder', 'aria-label', 'title'] as const;

const origText = new WeakMap<Text, string>();
const origAttr = new WeakMap<Element, Map<string, string>>();

function lookupDict(raw: string): string | null {
  for (const ns of EN_NAMESPACES) {
    if (i18n.exists(raw, { lng: 'en-US', ns })) {
      const val = i18n.t(raw, { lng: 'en-US', ns });
      if (val && val !== raw) return val;
    }
  }
  return null;
}

/** 结合 i18next 词典 + 常见中文动态模板（日期/数量/楼栋/步骤/时间差）完成精准英文转换 */
export function translateTextToEn(input: string): string {
  if (!input || !CJK_RE.test(input)) return input;
  const trimmed = input.trim();
  if (!trimmed) return input;

  const exact = lookupDict(trimmed);
  if (exact) return input.replace(trimmed, exact);

  // 组合短语按 · / ： / : / 、 拆分尝试命中词典
  let out = trimmed;

  // 常见楼栋房号：1栋1单元0201 -> Bldg 1 Unit 1 Rm 0201
  out = out.replace(/(\d+)\s*栋\s*(\d+)\s*单元\s*(\d+)/g, 'Bldg $1 Unit $2 Rm $3');
  out = out.replace(/(\d+)\s*栋居民/g, 'Bldg $1 Resident');
  out = out.replace(/(\d+)\s*栋/g, 'Bldg $1');

  // 年月日：2027年1月31日 / 2027年1月 / 1月31日前 / 12月24日
  out = out.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (_, y, m, d) => {
    const mn = MONTHS_EN[Number(m) - 1] ?? m;
    return `${mn} ${Number(d)}, ${y}`;
  });
  out = out.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月/g, (_, y, m) => {
    const mn = MONTHS_EN[Number(m) - 1] ?? m;
    return `${mn} ${y}`;
  });
  out = out.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*日前/g, (_, m, d) => {
    const mn = MONTHS_EN[Number(m) - 1] ?? m;
    return `Due ${mn} ${Number(d)}`;
  });
  out = out.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (_, m, d) => {
    const mn = MONTHS_EN[Number(m) - 1] ?? m;
    return `${mn} ${Number(d)}`;
  });

  // 步骤 / 相对时间 / 计数
  out = out.replace(/第\s*(\d+)\s*步/g, 'Step $1');
  out = out.replace(/(\d+)\s*天前/g, '$1d ago');
  out = out.replace(/(\d+)\s*小时前/g, '$1h ago');
  out = out.replace(/(\d+)\s*分钟前/g, '$1m ago');
  out = out.replace(/待缴\s*(\d+)\s*笔/g, '$1 unpaid');
  out = out.replace(/待缴\s*(\d+)/g, 'Unpaid $1');
  out = out.replace(/已缴\s*(\d+)/g, 'Paid $1');
  out = out.replace(/已选\s*(\d+)\s*笔/g, '$1 selected');
  out = out.replace(/共\s*(\d+)\s*笔/g, '$1 total');
  out = out.replace(/共\s*(\d+)\s*单/g, '$1 total');
  out = out.replace(/共\s*(\d+)\s*项/g, '$1 items');
  out = out.replace(/(\d+)\s*单进行中/g, '$1 in progress');
  out = out.replace(/(\d+)\s*人/g, '$1 members');
  out = out.replace(/(\d+)\s*张/g, '$1 photos');
  out = out.replace(/(\d+)\s*次/g, '$1 times');
  out = out.replace(/(\d+)\s*项/g, '$1 items');
  out = out.replace(/(\d+)\s*条/g, '$1 items');
  out = out.replace(/(\d+)\s*小时/g, '$1 hrs');
  out = out.replace(/(\d+)\s*分钟/g, '$1 min');
  out = out.replace(/本月剩余\s*(\d+)\s*次/g, '$1 left this month');
  out = out.replace(/用\s*(\d+)\s*次/g, 'Cost $1');
  out = out.replace(/确认支付\s*/g, 'Pay ');
  out = out.replace(/全部\s*(\d+)/g, 'All $1');
  out = out.replace(/邻里广场\s*(\d+)/g, 'Plaza $1');

  if (CJK_RE.test(out)) {
    // 按常见分隔符逐段查词典
    const sepRe = /(\s*[·•|｜：:、/（）()]\s*)/;
    const parts = out.split(sepRe);
    if (parts.length > 1) {
      out = parts
        .map((part, idx) => {
          if (idx % 2 === 1) {
            return part.replace('：', ': ').replace('、', ', ').replace('（', ' (').replace('）', ')');
          }
          const t = part.trim();
          if (!t || !CJK_RE.test(t)) return part;
          const hit = lookupDict(t);
          return hit ? part.replace(t, hit) : part;
        })
        .join('');
    }
  }

  return input.replace(trimmed, out);
}

function applyToTextNode(node: Text, toEn: boolean) {
  const parentTag = node.parentElement?.tagName;
  if (parentTag === 'SCRIPT' || parentTag === 'STYLE' || parentTag === 'NOSCRIPT') return;
  if (node.parentElement?.closest('[data-i18n-skip]')) return;

  if (toEn) {
    const cur = node.nodeValue ?? '';
    if (!CJK_RE.test(cur)) return;
    if (!origText.has(node)) origText.set(node, cur);
    const next = translateTextToEn(cur);
    if (next !== cur) node.nodeValue = next;
  } else {
    const saved = origText.get(node);
    if (saved !== undefined && node.nodeValue !== saved) {
      node.nodeValue = saved;
    }
  }
}

function applyToElementAttrs(el: Element, toEn: boolean) {
  if (el.closest('[data-i18n-skip]')) return;
  for (const attr of ATTRS) {
    if (toEn) {
      const cur = el.getAttribute(attr);
      if (!cur || !CJK_RE.test(cur)) continue;
      let map = origAttr.get(el);
      if (!map) {
        map = new Map();
        origAttr.set(el, map);
      }
      if (!map.has(attr)) map.set(attr, cur);
      const next = translateTextToEn(cur);
      if (next !== cur) el.setAttribute(attr, next);
    } else {
      const saved = origAttr.get(el)?.get(attr);
      if (saved !== undefined && el.getAttribute(attr) !== saved) {
        el.setAttribute(attr, saved);
      }
    }
  }
}

function walkTree(root: Node, toEn: boolean) {
  if (root.nodeType === Node.TEXT_NODE) {
    applyToTextNode(root as Text, toEn);
    return;
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    applyToElementAttrs(root as Element, toEn);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) applyToTextNode(cur as Text, toEn);
    else if (cur.nodeType === Node.ELEMENT_NODE) applyToElementAttrs(cur as Element, toEn);
    cur = walker.nextNode();
  }
}

/**
 * 挂载在根节点的 react-i18next 实时双语桥接器：
 * - zh-CN 模式下零开销且即时还原所有原文；
 * - en-US 模式下依托 i18next 6 大懒加载命名空间词典自动翻译全站 43 个服务与动态后端文案。
 */
export function I18nAutoTranslate() {
  const { lang } = useAppLanguage();
  const [tick, setTick] = useState(0);

  useEffect(() => subscribeLanguage(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    if (tick < 0) return;
    const toEn = lang === 'en-US';
    if (!toEn) {
      walkTree(document.body, false);
      if (CJK_RE.test(document.title)) {
        // 保持中文标题
      }
      return;
    }

    let disposed = false;
    let observer: MutationObserver | null = null;

    const run = async () => {
      await ensureEnResources();
      if (disposed) return;

      walkTree(document.body, true);
      if (document.title && CJK_RE.test(document.title)) {
        document.title = translateTextToEn(document.title);
      }

      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
            applyToTextNode(m.target as Text, true);
          } else if (m.type === 'attributes' && m.target.nodeType === Node.ELEMENT_NODE) {
            applyToElementAttrs(m.target as Element, true);
          } else if (m.type === 'childList') {
            for (const added of m.addedNodes) {
              walkTree(added, true);
            }
          }
        }
        if (document.title && CJK_RE.test(document.title)) {
          document.title = translateTextToEn(document.title);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...ATTRS],
      });
    };

    void run();

    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, [lang, tick]);

  return null;
}
