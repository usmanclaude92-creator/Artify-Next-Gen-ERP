/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, Suspense } from 'react';
import {
  ERPRouteState,
  ERPUserRole,
  FavoriteItem,
  RecentItem
} from './types/erp';
import {
  ERP_MODULES,
  findModuleById,
  findFunctionalAreaById,
  findProcessById,
  findTransactionById,
  getBreadcrumbs,
  ENTERPRISE_COMPANIES,
  ENTERPRISE_BRANCHES,
  MOCK_USER_ROLES
} from './navigation/erpHierarchy';
import { isDevSite } from './utils/siteMode';
import { Pin, PinOff } from 'lucide-react';
import { Sidebar } from './components/layout/Sidebar';
import { useMediaQuery } from './hooks/useMediaQuery';
import { BrandLogo } from './components/common/BrandLogo';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { TopBar } from './components/layout/TopBar';
import { Breadcrumbs } from './components/navigation/Breadcrumbs';
import { GlobalSearchModal } from './components/navigation/GlobalSearchModal';
import { PermissionsModal } from './components/modals/PermissionsModal';
import { DashboardView } from './components/pages/DashboardView';
import { AICommandCenterView } from './components/pages/AICommandCenterView';
import { ModuleLandingView } from './components/pages/ModuleLandingView';
import { FunctionalAreaView } from './components/pages/FunctionalAreaView';
import { ProcessView } from './components/pages/ProcessView';
import { PlaceholderPageView } from './components/pages/PlaceholderPageView';
import { MODULE_RUNNERS } from './navigation/moduleRegistry';
import { routeToPath, pathToRoute, routeTitle } from './navigation/routeUrl';
import { useLocale } from './i18n/LocaleContext';
import { ModalA11yHost } from './components/common/ModalA11yHost';
import { HeadingOutlineHost } from './components/common/HeadingOutlineHost';
import { useAuth } from './auth/AuthContext';
import { AuthGate } from './auth/AuthScreens';
import { roleFromProfile } from './auth/roleFromProfile';
import type { CompanyOption } from './components/layout/TopBar';

export default function App() {
  // The URL is the source of truth on load; navigateTo keeps it in sync afterwards.
  const { t } = useLocale();
  const [routeState, setRouteState] = useState<ERPRouteState>(() => pathToRoute(window.location.pathname));
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(ENTERPRISE_COMPANIES[0].id);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(ENTERPRISE_BRANCHES[0].id);
  // Demo persona (cosmetic simulation, grants nothing) versus the real signed-in user (src/auth). With real sign-in on, the
  // shown role comes only from the server and cannot be switched here.
  const auth = useAuth();
  const [demoRole, setDemoRole] = useState<ERPUserRole>(MOCK_USER_ROLES[0]);
  const activeRole: ERPUserRole = auth.isRealAuth ? roleFromProfile(auth.profile, auth.email) : demoRole;
  const setActiveRole = (role: ERPUserRole) => {
    if (!auth.isRealAuth) setDemoRole(role);
  };
  // Company context (T-08). Demo mode lists the demo companies. With real sign-in the list comes from the server (the
  // companies the user belongs to) and the chosen company is what the modules send to the API as X-Company-Id.
  const companies: CompanyOption[] = auth.isRealAuth
    ? (auth.profile?.companies ?? []).map(c => ({ id: c.id, code: c.code, name: c.name, detail: c.roles.join(', ') }))
    : ENTERPRISE_COMPANIES;
  const companyId = companies.find(c => c.id === selectedCompanyId)?.id ?? companies[0]?.id ?? selectedCompanyId;
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  // Pins the top bar and the breadcrumb strip while the page scrolls; remembered in this browser (key kept by "Reset demo data").
  const [headerPinned, setHeaderPinned] = useState<boolean>(() => localStorage.getItem('artify_erp_header_pinned') === '1');
  const toggleHeaderPinned = () => {
    const next = !headerPinned;
    setHeaderPinned(next);
    localStorage.setItem('artify_erp_header_pinned', next ? '1' : '0');
  };
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [isSearchModalOpen, setIsSearchModalOpen] = useState<boolean>(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState<boolean>(false);

  // Favorites state
  const [favorites, setFavorites] = useState<FavoriteItem[]>([
    {
      id: 'fav-1',
      title: 'Module 16 — Financial Accounting',
      subtitle: 'GL, Period Close, Multi-Company Consolidation',
      route: { view: 'module', moduleId: 'financial-accounting' },
      type: 'module',
      addedAt: '2026-08-20'
    },
    {
      id: 'fav-2',
      title: '15.02 IPC Certification & Subcontracts',
      subtitle: 'Construction & EPC Project Operations',
      route: { view: 'functional_area', moduleId: 'construction', functionalAreaId: 'ipc-management' },
      type: 'functional_area',
      addedAt: '2026-08-20'
    },
    {
      id: 'fav-3',
      title: '04.01 Bank Reconciliation & Dual Signoff',
      subtitle: 'Banking & Treasury Management',
      route: { view: 'functional_area', moduleId: 'banking-treasury', functionalAreaId: 'bank-reconciliation' },
      type: 'functional_area',
      addedAt: '2026-08-20'
    }
  ]);

  // Recents state
  const [recents, setRecents] = useState<RecentItem[]>([]);

  // Register recent item on route change
  useEffect(() => {
    if (!isMobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setIsMobileNavOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobileNavOpen]);

  // Browser back/forward, and canonicalise an unknown or partial URL on first load
  useEffect(() => {
    const canonical = routeToPath(pathToRoute(window.location.pathname));
    if (canonical !== window.location.pathname) window.history.replaceState(null, '', canonical);
    const onPopState = () => setRouteState(pathToRoute(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title = routeTitle(routeState);
  }, [routeState]);

  const navigateTo = (newRoute: ERPRouteState) => {
    setRouteState(newRoute);
    const path = routeToPath(newRoute);
    if (path !== window.location.pathname) window.history.pushState(null, '', path);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Track recents
    if (newRoute.view === 'module' && newRoute.moduleId) {
      const mod = findModuleById(newRoute.moduleId);
      if (mod) {
        addRecentItem({
          id: `rec-${mod.id}`,
          title: `${mod.code} — ${mod.name}`,
          subtitle: 'Module Level-1',
          route: newRoute,
          timestamp: 'Just now'
        });
      }
    } else if (newRoute.view === 'functional_area' && newRoute.moduleId && newRoute.functionalAreaId) {
      const fa = findFunctionalAreaById(newRoute.moduleId, newRoute.functionalAreaId);
      if (fa) {
        addRecentItem({
          id: `rec-${fa.id}`,
          title: `${fa.code} ${fa.name}`,
          subtitle: 'Functional Area Level-2',
          route: newRoute,
          timestamp: 'Just now'
        });
      }
    } else if (newRoute.view === 'process' && newRoute.moduleId && newRoute.functionalAreaId && newRoute.processId) {
      const proc = findProcessById(newRoute.moduleId, newRoute.functionalAreaId, newRoute.processId);
      if (proc) {
        addRecentItem({
          id: `rec-${proc.id}`,
          title: `${proc.code} ${proc.name}`,
          subtitle: 'Process Level-3',
          route: newRoute,
          timestamp: 'Just now'
        });
      }
    } else if (newRoute.view === 'transaction' && newRoute.moduleId && newRoute.functionalAreaId && newRoute.processId && newRoute.transactionId) {
      const tx = findTransactionById(newRoute.moduleId, newRoute.functionalAreaId, newRoute.processId, newRoute.transactionId);
      if (tx) {
        addRecentItem({
          id: `rec-${tx.id}`,
          title: `${tx.code} — ${tx.name}`,
          subtitle: 'Transaction Level-4',
          route: newRoute,
          timestamp: 'Just now'
        });
      }
    }
  };

  const addRecentItem = (item: RecentItem) => {
    setRecents(prev => {
      const filtered = prev.filter(r => r.id !== item.id);
      return [item, ...filtered].slice(0, 10);
    });
  };

  const toggleFavorite = (favItem: Omit<FavoriteItem, 'addedAt'>) => {
    setFavorites(prev => {
      const exists = prev.some(f => f.id === favItem.id);
      if (exists) {
        return prev.filter(f => f.id !== favItem.id);
      } else {
        return [{ ...favItem, addedAt: new Date().toISOString().split('T')[0] }, ...prev];
      }
    });
  };

  // Keyboard shortcut listener for Ctrl+K or Cmd+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setIsSearchModalOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const breadcrumbs = getBreadcrumbs(routeState);

  // Resolve current active entities
  const activeModule = findModuleById(routeState.moduleId);
  const activeFA = findFunctionalAreaById(routeState.moduleId, routeState.functionalAreaId);
  const activeProcess = findProcessById(routeState.moduleId, routeState.functionalAreaId, routeState.processId);
  const activeTransaction = findTransactionById(
    routeState.moduleId,
    routeState.functionalAreaId,
    routeState.processId,
    routeState.transactionId
  );

  const isCurrentModuleFavorited = activeModule
    ? favorites.some(f => f.id === `fav-mod-${activeModule.id}`)
    : false;

  const isCurrentFaFavorited = activeFA
    ? favorites.some(f => f.id === `fav-fa-${activeFA.id}`)
    : false;

  const isCurrentProcessFavorited = activeProcess
    ? favorites.some(f => f.id === `fav-proc-${activeProcess.id}`)
    : false;

  const isCurrentTxFavorited = activeTransaction
    ? favorites.some(f => f.id === `fav-tx-${activeTransaction.id}`)
    : false;

  const ActiveRunner = activeModule ? MODULE_RUNNERS[activeModule.id] : undefined;

  // Renders the active module level. `key` is the route level, so moving between levels
  // remounts the view (as before) while switching areas within a level keeps its state.
  const renderHierarchyView = () => {
    if (!activeModule) return null;
    const key = routeState.view;

    if (routeState.view === 'module') {
      const props = {
        module: activeModule,
        onNavigate: navigateTo,
        isFavorite: isCurrentModuleFavorited,
        onToggleFavorite: () =>
          toggleFavorite({
            id: `fav-mod-${activeModule.id}`,
            title: `${activeModule.code} — ${activeModule.name}`,
            subtitle: activeModule.category,
            route: { view: 'module', moduleId: activeModule.id },
            type: 'module'
          })
      };
      return ActiveRunner ? <ActiveRunner key={key} {...props} activeRole={activeRole} companyId={companyId} branchId={selectedBranchId} /> : <ModuleLandingView key={key} {...props} />;
    }

    if (routeState.view === 'functional_area' && activeFA) {
      const props = {
        module: activeModule,
        functionalArea: activeFA,
        onNavigate: navigateTo,
        isFavorite: isCurrentFaFavorited,
        onToggleFavorite: () =>
          toggleFavorite({
            id: `fav-fa-${activeFA.id}`,
            title: `${activeFA.code} ${activeFA.name}`,
            subtitle: activeModule.shortName,
            route: { view: 'functional_area', moduleId: activeModule.id, functionalAreaId: activeFA.id },
            type: 'functional_area'
          })
      };
      return ActiveRunner ? <ActiveRunner key={key} {...props} activeRole={activeRole} companyId={companyId} branchId={selectedBranchId} /> : <FunctionalAreaView key={key} {...props} />;
    }

    if (routeState.view === 'process' && activeFA && activeProcess) {
      const props = {
        module: activeModule,
        functionalArea: activeFA,
        process: activeProcess,
        onNavigate: navigateTo,
        isFavorite: isCurrentProcessFavorited,
        onToggleFavorite: () =>
          toggleFavorite({
            id: `fav-proc-${activeProcess.id}`,
            title: `${activeProcess.code} ${activeProcess.name}`,
            subtitle: `${activeModule.shortName} › ${activeFA.name}`,
            route: { view: 'process', moduleId: activeModule.id, functionalAreaId: activeFA.id, processId: activeProcess.id },
            type: 'process'
          })
      };
      return ActiveRunner ? <ActiveRunner key={key} {...props} activeRole={activeRole} companyId={companyId} branchId={selectedBranchId} /> : <ProcessView key={key} {...props} />;
    }

    if (routeState.view === 'transaction' && activeFA && activeProcess && activeTransaction) {
      const props = {
        module: activeModule,
        functionalArea: activeFA,
        process: activeProcess,
        transaction: activeTransaction,
        onNavigate: navigateTo,
        isFavorite: isCurrentTxFavorited,
        onToggleFavorite: () =>
          toggleFavorite({
            id: `fav-tx-${activeTransaction.id}`,
            title: `${activeTransaction.code} — ${activeTransaction.name}`,
            subtitle: `${activeModule.shortName} › ${activeProcess.name}`,
            route: {
              view: 'transaction',
              moduleId: activeModule.id,
              functionalAreaId: activeFA.id,
              processId: activeProcess.id,
              transactionId: activeTransaction.id
            },
            type: 'transaction'
          }),
        activeRole,
        companyId,
        branchId: selectedBranchId
      };
      return ActiveRunner ? <ActiveRunner key={key} {...props} /> : <PlaceholderPageView key={key} {...props} />;
    }

    return null;
  };

  // Protected routes: until the user is signed in and the API has recognised them, no screen of the app is rendered.
  if (auth.status !== 'demo' && auth.status !== 'signed-in') return <AuthGate />;

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex font-sans antialiased selection:bg-indigo-500 selection:text-white transition-colors">
      {/* Collapsible Left Navigation Sidebar */}
      {isMobileNavOpen && !isDesktop && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setIsMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <Sidebar
        isCollapsed={isSidebarCollapsed && isDesktop}
        isMobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        currentRoute={routeState}
        onNavigate={route => {
          navigateTo(route);
          setIsMobileNavOpen(false);
        }}
        favorites={favorites}
        recents={recents}
        onOpenPermissionsModal={() => setIsPermissionsModalOpen(true)}
      />

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col min-w-0 overflow-clip bg-slate-100 dark:bg-slate-950">
        <div className={headerPinned ? 'sticky top-0 z-30 shadow-sm' : ''} data-testid="header-stack" data-pinned={headerPinned ? 'true' : 'false'}>
        {/* Enterprise Top Navigation Bar */}
        <TopBar
          currentRoute={routeState}
          onNavigate={navigateTo}
          onOpenSearch={() => setIsSearchModalOpen(true)}
          companies={companies}
          selectedCompanyId={companyId}
          onSelectCompany={setSelectedCompanyId}
          selectedBranchId={selectedBranchId}
          onSelectBranch={setSelectedBranchId}
          activeRole={activeRole}
          onSelectRole={setActiveRole}
          favoritesCount={favorites.length}
          onOpenPermissionsModal={() => setIsPermissionsModalOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          onOpenMobileNav={() => setIsMobileNavOpen(true)}
        />

        {/* Breadcrumb Navigation Strip */}
        <div className={`${isDevSite() ? 'bg-red-500/95 dark:bg-red-800/95' : 'bg-white dark:bg-slate-900'} border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2 flex items-center justify-between gap-3 transition-colors`}>
          <div className="min-w-0 flex-1 overflow-x-auto">
            <Breadcrumbs items={breadcrumbs} onNavigate={navigateTo} />
          </div>
          <button
            type="button"
            onClick={toggleHeaderPinned}
            aria-pressed={headerPinned}
            aria-label={headerPinned ? t('header.unpin') : t('header.pin')}
            title={headerPinned ? t('header.unpin') : t('header.pin')}
            className={`me-12 shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border transition-all ${
              headerPinned
                ? 'bg-indigo-600 border-indigo-600 text-white shadow hover:bg-indigo-700'
                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-slate-700 hover:text-indigo-700'
            }`}
          >
            {headerPinned ? <Pin className="w-3.5 h-3.5 rotate-45" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>
        </div>
        </div>

        {/* Dynamic Viewport Container */}
        {/* Module screens are English-only for now, so they stay left to right in Arabic mode (plan A7). */}
        <main dir="ltr" className="flex-1 overflow-y-auto py-6 sm:py-8">
          <div className="w-[90%] mx-auto">
            <ErrorBoundary
              resetKey={`${routeState.view}|${routeState.moduleId ?? ''}|${routeState.functionalAreaId ?? ''}|${routeState.processId ?? ''}|${routeState.transactionId ?? ''}`}
              onGoHome={() => navigateTo({ view: 'dashboard' })}
            >
            <Suspense fallback={<div dir="auto" className="py-24 flex flex-col items-center gap-3 text-sm text-slate-500 dark:text-slate-400"><BrandLogo className="h-12 w-auto animate-pulse" alt="" /><span>{t('app.loadingModule')}</span></div>}>
            {/* View 1: Executive Dashboard */}
            {routeState.view === 'dashboard' && (
              <DashboardView
                onNavigate={navigateTo}
                activeRole={activeRole}
                selectedCompanyId={companyId}
              />
            )}

            {/* View 2: AI Command Center */}
            {routeState.view === 'ai' && (
              <AICommandCenterView onNavigate={navigateTo} />
            )}

            {/* Views 3-6: module hierarchy (registered runner, or the generic page) */}
            {renderHierarchyView()}
            </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Global Search Modal (⌘K / Ctrl+K) */}
      <GlobalSearchModal
        isOpen={isSearchModalOpen}
        onClose={() => setIsSearchModalOpen(false)}
        onNavigate={navigateTo}
      />

      <ModalA11yHost />
      <HeadingOutlineHost />

      {/* Enterprise Permissions & RBAC Inspector Modal */}
      <PermissionsModal
        isOpen={isPermissionsModalOpen}
        onClose={() => setIsPermissionsModalOpen(false)}
        activeRole={activeRole}
        onSelectRole={setActiveRole}
      />
    </div>
  );
}
