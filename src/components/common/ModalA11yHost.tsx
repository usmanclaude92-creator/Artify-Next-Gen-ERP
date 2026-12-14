import { useEffect } from 'react';

/**
 * Accessibility for the ~190 module pop-ups that are hand-built as `fixed inset-0` overlays
 * (plan A12). It watches the page for such overlays and gives each one dialog semantics
 * (`role="dialog"`, `aria-modal`, a name from its heading), moves focus into it, keeps Tab
 * inside it, closes it on Escape by pressing its Close/Cancel control, and returns focus to
 * the opener afterwards.
 *
 * New modals should use `FormModal` or `useDialogFocus` instead. Overlays that already carry
 * a dialog role (FormModal, PermissionsModal, the confirm dialog, global search) are skipped.
 */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const CLOSE_LABEL = /^(close|dismiss|close modal|close dialog)$/i;
const CLOSE_TEXT = /^(cancel|close|dismiss|discard|done)$/i;

const isOverlay = (el: Element): el is HTMLElement => {
  if (!(el instanceof HTMLElement) || !el.classList.contains('fixed') || !el.classList.contains('inset-0')) return false;
  if (el.getAttribute('aria-hidden') === 'true' || el.closest('#app-sidebar')) return false;
  if (el.matches('[role="dialog"], [role="alertdialog"]') || el.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
  return !!el.querySelector(FOCUSABLE);
};

const findCloseControl = (overlay: HTMLElement): HTMLElement | null => {
  const buttons = Array.from(overlay.querySelectorAll<HTMLElement>('button:not([disabled])'));
  return (
    buttons.find(b => CLOSE_LABEL.test(b.getAttribute('aria-label') ?? '')) ??
    buttons.find(b => CLOSE_TEXT.test((b.textContent ?? '').trim())) ??
    null
  );
};

let nextId = 0;

export function ModalA11yHost() {
  useEffect(() => {
    const tracked = new Map<HTMLElement, HTMLElement | null>(); // overlay -> element to refocus on close
    let lastOutsideFocus: HTMLElement | null = null;

    const inAnyOverlay = (el: Element | null) => !!el && [...tracked.keys()].some(o => o.contains(el));

    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !inAnyOverlay(t)) lastOutsideFocus = t;
    };

    const setup = (overlay: HTMLElement) => {
      tracked.set(overlay, lastOutsideFocus);
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      if (!overlay.hasAttribute('aria-label') && !overlay.hasAttribute('aria-labelledby')) {
        const heading = overlay.querySelector<HTMLElement>('h1, h2, h3, h4');
        if (heading?.textContent?.trim()) {
          if (!heading.id) heading.id = `modal-title-${++nextId}`;
          overlay.setAttribute('aria-labelledby', heading.id);
        } else {
          overlay.setAttribute('aria-label', 'Dialog');
        }
      }
      if (!overlay.contains(document.activeElement)) {
        const fields = Array.from(overlay.querySelectorAll<HTMLElement>('input, select, textarea')).filter(
          el => !(el as HTMLInputElement).disabled && (el as HTMLInputElement).type !== 'hidden'
        );
        (fields[0] ?? overlay.querySelector<HTMLElement>(FOCUSABLE))?.focus();
      }
    };

    const scan = () => {
      for (const el of document.querySelectorAll('div.fixed.inset-0')) {
        if (!tracked.has(el as HTMLElement) && isOverlay(el)) setup(el);
      }
      for (const [overlay, opener] of tracked) {
        if (overlay.isConnected) continue;
        tracked.delete(overlay);
        const active = document.activeElement;
        if (opener?.isConnected && (!active || active === document.body)) opener.focus();
      }
    };

    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scan);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const topmost = () => [...tracked.keys()].filter(o => o.isConnected).pop() ?? null;

    const onKeyDown = (e: KeyboardEvent) => {
      const overlay = topmost();
      if (!overlay) return;
      if (e.key === 'Escape') {
        const close = findCloseControl(overlay);
        if (close) {
          e.preventDefault();
          close.click();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(overlay.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !active || !overlay.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !active || !overlay.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown);
    scan();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return null;
}
