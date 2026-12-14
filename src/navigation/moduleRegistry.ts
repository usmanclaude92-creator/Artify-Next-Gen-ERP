// ==========================================
// Module runner registry
// One entry per module with a custom runner. App.tsx renders the runner for the active
// module at every route level, and falls back to the generic page views otherwise.
// To add a module: add its lazy runner here, keyed by the module id from the navigation data.
// ==========================================
import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { ERPModule, ERPFunctionalArea, ERPProcess, ERPTransaction, ERPRouteState, ERPUserRole } from '../types/erp';

export interface ModuleRunnerProps {
  module: ERPModule;
  functionalArea?: ERPFunctionalArea;
  process?: ERPProcess;
  transaction?: ERPTransaction;
  onNavigate: (route: ERPRouteState) => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  activeRole: ERPUserRole;
  /** The company this module acts for. Demo mode: a demo company id; real sign-in: the API company id the server accepted. */
  companyId?: string;
  branchId?: string;
}

type Runner = LazyExoticComponent<ComponentType<ModuleRunnerProps>>;

export const MODULE_RUNNERS: Record<string, Runner> = {
  'system-management': lazy(() => import('../modules/system-management/SystemManagementModuleRunner').then(m => ({ default: m.SystemManagementModuleRunner }))),
  'business-intelligence': lazy(() => import('../modules/business-intelligence/BusinessIntelligenceModuleRunner').then(m => ({ default: m.BusinessIntelligenceModuleRunner }))),
  administration: lazy(() => import('../modules/administration/AdministrationModuleRunner').then(m => ({ default: m.AdministrationModuleRunner }))),
  'banking-treasury': lazy(() => import('../modules/banking-treasury/BankingTreasuryModuleRunner').then(m => ({ default: m.BankingTreasuryModuleRunner }))),
  procurement: lazy(() => import('../modules/procurement/ProcurementModuleRunner').then(m => ({ default: m.ProcurementModuleRunner }))),
  'sales-crm': lazy(() => import('../modules/sales-crm/SalesCrmModuleRunner').then(m => ({ default: m.SalesCrmModuleRunner }))),
  inventory: lazy(() => import('../modules/inventory/InventoryModuleRunner').then(m => ({ default: m.InventoryModuleRunner }))),
  manufacturing: lazy(() => import('../modules/manufacturing/ManufacturingModuleRunner').then(m => ({ default: m.ManufacturingModuleRunner }))),
  hr: lazy(() => import('../modules/hr/HrModuleRunner').then(m => ({ default: m.HrModuleRunner }))),
  projects: lazy(() => import('../modules/projects/ProjectManagementModuleRunner').then(m => ({ default: m.ProjectManagementModuleRunner }))),
  budgeting: lazy(() => import('../modules/budgeting/BudgetingModuleRunner').then(m => ({ default: m.BudgetingModuleRunner }))),
  scm: lazy(() => import('../modules/scm/ScmModuleRunner').then(m => ({ default: m.ScmModuleRunner }))),
  assets: lazy(() => import('../modules/assets/AssetModuleRunner').then(m => ({ default: m.AssetModuleRunner }))),
  quality: lazy(() => import('../modules/quality/QualityModuleRunner').then(m => ({ default: m.QualityModuleRunner }))),
  construction: lazy(() => import('../modules/construction/ConstructionModuleRunner').then(m => ({ default: m.ConstructionModuleRunner }))),
  'financial-accounting': lazy(() => import('../modules/finance/FinanceModuleRunner').then(m => ({ default: m.FinanceModuleRunner }))),
  'compliance-risk-audit': lazy(() => import('../modules/compliance/ComplianceModuleRunner').then(m => ({ default: m.ComplianceModuleRunner })))
};
