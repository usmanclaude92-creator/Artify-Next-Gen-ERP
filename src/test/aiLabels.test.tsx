import React from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ERP_MODULES } from '../navigation/erpHierarchy';
import { AICommandCenterView } from '../components/pages/AICommandCenterView';
import { QualityModuleRunner } from '../modules/quality/QualityModuleRunner';
import { BudgetingModuleRunner } from '../modules/budgeting/BudgetingModuleRunner';
import { AssetModuleRunner } from '../modules/assets/AssetModuleRunner';
import { ScmModuleRunner } from '../modules/scm/ScmModuleRunner';
import { ConstructionModuleRunner } from '../modules/construction/ConstructionModuleRunner';

// Plan T-05: the AI features are demonstrations. No AI model or service is connected, so nothing in the UI may
// claim otherwise, and every AI surface has to say it is simulated.

const root = process.cwd();
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}
const files = walk(resolve(root, 'src'))
  .filter(f => !f.includes(join('src', 'test') + '/'))
  .map(f => ({ path: relative(root, f), text: readFileSync(f, 'utf8') }));
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('no live AI is claimed or installed', () => {
  it('has no AI SDK or key in the package manifests', () => {
    const manifests = ['package.json', 'apps/api/package.json', 'packages/domain/package.json'].map(p => JSON.parse(read(p)));
    const names = manifests.flatMap(m => Object.keys({ ...m.dependencies, ...m.devDependencies }));
    const ai = names.filter(n => /^(@google\/genai|@google\/generative-ai|openai|@anthropic-ai\/.+|ai|langchain|@langchain\/.+|cohere-ai|replicate)$/.test(n));
    expect(ai).toEqual([]);
    expect(read('.env.example')).not.toMatch(/GEMINI|OPENAI|ANTHROPIC/i);
  });

  it('never imports an AI SDK or names a model provider in app code', () => {
    const offenders = files.filter(f => /@google\/genai|generative-ai|from ['"]openai|@anthropic-ai|gemini|chatgpt|gpt-\d|genai/i.test(f.text));
    expect(offenders.map(f => f.path)).toEqual([]);
  });

  it('no longer uses the claims that presented simulations as live', () => {
    const banned = [
      'Live Enterprise Agent',
      'Realtime Analytics',
      'AI Powered',
      'Autonomous Insights',
      'AI Autonomous',
      'GenAI',
      'AI-Indexed',
      'AI Active',
      'Telematics AI',
      'AI Calibrated',
      'AI actively monitors',
      'Treasury Engine — Active'
    ];
    const hits = banned.flatMap(phrase => files.filter(f => f.text.includes(phrase)).map(f => `${phrase} in ${f.path}`));
    expect(hits).toEqual([]);
  });
});

describe('every AI surface says it is simulated', () => {
  // Copilot modals live in components/ai/; the rest are panels, banners and buttons inside module screens.
  const copilotFiles = files.filter(f => /components[\\/]ai[\\/]/.test(f.path) || f.path.endsWith('AICommandCenterView.tsx'));
  const surfaces = [
    'src/components/pages/AICommandCenterView.tsx',
    'src/components/pages/DashboardView.tsx',
    'src/components/pages/ModuleLandingView.tsx',
    'src/components/pages/PlaceholderPageView.tsx',
    'src/modules/administration/components/correspondence/CorrespondenceManagementView.tsx',
    'src/modules/administration/components/dashboard/AdministrationDashboardView.tsx',
    'src/modules/banking-treasury/components/dashboard/BankingTreasuryDashboardView.tsx',
    'src/modules/budgeting/components/ai/BudgetAIAssistantModal.tsx',
    'src/modules/business-intelligence/components/dashboards/ExecutiveDashboardView.tsx',
    'src/modules/business-intelligence/components/dashboards/OperationalDashboardView.tsx',
    'src/modules/compliance/components/fraud/FraudMonitoringView.tsx',
    'src/modules/construction/components/ai/ConstructionAICopilotModal.tsx',
    'src/modules/hr/components/dashboard/HrDashboardView.tsx',
    'src/modules/hr/components/recruitment/RecruitmentView.tsx',
    'src/modules/inventory/components/dashboard/InventoryDashboardView.tsx',
    'src/modules/manufacturing/components/dashboard/ManufacturingDashboardView.tsx',
    'src/modules/procurement/components/dashboard/ProcurementDashboardView.tsx',
    'src/modules/procurement/components/planning/PurchasePlanningView.tsx',
    'src/modules/quality/components/ai/QualityAICopilotModal.tsx',
    'src/modules/sales-crm/components/dashboard/SalesCrmDashboardView.tsx',
    'src/modules/sales-crm/components/leads/LeadManagementView.tsx',
    'src/modules/sales-crm/components/opportunity/OpportunityManagementView.tsx',
    'src/modules/scm/components/ai/ScmAIAssistantModal.tsx',
    'src/modules/scm/components/demand/DemandPlanningView.tsx',
    'src/modules/assets/components/ai/AssetAIAssistantModal.tsx',
    'src/modules/system-management/components/CompanySetupManagementView.tsx',
    'src/modules/system-management/components/GroupHoldingManagementView.tsx',
    'src/modules/system-management/components/SystemDashboardView.tsx'
  ];
  const marker = /demo · simulated|\(simulated\)|simulated|SimulatedBadge|SimulatedAiNotice|\(demo\)/i;

  it('lists every copilot modal and the Command Center', () => {
    for (const f of copilotFiles) expect(surfaces, `add ${f.path} to the surfaces list`).toContain(f.path);
  });

  it.each(surfaces)('%s carries a demo or simulated label', path => {
    expect(read(path)).toMatch(marker);
  });
});

describe('the shared disclosure renders', () => {
  it('shows the notice and badge on the AI Command Center', () => {
    const { container } = render(<AICommandCenterView onNavigate={vi.fn()} />);
    expect(container.querySelector('[data-simulated-ai="notice"]')?.textContent).toMatch(/No live AI model is connected/);
    expect(container.querySelector('[data-simulated-ai="badge"]')?.textContent).toBe('Demo · simulated');
  });

  const module = (id: string) => ERP_MODULES.find(m => m.id === id)!;
  const props = (id: string) => ({
    module: module(id),
    onNavigate: vi.fn(),
    isFavorite: false,
    onToggleFavorite: vi.fn(),
    activeRole: 'Administrator'
  });

  it.each([
    ['quality', QualityModuleRunner, /Quality AI Copilot/],
    ['budgeting', BudgetingModuleRunner, /FP&A AI Copilot/],
    ['assets', AssetModuleRunner, /Asset AI Copilot/],
    ['scm', ScmModuleRunner, /SCM AI Copilot/],
    ['construction', ConstructionModuleRunner, /Construction AI Copilot/]
  ] as const)('%s copilot modal states it is a simulation', (id, Runner, trigger) => {
    const { container } = render(<Runner {...(props(id) as any)} />);
    fireEvent.click(screen.getAllByRole('button', { name: trigger })[0]);
    const notices = Array.from(container.ownerDocument.querySelectorAll('[data-simulated-ai="notice"]'));
    expect(notices.length).toBeGreaterThan(0);
    expect(notices[0].textContent).toMatch(/simulated from sample data/);
    expect(within(container.ownerDocument.body).queryAllByText(/Gemini/i)).toHaveLength(0);
  });
});
