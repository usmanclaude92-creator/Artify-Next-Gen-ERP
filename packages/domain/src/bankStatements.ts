import { compareDecimal, decimalPlaces, isDecimal, negateDecimal, normalizeDecimal, subtractDecimal, sumDecimal } from './decimal.ts';

// Bank statements, matching and reconciliation (plan T-19b, docs/adr/0008-t19-banking-treasury-plan.md section 19, defaults D-139 to
// D-147). Pure functions: statement files are parsed here as text, never executed; the API service and the database guards apply
// the same rules. Amounts are signed from the bank's view of the account (D-141): money in is positive, money out negative.

export const STATEMENT_MAX_BYTES = 1_000_000;
export const STATEMENT_MAX_LINES = 5_000;
/** Rule R2's value-date window in days (default D-142). */
export const MATCH_DATE_WINDOW_DAYS = 3;

export type MatchRule = 'R1' | 'R2' | 'MANUAL';

export interface ParsedStatementLine {
  bookingDate: string;
  valueDate: string;
  /** Signed (D-141): positive money in, negative money out. */
  amount: string;
  reference: string;
  counterparty: string;
  description: string;
}

export interface ParsedStatement {
  /** From the file where the format carries them (MT940); otherwise given with the import. */
  accountId?: string;
  statementNo?: string;
  currency?: string;
  openingBalance?: string;
  openingDate?: string;
  closingBalance?: string;
  closingDate?: string;
  lines: ParsedStatementLine[];
}

export type ParseResult = { ok: true; statement: ParsedStatement } | { ok: false; errors: string[] };

const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** A decimal amount with at most `scale` places and "." as the decimal point (D-139); null if it is not one. */
function amountOf(raw: string, scale: number): string | null {
  const s = raw.trim().replace(/^\+/, '');
  if (!isDecimal(s) || decimalPlaces(s) > scale) return null;
  return normalizeDecimal(s, scale);
}

function textLimits(text: string): string[] {
  if (new TextEncoder().encode(text).length > STATEMENT_MAX_BYTES) return [`The file is larger than ${STATEMENT_MAX_BYTES / 1_000_000} MB (default D-139)`];
  return [];
}

// ---------- MT940 (default D-139) ----------

/** YYMMDD to YYYY-MM-DD (years 00-79 are 20xx, 80-99 are 19xx, as SWIFT does), or null. */
function swiftDate(yymmdd: string): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const iso = `${yy < 80 ? 2000 + yy : 1900 + yy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  return isIsoDate(iso) ? iso : null;
}

const swiftAmount = (raw: string, scale: number) => amountOf(raw.replace(',', '.').replace(/\.$/, ''), scale);

/** `:60F:C261201OMR1250,000` and the like: mark, date, currency, amount. */
function swiftBalance(value: string, scale: number): { amount: string; date: string; currency: string } | null {
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)$/.exec(value.trim());
  if (!m) return null;
  const date = swiftDate(m[2]!);
  const amount = swiftAmount(m[4]!, scale);
  if (!date || amount === null) return null;
  return { amount: m[1] === 'D' ? negateDecimal(amount, scale) : amount, date, currency: m[3]! };
}

/**
 * Parses an MT940 customer statement (D-139): `:20:`, `:25:` account, `:28C:` statement number, `:60F:`/`:60M:` opening balance,
 * `:61:` lines with their `:86:` information, `:62F:`/`:62M:` closing balance. One statement per file. Anything else is ignored.
 */
export function parseMt940(text: string, scale: number): ParseResult {
  const limit = textLimits(text);
  if (limit.length) return { ok: false, errors: limit };
  const fields: { tag: string; value: string }[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/^\{[0-9]:[^}]*\}/g, '').replace(/^\{4:/, '');
    if (/^-\}?$/.test(line.trim()) || !line.trim()) continue;
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) fields.push({ tag: m[1]!, value: m[2]! });
    else if (fields.length) fields[fields.length - 1]!.value += `\n${line}`;
  }
  const errors: string[] = [];
  const statement: ParsedStatement = { lines: [] };
  if (fields.filter(f => f.tag === '20').length > 1) errors.push('The file holds more than one statement; import one statement per file');
  for (const f of fields) {
    if (f.tag === '25') statement.accountId = f.value.trim();
    else if (f.tag === '28C' || f.tag === '28') statement.statementNo = f.value.trim();
    else if (f.tag === '60F' || f.tag === '60M') {
      const b = swiftBalance(f.value, scale);
      if (!b) errors.push(`The opening balance "${f.value.trim()}" is not readable`);
      else Object.assign(statement, { openingBalance: b.amount, openingDate: b.date, currency: b.currency });
    } else if (f.tag === '62F' || f.tag === '62M') {
      const b = swiftBalance(f.value, scale);
      if (!b) errors.push(`The closing balance "${f.value.trim()}" is not readable`);
      else {
        Object.assign(statement, { closingBalance: b.amount, closingDate: b.date });
        if (statement.currency && b.currency !== statement.currency) errors.push('The opening and closing balances are in different currencies');
      }
    } else if (f.tag === '61') {
      const [first = '', ...rest] = f.value.split('\n');
      // value date YYMMDD, optional entry date MMDD, mark (C, D, RC, RD), optional funds code, amount, type (N/F/S + 3), reference
      const m = /^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?([\d,]+)([NFS][A-Z0-9]{3})(.*)$/.exec(first.trim());
      const at = `Statement line ${statement.lines.length + 1}`;
      if (!m) {
        errors.push(`${at} ("${first.trim()}") is not readable`);
        continue;
      }
      const valueDate = swiftDate(m[1]!);
      const amount = swiftAmount(m[5]!, scale);
      if (!valueDate) errors.push(`${at} has an invalid value date`);
      if (amount === null) errors.push(`${at} has an invalid amount`);
      if (!valueDate || amount === null) continue;
      let bookingDate = valueDate;
      if (m[2]) {
        // The entry date has no year: the value date's year, or the next one around the new year.
        const year = Number(valueDate.slice(0, 4));
        const guess = `${year}-${m[2].slice(0, 2)}-${m[2].slice(2, 4)}`;
        const prior = `${year - 1}-${m[2].slice(0, 2)}-${m[2].slice(2, 4)}`;
        const next = `${year + 1}-${m[2].slice(0, 2)}-${m[2].slice(2, 4)}`;
        const days = (d: string) => Math.abs(Date.parse(d) - Date.parse(valueDate));
        bookingDate = [guess, prior, next].filter(isIsoDate).sort((a, b) => days(a) - days(b))[0] ?? valueDate;
      }
      const outgoing = m[3] === 'D' || m[3] === 'RC';
      const [customerRef = '', bankRef = ''] = m[7]!.split('//');
      statement.lines.push({ bookingDate, valueDate, amount: outgoing ? negateDecimal(amount, scale) : amount, reference: [customerRef.trim(), bankRef.trim()].filter(Boolean).join(' '), counterparty: '', description: rest.join(' ').trim() });
    } else if (f.tag === '86' && statement.lines.length) {
      const last = statement.lines[statement.lines.length - 1]!;
      last.description = [last.description, f.value.replace(/\s*\n\s*/g, ' ').trim()].filter(Boolean).join(' ');
    }
  }
  if (statement.openingBalance === undefined) errors.push('The file has no opening balance (:60F:)');
  if (statement.closingBalance === undefined) errors.push('The file has no closing balance (:62F:)');
  if (statement.lines.length > STATEMENT_MAX_LINES) errors.push(`The statement has more than ${STATEMENT_MAX_LINES} lines (default D-139)`);
  return errors.length ? { ok: false, errors } : { ok: true, statement };
}

// ---------- CSV (default D-139) ----------

/** How the columns of a bank's CSV export map to statement fields; columns count from 1. */
export interface CsvStatementMapping {
  delimiter: ',' | ';';
  hasHeader: boolean;
  dateFormat: 'YYYY-MM-DD' | 'DD/MM/YYYY';
  dateColumn: number;
  valueDateColumn?: number | null;
  /** Either one signed amount column, or separate debit (money out) and credit (money in) columns. */
  amountColumn?: number | null;
  debitColumn?: number | null;
  creditColumn?: number | null;
  referenceColumn?: number | null;
  counterpartyColumn?: number | null;
  descriptionColumn?: number | null;
}

export function csvMappingErrors(m: CsvStatementMapping): string[] {
  const errors: string[] = [];
  const cols = [m.dateColumn, m.valueDateColumn, m.amountColumn, m.debitColumn, m.creditColumn, m.referenceColumn, m.counterpartyColumn, m.descriptionColumn].filter((c): c is number => c !== null && c !== undefined);
  if (cols.some(c => !Number.isInteger(c) || c < 1 || c > 50)) errors.push('Columns are numbered from 1 to 50');
  const single = m.amountColumn !== null && m.amountColumn !== undefined;
  const split = (m.debitColumn ?? null) !== null && (m.creditColumn ?? null) !== null;
  if (single === split) errors.push('Map either one signed amount column, or both a debit and a credit column');
  if (new Set(cols).size !== cols.length) errors.push('A column is mapped twice');
  return errors;
}

/** Splits CSV text into rows of fields: quoted fields may hold the delimiter, quotes ("") and line breaks. */
function csvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(r => r.some(f => f.trim() !== ''));
}

function csvDate(raw: string, format: CsvStatementMapping['dateFormat']): string | null {
  const s = raw.trim();
  if (format === 'YYYY-MM-DD') return isIsoDate(s) ? s : null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : '';
  return isIsoDate(iso) ? iso : null;
}

/** Parses the lines of a CSV statement with the account's mapping (D-139). Balances and dates of the statement come with the import. */
export function parseCsvStatement(text: string, mapping: CsvStatementMapping, scale: number): ParseResult {
  const limit = [...textLimits(text), ...csvMappingErrors(mapping)];
  if (limit.length) return { ok: false, errors: limit };
  const rows = csvRows(text, mapping.delimiter).slice(mapping.hasHeader ? 1 : 0);
  if (rows.length > STATEMENT_MAX_LINES) return { ok: false, errors: [`The statement has more than ${STATEMENT_MAX_LINES} lines (default D-139)`] };
  const errors: string[] = [];
  const lines: ParsedStatementLine[] = [];
  const cell = (r: string[], c: number | null | undefined) => (c ? (r[c - 1] ?? '').trim() : '');
  rows.forEach((r, i) => {
    const at = `Row ${i + 1 + (mapping.hasHeader ? 1 : 0)}`;
    const bookingDate = csvDate(cell(r, mapping.dateColumn), mapping.dateFormat);
    const valueDate = mapping.valueDateColumn ? csvDate(cell(r, mapping.valueDateColumn), mapping.dateFormat) : bookingDate;
    let amount: string | null;
    if (mapping.amountColumn) amount = amountOf(cell(r, mapping.amountColumn), scale);
    else {
      const debit = cell(r, mapping.debitColumn) || '0';
      const credit = cell(r, mapping.creditColumn) || '0';
      const d = amountOf(debit, scale);
      const c = amountOf(credit, scale);
      amount = d === null || c === null || compareDecimal(d, '0', scale) < 0 || compareDecimal(c, '0', scale) < 0 ? null : subtractDecimal(c, d, scale);
    }
    if (!bookingDate) errors.push(`${at}: the date is not ${mapping.dateFormat}`);
    if (!valueDate) errors.push(`${at}: the value date is not ${mapping.dateFormat}`);
    if (amount === null) errors.push(`${at}: the amount is not a decimal with "." and at most ${scale} places`);
    else if (compareDecimal(amount, '0', scale) === 0) errors.push(`${at}: the amount is zero`);
    if (bookingDate && valueDate && amount !== null) lines.push({ bookingDate, valueDate, amount, reference: cell(r, mapping.referenceColumn), counterparty: cell(r, mapping.counterpartyColumn), description: cell(r, mapping.descriptionColumn) });
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) };
  return { ok: true, statement: { lines } };
}

// ---------- statement checks (default D-140) ----------

export interface StatementHeader {
  currency: string;
  fromDate: string;
  statementDate: string;
  openingBalance: string;
  closingBalance: string;
}

/**
 * Why a statement is refused (D-140): another currency than the account's; dates out of order; lines outside the statement's dates
 * or not after the previous statement; lines that do not sum to closing − opening; an opening balance other than the previous
 * statement's closing balance or, for the first statement, other than the book balance before its first day.
 */
export function statementErrors(
  s: StatementHeader,
  lines: readonly ParsedStatementLine[],
  context: { accountCurrency: string; previous: { statementDate: string; closingBalance: string } | null; bookBalanceBefore: string },
  scale: number
): string[] {
  const errors: string[] = [];
  if (s.currency.trim() !== context.accountCurrency.trim()) errors.push(`The statement is in ${s.currency}; the account is kept in ${context.accountCurrency.trim()}`);
  if (!isIsoDate(s.fromDate) || !isIsoDate(s.statementDate)) errors.push('The statement dates are not valid dates');
  else if (s.fromDate > s.statementDate) errors.push('The statement starts after its closing date');
  if (lines.length > STATEMENT_MAX_LINES) errors.push(`The statement has more than ${STATEMENT_MAX_LINES} lines (default D-139)`);
  const outside = lines.filter(l => l.bookingDate < s.fromDate || l.bookingDate > s.statementDate).length;
  if (outside) errors.push(`${outside} line(s) are dated outside ${s.fromDate} to ${s.statementDate}`);
  const total = sumDecimal(lines.map(l => l.amount), scale);
  const movement = subtractDecimal(s.closingBalance, s.openingBalance, scale);
  if (compareDecimal(total, movement, scale) !== 0) errors.push(`The lines sum to ${total} but closing − opening is ${movement} (default D-140)`);
  if (context.previous) {
    if (s.statementDate <= context.previous.statementDate) errors.push(`The statement date must be after the last statement (${context.previous.statementDate})`);
    if (lines.some(l => l.bookingDate <= context.previous!.statementDate)) errors.push(`Lines must be dated after the last statement (${context.previous.statementDate})`);
    if (compareDecimal(s.openingBalance, context.previous.closingBalance, scale) !== 0) errors.push(`The opening balance ${normalizeDecimal(s.openingBalance, scale)} differs from the previous closing balance ${normalizeDecimal(context.previous.closingBalance, scale)} (default D-140)`);
  } else if (compareDecimal(s.openingBalance, context.bookBalanceBefore, scale) !== 0) {
    errors.push(`The first statement must open at the book balance before ${s.fromDate} (${normalizeDecimal(context.bookBalanceBefore, scale)}), not ${normalizeDecimal(s.openingBalance, scale)} (default D-140)`);
  }
  return errors;
}

/** The text a statement's duplicate check hashes: its dates, balances and lines in order (D-140). */
export function statementFingerprint(s: StatementHeader, lines: readonly ParsedStatementLine[], scale: number): string {
  return [s.currency, s.fromDate, s.statementDate, normalizeDecimal(s.openingBalance, scale), normalizeDecimal(s.closingBalance, scale), ...lines.map(l => [l.bookingDate, l.valueDate, normalizeDecimal(l.amount, scale), l.reference, l.counterparty, l.description].join('|'))].join('\n');
}

// ---------- matching (defaults D-142, D-143) ----------

/** An unmatched statement line. */
export interface BankSideLine {
  id: string;
  valueDate: string;
  amount: string;
  reference: string;
  description: string;
}

/** An unmatched posted journal line of the bank GL account: debit positive, credit negative (D-144). */
export interface BookSideLine {
  id: string;
  date: string;
  amount: string;
  /** The journal's number and reference, e.g. the PAY or RCPT number. */
  documentNumbers: string[];
}

export interface AutoMatch {
  rule: 'R1' | 'R2';
  statementLineId: string;
  journalLineId: string;
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * Automatic matching (D-142), run on request: R1 pairs a statement line with a book line of the same amount whose PAY or RCPT number
 * appears in the line's reference or description; R2 pairs the remaining lines of the same amount whose dates are within ±3 days.
 * A pair is made only when each side has exactly one candidate; anything else is left to a person.
 */
export function autoMatch(bank: readonly BankSideLine[], book: readonly BookSideLine[], scale: number): AutoMatch[] {
  const result: AutoMatch[] = [];
  const usedBank = new Set<string>();
  const usedBook = new Set<string>();
  const run = (rule: 'R1' | 'R2', fits: (s: BankSideLine, j: BookSideLine) => boolean) => {
    const pairs: AutoMatch[] = [];
    const openBank = bank.filter(s => !usedBank.has(s.id));
    const openBook = book.filter(j => !usedBook.has(j.id));
    for (const s of openBank) {
      const candidates = openBook.filter(j => compareDecimal(s.amount, j.amount, scale) === 0 && fits(s, j));
      if (candidates.length !== 1) continue;
      const j = candidates[0]!;
      const rivals = openBank.filter(o => compareDecimal(o.amount, j.amount, scale) === 0 && fits(o, j));
      if (rivals.length !== 1) continue;
      pairs.push({ rule, statementLineId: s.id, journalLineId: j.id });
    }
    for (const p of pairs) {
      usedBank.add(p.statementLineId);
      usedBook.add(p.journalLineId);
      result.push(p);
    }
  };
  run('R1', (s, j) => {
    const text = squash(`${s.reference} ${s.description}`);
    return j.documentNumbers.some(n => squash(n).length >= 4 && text.includes(squash(n)));
  });
  run('R2', (s, j) => dayDiff(s.valueDate, j.date) <= MATCH_DATE_WINDOW_DAYS);
  return result;
}

/**
 * A manual match (D-143): at least one statement line and one book line, or book lines only (a journal and its reversal); the
 * statement lines must sum exactly to the book lines. No tolerance, no partial matches.
 */
export function manualMatchErrors(statementAmounts: readonly string[], bookAmounts: readonly string[], scale: number): string[] {
  if (!bookAmounts.length) return ['Choose at least one book line'];
  if (!statementAmounts.length && bookAmounts.length < 2) return ['Choose a statement line, or book lines that cancel each other out'];
  const bank = sumDecimal(statementAmounts, scale);
  const books = sumDecimal(bookAmounts, scale);
  if (compareDecimal(bank, books, scale) !== 0) return [`The statement lines (${bank}) and the book lines (${books}) must sum to the same amount (default D-143)`];
  return [];
}

// ---------- reconciliation (defaults D-145, D-146) ----------

export interface ReconciliationFigures {
  bookBalance: string;
  bankBalance: string;
  /** Statement lines up to the statement date not yet matched: in the bank, not in the books (charges until T-19d). */
  bankOnly: string;
  /** Book lines up to the statement date not yet matched: payments and receipts not yet on a statement. */
  bookOnly: string;
  /** bank − (book + bankOnly − bookOnly); must be zero to submit and sign. */
  difference: string;
}

export function reconciliationFigures(input: { bookBalance: string; bankBalance: string; bankOnly: readonly string[]; bookOnly: readonly string[] }, scale: number): ReconciliationFigures {
  const bankOnly = sumDecimal(input.bankOnly, scale);
  const bookOnly = sumDecimal(input.bookOnly, scale);
  const adjusted = subtractDecimal(sumDecimal([input.bookBalance, bankOnly], scale), bookOnly, scale);
  return { bookBalance: normalizeDecimal(input.bookBalance, scale), bankBalance: normalizeDecimal(input.bankBalance, scale), bankOnly, bookOnly, difference: subtractDecimal(input.bankBalance, adjusted, scale) };
}
