import { useEffect } from 'react';

/**
 * Keeps the page's heading outline valid for screen-reader users (plan A12).
 *
 * Many screens put an `h3` or `h4` straight under the module's `h1`. Rewriting every screen's
 * tags is slow and risky, so this host sets `aria-level` on any heading that would skip a level,
 * capping it at one level deeper than the heading before it. Visual styling is untouched.
 * New screens should still use the right tag; this only repairs what's already there.
 */

/** Cap each level at one deeper than the previous (adjusted) level. The first heading keeps its own level. */
export function normalizeHeadingLevels(levels: number[]): number[] {
  let prev = 0;
  return levels.map(level => {
    const adjusted = prev === 0 ? level : Math.min(level, prev + 1);
    prev = adjusted;
    return adjusted;
  });
}

const MARK = 'data-outline-adjusted';

const isVisible = (el: HTMLElement) => (typeof el.checkVisibility === 'function' ? el.checkVisibility() : true);

export function applyHeadingOutline(root: ParentNode = document) {
  const all = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
  // A heading the authors levelled themselves keeps its level (and still counts as "previous").
  const headings = all.filter(h => isVisible(h));
  const natural = headings.map(h => {
    const authored = h.hasAttribute('aria-level') && !h.hasAttribute(MARK) ? Number(h.getAttribute('aria-level')) : NaN;
    return Number.isFinite(authored) ? authored : Number(h.tagName[1]);
  });
  const adjusted = normalizeHeadingLevels(natural);
  headings.forEach((h, i) => {
    const authored = h.hasAttribute('aria-level') && !h.hasAttribute(MARK);
    if (authored) return;
    const tagLevel = Number(h.tagName[1]);
    if (adjusted[i] !== tagLevel) {
      if (h.getAttribute('aria-level') !== String(adjusted[i])) h.setAttribute('aria-level', String(adjusted[i]));
      h.setAttribute(MARK, '');
    } else if (h.hasAttribute(MARK)) {
      h.removeAttribute('aria-level');
      h.removeAttribute(MARK);
    }
  });
}

export function HeadingOutlineHost() {
  useEffect(() => {
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => applyHeadingOutline());
    };
    const observer = new MutationObserver(run);
    observer.observe(document.body, { childList: true, subtree: true });
    applyHeadingOutline();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  return null;
}
