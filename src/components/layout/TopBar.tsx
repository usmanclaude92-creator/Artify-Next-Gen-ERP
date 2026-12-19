import { isDevSite } from '@/src/utils/siteMode';
import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Sparkles,
  Bell,
  CheckCircle2,
  ListTodo,
  Star,
  HelpCircle,
  Building2,
  MapPin,
  Calendar,
  ShieldCheck,
  ChevronDown,
  User,
  Sliders,
  ExternalLink,
  Lock,
  Layers,
  Sun,
  Moon,
  Menu,
  Languages,
  RotateCcw
} from 'lucide-react';
import { ERPRouteState, ERPUserRole, ERPNotification } from '../../types/erp';
import { ENTERPRISE_COMPANIES, ENTERPRISE_BRANCHES, MOCK_USER_ROLES, MOCK_SYSTEM_NOTIFICATIONS } from '../../navigation/erpHierarchy';
import { useTheme } from '../../context/ThemeContext';
import { BrandLogo } from '../common/BrandLogo';
import { useLocale } from '@/src/i18n/LocaleContext';
import { confirmAction } from '@/src/components/common/Feedback';
import { resetDemoData } from '@/src/utils/demoData';
import { useAuth } from '@/src/auth/AuthContext';

/** One entry of the company selector. `detail` replaces the demo country and currency line (real sign-in shows the user's roles there). */
export interface CompanyOption {
  id: string;
  code: string;
  name: string;
  country?: string;
  currency?: string;
  fiscalPeriod?: string;
  detail?: string;
}

interface TopBarProps {
  /** The companies the user may choose from. */
  companies?: CompanyOption[];
  currentRoute: ERPRouteState;
  onNavigate: (route: ERPRouteState) => void;
  onOpenSearch: () => void;
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  activeRole: ERPUserRole;
  onSelectRole: (role: ERPUserRole) => void;
  favoritesCount: number;
  onOpenPermissionsModal: () => void;
  isSidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMobileNav?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  companies = ENTERPRISE_COMPANIES,
  onNavigate,
  onOpenSearch,
  selectedCompanyId,
  onSelectCompany,
  selectedBranchId,
  onSelectBranch,
  activeRole,
  onSelectRole,
  favoritesCount,
  onOpenPermissionsModal,
  onOpenMobileNav
}) => {
  const { theme, toggleTheme } = useTheme();
  const { t, toggleLocale } = useLocale();
  const auth = useAuth();
  const [isCompanyDropdownOpen, setIsCompanyDropdownOpen] = useState(false);
  const [isBranchDropdownOpen, setIsBranchDropdownOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false);
  const [isApprovalsOpen, setIsApprovalsOpen] = useState(false);
  const [notifications, setNotifications] = useState<ERPNotification[]>(MOCK_SYSTEM_NOTIFICATIONS);
  const headerRef = useRef<HTMLElement>(null);
  const anyMenuOpen = isCompanyDropdownOpen || isBranchDropdownOpen || isNotificationsOpen || isUserDropdownOpen || isApprovalsOpen;

  // Escape or a click outside the top bar closes any open menu.
  useEffect(() => {
    if (!anyMenuOpen) return;
    const closeAll = () => {
      setIsCompanyDropdownOpen(false);
      setIsBranchDropdownOpen(false);
      setIsNotificationsOpen(false);
      setIsUserDropdownOpen(false);
      setIsApprovalsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    const onPointer = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) closeAll();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [anyMenuOpen]);

  const activeCompany: CompanyOption = companies.find(c => c.id === selectedCompanyId) || companies[0] || { id: '', code: '-', name: '-' };
  const activeBranch = ENTERPRISE_BRANCHES.find(b => b.id === selectedBranchId) || ENTERPRISE_BRANCHES[0];

  const unreadNotifCount = notifications.filter(n => !n.read).length;

  const markAllRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  return (
    <header ref={headerRef} className={`h-16 border-b border-slate-200 dark:border-slate-800 ${isDevSite() ? 'bg-red-500/95 dark:bg-red-800/95' : 'bg-white/90 dark:bg-slate-900/90'} backdrop-blur-md sticky top-0 z-30 px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 select-none transition-colors`}>
      {/* Left Section: Company & Branch Selectors + Fiscal Period Indicator */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        {/* Mobile navigation toggle */}
        <button
          onClick={onOpenMobileNav}
          aria-label={t('top.openNav')}
          aria-controls="app-sidebar"
          className="lg:hidden shrink-0 p-2 -ms-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Menu className="w-4 h-4" />
        </button>
        <BrandLogo className="h-7 w-auto shrink-0 lg:hidden" alt="Artify logo" />
        {/* Company Selector */}
        <div className="relative">
          <button
            aria-haspopup="true"
            aria-expanded={isCompanyDropdownOpen}
            onClick={() => {
              setIsCompanyDropdownOpen(!isCompanyDropdownOpen);
              setIsBranchDropdownOpen(false);
              setIsNotificationsOpen(false);
              setIsUserDropdownOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/70 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            <Building2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span dir="auto" className="hidden sm:inline max-w-[140px] xl:max-w-[160px] truncate">{activeCompany.name}</span>
            <ChevronDown className="w-3 h-3 text-slate-500 dark:text-slate-400" />
          </button>

          {isCompanyDropdownOpen && (
            <div className="absolute start-0 mt-1.5 w-72 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-1.5 z-40 animate-in fade-in zoom-in-95">
              <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                {t('top.entities')}
              </div>
              <div className="mt-1 space-y-0.5">
                {companies.map(company => (
                  <button
                    key={company.id}
                    onClick={() => {
                      onSelectCompany(company.id);
                      setIsCompanyDropdownOpen(false);
                    }}
                    className={`w-full text-start px-3 py-2 rounded-lg flex items-center justify-between text-xs transition-colors ${
                      company.id === selectedCompanyId
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div>
                      <p dir="auto" className="truncate font-medium">{company.name}</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {company.detail ?? `${company.country} • ${t('top.currency')}: ${company.currency}`}
                      </p>
                    </div>
                    <span className="font-mono text-[10px] bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-400">
                      {company.code}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Branch Selector */}
        <div className="relative hidden xl:block">
          <button
            aria-haspopup="true"
            aria-expanded={isBranchDropdownOpen}
            onClick={() => {
              setIsBranchDropdownOpen(!isBranchDropdownOpen);
              setIsCompanyDropdownOpen(false);
              setIsNotificationsOpen(false);
              setIsUserDropdownOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/70 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all text-xs text-slate-700 dark:text-slate-300 font-medium"
          >
            <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span dir="auto" className="max-w-[130px] truncate">{activeBranch.name}</span>
            <ChevronDown className="w-3 h-3 text-slate-500 dark:text-slate-400" />
          </button>

          {isBranchDropdownOpen && (
            <div className="absolute start-0 mt-1.5 w-64 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-1.5 z-40 animate-in fade-in zoom-in-95">
              <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                {t('top.branches')}
              </div>
              <div className="mt-1 space-y-0.5">
                {ENTERPRISE_BRANCHES.map(branch => (
                  <button
                    key={branch.id}
                    onClick={() => {
                      onSelectBranch(branch.id);
                      setIsBranchDropdownOpen(false);
                    }}
                    className={`w-full text-start px-3 py-2 rounded-lg flex items-center justify-between text-xs transition-colors ${
                      branch.id === selectedBranchId
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span dir="auto" className="truncate">{branch.name}</span>
                    <span className="font-mono text-[10px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-500 dark:text-slate-400">
                      {branch.code}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Fiscal Period & Status Pills */}
        <div className="hidden 2xl:flex items-center gap-2">
          {activeCompany.fiscalPeriod && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-md text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <Calendar className="w-3 h-3 text-slate-500 dark:text-slate-400" />
            <span>{activeCompany.fiscalPeriod}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
          </div>
          )}

          {isDevSite() && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/80 rounded-md text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>{t('top.phaseActive')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Middle Section: Global Search Trigger */}
      <div className="flex-1 min-w-0 max-w-lg mx-1 sm:mx-2">
        <button
          onClick={onOpenSearch}
          className="w-full min-w-0 overflow-hidden flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 text-xs text-slate-500 dark:text-slate-400 transition-all shadow-2xs"
        >
          <div className="flex items-center gap-2 truncate">
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="truncate"><span className="hidden sm:inline">{t('top.searchLong')}</span><span className="sm:hidden">{t('top.searchShort')}</span></span>
          </div>
          <kbd dir="ltr" className="hidden 2xl:inline-flex shrink-0 whitespace-nowrap items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded">
            ⌘K / Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right Section: Theme Toggle, AI Button, Approvals, Tasks, Notifications, Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Language Toggle (English / Arabic) */}
        <button
          id="locale-toggle-btn"
          type="button"
          onClick={toggleLocale}
          title={t('top.language')}
          aria-label={t('top.language')}
          className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100/70 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer"
        >
          <Languages className="w-4 h-4" />
          <span className="hidden sm:inline text-[11px] font-bold leading-none">{t('top.languageShort')}</span>
        </button>

        {/* Theme Toggle Button */}
        <button
          id="theme-toggle-btn"
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? t('top.lightMode') : t('top.darkMode')}
          aria-label={theme === 'dark' ? t('top.lightMode') : t('top.darkMode')}
          className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100/70 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-all flex items-center justify-center cursor-pointer group"
        >
          {theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-400 group-hover:rotate-45 transition-transform duration-300" />
          ) : (
            <Moon className="w-4 h-4 text-slate-600 group-hover:-rotate-12 transition-transform duration-300" />
          )}
        </button>

        {/* AI Command Center Launcher */}
        <button
          onClick={() => onNavigate({ view: 'ai' })}
          title={t('top.aiCommand')}
          aria-label={t('top.aiCommand')}
          className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-200" />
          <span className="hidden 2xl:inline">{t('top.aiCommand')}</span>
        </button>

        {/* Approvals Quick Button */}
        <div className="relative hidden sm:block">
          <button
            aria-haspopup="true"
            aria-expanded={isApprovalsOpen}
            onClick={() => {
              setIsApprovalsOpen(!isApprovalsOpen);
              setIsNotificationsOpen(false);
              setIsUserDropdownOpen(false);
              setIsCompanyDropdownOpen(false);
            }}
            title={t('top.pendingApprovals')}
            aria-label={t('top.pendingApprovals')}
            className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg relative transition-colors"
          >
            <CheckCircle2 className="w-4 h-4 text-slate-600 dark:text-slate-400" />
            <span className="absolute top-1 end-1 w-2 h-2 rounded-full bg-amber-500"></span>
          </button>

          {isApprovalsOpen && (
            <div className="absolute end-0 mt-1.5 w-80 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-3 z-40 animate-in fade-in zoom-in-95">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                <span className="font-semibold text-xs text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-500" />
                  {t('top.approvalQueue')}
                </span>
                <span className="text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded-full">
                  {t('top.pendingCount', { count: 2 })}
                </span>
              </div>
              <div className="mt-2 space-y-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
                  <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-200">
                    <span dir="auto">Payment Run #PR-2026-088</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-mono">OMR 142,500</span>
                  </div>
                  <p dir="auto" className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Banking & Treasury • Dual CFO Signature Required</p>
                  <div className="mt-2 flex gap-1.5">
                    <button
                      onClick={() => {
                        onNavigate({ view: 'transaction', moduleId: 'banking-treasury', functionalAreaId: 'payment-management', processId: 'payment-proc', transactionId: 'tx-payment-approvals' });
                        setIsApprovalsOpen(false);
                      }}
                      className="px-2 py-1 bg-indigo-600 text-white rounded text-[11px] font-medium hover:bg-indigo-700"
                    >
                      {t('top.viewApproval')}
                    </button>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
                  <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-200">
                    <span dir="auto">Subcontract Variation #VO-04</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-mono">OMR 38,000</span>
                  </div>
                  <p dir="auto" className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Construction • Muscat Marina Tower</p>
                  <div className="mt-2 flex gap-1.5">
                    <button
                      onClick={() => {
                        onNavigate({ view: 'transaction', moduleId: 'construction', functionalAreaId: 'variations-claims', processId: 'claims-proc', transactionId: 'tx-variations' });
                        setIsApprovalsOpen(false);
                      }}
                      className="px-2 py-1 bg-indigo-600 text-white rounded text-[11px] font-medium hover:bg-indigo-700"
                    >
                      {t('top.viewApproval')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Notifications Dropdown */}
        <div className="relative">
          <button
            aria-haspopup="true"
            aria-expanded={isNotificationsOpen}
            onClick={() => {
              setIsNotificationsOpen(!isNotificationsOpen);
              setIsApprovalsOpen(false);
              setIsUserDropdownOpen(false);
              setIsCompanyDropdownOpen(false);
            }}
            title={t('top.notifications')}
            aria-label={t('top.notifications')}
            className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg relative transition-colors"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifCount > 0 && (
              <span className="absolute top-1 end-1 w-2 h-2 rounded-full bg-rose-500"></span>
            )}
          </button>

          {isNotificationsOpen && (
            <div className="absolute end-0 mt-1.5 w-80 sm:w-96 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-3 z-40 animate-in fade-in zoom-in-95">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">{t('top.systemNotifications')}</span>
                  {unreadNotifCount > 0 && (
                    <span className="text-[10px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.5 rounded-full">
                      {t('top.newCount', { count: unreadNotifCount })}
                    </span>
                  )}
                </div>
                <button
                  onClick={markAllRead}
                  className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                >
                  {t('top.markAllRead')}
                </button>
              </div>

              <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                {notifications.map(notif => (
                  <div
                    key={notif.id}
                    className={`py-2 px-1 text-xs flex gap-2.5 items-start ${
                      !notif.read ? 'bg-indigo-50/30 dark:bg-indigo-950/30' : ''
                    }`}
                  >
                    <span
                      className={`w-2 h-2 mt-1 rounded-full shrink-0 ${
                        notif.priority === 'high'
                          ? 'bg-rose-500'
                          : notif.priority === 'medium'
                          ? 'bg-amber-500'
                          : 'bg-blue-500'
                      }`}
                    ></span>
                    <div className="min-w-0 flex-1">
                      <p dir="auto" className="font-semibold text-slate-900 dark:text-slate-100 text-xs">{notif.title}</p>
                      <p dir="auto" className="text-slate-500 dark:text-slate-400 text-[11px] mt-0.5 leading-relaxed">{notif.message}</p>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                        <span>{notif.moduleRef}</span>
                        <span>{notif.timestamp}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* User Role Switcher & Profile */}
        <div className="relative">
          <button
            aria-haspopup="true"
            aria-expanded={isUserDropdownOpen}
            onClick={() => {
              setIsUserDropdownOpen(!isUserDropdownOpen);
              setIsNotificationsOpen(false);
              setIsApprovalsOpen(false);
              setIsCompanyDropdownOpen(false);
            }}
            className="flex items-center gap-2 p-1 ps-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all text-xs"
          >
            <div className="w-6 h-6 rounded-md bg-indigo-600 text-white font-bold text-[11px] flex items-center justify-center">
              {activeRole.avatar}
            </div>
            <div className="text-start hidden 2xl:block">
              <p className="font-semibold text-slate-800 dark:text-slate-200 text-xs leading-none" dir="auto">{activeRole.name}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-none mt-0.5" dir="auto">{activeRole.title}</p>
            </div>
            <ChevronDown className="w-3 h-3 text-slate-500 dark:text-slate-400" />
          </button>

          {isUserDropdownOpen && (
            <div className="absolute end-0 mt-1.5 w-72 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-2 z-40 animate-in fade-in zoom-in-95">
              <div className="p-2 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-100 dark:border-slate-700/60">
                <p dir="auto" className="font-bold text-xs text-slate-900 dark:text-slate-100">{activeRole.name}</p>
                <p dir="auto" className="text-xs text-slate-600 dark:text-slate-400">{activeRole.title}</p>
                <p className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium mt-1">{t('top.department')}: {activeRole.department}</p>
              </div>

              {!auth.isRealAuth ? (
              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                  {t('top.switchRole')}
                </p>
                <p className="px-2 mb-1 text-[10px] text-amber-800 dark:text-amber-300">{t('top.demoPersonaNote')}</p>
                <div className="space-y-0.5">
                  {MOCK_USER_ROLES.map(role => (
                    <button
                      key={role.id}
                      onClick={() => {
                        onSelectRole(role);
                        setIsUserDropdownOpen(false);
                      }}
                      className={`w-full text-start px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-xs transition-colors ${
                        role.id === activeRole.id
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold flex items-center justify-center">
                        {role.avatar}
                      </span>
                      <div className="truncate">
                        <p dir="auto" className="font-medium truncate">{role.name}</p>
                        <p dir="auto" className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{role.title}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              ) : (
              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p dir="auto" className="px-2 text-[11px] text-slate-600 dark:text-slate-400">{t('top.signedInAs', { email: auth.email ?? '' })}</p>
              </div>
              )}

              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-1">
                <button
                  onClick={() => {
                    onOpenPermissionsModal();
                    setIsUserDropdownOpen(false);
                  }}
                  className="w-full text-start px-2.5 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2 font-medium"
                >
                  <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{t('top.permissionMatrix')}</span>
                </button>
                {auth.isRealAuth ? (
                <button
                  onClick={() => {
                    setIsUserDropdownOpen(false);
                    void auth.signOut();
                  }}
                  className="w-full text-start px-2.5 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2 font-medium"
                >
                  <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{t('top.signOut')}</span>
                </button>
                ) : (
                <button
                  onClick={async () => {
                    setIsUserDropdownOpen(false);
                    if (await confirmAction(t('top.resetDemoConfirm'))) {
                      resetDemoData();
                      window.location.reload();
                    }
                  }}
                  className="w-full text-start px-2.5 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2 font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  <span>{t('top.resetDemo')}</span>
                </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
