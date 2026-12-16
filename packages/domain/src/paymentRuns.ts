import { compareDecimal, normalizeDecimal, sumDecimal } from './decimal.ts';

// Payment runs, cheques, supplier bank details and payment files (plan T-19c, docs/adr/0008-t19-banking-treasury-plan.md section
// 21, defaults D-148 to D-157). Pure functions: the API service and the database guards apply the same rules. Nothing here sends
// anything to a bank: a payment file is built for download only (D-154).

export const PAYMENT_METHODS = ['TRANSFER', 'CHEQUE', 'CASH'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_FILE_FORMATS = ['PAIN001', 'CSV'] as const;
export type PaymentFileFormat = (typeof PAYMENT_FILE_FORMATS)[number];

// ---------- building a run (D-148, D-155) ----------

export type RunExclusion = 'NOT_PICKED' | 'NOTHING_DUE' | 'FOREIGN_CURRENCY' | 'OPEN_PAYMENT' | 'NO_VERIFIED_BANK_ACCOUNT' | 'HELD_ITEMS_ONLY';

export const RUN_EXCLUSION_TEXT: Record<RunExclusion, string> = {
  NOT_PICKED: 'Not picked for this run',
  NOTHING_DUE: 'Credits are at least what is due; nothing to pay',
  FOREIGN_CURRENCY: 'Kept in a foreign currency; payments are in the base currency only for now (default D-157)',
  OPEN_PAYMENT: 'Already has a payment that is not yet released or cancelled (default D-155)',
  NO_VERIFIED_BANK_ACCOUNT: 'Has no single verified bank account to pay by transfer (default D-153)',
  HELD_ITEMS_ONLY: 'Only held items are due (default D-88)'
};

export interface RunCandidate {
  supplierId: string;
  supplierName: string;
  currency: string;
  /** What the proposal would pay: positive when proposed. */
  amount: string;
  proposed: boolean;
  /** The proposal's items: id and what is still open on each. */
  items: readonly { id: string; amount: string }[];
  hasOpenPayment: boolean;
  /** The verified active bank accounts of the supplier in the base currency (TRANSFER runs need exactly one). */
  verifiedBankAccountIds: readonly string[];
}

export interface RunPlanEntry {
  supplierId: string;
  supplierName: string;
  amount: string;
  lines: { openItemId: string; amount: string }[];
  supplierBankAccountId: string | null;
}

/**
 * Which suppliers of the payment proposal a run pays (D-148, D-155): those picked (all proposed ones when nothing is picked), in the
 * base currency, with nothing in an open payment, and for a TRANSFER run with exactly one verified bank account. Every other
 * supplier is listed with the reason it is left out.
 */
export function planPaymentRun(
  candidates: readonly RunCandidate[],
  options: { baseCurrency: string; method: PaymentMethod; picked?: readonly string[] | undefined },
  scale: number
): { included: RunPlanEntry[]; excluded: { supplierId: string; supplierName: string; reason: RunExclusion; message: string }[]; total: string } {
  const included: RunPlanEntry[] = [];
  const excluded: { supplierId: string; supplierName: string; reason: RunExclusion; message: string }[] = [];
  const pickAll = !options.picked?.length;
  const leave = (c: RunCandidate, reason: RunExclusion) => excluded.push({ supplierId: c.supplierId, supplierName: c.supplierName, reason, message: RUN_EXCLUSION_TEXT[reason] });
  for (const c of candidates) {
    if (!pickAll && !options.picked!.includes(c.supplierId)) leave(c, 'NOT_PICKED');
    else if (c.currency.trim() !== options.baseCurrency) leave(c, 'FOREIGN_CURRENCY');
    else if (!c.proposed || compareDecimal(c.amount, '0', scale) <= 0) leave(c, 'NOTHING_DUE');
    else if (c.hasOpenPayment) leave(c, 'OPEN_PAYMENT');
    else if (options.method === 'TRANSFER' && c.verifiedBankAccountIds.length !== 1) leave(c, 'NO_VERIFIED_BANK_ACCOUNT');
    else {
      included.push({
        supplierId: c.supplierId,
        supplierName: c.supplierName,
        amount: normalizeDecimal(c.amount, scale),
        lines: c.items.filter(i => compareDecimal(i.amount, '0', scale) !== 0).map(i => ({ openItemId: i.id, amount: normalizeDecimal(i.amount, scale) })),
        supplierBankAccountId: options.method === 'TRANSFER' ? c.verifiedBankAccountIds[0]! : null
      });
    }
  }
  return { included, excluded, total: sumDecimal(included.map(i => i.amount), scale) };
}

// ---------- supplier bank details (D-153) ----------

export interface SupplierBankDetails {
  bankName: string;
  swiftCode: string;
  accountNumber: string;
  iban: string;
  currency: string;
  beneficiaryName: string;
}

const compact = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/** True for an IBAN whose ISO 13616 check digits are right (mod 97 = 1). */
export function ibanIsValid(value: string): boolean {
  const iban = compact(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

/** Why supplier bank details cannot be kept: a beneficiary, a bank, a SWIFT/BIC of 8 or 11 characters, and an account number or a valid IBAN. */
export function supplierBankDetailErrors(d: SupplierBankDetails): string[] {
  const errors: string[] = [];
  if (!d.beneficiaryName.trim()) errors.push('Give the beneficiary name as the bank holds it');
  if (!d.bankName.trim()) errors.push('Give the name of the supplier bank');
  if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compact(d.swiftCode))) errors.push('The SWIFT/BIC code has 8 or 11 letters and digits');
  const number = compact(d.accountNumber);
  const iban = compact(d.iban);
  if (!number && !iban) errors.push('Give an account number or an IBAN');
  if (number && !/^[A-Z0-9-]{4,34}$/.test(number)) errors.push('The account number has 4 to 34 letters, digits or hyphens');
  if (iban && !ibanIsValid(iban)) errors.push('The IBAN is not valid (its check digits do not match)');
  if (!/^[A-Z]{3}$/.test(d.currency.trim())) errors.push('Give the currency of the account');
  return errors;
}

/** The fields whose change makes verified details unverified again (D-153). */
export const SUPPLIER_BANK_DETAIL_FIELDS = ['bankName', 'swiftCode', 'accountNumber', 'iban', 'currency', 'beneficiaryName'] as const;

export const normalizeBankDetails = (d: SupplierBankDetails): SupplierBankDetails => ({
  bankName: d.bankName.trim(),
  swiftCode: compact(d.swiftCode),
  accountNumber: compact(d.accountNumber),
  iban: compact(d.iban),
  currency: d.currency.trim().toUpperCase(),
  beneficiaryName: d.beneficiaryName.trim()
});

// ---------- cheques (D-152) ----------

/** Why a cheque book range cannot be recorded: whole positive numbers, first not above last, at most 1,000 leaves. */
export function chequeBookErrors(first: number, last: number): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1) errors.push('Cheque numbers are whole numbers from 1');
  else if (last < first) errors.push('The last cheque number is not below the first');
  else if (last - first + 1 > 1000) errors.push('A cheque book has at most 1,000 leaves');
  return errors;
}

/** The cheque number as printed: at least six digits. */
export const formatChequeNumber = (n: number) => String(n).padStart(6, '0');

// ---------- payment files (D-154) ----------

export interface PaymentFileDebtor {
  companyName: string;
  accountNumber: string;
  iban: string;
  bankSwift: string;
  currency: string;
}

export interface PaymentFileLine {
  /** The PAY number: the end-to-end reference the bank returns on the statement. */
  number: string;
  amount: string;
  currency: string;
  beneficiaryName: string;
  accountNumber: string;
  iban: string;
  swiftCode: string;
  reference: string;
}

export interface PaymentFileInput {
  /** The run number; with the sequence it makes the message id. */
  runNumber: string;
  sequence: number;
  createdAt: string;
  executionDate: string;
  debtor: PaymentFileDebtor;
  lines: readonly PaymentFileLine[];
  scale: number;
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/** Text a bank accepts in ISO 20022 fields: the Latin character set, at most `max` characters. */
const text = (value: string, max: number) => value.replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function accountXml(indent: string, iban: string, number: string) {
  return iban
    ? `${indent}<Id><IBAN>${xml(compact(iban))}</IBAN></Id>`
    : `${indent}<Id><Othr><Id>${xml(compact(number))}</Id></Othr></Id>`;
}

/** Why a file cannot be built: at least one line, one currency, positive amounts, an account for every beneficiary. */
export function paymentFileErrors(input: PaymentFileInput): string[] {
  const errors: string[] = [];
  if (!input.lines.length) errors.push('The run has no released payments to put in a file');
  for (const l of input.lines) {
    if (compareDecimal(l.amount, '0', input.scale) <= 0) errors.push(`Payment ${l.number} is not positive`);
    if (l.currency !== input.debtor.currency) errors.push(`Payment ${l.number} is not in ${input.debtor.currency}`);
    if (!l.iban && !l.accountNumber) errors.push(`Payment ${l.number} has no beneficiary account`);
  }
  return errors;
}

/** ISO 20022 customer credit transfer initiation, pain.001.001.03: one payment information block, one transaction per payment. */
export function pain001Xml(input: PaymentFileInput): string {
  const total = normalizeDecimal(sumDecimal(input.lines.map(l => l.amount), input.scale), input.scale);
  const msgId = text(`${input.runNumber}-${input.sequence}`, 35);
  const d = input.debtor;
  const tx = input.lines
    .map(l =>
      [
        '      <CdtTrfTxInf>',
        `        <PmtId><EndToEndId>${xml(text(l.number, 35))}</EndToEndId></PmtId>`,
        `        <Amt><InstdAmt Ccy="${xml(l.currency)}">${normalizeDecimal(l.amount, input.scale)}</InstdAmt></Amt>`,
        l.swiftCode ? `        <CdtrAgt><FinInstnId><BIC>${xml(compact(l.swiftCode))}</BIC></FinInstnId></CdtrAgt>` : '',
        `        <Cdtr><Nm>${xml(text(l.beneficiaryName, 70))}</Nm></Cdtr>`,
        '        <CdtrAcct>',
        accountXml('          ', l.iban, l.accountNumber),
        '        </CdtrAcct>',
        `        <RmtInf><Ustrd>${xml(text(l.reference || l.number, 140))}</Ustrd></RmtInf>`,
        '      </CdtTrfTxInf>'
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">',
    '  <CstmrCdtTrfInitn>',
    '    <GrpHdr>',
    `      <MsgId>${xml(msgId)}</MsgId>`,
    `      <CreDtTm>${xml(input.createdAt)}</CreDtTm>`,
    `      <NbOfTxs>${input.lines.length}</NbOfTxs>`,
    `      <CtrlSum>${total}</CtrlSum>`,
    `      <InitgPty><Nm>${xml(text(d.companyName, 70))}</Nm></InitgPty>`,
    '    </GrpHdr>',
    '    <PmtInf>',
    `      <PmtInfId>${xml(msgId)}</PmtInfId>`,
    '      <PmtMtd>TRF</PmtMtd>',
    `      <NbOfTxs>${input.lines.length}</NbOfTxs>`,
    `      <CtrlSum>${total}</CtrlSum>`,
    `      <ReqdExctnDt>${xml(input.executionDate)}</ReqdExctnDt>`,
    `      <Dbtr><Nm>${xml(text(d.companyName, 70))}</Nm></Dbtr>`,
    '      <DbtrAcct>',
    accountXml('        ', d.iban, d.accountNumber),
    `        <Ccy>${xml(d.currency)}</Ccy>`,
    '      </DbtrAcct>',
    `      <DbtrAgt><FinInstnId><BIC>${xml(compact(d.bankSwift))}</BIC></FinInstnId></DbtrAgt>`,
    '      <ChrgBr>SLEV</ChrgBr>',
    tx,
    '    </PmtInf>',
    '  </CstmrCdtTrfInitn>',
    '</Document>',
    ''
  ].join('\n');
}

const csvField = (value: string) => {
  // A leading = + - @ would be read as a formula by a spreadsheet; such text is quoted with a leading apostrophe.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) || safe !== value ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** A plain CSV with a header row and one row per payment (D-154). */
export function paymentCsv(input: PaymentFileInput): string {
  const header = ['payment_number', 'execution_date', 'debit_account', 'currency', 'amount', 'beneficiary_name', 'beneficiary_account', 'beneficiary_iban', 'beneficiary_swift', 'reference'];
  const debit = input.debtor.iban ? compact(input.debtor.iban) : compact(input.debtor.accountNumber);
  const rows = input.lines.map(l =>
    [l.number, input.executionDate, debit, l.currency, normalizeDecimal(l.amount, input.scale), l.beneficiaryName, compact(l.accountNumber), compact(l.iban), compact(l.swiftCode), l.reference || l.number].map(csvField).join(',')
  );
  return [header.join(','), ...rows, ''].join('\r\n');
}

export function buildPaymentFile(format: PaymentFileFormat, input: PaymentFileInput): { content: string; mediaType: string; extension: string } {
  return format === 'PAIN001'
    ? { content: pain001Xml(input), mediaType: 'application/xml', extension: 'xml' }
    : { content: paymentCsv(input), mediaType: 'text/csv', extension: 'csv' };
}
