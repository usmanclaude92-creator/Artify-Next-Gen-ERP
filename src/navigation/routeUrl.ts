// ==========================================
// URL <-> route mapping
// /                                   dashboard
// /ai                                 AI Command Center
// /m/:module[/:area[/:process[/:txn]]] module hierarchy (ids from navigation data)
// ==========================================
import type { ERPRouteState } from '../types/erp';
import { findModuleById, findFunctionalAreaById, findProcessById, findTransactionById } from './erpHierarchy';

const seg = (id: string) => encodeURIComponent(id);

export const routeToPath = (route: ERPRouteState): string => {
  switch (route.view) {
    case 'dashboard':
      return '/';
    case 'ai':
      return '/ai';
    default: {
      const parts = [route.moduleId, route.functionalAreaId, route.processId, route.transactionId];
      const depth = { module: 1, functional_area: 2, process: 3, transaction: 4 }[route.view];
      const ids = parts.slice(0, depth);
      if (ids.some(id => !id)) return '/';
      return '/m/' + ids.map(id => seg(id as string)).join('/');
    }
  }
};

/**
 * Parses a pathname into a route. Unknown ids fall back to the deepest valid ancestor,
 * so a stale or mistyped link still lands somewhere sensible.
 */
export const pathToRoute = (pathname: string): ERPRouteState => {
  const parts = pathname.split('/').filter(Boolean).map(p => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  if (parts.length === 0) return { view: 'dashboard' };
  if (parts[0] === 'ai' && parts.length === 1) return { view: 'ai' };
  if (parts[0] !== 'm') return { view: 'dashboard' };

  const [moduleId, functionalAreaId, processId, transactionId] = parts.slice(1);
  if (!findModuleById(moduleId)) return { view: 'dashboard' };
  if (!functionalAreaId || !findFunctionalAreaById(moduleId, functionalAreaId)) return { view: 'module', moduleId };
  if (!processId || !findProcessById(moduleId, functionalAreaId, processId)) {
    return { view: 'functional_area', moduleId, functionalAreaId };
  }
  if (!transactionId || !findTransactionById(moduleId, functionalAreaId, processId, transactionId)) {
    return { view: 'process', moduleId, functionalAreaId, processId };
  }
  return { view: 'transaction', moduleId, functionalAreaId, processId, transactionId };
};

/** Short page title for the browser tab. */
export const routeTitle = (route: ERPRouteState): string => {
  const base = 'Artify Financial Ecosystem';
  if (route.view === 'dashboard') return base;
  if (route.view === 'ai') return `AI Command Center — ${base}`;
  const tx = findTransactionById(route.moduleId, route.functionalAreaId, route.processId, route.transactionId);
  const proc = findProcessById(route.moduleId, route.functionalAreaId, route.processId);
  const fa = findFunctionalAreaById(route.moduleId, route.functionalAreaId);
  const mod = findModuleById(route.moduleId);
  const leaf =
    (route.view === 'transaction' && tx?.name) ||
    (route.view === 'process' && proc?.name) ||
    (route.view === 'functional_area' && fa?.name) ||
    mod?.name;
  return leaf ? `${leaf} — AFE` : base;
};
