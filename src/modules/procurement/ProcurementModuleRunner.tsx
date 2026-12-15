import React from 'react';
import {
  ERPModule,
  ERPFunctionalArea,
  ERPProcess,
  ERPTransaction,
  ERPRouteState,
  ERPUserRole
} from '../../types/erp';
import { ProcurementProvider, useProcurement } from './services/procurementStore';
import { ServerRequisitionsView } from './components/server/ServerRequisitionsView';
import { ServerPurchaseOrdersView } from './components/server/ServerPurchaseOrdersView';
import { ServerGoodsReceiptsView } from './components/server/ServerGoodsReceiptsView';
import { ServerSupplierInvoicesView } from './components/server/ServerSupplierInvoicesView';
import { ServerReturnsView } from './components/server/ServerReturnsView';
import { ProcurementDashboardView } from './components/dashboard/ProcurementDashboardView';
import { PurchasePlanningView } from './components/planning/PurchasePlanningView';
import { PurchaseRequisitionView } from './components/requisition/PurchaseRequisitionView';
import { RequestForQuotationView } from './components/rfq/RequestForQuotationView';
import { SupplierQuotationView } from './components/quotation/SupplierQuotationView';
import { PurchaseOrdersView } from './components/orders/PurchaseOrdersView';
import { PurchasingReceiptsView } from './components/receipts/PurchasingReceiptsView';
import { PurchaseInvoiceView } from './components/invoice/PurchaseInvoiceView';
import { PurchaseReturnsView } from './components/returns/PurchaseReturnsView';
import { SupplierManagementView } from './components/supplier/SupplierManagementView';
import {
  ArrowLeft,
  Star,
  LayoutDashboard
} from 'lucide-react';

interface ProcurementModuleRunnerProps {
  module: ERPModule;
  functionalArea?: ERPFunctionalArea;
  process?: ERPProcess;
  transaction?: ERPTransaction;
  onNavigate: (route: ERPRouteState) => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  activeRole: ERPUserRole;
  /** The company the module acts for (T-08). */
  companyId?: string;
  branchId?: string;
}

/** The areas whose documents live on the server when the module runs against the API (plans T-17b to T-17d). */
const SERVER_AREAS = ['purchase-requisition', 'purchase-orders', 'purchasing-receipts', 'purchase-invoice', 'purchase-returns'];

/** The server screen when the module runs against the API, the demo screen otherwise. */
const ServerOrDemo: React.FC<{ server: React.ReactNode; demo: React.ReactNode }> = ({ server, demo }) => {
  const { dataSource } = useProcurement();
  return <>{dataSource === 'http' ? server : demo}</>;
};

/** With the API, says which screens are on the server and that the others are demo data, read-only (default D-54). */
const DataSourceNotice: React.FC<{ areaId?: string }> = ({ areaId }) => {
  const { demoReadOnly } = useProcurement();
  if (!demoReadOnly) return null;
  const onServer = !!areaId && SERVER_AREAS.includes(areaId);
  return (
    <div
      role="note"
      className={`px-4 py-3 rounded-2xl border text-sm ${
        onServer
          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
          : 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200'
      }`}
    >
      {onServer
        ? 'This screen reads from and writes to the server. Every rule (approval, segregation of duties, matching, posting) is decided there.'
        : 'Purchase requisitions (05.02), purchase orders (05.05), goods receipts (05.06), supplier invoices (05.07) and returns, credit and debit notes (05.08) are on the server. This screen still shows demo data and is read-only.'}
    </div>
  );
};

export const ProcurementModuleRunner: React.FC<ProcurementModuleRunnerProps> = ({
  module,
  functionalArea,
  process,
  transaction,
  onNavigate,
  isFavorite,
  onToggleFavorite,
  activeRole,
  companyId
}) => {
  const handleAreaNavigate = (faCodeOrId: string) => {
    const codeMap: Record<string, string> = {
      '05.01': 'purchase-planning',
      '05.02': 'purchase-requisition',
      '05.03': 'rfq-mgmt',
      '05.04': 'supplier-quotation',
      '05.05': 'purchase-orders',
      '05.06': 'purchasing-receipts',
      '05.07': 'purchase-invoice',
      '05.08': 'purchase-returns',
      '05.09': 'supplier-mgmt'
    };

    const targetId = codeMap[faCodeOrId] || faCodeOrId;
    onNavigate({
      view: 'functional_area',
      moduleId: 'procurement',
      functionalAreaId: targetId
    });
  };

  const renderActiveSubView = () => {
    if (!functionalArea) {
      return <ProcurementDashboardView onNavigateToSubView={handleAreaNavigate} />;
    }

    switch (functionalArea.id) {
      case 'purchase-planning':
        return <PurchasePlanningView />;
      case 'purchase-requisition':
        return <ServerOrDemo server={<ServerRequisitionsView />} demo={<PurchaseRequisitionView />} />;
      case 'rfq-mgmt':
        return <RequestForQuotationView />;
      case 'supplier-quotation':
        return <SupplierQuotationView />;
      case 'purchase-orders':
        return <ServerOrDemo server={<ServerPurchaseOrdersView />} demo={<PurchaseOrdersView />} />;
      case 'purchasing-receipts':
        return <ServerOrDemo server={<ServerGoodsReceiptsView />} demo={<PurchasingReceiptsView />} />;
      case 'purchase-invoice':
        return <ServerOrDemo server={<ServerSupplierInvoicesView />} demo={<PurchaseInvoiceView />} />;
      case 'purchase-returns':
        return <ServerOrDemo server={<ServerReturnsView />} demo={<PurchaseReturnsView />} />;
      case 'supplier-mgmt':
        return <SupplierManagementView />;
      default:
        return <ProcurementDashboardView onNavigateToSubView={handleAreaNavigate} />;
    }
  };

  return (
    <ProcurementProvider companyId={companyId}>
      <div className="space-y-6 pb-12">
        {/* Module Header Bar */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-700 shadow-2xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {functionalArea && (
                <button
                  onClick={() => onNavigate({ view: 'module', moduleId: 'procurement' })}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  title="Back to Procurement Dashboard"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/10 px-2 py-0.5 rounded-md border border-teal-200 dark:border-teal-500/30">
                    {functionalArea ? functionalArea.code : module.code}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    {module.category} • Phase {module.phaseNumber}
                  </span>
                </div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                  {functionalArea ? functionalArea.name : module.name}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {functionalArea ? functionalArea.description : module.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start md:self-auto">
              <button
                onClick={onToggleFavorite}
                className={`p-2.5 rounded-xl border transition-colors cursor-pointer ${
                  isFavorite
                    ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-400'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-400'
                }`}
                title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              >
                <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-400' : ''}`} />
              </button>

              {functionalArea && (
                <button
                  onClick={() => onNavigate({ view: 'module', moduleId: 'procurement' })}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span>Module Overview</span>
                </button>
              )}
            </div>
          </div>

          {/* Quick Sub-navigation Bar for Functional Areas */}
          <div className="flex items-center gap-2 overflow-x-auto pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 no-scrollbar">
            <button
              onClick={() => onNavigate({ view: 'module', moduleId: 'procurement' })}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                !functionalArea
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Executive Cockpit
            </button>
            {module.functionalAreas.map((fa) => {
              const isActive = functionalArea?.id === fa.id;
              return (
                <button
                  key={fa.id}
                  onClick={() =>
                    onNavigate({
                      view: 'functional_area',
                      moduleId: 'procurement',
                      functionalAreaId: fa.id
                    })
                  }
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="font-mono me-1.5">{fa.code}</span>
                  {fa.name}
                </button>
              );
            })}
          </div>
        </div>

        <DataSourceNotice areaId={functionalArea?.id} />

        {/* Sub-view Content */}
        {renderActiveSubView()}
      </div>
    </ProcurementProvider>
  );
};
