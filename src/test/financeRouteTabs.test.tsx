import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ERP_MODULES } from '@/src/navigation/erpHierarchy';
import { FinanceModuleRunner } from '@/src/modules/finance/FinanceModuleRunner';
import { FINANCE_TX_TAB } from '@/src/modules/finance/routeTabs';

// Plan T-15 pilot: a Finance transaction URL selects the screen (tab) that is that transaction.
afterEach(cleanup);

const module = ERP_MODULES.find(m => m.id === 'financial-accounting')!;
const find = (txId: string) => {
  for (const fa of module.functionalAreas) for (const pr of fa.processes) for (const tx of pr.transactions) if (tx.id === txId) return { fa, pr, tx };
  return undefined;
};
const text = (txId: string) => {
  const hit = find(txId)!;
  const r = render(<FinanceModuleRunner module={module} functionalArea={hit.fa} process={hit.pr} transaction={hit.tx} onNavigate={vi.fn()} isFavorite={false} onToggleFavorite={vi.fn()} activeRole={undefined} />);
  const t = (r.container.textContent || '').replace(/\s+/g, ' ');
  r.unmount();
  return t;
};

describe('Finance route tabs', () => {
  it('maps only transactions that exist in the navigation data', () => {
    for (const id of Object.keys(FINANCE_TX_TAB)) expect(find(id), id).toBeDefined();
  });

  it('shows a different screen for different transactions of the same area', () => {
    expect(text('tx-coa')).not.toBe(text('tx-recurring-journals'));
    expect(text('tx-cust-aging-ar')).not.toBe(text('tx-cust-receipts-ar'));
    expect(text('tx-bank-recon-acct')).not.toBe(text('tx-cash-bank-balances'));
    expect(text('tx-cost-allocation')).not.toBe(text('tx-cost-centers'));
    expect(text('tx-year-end-closing')).not.toBe(text('tx-period-closing'));
    expect(text('tx-balance-sheet-stmt')).not.toBe(text('tx-cashflow-stmt'));
  });

  it('keeps a transaction without a mapped screen on its area default, as before', () => {
    expect(FINANCE_TX_TAB['tx-credit-notes-ar']).toBeUndefined();
    expect(text('tx-credit-notes-ar')).toBe(text('tx-cust-invoices-ar'));
  });

  it('lets the user switch tabs after arriving by URL', () => {
    const hit = find('tx-coa')!;
    const r = render(<FinanceModuleRunner module={module} functionalArea={hit.fa} process={hit.pr} transaction={hit.tx} onNavigate={vi.fn()} isFavorite={false} onToggleFavorite={vi.fn()} activeRole={undefined} />);
    const before = r.container.textContent;
    const journals = Array.from(r.container.querySelectorAll('button')).find(b => /journal/i.test(b.textContent || '') && !/recurring/i.test(b.textContent || ''));
    expect(journals).toBeDefined();
    fireEvent.click(journals!);
    expect(r.container.textContent).not.toBe(before);
  });
});
