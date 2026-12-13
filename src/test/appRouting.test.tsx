import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { MODULE_RUNNERS } from '@/src/navigation/moduleRegistry';
import { ERP_MODULES } from '@/src/navigation/erpHierarchy';

const renderAt = (path: string) => {
  window.history.replaceState(null, '', path);
  return render(
    <ThemeProvider>
      <App />
    </ThemeProvider>
  );
};

describe('App routing', () => {
  it('every module has a registered runner', () => {
    expect(ERP_MODULES.filter(m => !MODULE_RUNNERS[m.id]).map(m => m.id)).toEqual([]);
  });

  it('opens a deep link directly and titles the tab', async () => {
    renderAt('/m/financial-accounting');
    expect(await screen.findByText('Financial Accounting & Statutory Reporting', {}, { timeout: 10000 })).toBeTruthy();
    expect(document.title).toMatch(/— AFE$/);
  }, 15000);

  it('canonicalises an unknown URL to the dashboard', () => {
    renderAt('/m/not-a-module/x');
    expect(window.location.pathname).toBe('/');
  });

  it('follows browser back/forward', async () => {
    renderAt('/m/financial-accounting');
    await screen.findByText('Financial Accounting & Statutory Reporting', {}, { timeout: 10000 });
    await act(async () => {
      window.history.pushState(null, '', '/ai');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(document.title).toMatch(/^AI Command Center/);
  }, 15000);
});
