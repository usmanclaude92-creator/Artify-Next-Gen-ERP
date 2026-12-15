import { describe, expect, it } from 'vitest';
import {
  ROLE_PERMISSIONS,
  can,
  compareDecimal,
  decideApproval,
  findRoleConflicts,
  formatDocumentNumber,
  toScaled,
  type ApprovableDocument,
  type Principal
} from './index.ts';

describe('decimal', () => {
  it('parses exactly and compares without floating-point error', () => {
    expect(toScaled('1250.5')).toBe(1250500n);
    expect(toScaled('-0.001')).toBe(-1n);
    expect(compareDecimal('0.1', '0.100')).toBe(0);
    expect(compareDecimal('142500.000', '142499.999')).toBe(1);
    expect(compareDecimal('9007199254740993.000', '9007199254740992.000')).toBe(1);
  });
  it('rejects bad input and silent rounding', () => {
    expect(() => toScaled('12,5')).toThrow();
    expect(() => toScaled('1.2345')).toThrow(/decimal places/);
    expect(toScaled('250.000', 2)).toBe(25000n);
    expect(() => toScaled('250.001', 2)).toThrow(/decimal places/);
  });
});

describe('approval policy', () => {
  const approver: Principal = { userId: 'u-fin', companyId: 'c1', roles: ['finance_manager'], approvalLimit: '150000.000' };
  const doc: ApprovableDocument = { id: 'd1', companyId: 'c1', type: 'payment_run', amount: '142500.000', createdBy: 'u-acct' };

  it('allows an authorised approver within their limit', () => {
    expect(decideApproval(approver, doc)).toEqual({ allowed: true });
  });
  it('blocks approving your own document', () => {
    expect(decideApproval(approver, { ...doc, createdBy: 'u-fin' })).toMatchObject({ allowed: false, code: 'SELF_APPROVAL' });
  });
  it('blocks amounts above the limit, down to the last baisa', () => {
    expect(decideApproval(approver, { ...doc, amount: '150000.001' })).toMatchObject({ allowed: false, code: 'OVER_LIMIT' });
    expect(decideApproval(approver, { ...doc, amount: '150000.000' })).toEqual({ allowed: true });
  });
  it('blocks roles without approval rights and people with no limit set', () => {
    expect(decideApproval({ ...approver, roles: ['accountant'] }, doc)).toMatchObject({ code: 'NO_PERMISSION' });
    expect(decideApproval({ ...approver, approvalLimit: null }, doc)).toMatchObject({ code: 'NO_APPROVAL_AUTHORITY' });
  });
  it('blocks documents from another company', () => {
    expect(decideApproval(approver, { ...doc, companyId: 'c2' })).toMatchObject({ code: 'WRONG_COMPANY' });
  });
  it('combines permissions from several roles', () => {
    expect(can({ roles: ['viewer', 'accountant'] }, 'CREATE')).toBe(true);
    expect(can({ roles: ['viewer'] }, 'CREATE')).toBe(false);
    expect(ROLE_PERMISSIONS.auditor).not.toContain('POST');
  });
});

describe('segregation of duties', () => {
  it('reports conflicting role pairs', () => {
    const rules = [{ id: 'SOD-1', roles: ['payment_entry', 'payment_release'] as const, description: 'Enter and release payments' }];
    expect(findRoleConflicts(['payment_entry', 'viewer'], rules)).toEqual([]);
    expect(findRoleConflicts(['payment_entry', 'payment_release'], rules)).toHaveLength(1);
  });
});

describe('numbering', () => {
  it('formats document numbers', () => {
    expect(formatDocumentNumber('JV', 45, 4, 2026)).toBe('JV-2026-0045');
    expect(formatDocumentNumber('PO', 7n, 5)).toBe('PO-00007');
  });
});
