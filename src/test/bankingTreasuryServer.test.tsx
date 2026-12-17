// T-19j: module 04 in http mode shows the server panels, not the browser demo.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BankingTreasuryModuleRunner } from '@/src/modules/banking-treasury/BankingTreasuryModuleRunner';
import { ERP_MODULES } from '@/src/navigation/erpHierarchy';

const loadTreasury = vi.fn();
vi.mock('@/src/modules/procurement/services/procurementRepository', async importOriginal => {
  const actual = await importOriginal<typeof import('@/src/modules/procurement/services/procurementRepository')>();
  return { ...actual, getProcurementRepository: () => ({ ...actual.getProcurementRepository(), p2p: { loadTreasury } }) };
});

const mod = ERP_MODULES.find(m => m.id === 'banking-treasury')!;
const renderRunner = (areaId?: string) =>
  render(
    <BankingTreasuryModuleRunner
      module={mod}
      functionalArea={areaId ? mod.functionalAreas.find(a => a.id === areaId || a.id.startsWith(areaId)) : undefined}
      onNavigate={() => undefined}
      isFavorite={false}
      onToggleFavorite={() => undefined}
      activeRole={'CFO' as never}
      companyId="c-1"
    />
  );

describe('Banking & Treasury on the API (T-19j)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    loadTreasury.mockResolvedValue({
      payments: [],
      bankAccounts: [
        { id: 'b-1', code: 'BANK-01', name: 'Main current account', kind: 'BANK', bankName: 'Demo Bank', accountNumberMasked: '****4321', ibanMasked: '', currency: 'OMR', glAccountCode: '1011', glAccountName: 'Bank', status: 'ACTIVE', signatories: [{ id: 's-1', userId: 'u-1', userName: 'Laila', signingLimit: '5000.000', validFrom: '2026-01-01', validTo: null, isActive: true }] }
      ]
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('lists the server accounts on 04.01 and drops the demo persona bar', async () => {
    renderRunner('bank-management');
    expect(await screen.findByText('Main current account')).toBeTruthy();
    expect(screen.getByText('****4321')).toBeTruthy();
    expect(screen.getByText(/Laila \(≤ 5000\.000\)/)).toBeTruthy();
    expect(screen.queryByText(/Rule SOD-BNK-01 Active/)).toBeNull();
  });

  it('offers the seven areas instead of the demo dashboard', () => {
    renderRunner();
    expect(screen.getByText(/runs on the server/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /04\.05 Bank Reconciliation/ })).toBeTruthy();
  });
});
