import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ERP_MODULES } from '../navigation/erpHierarchy';
import { SystemManagementModuleRunner } from '../modules/system-management/SystemManagementModuleRunner';
import { BusinessIntelligenceModuleRunner } from '../modules/business-intelligence/BusinessIntelligenceModuleRunner';
import { AdministrationModuleRunner } from '../modules/administration/AdministrationModuleRunner';
import { BankingTreasuryModuleRunner } from '../modules/banking-treasury/BankingTreasuryModuleRunner';
import { ProcurementModuleRunner } from '../modules/procurement/ProcurementModuleRunner';
import { SalesCrmModuleRunner } from '../modules/sales-crm/SalesCrmModuleRunner';
import { InventoryModuleRunner } from '../modules/inventory/InventoryModuleRunner';
import { ManufacturingModuleRunner } from '../modules/manufacturing/ManufacturingModuleRunner';
import { HrModuleRunner } from '../modules/hr/HrModuleRunner';
import { ProjectManagementModuleRunner } from '../modules/projects/ProjectManagementModuleRunner';
import { BudgetingModuleRunner } from '../modules/budgeting/BudgetingModuleRunner';
import { ScmModuleRunner } from '../modules/scm/ScmModuleRunner';
import { AssetModuleRunner } from '../modules/assets/AssetModuleRunner';
import { QualityModuleRunner } from '../modules/quality/QualityModuleRunner';
import { ConstructionModuleRunner } from '../modules/construction/ConstructionModuleRunner';
import { FinanceModuleRunner } from '../modules/finance/FinanceModuleRunner';
import { ComplianceModuleRunner } from '../modules/compliance/ComplianceModuleRunner';

const RUNNERS: Record<string, React.ComponentType<any>> = {
  'system-management': SystemManagementModuleRunner,
  'business-intelligence': BusinessIntelligenceModuleRunner,
  administration: AdministrationModuleRunner,
  'banking-treasury': BankingTreasuryModuleRunner,
  procurement: ProcurementModuleRunner,
  'sales-crm': SalesCrmModuleRunner,
  inventory: InventoryModuleRunner,
  manufacturing: ManufacturingModuleRunner,
  hr: HrModuleRunner,
  projects: ProjectManagementModuleRunner,
  budgeting: BudgetingModuleRunner,
  scm: ScmModuleRunner,
  assets: AssetModuleRunner,
  quality: QualityModuleRunner,
  construction: ConstructionModuleRunner,
  'financial-accounting': FinanceModuleRunner,
  'compliance-risk-audit': ComplianceModuleRunner,
};


// Plan T-15 (audit and ratchet): does a process (L3) or transaction (L4) URL render a screen of its own, or the same
// screen as its parent? Today most levels fall back to the parent screen. This test measures it per module and fails if
// any module gets worse; when a module improves, lower its numbers in urlScreenBaseline.json (the test says so).
const norm = (t: string) => t.replace(/\s+/g, ' ').trim();

interface Counts {
  processes: number;
  processesSameAsArea: number;
  transactions: number;
  transactionsSameAsProcess: number;
}

function measure(id: string, Runner: React.ComponentType<any>): Counts {
  const module = ERP_MODULES.find(m => m.id === id)!;
  const c: Counts = { processes: 0, processesSameAsArea: 0, transactions: 0, transactionsSameAsProcess: 0 };
  for (const fa of module.functionalAreas) {
    const base = { module, onNavigate: vi.fn(), isFavorite: false, onToggleFavorite: vi.fn(), activeRole: 'Administrator' };
    const text = (extra: object) => {
      const r = render(<Runner {...base} {...extra} />);
      const t = norm(r.container.textContent || '');
      r.unmount();
      cleanup();
      return t;
    };
    const areaText = text({ functionalArea: fa });
    for (const pr of fa.processes) {
      const processText = text({ functionalArea: fa, process: pr });
      c.processes++;
      if (processText === areaText) c.processesSameAsArea++;
      for (const tx of pr.transactions) {
        c.transactions++;
        if (text({ functionalArea: fa, process: pr, transaction: tx }) === processText) c.transactionsSameAsProcess++;
      }
    }
  }
  return c;
}

describe('process and transaction URLs render their own screen (T-15 ratchet)', () => {
  it('never gets worse than the recorded baseline, per module', () => {
    const baseline = JSON.parse(readFileSync(resolve(process.cwd(), 'src/test/urlScreenBaseline.json'), 'utf8')) as Record<string, Counts>;
    const improved: string[] = [];
    for (const [id, Runner] of Object.entries(RUNNERS)) {
      const now = measure(id, Runner);
      const was = baseline[id];
      expect(was, `${id} has no baseline entry`).toBeDefined();
      expect(now.processes, `${id}: number of processes changed, update the baseline`).toBe(was!.processes);
      expect(now.transactions, `${id}: number of transactions changed, update the baseline`).toBe(was!.transactions);
      expect(now.processesSameAsArea, `${id}: more process URLs fall back to the area screen`).toBeLessThanOrEqual(was!.processesSameAsArea);
      expect(now.transactionsSameAsProcess, `${id}: more transaction URLs fall back to the process screen`).toBeLessThanOrEqual(was!.transactionsSameAsProcess);
      if (now.processesSameAsArea < was!.processesSameAsArea || now.transactionsSameAsProcess < was!.transactionsSameAsProcess) improved.push(`${id}: ${JSON.stringify(now)}`);
    }
    expect(improved, 'improved: lower these modules in src/test/urlScreenBaseline.json').toEqual([]);
  }, 120000);
});
