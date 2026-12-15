// Chart of accounts maintenance (plan T-16e). Defaults D-35 (owner decision Q-7):
// - codes are 3 to 10 digits, unique in the company; a sub-account takes its parent's class;
// - a posting account that already has posted lines cannot get sub-accounts (its history would sit on a header);
// - an account is deactivated only when its balance is zero, no draft uses it and it has no active sub-accounts;
// - an account kept in a foreign currency accepts only lines in that currency (revaluation base lines excepted).

export type AccountClassValue = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export const ACCOUNT_CODE = /^\d{3,10}$/;

export interface NewAccountCheck {
  code: string;
  accountClass: AccountClassValue;
  existingCodes: ReadonlySet<string>;
  parent?: { code: string; accountClass: AccountClassValue; isActive: boolean; hasPostedLines: boolean; hasChildren: boolean };
}

export function checkNewAccount(input: NewAccountCheck): string[] {
  const errors: string[] = [];
  if (!ACCOUNT_CODE.test(input.code)) errors.push(`Account code ${input.code || '(none)'} must be 3 to 10 digits`);
  else if (input.existingCodes.has(input.code)) errors.push(`Account code ${input.code} already exists`);
  const p = input.parent;
  if (p) {
    if (p.accountClass !== input.accountClass) errors.push(`A sub-account takes its parent's class: ${p.code} is ${p.accountClass}, not ${input.accountClass}`);
    if (!p.isActive) errors.push(`Parent account ${p.code} is inactive`);
    if (!p.hasChildren && p.hasPostedLines) errors.push(`Account ${p.code} already has postings; it cannot become a header with sub-accounts`);
  }
  return errors;
}

export interface DeactivationCheck {
  code: string;
  /** Balance of the account and its sub-accounts, in the base currency. */
  balanceIsZero: boolean;
  draftLines: number;
  activeChildren: number;
}

export function checkDeactivation(input: DeactivationCheck): string[] {
  const errors: string[] = [];
  if (!input.balanceIsZero) errors.push(`Account ${input.code} has a balance; clear it before deactivating the account`);
  if (input.draftLines > 0) errors.push(`Account ${input.code} is used on ${input.draftLines} unposted journal line(s)`);
  if (input.activeChildren > 0) errors.push(`Account ${input.code} has ${input.activeChildren} active sub-account(s); deactivate them first`);
  return errors;
}
