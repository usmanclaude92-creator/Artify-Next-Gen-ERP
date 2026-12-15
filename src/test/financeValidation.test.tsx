import React, { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FinanceProvider, useFinanceStore } from '@/src/modules/finance/services/financeStore';
import { FINANCE_SEED } from '@/src/modules/finance/services/financeRepository';
import { computeFinancialStatements } from '@/src/modules/finance/services/financialStatements';
import {
  currentPostingPeriod,
  postingDateFor,
  prepareJournalEntry,
  type PostingContext,
  type PostingResult
} from '@/src/modules/finance/services/financeValidation';
import type { ChartOfAccount, JournalEntry, JournalLine } from '@/src/modules/finance/types/financeTypes';

// Regression tests for plan T-02. The first block is the six probes from the audit (P1 to P6),
// which all reproduced a defect before the validation existed.

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <StrictMode>
    <FinanceProvider>{children}</FinanceProvider>
  </StrictMode>
);

const line = (id: string, code: string, debit: number, credit: number, over: Partial<JournalLine> = {}): JournalLine => ({
  id,
  accountId: `coa-${code}`,
  accountCode: code,
  accountName: code,
  debit,
  credit,
  currency: 'OMR',
  exchangeRate: 1,
  baseDebit: debit,
  baseCredit: credit,
  description: 'test',
  ...over
});

const entry = (lines: JournalLine[], over: Partial<JournalEntry> = {}): Omit<JournalEntry, 'id' | 'voucherNumber'> => ({
  voucherDate: '2026-03-15',
  postingDate: '2026-03-15',
  period: '2026-03',
  voucherType: 'GENERAL',
  reference: 'TEST',
  narration: 'test',
  currency: 'OMR',
  totalDebit: lines.reduce((s, l) => s + l.debit, 0),
  totalCredit: lines.reduce((s, l) => s + l.credit, 0),
  status: 'POSTED',
  createdBy: 'test',
  lines,
  ...over
});

const acct = (coa: ChartOfAccount[], code: string) => coa.find(a => a.code === code)!;
// The web tsconfig is not strict, so these helpers read the result through casts instead of relying on narrowing.
const errorsOf = (r: { ok: boolean }) => (r as { errors?: string[] }).errors?.join(' | ') ?? '';
const idOf = (r: PostingResult) => (r as { entry?: JournalEntry }).entry?.id ?? '';

const setup = () => renderHook(() => useFinanceStore(), { wrapper });

describe('audit probes P1-P6 (formerly defects)', () => {
  it('P1: an unbalanced voucher is rejected and the ledger is untouched', () => {
    const { result } = setup();
    const before = JSON.stringify(result.current.chartOfAccounts);
    const count = result.current.journalEntries.length;
    let r!: PostingResult;
    act(() => {
      r = result.current.addJournalEntry(entry([line('a', '5010', 1000, 0), line('b', '1011', 0, 400)]));
    });
    expect(r.ok).toBe(false);
    expect(errorsOf(r)).toMatch(/not balanced/);
    expect(result.current.journalEntries).toHaveLength(count);
    expect(JSON.stringify(result.current.chartOfAccounts)).toBe(before);
    expect(computeFinancialStatements(result.current.chartOfAccounts).isTrialBalanceInSync).toBe(true);
  });

  it('P2: posting into a closed period is rejected, whichever way the period is named', () => {
    const { result } = setup();
    const before = JSON.stringify(result.current.chartOfAccounts);
    const lines = [line('a', '5010', 500, 0), line('b', '1011', 0, 500)];
    let hardClosed!: PostingResult, mislabelled!: PostingResult, unknown!: PostingResult;
    act(() => {
      hardClosed = result.current.addJournalEntry(entry(lines, { period: '2026-01', voucherDate: '2026-01-15', postingDate: '2026-01-15' }));
      // An open period label with a date inside a closed period must not get around the lock.
      mislabelled = result.current.addJournalEntry(entry(lines, { period: '2026-03', postingDate: '2026-01-15' }));
      unknown = result.current.addJournalEntry(entry(lines, { period: '2027-05', voucherDate: '2027-05-01', postingDate: '2027-05-01' }));
    });
    expect(errorsOf(hardClosed)).toMatch(/hard-closed/);
    expect(errorsOf(mislabelled)).toMatch(/outside period 2026-03/);
    expect(errorsOf(unknown)).toMatch(/No fiscal period/);
    expect(JSON.stringify(result.current.chartOfAccounts)).toBe(before);
  });

  it('P2: locking an open period blocks posting and reopening allows it again', () => {
    const { result } = setup();
    const lines = [line('a', '5010', 10, 0), line('b', '1011', 0, 10)];
    act(() => result.current.lockFiscalPeriod('fp-2026-03', 'gl', 'SOFT_CLOSED'));
    let blocked!: PostingResult, allowed!: PostingResult;
    act(() => {
      blocked = result.current.addJournalEntry(entry(lines));
    });
    expect(errorsOf(blocked)).toMatch(/soft-closed/);
    act(() => result.current.lockFiscalPeriod('fp-2026-03', 'gl', 'OPEN'));
    act(() => {
      allowed = result.current.addJournalEntry(entry(lines));
    });
    expect(allowed.ok).toBe(true);
  });

  it('P3: a posting rolls up into its control account and header', () => {
    const { result } = setup();
    const c = result.current.chartOfAccounts;
    const [leaf, control, header, revenue, revenueHeader] = ['1011', '1010', '1000', '4010', '4000'].map(code => acct(c, code));
    let r!: PostingResult;
    act(() => {
      r = result.current.addJournalEntry(entry([line('a', '1011', 700, 0), line('b', '4010', 0, 700)]));
    });
    expect(r.ok).toBe(true);
    const after = result.current.chartOfAccounts;
    expect(acct(after, '1011').closingBalance - leaf.closingBalance).toBeCloseTo(700, 3);
    expect(acct(after, '1010').closingBalance - control.closingBalance).toBeCloseTo(700, 3);
    expect(acct(after, '1010').currentDebit - control.currentDebit).toBeCloseTo(700, 3);
    expect(acct(after, '1000').closingBalance - header.closingBalance).toBeCloseTo(700, 3);
    expect(acct(after, '1000').currentDebit).toBe(header.currentDebit); // level 1 headers roll up the closing balance only
    expect(acct(after, '4010').closingBalance - revenue.closingBalance).toBeCloseTo(700, 3);
    expect(acct(after, '4000').closingBalance - revenueHeader.closingBalance).toBeCloseTo(700, 3);
    const statements = computeFinancialStatements(after);
    expect(statements.isTrialBalanceInSync).toBe(true);
    // Every control account still equals the sum of its children.
    for (const parent of after.filter(a => after.some(x => x.parentCode === a.code))) {
      const children = after.filter(x => x.parentCode === parent.code);
      expect(children.reduce((s, x) => s + x.closingBalance, 0)).toBeCloseTo(parent.closingBalance, 3);
    }
  });

  it('P4: base amounts are derived from the rate, never taken from the caller', () => {
    const { result } = setup();
    const before = acct(result.current.chartOfAccounts, '5010').currentDebit;
    let tabled!: PostingResult, explicit!: PostingResult;
    act(() => {
      // Caller claims a base of 99,999 and a rate of 1: the rate table (1 USD = 0.3845 OMR) applies.
      tabled = result.current.addJournalEntry(
        entry([line('a', '5010', 100, 0, { currency: 'USD', baseDebit: 99999 }), line('b', '1011', 0, 38.45)])
      );
    });
    expect(tabled.ok).toBe(true);
    if (tabled.ok === true) {
      expect(tabled.entry.lines[0].baseDebit).toBe(38.45);
      expect(tabled.entry.lines[0].exchangeRate).toBeCloseTo(0.3845, 4);
      expect(tabled.entry.currency).toBe('OMR');
    }
    expect(acct(result.current.chartOfAccounts, '5010').currentDebit - before).toBeCloseTo(38.45, 3);
    act(() => {
      // An explicit rate on the line is honoured: 100 x 0.385 = 38.5.
      explicit = result.current.addJournalEntry(
        entry([line('a', '5010', 100, 0, { currency: 'USD', exchangeRate: 0.385, baseDebit: 99999 }), line('b', '1011', 0, 38.5)])
      );
    });
    expect(explicit.ok).toBe(true);
    expect(acct(result.current.chartOfAccounts, '5010').currentDebit - before).toBeCloseTo(76.95, 3);
  });

  it('P5: negative, two-sided, header-account and unknown-account lines are rejected', () => {
    const { result } = setup();
    const before = JSON.stringify(result.current.chartOfAccounts);
    let negative!: PostingResult, twoSided!: PostingResult, header!: PostingResult, unknown!: PostingResult;
    act(() => {
      negative = result.current.addJournalEntry(entry([line('a', '5010', -500, 0), line('b', '1011', 0, -500)]));
      twoSided = result.current.addJournalEntry(entry([line('a', '5010', 100, 100), line('b', '1011', 0, 0)]));
      header = result.current.addJournalEntry(entry([line('a', '1010', 100, 0), line('b', '4010', 0, 100)]));
      unknown = result.current.addJournalEntry(entry([line('a', '9999', 100, 0), line('b', '4010', 0, 100)]));
    });
    expect(errorsOf(negative)).toMatch(/negative amounts are not allowed/);
    expect(errorsOf(twoSided)).toMatch(/either a debit or a credit/);
    expect(errorsOf(header)).toMatch(/control account.*1011, 1012, 1015/);
    expect(errorsOf(unknown)).toMatch(/9999 does not exist/);
    expect(JSON.stringify(result.current.chartOfAccounts)).toBe(before);
  });

  it('P6: a posted voucher is reversed by an equal and opposite voucher, once', () => {
    const { result } = setup();
    const c0 = result.current.chartOfAccounts;
    const net = (code: string) => acct(result.current.chartOfAccounts, code).currentDebit - acct(result.current.chartOfAccounts, code).currentCredit;
    const [expenseNet, bankNet] = [net('5010'), net('1011')];
    const expenseClosing = acct(c0, '5010').closingBalance;
    let added!: PostingResult;
    act(() => {
      added = result.current.addJournalEntry(entry([line('a', '5010', 250, 0), line('b', '1011', 0, 250)]));
    });
    if (added.ok === false) throw new Error(errorsOf(added));
    const addedEntry = (added as { entry: JournalEntry }).entry;
    let reversed!: PostingResult, again!: PostingResult, reverseTheReversal!: PostingResult;
    act(() => {
      reversed = result.current.reverseJournalEntry(idOf(added), 'entered in error');
    });
    expect(reversed.ok).toBe(true);
    const reversedEntry = (reversed as { entry: JournalEntry }).entry;
    expect(reversedEntry.reversalOf).toBe(addedEntry.id);
    expect(reversedEntry.lines[0].credit).toBe(250); // debit and credit swapped
    expect(reversedEntry.narration).toMatch(/Reversal of .*entered in error/);
    const original = result.current.journalEntries.find(j => j.id === addedEntry.id)!;
    expect(original.reversedBy).toBe(reversedEntry.id);
    expect(original.status).toBe('POSTED'); // the original is kept, not edited away
    expect(net('5010')).toBeCloseTo(expenseNet, 3);
    expect(net('1011')).toBeCloseTo(bankNet, 3);
    expect(acct(result.current.chartOfAccounts, '5010').closingBalance).toBeCloseTo(expenseClosing, 3);
    expect(computeFinancialStatements(result.current.chartOfAccounts).isTrialBalanceInSync).toBe(true);
    act(() => {
      again = result.current.reverseJournalEntry(addedEntry.id);
      reverseTheReversal = result.current.reverseJournalEntry(reversedEntry.id);
    });
    expect(errorsOf(again)).toMatch(/already been reversed/);
    expect(errorsOf(reverseTheReversal)).toMatch(/itself a reversal/);
  });
});

describe('reversal and period rules', () => {
  it('a voucher from a since-closed period is reversed in the current open period', () => {
    const { result } = setup();
    let added!: PostingResult;
    act(() => {
      added = result.current.addJournalEntry(entry([line('a', '5010', 90, 0), line('b', '1011', 0, 90)]));
    });
    if (added.ok === false) throw new Error(errorsOf(added));
    act(() => result.current.lockFiscalPeriod('fp-2026-03', 'all', 'HARD_CLOSED'));
    let reversed!: PostingResult;
    act(() => {
      reversed = result.current.reverseJournalEntry(idOf(added));
    });
    expect(reversed.ok).toBe(true);
    if (reversed.ok === true) {
      expect(reversed.entry.period).toBe('2026-04');
      expect(reversed.entry.postingDate >= '2026-04-01' && reversed.entry.postingDate <= '2026-04-30').toBe(true);
    }
  });

  it('only posted vouchers can be reversed, and nothing is posted when no period is open', () => {
    const { result } = setup();
    let draft!: PostingResult, reverseDraft!: PostingResult;
    act(() => {
      draft = result.current.addJournalEntry(entry([line('a', '5010', 5, 0), line('b', '1011', 0, 5)], { status: 'DRAFT' }));
    });
    expect(draft.ok).toBe(true);
    act(() => {
      reverseDraft = result.current.reverseJournalEntry(idOf(draft));
    });
    expect(errorsOf(reverseDraft)).toMatch(/not posted/);
    for (const id of ['fp-2026-03', 'fp-2026-04']) act(() => result.current.lockFiscalPeriod(id, 'all', 'HARD_CLOSED'));
    expect(currentPostingPeriod(result.current.fiscalPeriods)).toBeUndefined();
    let none!: PostingResult;
    act(() => {
      none = result.current.reverseJournalEntry(result.current.journalEntries.find(j => j.status === 'POSTED')!.id);
    });
    expect(errorsOf(none)).toMatch(/no open fiscal period/);
  });

  it('a draft may be saved unbalanced but cannot be posted until it balances; rejected vouchers never post', () => {
    const { result } = setup();
    let draft!: PostingResult, post!: PostingResult, rejected!: PostingResult, rejectedPost!: PostingResult;
    act(() => {
      draft = result.current.addJournalEntry(entry([line('a', '5010', 100, 0), line('b', '1011', 0, 40)], { status: 'DRAFT' }));
      rejected = result.current.addJournalEntry(entry([line('a', '5010', 10, 0), line('b', '1011', 0, 10)], { status: 'REJECTED' }));
    });
    expect(draft.ok).toBe(true);
    expect(rejected.ok).toBe(true);
    act(() => {
      post = result.current.postJournalEntry(idOf(draft));
      rejectedPost = result.current.postJournalEntry(idOf(rejected));
    });
    expect(errorsOf(post)).toMatch(/not balanced/);
    expect(errorsOf(rejectedPost)).toMatch(/rejected and cannot be posted/);
    expect(result.current.journalEntries.find(j => j.id === (idOf(draft)))!.status).toBe('DRAFT');
  });

  it('a draft that sits in a period which has since closed cannot be posted', () => {
    const { result } = setup();
    let draft!: PostingResult, post!: PostingResult;
    act(() => {
      draft = result.current.addJournalEntry(entry([line('a', '5010', 20, 0), line('b', '1011', 0, 20)], { status: 'DRAFT' }));
    });
    act(() => result.current.lockFiscalPeriod('fp-2026-03', 'gl', 'HARD_CLOSED'));
    act(() => {
      post = result.current.postJournalEntry(idOf(draft));
    });
    expect(errorsOf(post)).toMatch(/hard-closed/);
  });
});

describe('system postings go through the same rules', () => {
  it('supplier invoice: posts a balanced AP voucher in the open period and links it', () => {
    const { result } = setup();
    const invoice = result.current.supplierInvoices.find(i => i.invoiceNumber === 'INV-CAT-5541')!;
    const payableBefore = acct(result.current.chartOfAccounts, '2010').closingBalance;
    act(() => result.current.approveSupplierInvoice(invoice.id));
    let r!: PostingResult;
    act(() => {
      r = result.current.postSupplierInvoiceToGL(invoice.id);
    });
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    expect(r.entry.voucherType).toBe('AP_INVOICE');
    expect(r.entry.period).toBe('2026-03');
    expect(r.entry.totalDebit).toBe(r.entry.totalCredit);
    expect(acct(result.current.chartOfAccounts, '2010').closingBalance - payableBefore).toBeCloseTo(invoice.grandTotal, 3);
    const stored = result.current.supplierInvoices.find(i => i.id === invoice.id)!;
    expect(stored.status).toBe('POSTED');
    expect(stored.glVoucherId).toBe(r.entry.id);
    expect(computeFinancialStatements(result.current.chartOfAccounts).isTrialBalanceInSync).toBe(true);
  });

  it('supplier invoice: refused when the accounts payable ledger is closed, and the invoice stays unposted', () => {
    const { result } = setup();
    const invoice = result.current.supplierInvoices.find(i => i.invoiceNumber === 'INV-CAT-5541')!;
    act(() => result.current.approveSupplierInvoice(invoice.id));
    act(() => result.current.lockFiscalPeriod('fp-2026-03', 'ap', 'HARD_CLOSED'));
    act(() => result.current.lockFiscalPeriod('fp-2026-04', 'ap', 'HARD_CLOSED'));
    let r!: PostingResult;
    act(() => {
      r = result.current.postSupplierInvoiceToGL(invoice.id);
    });
    expect(errorsOf(r)).toMatch(/closed for accounts payable/);
    expect(result.current.supplierInvoices.find(i => i.id === invoice.id)!.status).not.toBe('POSTED');
  });

  it('depreciation: posts once per run and leaves the asset register alone when refused', () => {
    const { result } = setup();
    const accumulated = () => result.current.fixedAssets.reduce((s, a) => s + a.accumulatedDepreciation, 0);
    const monthly = result.current.fixedAssets.filter(a => a.status === 'ACTIVE').reduce((s, a) => s + a.monthlyDepreciationRate, 0);
    const before = accumulated();
    const expenseBefore = acct(result.current.chartOfAccounts, '6030').currentDebit;
    let ok!: PostingResult;
    act(() => {
      ok = result.current.runDepreciationPosting();
    });
    expect(ok.ok).toBe(true);
    expect(acct(result.current.chartOfAccounts, '6030').currentDebit - expenseBefore).toBeCloseTo(monthly, 3);
    expect(accumulated() - before).toBeCloseTo(monthly, 3);
    for (const id of ['fp-2026-03', 'fp-2026-04']) act(() => result.current.lockFiscalPeriod(id, 'all', 'HARD_CLOSED'));
    const afterFirst = accumulated();
    let refused!: PostingResult;
    act(() => {
      refused = result.current.runDepreciationPosting();
    });
    expect(refused.ok).toBe(false);
    expect(accumulated()).toBe(afterFirst);
  });

  it('year-end closing: zeroes every revenue and expense account once and moves the result to retained earnings', () => {
    const { result } = setup();
    const c = result.current.chartOfAccounts;
    const leaf = (a: ChartOfAccount) => !c.some(x => x.parentCode === a.code);
    const revenue = c.filter(a => a.accountClass === 'REVENUE' && leaf(a)).reduce((s, a) => s + a.closingBalance, 0);
    const expense = c.filter(a => a.accountClass === 'EXPENSE' && leaf(a)).reduce((s, a) => s + a.closingBalance, 0);
    const retainedBefore = acct(c, '3020').closingBalance;
    const statementsBefore = computeFinancialStatements(c);
    let r!: PostingResult;
    act(() => {
      r = result.current.triggerYearEndClosing('2026') as PostingResult; // synchronous in demo mode
    });
    expect(r.ok).toBe(true);
    const after = result.current.chartOfAccounts;
    for (const a of after.filter(x => (x.accountClass === 'REVENUE' || x.accountClass === 'EXPENSE') && leaf(x))) {
      expect(a.closingBalance).toBeCloseTo(0, 3);
    }
    expect(acct(after, '3020').closingBalance - retainedBefore).toBeCloseTo(revenue - expense, 3); // no double counting of header accounts
    const statements = computeFinancialStatements(after);
    expect(statements.isTrialBalanceInSync).toBe(true);
    expect(statements.isBalanceSheetBalanced).toBe(statementsBefore.isBalanceSheetBalanced);
    let second!: PostingResult;
    act(() => {
      second = result.current.triggerYearEndClosing('2026') as PostingResult;
    });
    expect(second.ok).toBe(false); // nothing left to close
  });
});

describe('prepareJournalEntry (pure)', () => {
  const ctx: PostingContext = {
    accounts: FINANCE_SEED.chartOfAccounts,
    periods: FINANCE_SEED.fiscalPeriods,
    rates: FINANCE_SEED.currencyRates,
    baseCurrency: 'OMR'
  };
  const valid = () => entry([line('a', '5010', 100, 0), line('b', '1011', 0, 100)]);

  it('accepts a balanced voucher and rewrites totals and names from the ledger', () => {
    const r = prepareJournalEntry(valid(), ctx, { post: true });
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(r.entry.totalDebit).toBe(100);
      expect(r.entry.totalCredit).toBe(100);
      expect(r.entry.lines[0].accountName).toBe(acct(ctx.accounts, '5010').name);
    }
  });

  it('ignores blank lines but needs two lines with amounts', () => {
    const withBlank = prepareJournalEntry(entry([...valid().lines, line('c', '1011', 0, 0)]), ctx, { post: true });
    expect(withBlank.ok).toBe(true);
    if (withBlank.ok === true) expect(withBlank.entry.lines).toHaveLength(2);
    const single = prepareJournalEntry(entry([line('a', '5010', 100, 0), line('b', '1011', 0, 0)]), ctx, { post: true });
    expect(errorsOf(single)).toMatch(/at least two lines/);
  });

  it('rounds to currency decimals before comparing, so 0.0004 of noise does not unbalance a voucher', () => {
    const r = prepareJournalEntry(entry([line('a', '5010', 100.0004, 0), line('b', '1011', 0, 100)]), ctx, { post: true });
    expect(r.ok).toBe(true);
    const off = prepareJournalEntry(entry([line('a', '5010', 100.002, 0), line('b', '1011', 0, 100)]), ctx, { post: true });
    expect(errorsOf(off)).toMatch(/difference 0\.002/);
  });

  it('rejects a foreign currency without a rate and an inactive account', () => {
    const noRate = prepareJournalEntry(entry([line('a', '5010', 10, 0, { currency: 'XYZ' }), line('b', '1011', 0, 1)]), ctx, { post: true });
    expect(errorsOf(noRate)).toMatch(/no exchange rate from XYZ to OMR/);
    const inactive = { ...ctx, accounts: ctx.accounts.map(a => (a.code === '5010' ? { ...a, isActive: false } : a)) };
    expect(errorsOf(prepareJournalEntry(valid(), inactive, { post: true }))).toMatch(/inactive/);
  });

  it('checks the sub-ledger status for AP and AR vouchers only', () => {
    const periods = ctx.periods.map(p => (p.periodCode === '2026-03' ? { ...p, apStatus: 'SOFT_CLOSED' as const } : p));
    const ap = prepareJournalEntry({ ...valid(), voucherType: 'AP_INVOICE' }, { ...ctx, periods }, { post: true });
    expect(errorsOf(ap)).toMatch(/closed for accounts payable/);
    expect(prepareJournalEntry(valid(), { ...ctx, periods }, { post: true }).ok).toBe(true);
  });

  it('helpers: the posting period is the earliest open one and dates are clamped into it', () => {
    const period = currentPostingPeriod(ctx.periods)!;
    expect(period.periodCode).toBe('2026-03');
    expect(postingDateFor(period, '2026-12-14')).toBe('2026-03-31');
    expect(postingDateFor(period, '2026-03-10')).toBe('2026-03-10');
    expect(postingDateFor(period, '2025-01-01')).toBe('2026-03-01');
  });
});
