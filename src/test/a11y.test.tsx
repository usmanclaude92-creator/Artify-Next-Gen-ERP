import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FormModal } from '@/src/components/common/FormModal';
import { FeedbackHost, confirmAction } from '@/src/components/common/Feedback';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';

describe('FormModal keyboard behaviour', () => {
  const Harness: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open form</button>
        <FormModal
          isOpen={open}
          title="New record"
          onClose={() => {
            onClose?.();
            setOpen(false);
          }}
          onSubmit={e => e.preventDefault()}
        >
          <input aria-label="Name" />
        </FormModal>
      </>
    );
  };

  it('is a labelled modal dialog that takes focus and closes on Escape', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByText('Open form');
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'New record' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('confirm dialog keyboard behaviour', () => {
  it('Escape answers "no"', async () => {
    render(<FeedbackHost />);
    let result: boolean | undefined;
    await act(async () => {
      confirmAction('Delete this record?').then(r => (result = r));
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(result).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('top bar menus', () => {
  it('report their state and close on Escape', () => {
    window.history.replaceState(null, '', '/');
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    const bell = screen.getByRole('button', { name: 'Notifications' });
    expect(bell.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(bell);
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('System Notifications')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(bell.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('System Notifications')).toBeNull();
  });
});
