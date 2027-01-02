import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import './apple-phone-input.css';

interface CountryDef {
  code: string;
  name: string;
  dial: string; // 不含 +
  flag: string;
  maxLen: number;
  isValid: (digits: string) => boolean;
  format: (digits: string) => string;
}

const COUNTRIES: CountryDef[] = [
  {
    code: 'CN',
    name: '中国大陆',
    dial: '86',
    flag: '🇨🇳',
    maxLen: 11,
    isValid: (d) => /^1\d{10}$/.test(d),
    format: (d) => {
      if (d.length <= 3) return d;
      if (d.length <= 7) return `${d.slice(0, 3)} ${d.slice(3)}`;
      return `${d.slice(0, 3)} ${d.slice(3, 7)} ${d.slice(7, 11)}`;
    },
  },
  {
    code: 'US',
    name: '美国 / 加拿大',
    dial: '1',
    flag: '🇺🇸',
    maxLen: 10,
    isValid: (d) => d.length === 10,
    format: (d) => {
      if (d.length === 0) return '';
      if (d.length <= 3) return `(${d}`;
      if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
      return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 10)}`;
    },
  },
  {
    code: 'HK',
    name: '中国香港',
    dial: '852',
    flag: '🇭🇰',
    maxLen: 8,
    isValid: (d) => d.length === 8,
    format: (d) => (d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 8)}`),
  },
  {
    code: 'MO',
    name: '中国澳门',
    dial: '853',
    flag: '🇲🇴',
    maxLen: 8,
    isValid: (d) => d.length === 8,
    format: (d) => (d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 8)}`),
  },
  {
    code: 'TW',
    name: '中国台湾',
    dial: '886',
    flag: '🇹🇼',
    maxLen: 9,
    isValid: (d) => d.length === 9,
    format: (d) => {
      if (d.length <= 3) return d;
      if (d.length <= 6) return `${d.slice(0, 3)} ${d.slice(3)}`;
      return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 9)}`;
    },
  },
  {
    code: 'JP',
    name: '日本',
    dial: '81',
    flag: '🇯🇵',
    maxLen: 10,
    isValid: (d) => d.length === 10,
    format: (d) => {
      if (d.length <= 2) return d;
      if (d.length <= 6) return `${d.slice(0, 2)}-${d.slice(2)}`;
      return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`;
    },
  },
  {
    code: 'IN',
    name: '印度',
    dial: '91',
    flag: '🇮🇳',
    maxLen: 10,
    isValid: (d) => d.length === 10,
    format: (d) => (d.length <= 5 ? d : `${d.slice(0, 5)} ${d.slice(5, 10)}`),
  },
  {
    code: 'NG',
    name: '尼日利亚',
    dial: '234',
    flag: '🇳🇬',
    maxLen: 10,
    isValid: (d) => d.length === 10,
    format: (d) => {
      if (d.length <= 3) return d;
      if (d.length <= 6) return `${d.slice(0, 3)} ${d.slice(3)}`;
      return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 10)}`;
    },
  },
  {
    code: 'BR',
    name: '巴西',
    dial: '55',
    flag: '🇧🇷',
    maxLen: 11,
    isValid: (d) => d.length >= 10 && d.length <= 11,
    format: (d) => {
      if (d.length <= 2) return d;
      if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
      return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7, 11)}`;
    },
  },
  {
    code: 'GB',
    name: '英国',
    dial: '44',
    flag: '🇬🇧',
    maxLen: 10,
    isValid: (d) => d.length === 10,
    format: (d) => (d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 10)}`),
  },
  {
    code: 'SG',
    name: '新加坡',
    dial: '65',
    flag: '🇸🇬',
    maxLen: 8,
    isValid: (d) => d.length === 8,
    format: (d) => (d.length <= 4 ? d : `${d.slice(0, 4)} ${d.slice(4, 8)}`),
  },
];

// 按区号长度降序，用于最长前缀匹配（例如先匹配 +852 再匹配 +86 / +1）
const BY_DIAL_DESC = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);

function matchCountryByDial(dialDigits: string): CountryDef | null {
  for (const c of BY_DIAL_DESC) {
    if (dialDigits.startsWith(c.dial)) return c;
  }
  return null;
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
 * - 柔和圆角浅灰胶囊 + 左侧 3D 国旗翻牌切换（支持点选或直接输入 +区号 自动识别切旗）
 * - 占位符模糊淡出 + 灰显区号前缀 + 逐字符弹性模糊浮现/退场 + 自动分组格式化 + iOS 蓝光标
 * - 位数合法瞬间右侧绿色 ✓ 笔触描边弹出
 */
export function ApplePhoneInput({
  id = 'bd-phone',
  value,
  disabled = false,
  placeholder = '请输入手机号',
  onChange,
}: ApplePhoneInputProps) {
  const [country, setCountry] = useState<CountryDef>(COUNTRIES[0]);
  const [prevFlag, setPrevFlag] = useState<string | null>(null);
  const [flagSeq, setFlagSeq] = useState(0);
  const [plusMode, setPlusMode] = useState(false);
  const [plusRaw, setPlusRaw] = useState(''); // 用户手动输入 + 后的纯数字串
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const flagTimerRef = useRef<number | null>(null);

  const switchCountry = (next: CountryDef) => {
    if (next.code === country.code) return;
    setPrevFlag(country.flag);
    setCountry(next);
    setFlagSeq((s) => s + 1);
    if (flagTimerRef.current !== null) window.clearTimeout(flagTimerRef.current);
    flagTimerRef.current = window.setTimeout(() => setPrevFlag(null), 360);
  };

  useEffect(() => {
    return () => {
      if (flagTimerRef.current !== null) window.clearTimeout(flagTimerRef.current);
    };
  }, []);

  // 点击外部关闭国旗菜单
  useEffect(() => {
    if (!menuOpen) return;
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

  // 原生 <input> 内的绑定值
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

    // 离开 + 模式
    const digits = rawInput.replace(/\D/g, '').slice(0, country.maxLen);
    if (plusMode) {
      setPlusMode(false);
      setPlusRaw('');
    }
    onChange(digits);
  };

  // 计算展示层的灰显前缀与黑字格式化号码
  const { dialText, localFormatted, isEmpty, valid } = useMemo(() => {
    if (plusMode) {
      const matched = matchCountryByDial(plusRaw);
      if (matched) {
        const local = plusRaw.slice(matched.dial.length, matched.dial.length + matched.maxLen);
        return {
          dialText: `+${matched.dial}`,
          localFormatted: matched.format(local),
          isEmpty: false,
          valid: matched.isValid(local),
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
      localFormatted: country.format(value),
      isEmpty: false,
      valid: country.isValid(value),
    };
  }, [plusMode, plusRaw, value, country]);

  const dialChars = useMemo(() => Array.from(dialText), [dialText]);
  const localChars = useMemo(() => Array.from(localFormatted), [localFormatted]);

  return (
    <div className="api-wrap" ref={wrapRef}>
      <div className={`api-pill${focused ? ' is-focused' : ''}${disabled ? ' is-disabled' : ''}`}>
        {/* 左侧国旗 3D 翻牌按钮 */}
        <button
          type="button"
          className={`api-flag-btn${menuOpen ? ' is-open' : ''}`}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-label={`当前国家/地区 ${country.name} +${country.dial}，点击切换`}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <span className="api-flag-stage" aria-hidden="true">
            {prevFlag && (
              <span key={`out-${flagSeq}`} className="api-flag-glyph is-out">
                {prevFlag}
              </span>
            )}
            <span key={`in-${flagSeq}`} className={`api-flag-glyph${flagSeq > 0 ? ' is-in' : ''}`}>
              {country.flag}
            </span>
          </span>
          <ChevronDown size={13} strokeWidth={2.4} className="api-flag-chev" aria-hidden="true" />
        </button>

        {/* 中间展示层 + 透明原生输入框（保证 iOS 键盘、短信自动填充、粘贴 100% 原生体验） */}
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
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => handleInputChange(e.target.value)}
          />
        </div>

        {/* 右侧绿色校验对勾（合法时弹性描边弹出） */}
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

      {/* 国家/地区下拉选择浮层 */}
      {menuOpen && (
        <div className="api-menu" role="listbox" aria-label="选择国家或地区区号">
          {COUNTRIES.map((c) => {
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
                  inputRef.current?.focus();
                }}
              >
                <span className="api-menu-flag" aria-hidden="true">
                  {c.flag}
                </span>
                <span className="api-menu-name">{c.name}</span>
                <span className="api-menu-dial">+{c.dial}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
