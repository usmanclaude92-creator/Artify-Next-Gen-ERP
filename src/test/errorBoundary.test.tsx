import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ErrorBoundary } from '@/src/components/common/ErrorBoundary';

const Boom: React.FC<{ explode: boolean }> = ({ explode }) => {
  if (explode) throw new Error('kaboom');
  return <p>view ok</p>;
};

describe('ErrorBoundary', () => {
  it('shows a recovery panel instead of blanking, and resets when the route changes', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onGoHome = vi.fn();
    const { rerender } = render(
      <ErrorBoundary resetKey="a" onGoHome={onGoHome}>
        <Boom explode />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert').textContent).toContain('kaboom');
    fireEvent.click(screen.getByText('Dashboard'));
    expect(onGoHome).toHaveBeenCalled();

    rerender(
      <ErrorBoundary resetKey="b" onGoHome={onGoHome}>
        <Boom explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText('view ok')).toBeTruthy();
    spy.mockRestore();
  });
});
