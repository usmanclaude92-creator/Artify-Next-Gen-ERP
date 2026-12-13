import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { LocaleProvider, LOCALE_STORAGE_KEY } from '@/src/i18n/LocaleContext';
import { MESSAGES, MODULE_NAMES_AR, translate } from '@/src/i18n/messages';
import { ERP_MODULES } from '@/src/navigation/erpHierarchy';

const renderApp = () => {
  window.history.replaceState(null, '', '/');
  return render(
    <LocaleProvider>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </LocaleProvider>
  );
};

afterEach(() => {
  localStorage.removeItem(LOCALE_STORAGE_KEY);
  document.documentElement.dir = '';
  document.documentElement.lang = '';
});

describe('i18n messages', () => {
  it('has an Arabic string for every English key', () => {
    const missing = Object.keys(MESSAGES.en).filter(k => !MESSAGES.ar[k as keyof typeof MESSAGES.en]?.trim());
    expect(missing).toEqual([]);
  });

  it('has an Arabic name for every module', () => {
    expect(ERP_MODULES.filter(m => !MODULE_NAMES_AR[m.id]).map(m => m.id)).toEqual([]);
  });

  it('fills placeholders', () => {
    expect(translate('en', 'top.newCount', { count: 3 })).toBe('3 New');
    expect(translate('ar', 'top.newCount', { count: 3 })).toBe('3 جديدة');
  });
});

describe('locale switch', () => {
  it('starts in English, left to right', () => {
    renderApp();
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
    expect(screen.getAllByText('Executive Dashboard').length).toBeGreaterThan(0);
  });

  it('switches the shell to Arabic, right to left, and remembers it', async () => {
    renderApp();
    await act(async () => {
      fireEvent.click(document.getElementById('locale-toggle-btn')!);
    });
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ar');
    expect(screen.getByText('لوحة القيادة التنفيذية')).toBeTruthy();
    expect(screen.getByText(MODULE_NAMES_AR['financial-accounting'])).toBeTruthy();
    expect(document.getElementById('app-sidebar')?.getAttribute('aria-label')).toBe('التنقل الرئيسي');
  });

  it('restores the saved locale on load', () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');
    renderApp();
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByText('الرئيسية')).toBeTruthy();
  });
});
