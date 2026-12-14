import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormModal } from '@/src/components/common/FormModal';
import { FeedbackHost, confirmAction } from '@/src/components/common/Feedback';
import { ModalA11yHost } from '@/src/components/common/ModalA11yHost';
import { HeadingOutlineHost, normalizeHeadingLevels } from '@/src/components/common/HeadingOutlineHost';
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

describe('legacy pop-up overlays (ModalA11yHost)', () => {
  const Legacy: React.FC = () => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open legacy</button>
        {open && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <div className="bg-white p-4">
              <h3>Raise record</h3>
              <button aria-label="Close" onClick={() => setOpen(false)}>x</button>
              <input aria-label="Title" />
              <button onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </div>
        )}
      </>
    );
  };

  it('gets dialog semantics, focus, Escape and focus return', async () => {
    render(
      <>
        <Legacy />
        <ModalA11yHost />
      </>
    );
    const opener = screen.getByText('Open legacy');
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole('dialog', { name: 'Raise record' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Title');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('keeps Tab inside the overlay', async () => {
    render(
      <>
        <Legacy />
        <ModalA11yHost />
      </>
    );
    fireEvent.click(screen.getByText('Open legacy'));
    const dialog = await screen.findByRole('dialog');
    const cancel = screen.getByText('Cancel');
    cancel.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText('Close'));
  });
});

describe('heading outline (HeadingOutlineHost)', () => {
  it('caps each level one deeper than the heading before it', () => {
    expect(normalizeHeadingLevels([1, 3, 4, 2, 4])).toEqual([1, 2, 3, 2, 3]);
    expect(normalizeHeadingLevels([2, 4])).toEqual([2, 3]);
    expect(normalizeHeadingLevels([])).toEqual([]);
  });

  it('sets aria-level on skipped headings, leaves good ones alone, and undoes it when the page changes', async () => {
    const { rerender, container } = render(
      <>
        <h1>Page</h1>
        <h3>Section</h3>
        <h5>Detail</h5>
        <h2>Other</h2>
        <HeadingOutlineHost />
      </>
    );
    await waitFor(() => expect(container.querySelector('h3')!.getAttribute('aria-level')).toBe('2'));
    expect(container.querySelector('h5')!.getAttribute('aria-level')).toBe('3');
    expect(container.querySelector('h1')!.hasAttribute('aria-level')).toBe(false);
    expect(container.querySelector('h2')!.hasAttribute('aria-level')).toBe(false);

    rerender(
      <>
        <h1>Page</h1>
        <h2>Section</h2>
        <h5>Detail</h5>
        <HeadingOutlineHost />
      </>
    );
    await waitFor(() => expect(container.querySelector('h5')!.getAttribute('aria-level')).toBe('3'));
    expect(container.querySelector('h2')!.hasAttribute('aria-level')).toBe(false);
  });
});
