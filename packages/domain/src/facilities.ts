import { addDecimal, compareDecimal, fromScaled, subtractDecimal, sumDecimal, toScaled } from './decimal.ts';

// Bank facilities, guarantees and letters of credit (plan T-19g, ADR 0008 section 29, defaults D-188 to D-197). Records only: nothing
// here posts to the ledger (D-188). Pure functions: the API service and the database guards apply the same rules.

export const FACILITY_TYPES = ['OVERDRAFT', 'GUARANTEE_LINE', 'LC_LINE', 'SHORT_TERM_LOAN', 'REVOLVING'] as const;
export type FacilityType = (typeof FACILITY_TYPES)[number];

export const INSTRUMENT_KINDS = ['GUARANTEE', 'LC'] as const;
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

export const GUARANTEE_TYPES = ['BID', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'RETENTION', 'FINANCIAL', 'OTHER'] as const;

export const INSTRUMENT_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'RELEASED', 'EXPIRED', 'CLAIMED', 'CLOSED', 'CANCELLED'] as const;
export type InstrumentStatus = (typeof INSTRUMENT_STATUSES)[number];

/** Approval request types; decided only through the instrument routes, never through /v1/approvals (D-191, D-193). */
export const INSTRUMENT_APPROVAL_TYPES: Record<InstrumentKind, string> = { GUARANTEE: 'bank_guarantee', LC: 'letter_of_credit' };

/** The facility type an instrument draws on (D-191, D-193). */
export const INSTRUMENT_FACILITY: Record<InstrumentKind, FacilityType> = { GUARANTEE: 'GUARANTEE_LINE', LC: 'LC_LINE' };

/** Live instruments use the facility's limit (D-190): approved, or issued and not yet ended. */
export const LIVE_INSTRUMENT_STATUSES: readonly InstrumentStatus[] = ['APPROVED', 'ISSUED'];

/** Allowed status moves (D-191 to D-194). A rejection returns a submitted instrument to DRAFT. */
const MOVES: Record<InstrumentKind, Partial<Record<InstrumentStatus, readonly InstrumentStatus[]>>> = {
  GUARANTEE: {
    DRAFT: ['SUBMITTED', 'CANCELLED'],
    SUBMITTED: ['DRAFT', 'APPROVED', 'CANCELLED'],
    APPROVED: ['ISSUED', 'CANCELLED'],
    ISSUED: ['RELEASED', 'EXPIRED', 'CLAIMED']
  },
  LC: {
    DRAFT: ['SUBMITTED', 'CANCELLED'],
    SUBMITTED: ['DRAFT', 'APPROVED', 'CANCELLED'],
    APPROVED: ['ISSUED', 'CANCELLED'],
    ISSUED: ['CLOSED', 'EXPIRED', 'CANCELLED']
  }
};

export const canMoveInstrument = (kind: InstrumentKind, from: InstrumentStatus, to: InstrumentStatus) => (MOVES[kind][from] ?? []).includes(to);

/** The most an LC may be drawn: its amount plus the tolerance (D-193, D-194). Rounded down to the currency's scale. */
export function lcCeiling(amount: string, tolerancePercent: string, scale: number): string {
  const units = toScaled(amount, scale);
  const basisPoints = toScaled(tolerancePercent || '0', 2);
  return fromScaled(units + (units * basisPoints) / 10000n, scale);
}

export interface InstrumentExposure {
  kind: InstrumentKind;
  status: InstrumentStatus;
  amount: string;
  tolerancePercent: string;
  /** For an LC, the drawings already settled. */
  settledDrawings: string;
}

/** What a live instrument uses of its facility (D-190): a guarantee its amount, an LC its ceiling less settled drawings. */
export function instrumentUtilisation(i: InstrumentExposure, scale: number): string {
  if (!LIVE_INSTRUMENT_STATUSES.includes(i.status)) return fromScaled(0n, scale);
  if (i.kind === 'GUARANTEE') return fromScaled(toScaled(i.amount, scale), scale);
  const left = subtractDecimal(lcCeiling(i.amount, i.tolerancePercent, scale), i.settledDrawings, scale);
  return compareDecimal(left, '0', scale) > 0 ? left : fromScaled(0n, scale);
}

export interface FacilityExposureInput {
  type: FacilityType;
  limit: string;
  instruments: readonly InstrumentExposure[];
  /** Overdraft: the posted balance (debit − credit) of the linked bank account's GL account. */
  overdraftGlBalance?: string | null;
  /** Loans and revolving lines: the latest amount advised by the bank. */
  advisedUtilisation?: string | null;
}

/** Utilisation and headroom of a facility, computed on request (D-190). An overdraft uses the credit balance of its account. */
export function facilityExposure(f: FacilityExposureInput, scale: number) {
  let utilised = '0';
  if (f.type === 'GUARANTEE_LINE' || f.type === 'LC_LINE') utilised = sumDecimal(f.instruments.map(i => instrumentUtilisation(i, scale)), scale);
  else if (f.type === 'OVERDRAFT') {
    const bal = f.overdraftGlBalance ?? '0';
    utilised = compareDecimal(bal, '0', scale) < 0 ? subtractDecimal('0', bal, scale) : '0';
  } else utilised = f.advisedUtilisation ?? '0';
  utilised = addDecimal(utilised, '0', scale);
  return { utilised, headroom: subtractDecimal(f.limit, utilised, scale), live: f.instruments.filter(i => LIVE_INSTRUMENT_STATUSES.includes(i.status)).length };
}

export interface FacilityInput {
  type: string;
  limit: string;
  startDate: string;
  expiryDate: string;
  marginPercent?: string | null;
  ratePercent?: string | null;
  /** The linked bank account, if any: it must be an active bank account of the facility's bank (overdrafts only). */
  bankAccount?: { bankId: string | null; kind: string; status: string } | null;
  bankId: string;
}

/** Why a facility cannot be set up or changed (D-189), or an empty list. */
export function facilityErrors(f: FacilityInput, scale: number): string[] {
  const errors: string[] = [];
  if (!(FACILITY_TYPES as readonly string[]).includes(f.type)) errors.push(`Unknown facility type ${f.type}`);
  if (compareDecimal(f.limit, '0', scale) <= 0) errors.push('The sanctioned limit must be positive');
  if (f.expiryDate <= f.startDate) errors.push('The expiry date must be after the start date');
  for (const [label, v] of [['margin', f.marginPercent], ['rate', f.ratePercent]] as const) {
    if (v != null && v !== '' && (compareDecimal(v, '0', 4) < 0 || compareDecimal(v, '100', 4) > 0)) errors.push(`The ${label} is a percentage between 0 and 100`);
  }
  if (f.bankAccount) {
    if (f.type !== 'OVERDRAFT') errors.push('Only an overdraft is linked to a bank account (default D-189)');
    else if (f.bankAccount.kind !== 'BANK' || f.bankAccount.bankId !== f.bankId) errors.push("An overdraft is linked to a bank account of the facility's bank");
    else if (f.bankAccount.status !== 'ACTIVE') errors.push('The linked bank account is not active');
  }
  return errors;
}

export interface InstrumentInput {
  kind: InstrumentKind;
  amount: string;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate?: string | null;
  latestShipmentDate?: string | null;
  tolerancePercent?: string | null;
  beneficiary: string;
  guaranteeType?: string | null;
  supplierId?: string | null;
  facility: { type: string; status: string; currency: string };
  currency: string;
}

/** Why a guarantee or LC cannot be entered (D-191, D-193), or an empty list. */
export function instrumentErrors(i: InstrumentInput, scale: number): string[] {
  const errors: string[] = [];
  if (i.facility.status !== 'ACTIVE') errors.push('The facility is closed');
  if (i.facility.type !== INSTRUMENT_FACILITY[i.kind]) errors.push(`A ${i.kind === 'LC' ? 'letter of credit' : 'guarantee'} is drawn on a ${INSTRUMENT_FACILITY[i.kind].toLowerCase().replace('_', ' ')} facility`);
  if (i.currency !== i.facility.currency) errors.push(`The facility is in ${i.facility.currency}`);
  if (compareDecimal(i.amount, '0', scale) <= 0) errors.push('The amount must be positive');
  if (i.expiryDate <= i.issueDate) errors.push('The expiry date must be after the issue date');
  if (!i.beneficiary.trim()) errors.push('Give the beneficiary');
  if (i.kind === 'GUARANTEE') {
    if (!i.guaranteeType || !(GUARANTEE_TYPES as readonly string[]).includes(i.guaranteeType)) errors.push('Choose the guarantee type');
    if (i.claimExpiryDate && i.claimExpiryDate < i.expiryDate) errors.push('The claim expiry is on or after the expiry date');
    if (i.latestShipmentDate || (i.tolerancePercent && compareDecimal(i.tolerancePercent, '0', 2) !== 0)) errors.push('Shipment date and tolerance belong to letters of credit');
  } else {
    if (!i.supplierId) errors.push('A letter of credit is opened for a supplier');
    if (i.claimExpiryDate) errors.push('A claim expiry belongs to guarantees');
    if (i.latestShipmentDate && i.latestShipmentDate > i.expiryDate) errors.push('The latest shipment date is on or before the expiry date');
    const tol = i.tolerancePercent || '0';
    if (compareDecimal(tol, '0', 2) < 0 || compareDecimal(tol, '10', 2) > 0) errors.push('The tolerance is between 0 and 10 percent');
  }
  return errors;
}

/**
 * Why an approval (or an amendment's approval) would breach the facility (D-195): the facility is active and not expired on the
 * approval date, and its headroom without this instrument covers the instrument's new utilisation.
 */
export function headroomErrors(input: { facilityLimit: string; facilityExpiry: string; facilityStatus: string; otherUtilisation: string; newUtilisation: string; today: string }, scale: number): string[] {
  const errors: string[] = [];
  if (input.facilityStatus !== 'ACTIVE') errors.push('The facility is closed');
  if (input.facilityExpiry < input.today) errors.push(`The facility expired on ${input.facilityExpiry}`);
  const headroom = subtractDecimal(input.facilityLimit, input.otherUtilisation, scale);
  if (compareDecimal(input.newUtilisation, headroom, scale) > 0) errors.push(`The facility has ${headroom} of headroom; this needs ${input.newUtilisation} (default D-195)`);
  return errors;
}

/** Why a drawing cannot be accepted on an LC (D-194): an issued LC, a positive amount, within its ceiling, not in the future. */
export function drawingErrors(input: { status: InstrumentStatus; amount: string; ceiling: string; drawnSoFar: string; drawingDate: string; today: string }, scale: number): string[] {
  const errors: string[] = [];
  if (input.status !== 'ISSUED') errors.push(`The letter of credit is ${input.status.toLowerCase()}; drawings are accepted only on an opened LC`);
  if (compareDecimal(input.amount, '0', scale) <= 0) errors.push('The amount must be positive');
  if (input.drawingDate > input.today) errors.push('A drawing is not dated in the future');
  const left = subtractDecimal(input.ceiling, input.drawnSoFar, scale);
  if (compareDecimal(input.amount, left, scale) > 0) errors.push(`Only ${left} is left to draw on this LC, tolerance included (default D-194)`);
  return errors;
}

/** The date after which an instrument may be marked expired: a guarantee's claim expiry if set, else its expiry. */
export const effectiveExpiry = (i: { kind: InstrumentKind; expiryDate: string; claimExpiryDate?: string | null }) => (i.kind === 'GUARANTEE' && i.claimExpiryDate ? i.claimExpiryDate : i.expiryDate);

/** Instruments and facilities expiring within `days` of today, or already past (D-197), soonest first. */
export function expiringWithin<T extends { expiryDate: string }>(items: readonly T[], today: string, days: number): (T & { overdue: boolean; daysLeft: number })[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  return items
    .map(i => ({ ...i, daysLeft: Math.round((Date.parse(`${i.expiryDate}T00:00:00Z`) - t) / 86_400_000) }))
    .filter(i => i.daysLeft <= days)
    .map(i => ({ ...i, overdue: i.daysLeft < 0 }))
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
}
