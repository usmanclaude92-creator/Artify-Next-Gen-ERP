import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { resetDemoData } from '@/src/utils/demoData';

describe('pin the top bars', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('starts unpinned, pins on click, remembers it, and survives a demo data reset', () => {
    const { unmount } = render(<ThemeProvider><App /></ThemeProvider>);
    const stack = () => screen.getByTestId('header-stack');
    expect(stack().getAttribute('data-pinned')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Pin the top bars while scrolling' }));
    expect(stack().getAttribute('data-pinned')).toBe('true');
    expect(stack().className).toContain('sticky');
    expect(localStorage.getItem('artify_erp_header_pinned')).toBe('1');
    unmount();
    render(<ThemeProvider><App /></ThemeProvider>);
    expect(screen.getByTestId('header-stack').getAttribute('data-pinned')).toBe('true');
    resetDemoData();
    expect(localStorage.getItem('artify_erp_header_pinned')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Unpin the top bars' }));
    expect(screen.getByTestId('header-stack').getAttribute('data-pinned')).toBe('false');
  });
});
