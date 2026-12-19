import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';

const show = () => {
  window.history.replaceState(null, '', '/');
  return render(<ThemeProvider><App /></ThemeProvider>);
};
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('dev-only interface details', () => {
  it('hides the phase badge, architecture heading and menu numbers on production', () => {
    vi.stubEnv('VITE_SITE_MODE', '');
    show();
    expect(document.querySelector('header')!.className).not.toContain('bg-red');
    expect(screen.getByTestId('header-stack').innerHTML).not.toContain('bg-red-500');
    expect(screen.queryByText('Phase 1 Architecture Active')).toBeNull();
    expect(screen.queryByText('AFE Architecture (17 Modules)')).toBeNull();
    expect(screen.getByText('System Management')).toBeTruthy();
    expect(within(document.getElementById('app-sidebar')!).queryByText('01')).toBeNull();
    expect(screen.getByPlaceholderText('Filter modules...')).toBeTruthy();
    expect(screen.getByText('Search anything in ecosystem')).toBeTruthy();
  });

  it('shows them on the development site', () => {
    vi.stubEnv('VITE_SITE_MODE', 'dev');
    show();
    expect(document.querySelector('header')!.className).toContain('bg-red-500');
    expect(screen.getByTestId('header-stack').innerHTML.match(/bg-red-500/g)!.length).toBe(2);
    expect(screen.getByText('Phase 1 Architecture Active')).toBeTruthy();
    expect(screen.getByText('AFE Architecture (17 Modules)')).toBeTruthy();
    expect(within(document.getElementById('app-sidebar')!).getByText('01')).toBeTruthy();
  });
});
