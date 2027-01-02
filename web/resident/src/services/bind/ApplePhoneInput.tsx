import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import './apple-phone-input.css';

interface CountryDef {
  code: string;
  name: string;
  dial: string; // 不含 +
  flag: string;
  /** 国行 iOS 会屏蔽 🇹🇼 emoji 显示 ☒，标记为 customSvg 以渲染高清 SVG 徽标 */
  customSvg?: 'TW';
  maxLen: number;
  minLen?: number;
  isValid?: (digits: string) => boolean;
  format?: (digits: string) => string;
}

function fmt344(d: string) {
  if (d.length <= 3) return d;
  if (d.length <= 7) return `${d.slice(0, 3)} ${d.slice(3)}`;
  return `${d.slice(0, 3)} ${d.slice(3, 7)} ${d.slice(7, 11)}`;
}

function fmtUs(d: string) {
  if (!d) return '';
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 10)}`;
}

function fmt44(d: string) {
  return d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 8)}`;
}

function fmt334(d: string) {
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)} ${d.slice(3)}`;
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

const COUNTRIES: CountryDef[] = [
  {
    code: 'CN',
    name: '中国大陆',
    dial: '86',
    flag: '🇨🇳',
    maxLen: 11,
    isValid: (d) => /^1\d{10}$/.test(d),
    format: fmt344,
  },
  { code: 'HK', name: '中国香港', dial: '852', flag: '🇭🇰', maxLen: 8, format: fmt44 },
  { code: 'MO', name: '中国澳门', dial: '853', flag: '🇲🇴', maxLen: 8, format: fmt44 },
  { code: 'TW', name: '中国台湾', dial: '886', flag: '', customSvg: 'TW', maxLen: 9, format: fmt334 },
  { code: 'US', name: '美国 / 加拿大', dial: '1', flag: '🇺🇸', maxLen: 10, format: fmtUs },
  {
    code: 'GB',
    name: '英国',
    dial: '44',
    flag: '🇬🇧',
    maxLen: 10,
    format: (d) => (d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 10)}`),
  },
  {
    code: 'JP',
    name: '日本',
    dial: '81',
    flag: '🇯🇵',
    maxLen: 10,
    format: (d) =>
      d.length <= 2
        ? d
        : d.length <= 6
          ? `${d.slice(0, 2)}-${d.slice(2)}`
          : `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`,
  },
  { code: 'KR', name: '韩国', dial: '82', flag: '🇰🇷', maxLen: 10, format: fmt334 },
  { code: 'SG', name: '新加坡', dial: '65', flag: '🇸🇬', maxLen: 8, format: fmt44 },
  { code: 'MY', name: '马来西亚', dial: '60', flag: '🇲🇾', maxLen: 10, minLen: 9, format: fmt334 },
  { code: 'TH', name: '泰国', dial: '66', flag: '🇹🇭', maxLen: 9, format: fmt334 },
  { code: 'VN', name: '越南', dial: '84', flag: '🇻🇳', maxLen: 9, format: fmt334 },
  { code: 'ID', name: '印度尼西亚', dial: '62', flag: '🇮🇩', maxLen: 11, minLen: 9, format: fmt344 },
  { code: 'PH', name: '菲律宾', dial: '63', flag: '🇵🇭', maxLen: 10, format: fmt334 },
  {
    code: 'IN',
    name: '印度',
    dial: '91',
    flag: '🇮🇳',
    maxLen: 10,
    format: (d) => (d.length <= 5 ? d : `${d.slice(0, 5)} ${d.slice(5, 10)}`),
  },
  { code: 'AU', name: '澳大利亚', dial: '61', flag: '🇦🇺', maxLen: 9, format: fmt334 },
  { code: 'NZ', name: '新西兰', dial: '64', flag: '🇳🇿', maxLen: 9, minLen: 8, format: fmt334 },
  { code: 'DE', name: '德国', dial: '49', flag: '🇩🇪', maxLen: 11, minLen: 10, format: fmt344 },
  { code: 'FR', name: '法国', dial: '33', flag: '🇫🇷', maxLen: 9, format: fmt334 },
  { code: 'IT', name: '意大利', dial: '39', flag: '🇮🇹', maxLen: 10, minLen: 9, format: fmt334 },
  { code: 'ES', name: '西班牙', dial: '34', flag: '🇪🇸', maxLen: 9, format: fmt334 },
  { code: 'NL', name: '荷兰', dial: '31', flag: '🇳🇱', maxLen: 9, format: fmt334 },
  { code: 'CH', name: '瑞士', dial: '41', flag: '🇨🇭', maxLen: 9, format: fmt334 },
  { code: 'SE', name: '瑞典', dial: '46', flag: '🇸🇪', maxLen: 9, format: fmt334 },
  { code: 'NO', name: '挪威', dial: '47', flag: '🇳🇴', maxLen: 8, format: fmt44 },
  { code: 'DK', name: '丹麦', dial: '45', flag: '🇩🇰', maxLen: 8, format: fmt44 },
  { code: 'FI', name: '芬兰', dial: '358', flag: '🇫🇮', maxLen: 9, format: fmt334 },
  { code: 'BE', name: '比利时', dial: '32', flag: '🇧🇪', maxLen: 9, format: fmt334 },
  { code: 'AT', name: '奥地利', dial: '43', flag: '🇦🇹', maxLen: 10, minLen: 9, format: fmt334 },
  { code: 'PT', name: '葡萄牙', dial: '351', flag: '🇵🇹', maxLen: 9, format: fmt334 },
  { code: 'IE', name: '爱尔兰', dial: '353', flag: '🇮🇪', maxLen: 9, format: fmt334 },
  { code: 'PL', name: '波兰', dial: '48', flag: '🇵🇱', maxLen: 9, format: fmt334 },
  { code: 'RU', name: '俄罗斯', dial: '7', flag: '🇷🇺', maxLen: 10, format: fmt334 },
  { code: 'UA', name: '乌克兰', dial: '380', flag: '🇺🇦', maxLen: 9, format: fmt334 },
  { code: 'TR', name: '土耳其', dial: '90', flag: '🇹🇷', maxLen: 10, format: fmt334 },
  { code: 'AE', name: '阿联酋', dial: '971', flag: '🇦🇪', maxLen: 9, format: fmt334 },
  { code: 'SA', name: '沙特阿拉伯', dial: '966', flag: '🇸🇦', maxLen: 9, format: fmt334 },
  { code: 'IL', name: '以色列', dial: '972', flag: '🇮🇱', maxLen: 9, format: fmt334 },
  { code: 'ZA', name: '南非', dial: '27', flag: '🇿🇦', maxLen: 9, format: fmt334 },
  { code: 'NG', name: '尼日利亚', dial: '234', flag: '🇳🇬', maxLen: 10, format: fmt334 },
  { code: 'EG', name: '埃及', dial: '20', flag: '🇪🇬', maxLen: 10, format: fmt334 },
  {
    code: 'BR',
    name: '巴西',
    dial: '55',
    flag: '🇧🇷',
    maxLen: 11,
    minLen: 10,
    format: (d) =>
      d.length <= 2
        ? d
        : d.length <= 7
          ? `(${d.slice(0, 2)}) ${d.slice(2)}`
          : `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7, 11)}`,
  },
  { code: 'MX', name: '墨西哥', dial: '52', flag: '🇲🇽', maxLen: 10, format: fmt334 },
  { code: 'AR', name: '阿根廷', dial: '54', flag: '🇦🇷', maxLen: 10, format: fmt334 },
  { code: 'CL', name: '智利', dial: '56', flag: '🇨🇱', maxLen: 9, format: fmt334 },
  { code: 'CO', name: '哥伦比亚', dial: '57', flag: '🇨🇴', maxLen: 10, format: fmt334 },
  { code: 'PE', name: '秘鲁', dial: '51', flag: '🇵🇪', maxLen: 9, format: fmt334 },
];

const BY_DIAL_DESC = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);

function matchCountryByDial(dialDigits: string): CountryDef | null {
  for (const c of BY_DIAL_DESC) {
    if (dialDigits.startsWith(c.dial)) return c;
  }
  return null;
}

function isCountryValid(c: CountryDef, digits: string): boolean {
  if (c.isValid) return c.isValid(digits);
  const min = c.minLen ?? c.maxLen;
  return digits.length >= min && digits.length <= c.maxLen;
}

function formatCountry(c: CountryDef, digits: string): string {
  return c.format ? c.format(digits) : fmt334(digits);
}

/** 将国旗预绘到离屏画布，再用 60fps 逐列正弦波 + 布料折痕光影实时驱动连续飘动（1:1 复刻视频循环飘动国旗） */
function paintFlagSource(country: CountryDef, w: number, h: number): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  if (country.customSvg === 'TW') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#e02a14');
    grad.addColorStop(0.55, '#c81e10');
    grad.addColorStop(1, '#e63a22');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffde00';
    ctx.font = `800 ${Math.round(h * 0.56)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('台', w / 2, h / 2 + 1);
    return off;
  }

  // 把系统国旗 emoji 绘到临时画布，自动裁剪掉周围透明留白，保证边缘干净饱满
  const tmp = document.createElement('canvas');
  tmp.width = 96;
  tmp.height = 96;
  const tctx = tmp.getContext('2d');
  if (!tctx) return off;
  tctx.font = '72px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.fillText(country.flag, 48, 50);

  const img = tctx.getImageData(0, 0, 96, 96).data;
  let minX = 96;
  let maxX = 0;
  let minY = 96;
  let maxY = 0;
  for (let y = 0; y < 96; y += 1) {
    for (let x = 0; x < 96; x += 1) {
      if (img[(y * 96 + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX > minX && maxY > minY) {
    // 轻微内缩 1px 去掉边缘抗锯齿白边
    const sx = minX + 1;
    const sy = minY + 1;
    const sw = Math.max(1, maxX - minX - 1);
    const sh = Math.max(1, maxY - minY - 1);
    ctx.drawImage(tmp, sx, sy, sw, sh, 0, 0, w, h);
  } else {
    ctx.drawImage(tmp, 12, 22, 72, 52, 0, 0, w, h);
  }
  return off;
}

function WavingFlagCanvas({ country }: { country: CountryDef }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 2, 3);
    const cssW = 30;
    const cssH = 26;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const flagW = 26;
    const flagH = 18;
    const padX = (cssW - flagW) / 2;
    const padY = (cssH - flagH) / 2;
    const srcW = Math.round(flagW * 2);
    const srcH = Math.round(flagH * 2);
    const src = paintFlagSource(country, srcW, srcH);

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    const start = performance.now();

    const drawFrame = (now: number) => {
      const t = reduced ? 0 : (now - start) / 1000;
      ctx.clearRect(0, 0, cssW, cssH);

      const slices = flagW;
      for (let i = 0; i < slices; i += 1) {
        const u = i / (slices - 1); // 0 (左旗杆) -> 1 (右旗尾)
        const env = 0.25 + 0.75 * u;
        const phase = u * Math.PI * 2.15 - t * 3.8;
        const dy = Math.sin(phase) * 2.5 * env;
        const slope = Math.cos(phase) * env;

        const sx = (i / slices) * srcW;
        const sw = srcW / slices;
        const dx = padX + i;
        const yTop = padY + dy;

        ctx.drawImage(src, sx, 0, sw, srcH, dx, yTop, 1.35, flagH);

        // 布料波峰高光与波谷折痕阴影
        if (slope > 0.04) {
          ctx.fillStyle = `rgba(255, 255, 255, ${(slope * 0.22).toFixed(3)})`;
          ctx.fillRect(dx, yTop, 1.25, flagH);
        } else if (slope < -0.04) {
          ctx.fillStyle = `rgba(0, 0, 0, ${(-slope * 0.26).toFixed(3)})`;
          ctx.fillRect(dx, yTop, 1.25, flagH);
        }
      }

      if (!reduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [country]);

  return <canvas ref={canvasRef} className="api-wave-canvas" />;
}

/** 下拉列表静态国旗徽标（中国台湾使用高清波浪丝绸 SVG，彻底避免国行 iPhone 显示 ☒） */
function FlagBadge({ country }: { country: CountryDef }) {
  if (country.customSvg === 'TW') {
    return (
      <svg className="api-tw-svg" viewBox="0 0 28 20" aria-hidden="true">
        <defs>
          <linearGradient id="tw-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#de2910" />
            <stop offset="55%" stopColor="#c81e10" />
            <stop offset="100%" stopColor="#e53920" />
          </linearGradient>
          <linearGradient id="tw-sheen" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="35%" stopColor="#000000" stopOpacity="0.08" />
            <stop offset="68%" stopColor="#ffffff" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        <path
          d="M1 3.5 C6 1.5, 11 5, 16 3 C21 1, 24.5 2.2, 27 3.2 L27 16.8 C24.5 15.8, 21 14.6, 16 16.6 C11 18.6, 6 15.1, 1 17.1 Z"
          fill="url(#tw-bg)"
        />
        <text
          x="14"
          y="12.5"
          textAnchor="middle"
          fill="#ffde00"
          fontSize="8.5"
          fontWeight="800"
          fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
        >
          台
        </text>
        <path
          d="M1 3.5 C6 1.5, 11 5, 16 3 C21 1, 24.5 2.2, 27 3.2 L27 16.8 C24.5 15.8, 21 14.6, 16 16.6 C11 18.6, 6 15.1, 1 17.1 Z"
          fill="url(#tw-sheen)"
        />
      </svg>
    );
  }
  return <span className="api-emoji-flag">{country.flag}</span>;
}

export interface ApplePhoneInputProps {
  id?: string;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (localDigits: string) => void;
}

/**
 * 1:1 复刻视频的苹果风国际手机号输入胶囊：
 * - 47 个常用国家/地区（带搜索过滤，中国台湾采用高清 SVG 杜绝国行 iPhone ☒）
 * - 点击左侧国旗立刻收起 iOS 软键盘，避免键盘遮挡下拉列表
 * - 切换国家或输入 +区号 时触发丝滑 3D 波浪翻牌动效 + 光泽扫过
 * - 占位符模糊淡出 + 灰显区号前缀 + 逐字符弹性模糊浮现 + 自动分组 + iOS 蓝光标 + 合法绿钩
 */
export function ApplePhoneInput({
  id = 'bd-phone',
  value,
  disabled = false,
  placeholder = '请输入手机号',
  onChange,
}: ApplePhoneInputProps) {
  const [country, setCountry] = useState<CountryDef>(COUNTRIES[0]);
  const [prevCountry, setPrevCountry] = useState<CountryDef | null>(null);
  const [flagSeq, setFlagSeq] = useState(0);
  const [plusMode, setPlusMode] = useState(false);
  const [plusRaw, setPlusRaw] = useState('');
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const flagTimerRef = useRef<number | null>(null);

  const switchCountry = (next: CountryDef) => {
    if (next.code === country.code) return;
    setPrevCountry(country);
    setCountry(next);
    setFlagSeq((s) => s + 1);
    if (flagTimerRef.current !== null) window.clearTimeout(flagTimerRef.current);
    flagTimerRef.current = window.setTimeout(() => setPrevCountry(null), 420);
  };

  useEffect(() => {
    return () => {
      if (flagTimerRef.current !== null) window.clearTimeout(flagTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      setSearch('');
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const dismissKeyboard = () => {
    inputRef.current?.blur();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  const toggleMenu = () => {
    if (!menuOpen) {
      dismissKeyboard();
    }
    setMenuOpen((v) => !v);
  };

  const inputValue = plusMode ? `+${plusRaw}` : value;

  const handleInputChange = (rawInput: string) => {
    if (rawInput.startsWith('+')) {
      const digits = rawInput.slice(1).replace(/\D/g, '').slice(0, 14);
      const matched = matchCountryByDial(digits);
      if (matched) {
        switchCountry(matched);
        const local = digits.slice(matched.dial.length, matched.dial.length + matched.maxLen);
        setPlusMode(true);
        setPlusRaw(matched.dial + local);
        onChange(local);
      } else {
        setPlusMode(true);
        setPlusRaw(digits);
        onChange('');
      }
      return;
    }

    const digits = rawInput.replace(/\D/g, '').slice(0, country.maxLen);
    if (plusMode) {
      setPlusMode(false);
      setPlusRaw('');
    }
    onChange(digits);
  };

  const { dialText, localFormatted, isEmpty, valid } = useMemo(() => {
    if (plusMode) {
      const matched = matchCountryByDial(plusRaw);
      if (matched) {
        const local = plusRaw.slice(matched.dial.length, matched.dial.length + matched.maxLen);
        return {
          dialText: `+${matched.dial}`,
          localFormatted: formatCountry(matched, local),
          isEmpty: false,
          valid: isCountryValid(matched, local),
        };
      }
      return {
        dialText: `+${plusRaw}`,
        localFormatted: '',
        isEmpty: false,
        valid: false,
      };
    }
    if (!value) {
      return {
        dialText: '',
        localFormatted: '',
        isEmpty: true,
        valid: false,
      };
    }
    return {
      dialText: `+${country.dial}`,
      localFormatted: formatCountry(country, value),
      isEmpty: false,
      valid: isCountryValid(country, value),
    };
  }, [plusMode, plusRaw, value, country]);

  const dialChars = useMemo(() => Array.from(dialText), [dialText]);
  const localChars = useMemo(() => Array.from(localFormatted), [localFormatted]);

  const filteredCountries = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^\+/, '');
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || c.dial.includes(q),
    );
  }, [search]);

  return (
    <div className="api-wrap" ref={wrapRef}>
      <div className={`api-pill${focused ? ' is-focused' : ''}${disabled ? ' is-disabled' : ''}`}>
        {/* 左侧国旗 3D 波浪翻牌按钮（按下即收起软键盘） */}
        <button
          type="button"
          className={`api-flag-btn${menuOpen ? ' is-open' : ''}`}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-label={`当前国家或地区 ${country.name} +${country.dial}，点击切换`}
          onPointerDown={() => {
            if (!menuOpen) dismissKeyboard();
          }}
          onClick={toggleMenu}
        >
          <span className={`api-flag-stage${valid ? ' is-valid-wave' : ''}`} aria-hidden="true">
            {prevCountry && (
              <span key={`out-${flagSeq}`} className="api-flag-glyph is-out">
                <FlagBadge country={prevCountry} />
              </span>
            )}
            <span key={`in-${flagSeq}`} className={`api-flag-glyph${flagSeq > 0 ? ' is-in' : ' is-idle'}`}>
              <WavingFlagCanvas country={country} />
            </span>
          </span>
          <ChevronDown size={13} strokeWidth={2.4} className="api-flag-chev" aria-hidden="true" />
        </button>

        {/* 中间展示层 + 透明原生输入框 */}
        <div className="api-field-area">
          <span className={`api-placeholder${isEmpty ? '' : ' is-hidden'}`} aria-hidden="true">
            {placeholder}
          </span>

          <div className="api-display" aria-hidden="true">
            {dialChars.length > 0 && (
              <span className="api-dial">
                {dialChars.map((ch, idx) => (
                  <span key={`d-${idx}-${ch}`} className="api-ch">
                    {ch}
                  </span>
                ))}
              </span>
            )}
            {dialChars.length > 0 && localChars.length > 0 && <span className="api-space">&nbsp;</span>}
            {localChars.length > 0 && (
              <span className="api-local">
                {localChars.map((ch, idx) => (
                  <span key={`l-${idx}-${ch}`} className={`api-ch${ch === ' ' ? ' is-gap' : ''}`}>
                    {ch === ' ' ? '\u00A0' : ch}
                  </span>
                ))}
              </span>
            )}
            {focused && <span className="api-caret" />}
          </div>

          <input
            ref={inputRef}
            id={id}
            className="api-native-input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={inputValue}
            disabled={disabled}
            aria-label={placeholder}
            onFocus={() => {
              setMenuOpen(false);
              setFocused(true);
            }}
            onBlur={() => setFocused(false)}
            onChange={(e) => handleInputChange(e.target.value)}
          />
        </div>

        {/* 右侧绿色校验对勾 */}
        <span className={`api-check${valid ? ' is-on' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 18 18" className="api-check-svg">
            <path
              className="api-check-path"
              d="M4.2 9.4 L7.6 12.8 L14.2 5.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </div>

      {/* 国家/地区下拉选择浮层（带搜索过滤） */}
      {menuOpen && (
        <div className="api-menu" role="listbox" aria-label="选择国家或地区区号">
          <label className="api-menu-search">
            <Search size={14} strokeWidth={2.2} aria-hidden="true" />
            <input
              type="search"
              value={search}
              placeholder="搜索国家/地区或区号（如 86、日本）"
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="api-menu-list">
            {filteredCountries.length === 0 ? (
              <div className="api-menu-empty">未找到匹配的国家或地区</div>
            ) : (
              filteredCountries.map((c) => {
                const active = c.code === country.code;
                return (
                  <button
                    key={c.code}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`api-menu-item${active ? ' is-active' : ''}`}
                    onClick={() => {
                      switchCountry(c);
                      setMenuOpen(false);
                      if (plusMode) {
                        const local = value.slice(0, c.maxLen);
                        setPlusRaw(c.dial + local);
                        onChange(local);
                      } else if (value.length > c.maxLen) {
                        onChange(value.slice(0, c.maxLen));
                      }
                    }}
                  >
                    <span className="api-menu-flag" aria-hidden="true">
                      <FlagBadge country={c} />
                    </span>
                    <span className="api-menu-name">{c.name}</span>
                    <span className="api-menu-dial">+{c.dial}</span>
                    {active && <Check size={14} strokeWidth={2.6} className="api-menu-chk" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
