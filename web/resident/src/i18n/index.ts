import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { clearApiCache } from '../api/client';

export type AppLang = 'zh-CN' | 'en-US';
export const APP_LANG_KEY = 'hys-lang';

export const EN_NAMESPACES = ['shell', 'life', 'family', 'health', 'community', 'study'] as const;
export type EnNamespace = (typeof EN_NAMESPACES)[number];

let enLoaded = false;
let enLoading: Promise<void> | null = null;
const langListeners = new Set<() => void>();

export function getAppLanguage(): AppLang {
  try {
    return localStorage.getItem(APP_LANG_KEY) === 'en-US' ? 'en-US' : 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

export function subscribeLanguage(fn: () => void) {
  langListeners.add(fn);
  return () => {
    langListeners.delete(fn);
  };
}

/** 按需懒加载全部英文命名空间分包（简体中文用户 0 KB 额外下载） */
export async function ensureEnResources(): Promise<void> {
  if (enLoaded) return;
  if (enLoading) return enLoading;
  enLoading = Promise.all([
    import('./locales/en/shell.json'),
    import('./locales/en/life.json'),
    import('./locales/en/family.json'),
    import('./locales/en/health.json'),
    import('./locales/en/community.json'),
    import('./locales/en/study.json'),
  ])
    .then(([shell, life, family, health, community, study]) => {
      i18n.addResourceBundle('en-US', 'shell', shell.default, true, true);
      i18n.addResourceBundle('en-US', 'life', life.default, true, true);
      i18n.addResourceBundle('en-US', 'family', family.default, true, true);
      i18n.addResourceBundle('en-US', 'health', health.default, true, true);
      i18n.addResourceBundle('en-US', 'community', community.default, true, true);
      i18n.addResourceBundle('en-US', 'study', study.default, true, true);
      enLoaded = true;
    })
    .finally(() => {
      enLoading = null;
    });
  return enLoading;
}

const initialLang = getAppLanguage();
if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLang;
}

void i18n.use(initReactI18next).init({
  lng: initialLang,
  fallbackLng: 'zh-CN',
  defaultNS: 'shell',
  ns: [...EN_NAMESPACES],
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  resources: {
    'zh-CN': { shell: {} },
    'en-US': { shell: {} },
  },
});

if (initialLang === 'en-US') {
  void ensureEnResources().then(() => {
    void i18n.changeLanguage('en-US');
    for (const fn of langListeners) fn();
  });
}

export async function setAppLanguage(next: AppLang): Promise<void> {
  try {
    localStorage.setItem(APP_LANG_KEY, next);
  } catch {
    // 隐私模式忽略
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  if (next === 'en-US') {
    await ensureEnResources();
  }
  clearApiCache();
  await i18n.changeLanguage(next);
  for (const fn of langListeners) fn();
}

export function useAppLanguage() {
  const { i18n: inst, t } = useTranslation([...EN_NAMESPACES]);
  const lang: AppLang = inst.language === 'en-US' ? 'en-US' : 'zh-CN';
  return { lang, setLang: setAppLanguage, t, i18n: inst };
}

export default i18n;
