import { describe, expect, it } from 'vitest';
import { carryingBase, foreignPaymentPostingLines, foreignReceiptPostingLines, impliedRate, prepareJournalLines, reversalLines, sumDecimal, type JournalContext } from './index.ts';

const accounts = [
  { id: 'a1', code: '2012', name: 'AP USD', isActive: true, childCodes: [], controlKind: 'AP' as const, currency: 'USD' },
  { id: 'a2', code: '1011', name: 'Bank', isActive: true, childCodes: [], controlKind: 'BANK' as const },
  { id: 'a3', code: '6050', name: 'FX', isActive: true, childCodes: [] },
  { id: 'a4', code: '1021', name: 'AR USD', isActive: true, childCodes: [], controlKind: 'AR' as const, currency: 'USD' }
];
const ctx = (): JournalContext => ({ baseCurrency: 'OMR', currencyScale: c => (c === 'OMR' ? 3 : c === 'USD' ? 2 : undefined), accounts: accounts as never, rateFor: () => '0.38500000' });

describe('carrying amounts of a settled item (D-211)', () => {
  it('splits proportionally and gives the last portion the remainder, so the parts add up exactly', () => {
    const item = { itemAmount: '100.00', itemBase: '38.461', settledAmount: '0.00', settledBase: '0.000' };
    const first = carryingBase({ ...item, portion: '33.33' }, 2, 3);
    const second = carryingBase({ ...item, settledAmount: '33.33', settledBase: first, portion: '33.33' }, 2, 3);
    const last = carryingBase({ ...item, settledAmount: '66.66', settledBase: sumDecimal([first, second], 3), portion: '33.34' }, 2, 3);
    expect(first).toBe('12.819');
    expect(sumDecimal([first, second, last], 3)).toBe('38.461');
  });
  it('a full settlement carries the whole booked base amount', () => {
    expect(carryingBase({ itemAmount: '250.00', itemBase: '96.250', settledAmount: '0.00', settledBase: '0.000', portion: '250.00' }, 2, 3)).toBe('96.250');
  });
  it('derives the rate shown on the line', () => {
    expect(impliedRate('96.250', '250.00', 2, 3)).toBe('0.38500000');
  });
});

describe('posting lines of a foreign settlement (rule TR-FX-1)', () => {
  const base = { bankAccountCode: '1011', controlAccountCode: '2012', fxAccountCode: '6050', currency: 'USD', foreignAmount: '250.00', reference: 'PAY-1', party: 'Gulf Parts (demo)' };
  it('a payment at a higher rate than the booking is a loss and balances in the base currency', () => {
    const lines = foreignPaymentPostingLines({ ...base, carrying: '96.250', bankBase: '98.750' }, 2, 3);
    const r = prepareJournalLines(lines, ctx(), { post: true, voucherType: 'PAYMENT', system: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totalDebit).toBe('98.750');
    expect(r.lines[0]!.baseDebit).toBe('96.250');
    expect(r.lines.find(l => l.accountCode === '6050')!.baseDebit).toBe('2.500');
  });
  it('a payment at a lower rate is a gain', () => {
    const r = prepareJournalLines(foreignPaymentPostingLines({ ...base, carrying: '96.250', bankBase: '95.000' }, 2, 3), ctx(), { post: true, voucherType: 'PAYMENT', system: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.lines.find(l => l.accountCode === '6050')!.baseCredit).toBe('1.250');
  });
  it('a receipt is the mirror: more base currency than booked is a gain, less a loss', () => {
    const gain = prepareJournalLines(foreignReceiptPostingLines({ ...base, controlAccountCode: '1021', carrying: '96.250', bankBase: '98.750' }, 2, 3), ctx(), { post: true, voucherType: 'RECEIPT', system: true });
    expect(gain.ok && gain.lines.find(l => l.accountCode === '6050')!.baseCredit).toBe('2.500');
    const loss = prepareJournalLines(foreignReceiptPostingLines({ ...base, controlAccountCode: '1021', carrying: '96.250', bankBase: '95.000' }, 2, 3), ctx(), { post: true, voucherType: 'RECEIPT', system: true });
    expect(loss.ok && loss.lines.find(l => l.accountCode === '6050')!.baseDebit).toBe('1.250');
  });
  it('no difference adds no FX line', () => {
    const lines = foreignPaymentPostingLines({ ...base, carrying: '96.250', bankBase: '96.250' }, 2, 3);
    expect(lines).toHaveLength(2);
  });
  it('the reversal keeps the carrying amount, so the control account clears exactly', () => {
    const odd = foreignPaymentPostingLines({ ...base, foreignAmount: '33.33', carrying: '12.819', bankBase: '12.832' }, 2, 3);
    const posted = prepareJournalLines(odd, ctx(), { post: true, voucherType: 'PAYMENT', system: true });
    if (!posted.ok) throw new Error(posted.errors.join('; '));
    const back = prepareJournalLines(reversalLines(posted.lines), ctx(), { post: true, voucherType: 'PAYMENT', reversal: true, system: true });
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.lines[0]!.baseCredit).toBe('12.819');
  });
});
