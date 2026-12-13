import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { LOCALE_DIR, Locale, MessageKey, MODULE_NAMES_AR, translate } from './messages';

export const LOCALE_STORAGE_KEY = 'artify_erp_locale';

export interface LocaleContextValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** Module display name in the current locale; falls back to the given English name. */
  moduleName: (moduleId: string, fallback: string) => string;
}

function buildValue(locale: Locale, setLocale: (l: Locale) => void): LocaleContextValue {
  return {
    locale,
    dir: LOCALE_DIR[locale],
    setLocale,
    toggleLocale: () => setLocale(locale === 'en' ? 'ar' : 'en'),
    t: (key, vars) => translate(locale, key, vars),
    moduleName: (moduleId, fallback) => (locale === 'ar' ? MODULE_NAMES_AR[moduleId] ?? fallback : fallback)
  };
}

// Default value keeps components usable without a provider (tests, isolated renders): English, no-op setter.
export const LocaleContext = createContext<LocaleContextValue>(buildValue('en', () => {}));

function readStoredLocale(): Locale {
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'en' || stored === 'ar') return stored;
  } catch {
    // localStorage unavailable
  }
  return 'en';
}

export const LocaleProvider: React.FC<{ children: React.ReactNode; initialLocale?: Locale }> = ({ children, initialLocale }) => {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? readStoredLocale());

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = LOCALE_DIR[locale];
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
  const value = useMemo(() => buildValue(locale, setLocale), [locale, setLocale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
};

export const useLocale = () => useContext(LocaleContext);
