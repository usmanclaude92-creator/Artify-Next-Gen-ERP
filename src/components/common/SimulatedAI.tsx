import React from 'react';

// The AI features in this prototype are demonstrations: replies are scripted or computed from the fictional
// sample data in the browser, and no AI model or AI service is connected (see docs/security/security-headers.md,
// connect-src 'self'). Every AI surface carries this label so nobody mistakes it for a live model.

export const SIMULATED_AI_LABEL = 'Demo · simulated';

export const SIMULATED_AI_NOTICE =
  'Demonstration only: responses are simulated from sample data. No live AI model is connected.';

/** Small pill to put next to the title of any AI panel, modal or button. */
export const SimulatedBadge: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span
    data-simulated-ai="badge"
    title={SIMULATED_AI_NOTICE}
    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 ${className}`}
  >
    {SIMULATED_AI_LABEL}
  </span>
);

/** One-line disclosure for the body of an AI modal or panel. */
export const SimulatedAiNotice: React.FC<{ className?: string }> = ({ className = '' }) => (
  <p data-simulated-ai="notice" className={`text-[11px] leading-snug text-slate-600 dark:text-slate-400 ${className}`}>
    {SIMULATED_AI_NOTICE}
  </p>
);
