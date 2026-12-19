// ==========================================
// MODULE 01: SYSTEM MANAGEMENT. Repository (plan T-13a).
// Where the store gets companies. In demo mode (the default) the store keeps its own seed and browser storage, unchanged.
// With the API (VITE_DATA_SOURCE=http) companies come from GET /v1/companies. The API holds only code, name, country,
// base currency and status today; every other screen field is filled with a neutral placeholder and is NOT stored
// anywhere until the company master data model is decided (docs/adr/0003-module-01-on-the-api-plan.md, T-13b).
// ==========================================

import { fetchJson, getDataSourceConfig, scopeHeaders, type DataSourceKind, type RepositoryScope } from '@/src/services/dataSource';
import type { AuditEvent, Company, FiscalYear, PostingPeriod, UserAccount } from '../types';

/** A company as the API returns it. */
export interface ApiCompany {
  id: string;
  code: string;
  name: string;
  country: string;
  baseCurrency: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
}

interface ApiPage {
  data: ApiCompany[];
  page: { limit: number; nextCursor: string | null };
}

const STATUS: Record<ApiCompany['status'], Company['status']> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  CLOSED: 'Archived' // PROPOSED mapping: the screens have no "Closed"; confirm with the owner (T-13b).
};

/** Maps an API company to the screen's Company. Fields the API does not hold are empty, never invented. */
export const mapApiCompany = (c: ApiCompany): Company => ({
  id: c.id,
  code: c.code,
  legalName: c.name,
  tradingName: c.name,
  // Required by the screen type but not held by the API: neutral placeholders until T-13b.
  companyType: 'Subsidiary',
  registrationNumber: '',
  taxNumber: '',
  country: c.country,
  state: '',
  city: '',
  address: '',
  postalCode: '',
  phone: '',
  email: '',
  website: '',
  currency: c.baseCurrency,
  fiscalYearStart: '',
  timeZone: '',
  dateFormat: '',
  status: STATUS[c.status],
  isParent: false,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt
});

/** An audit row as the API returns it (GET /v1/audit-log). */
export interface ApiAuditEntry {
  id: number;
  at: string;
  actor: string;
  entity: string;
  entityId: string;
  action: string;
  companyId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
}

const SCREEN_ACTIONS: AuditEvent['action'][] = ['CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT', 'LOCK', 'UNLOCK', 'EXPORT', 'LOGIN', 'REVOKE', 'CONFIG_CHANGE'];
const asText = (v: unknown) => (v === null || v === undefined ? undefined : JSON.stringify(v));

/**
 * Maps an API audit row to the audit screen. The API does not store IP address, user agent, user id, role or module:
 * those stay empty (never invented), and no personal data is added. A committed row is a SUCCESS (rows are written in the
 * same transaction as the change; failed or denied attempts are not recorded yet). An action the screen has no word for
 * shows as CONFIG_CHANGE and the original word is kept in the details.
 */
export const mapApiAuditEntry = (e: ApiAuditEntry): AuditEvent => {
  const known = SCREEN_ACTIONS.includes(e.action as AuditEvent['action']);
  return {
    id: `api-${e.id}`,
    timestamp: e.at,
    userId: '',
    userName: e.actor,
    userRole: '',
    action: known ? (e.action as AuditEvent['action']) : 'CONFIG_CHANGE',
    module: '',
    entity: e.entity,
    recordId: e.entityId,
    previousValue: asText(e.before),
    newValue: asText(e.after),
    ipAddress: '',
    userAgent: '',
    result: 'SUCCESS',
    details: `${known ? '' : `Action ${e.action}. `}${e.requestId ? `Request ${e.requestId}` : ''}`.trim()
  };
};

/** A user as GET /v1/users returns it. */
export interface ApiUser {
  id: string;
  email: string;
  fullName: string;
  status: 'ACTIVE' | 'LOCKED' | 'DISABLED';
  isTenantAdmin: boolean;
  createdAt: string;
  signInLinked?: boolean;
  memberships: { companyId: string; companyCode: string; roles: string[]; approvalLimit: string | null }[];
}

const USER_STATUS: Record<ApiUser['status'], UserAccount['status']> = { ACTIVE: 'Active', LOCKED: 'Locked', DISABLED: 'Inactive' };

/** One screen row per (user, company membership). Fields the API does not hold stay empty, never invented. */
export const mapApiUser = (u: ApiUser): UserAccount[] =>
  (u.memberships.length ? u.memberships : [{ companyId: '', companyCode: '', roles: [], approvalLimit: null }]).map(m => ({
    id: `${u.id}:${m.companyId}`,
    userId: u.id,
    username: u.email.split('@')[0],
    fullName: u.fullName,
    email: u.email,
    mobile: '',
    employeeRef: '',
    companyId: m.companyId,
    companyName: m.companyCode,
    branchId: '',
    departmentId: '',
    departmentName: '',
    position: u.isTenantAdmin ? 'Tenant administrator' : '',
    roleId: m.roles[0] ?? '',
    roleName: m.roles.join(', '),
    userGroupId: '',
    userGroupName: '',
    status: USER_STATUS[u.status],
    authMethod: 'Password',
    mfaEnabled: false,
    lastLogin: '',
    lastLoginIp: '',
    createdAt: u.createdAt
  }));

/** A posting period as GET /v1/finance/periods returns it. */
export interface ApiPeriod {
  id: string;
  code: string;
  fiscalYear: number;
  periodNo: number;
  startsOn: string;
  endsOn: string;
  status: 'OPEN' | 'CLOSED' | 'LOCKED';
  statusChangedAt: string | null;
  statusNote: string | null;
}

const PERIOD_STATUS: Record<ApiPeriod['status'], PostingPeriod['overallStatus']> = { OPEN: 'Open', CLOSED: 'Closed', LOCKED: 'Locked' };

/**
 * Maps API periods of one company to fiscal years and posting periods. The API holds ONE status per period, so every
 * sub-ledger column shows that same status (not separate sub-ledger states).
 */
export const mapApiPeriods = (periods: ApiPeriod[], company: { id: string; code: string }, today = new Date().toISOString().slice(0, 10)): { fiscalYears: FiscalYear[]; postingPeriods: PostingPeriod[] } => {
  const years = [...new Set(periods.map(p => p.fiscalYear))].sort((a, b) => a - b);
  const fiscalYears: FiscalYear[] = years.map(year => {
    const own = periods.filter(p => p.fiscalYear === year);
    const starts = own.map(p => p.startsOn).sort();
    const ends = own.map(p => p.endsOn).sort();
    const open = own.filter(p => p.status === 'OPEN').length;
    return {
      id: `${company.id}:FY${year}`,
      yearCode: `FY${year}`,
      companyId: company.id,
      companyName: company.code,
      startDate: starts[0],
      endDate: ends[ends.length - 1],
      isCurrent: starts[0] <= today && today <= ends[ends.length - 1],
      status: own.every(p => p.status === 'LOCKED') ? 'Locked' : open > 0 ? 'Open' : 'Closed',
      totalPeriods: own.length,
      openPeriodsCount: open
    };
  });
  const postingPeriods: PostingPeriod[] = [...periods]
    .sort((a, b) => a.fiscalYear - b.fiscalYear || a.periodNo - b.periodNo)
    .map(p => {
      const status = PERIOD_STATUS[p.status];
      return {
        id: p.id,
        fiscalYearId: `${company.id}:FY${p.fiscalYear}`,
        fiscalYearCode: `FY${p.fiscalYear}`,
        periodNumber: p.periodNo,
        periodName: p.code,
        startDate: p.startsOn,
        endDate: p.endsOn,
        subLedgers: { gl: status, ap: status, ar: status, inventory: status, fixedAssets: status, payroll: status },
        overallStatus: status,
        ...(p.statusChangedAt ? { closedAt: p.statusChangedAt } : {})
      };
    });
  return { fiscalYears, postingPeriods };
};

export interface SystemManagementRepository {
  readonly kind: DataSourceKind;
  /** The newest audit entries the signed-in user may read in the active company, or null in demo mode. */
  loadAuditTrail(scope?: RepositoryScope): Promise<AuditEvent[] | null>;
  /** The companies the signed-in user can access, or null in demo mode (the store keeps its own seed). */
  loadCompanies(): Promise<Company[] | null>;
  /** Users with their company roles (tenant administrators only), or null in demo mode. */
  loadUsers(scope?: RepositoryScope): Promise<UserAccount[] | null>;
  /** Fiscal years and posting periods of one company, or null in demo mode. */
  loadFiscal(company: { id: string; code: string }): Promise<{ fiscalYears: FiscalYear[]; postingPeriods: PostingPeriod[] } | null>;
}

export const mockSystemManagementRepository: SystemManagementRepository = {
  kind: 'mock',
  loadCompanies: async () => null,
  loadAuditTrail: async () => null,
  loadUsers: async () => null,
  loadFiscal: async () => null
};

export const createHttpSystemManagementRepository = (apiBaseUrl: string): SystemManagementRepository => ({
  kind: 'http',
  loadCompanies: async () => {
    const all: ApiCompany[] = [];
    let cursor: string | null = null;
    // Follow the cursor until the API reports no more pages (bounded, so a faulty server cannot loop forever).
    for (let i = 0; i < 50; i++) {
      const url: string = `${apiBaseUrl}/v1/companies?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page: ApiPage = await fetchJson<ApiPage>(url);
      all.push(...page.data);
      cursor = page.page.nextCursor;
      if (!cursor) break;
    }
    return all.map(mapApiCompany);
  },
  loadUsers: async scope => {
    const all: ApiUser[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const url: string = `${apiBaseUrl}/v1/users?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page: { data: ApiUser[]; page: { nextCursor: string | null } } = await fetchJson(url, { headers: scopeHeaders(scope) });
      all.push(...page.data);
      cursor = page.page.nextCursor;
      if (!cursor) break;
    }
    return all.flatMap(mapApiUser);
  },
  loadFiscal: async company => {
    const page: { data: ApiPeriod[] } = await fetchJson(`${apiBaseUrl}/v1/finance/periods`, { headers: scopeHeaders({ companyId: company.id }) });
    return mapApiPeriods(page.data, company);
  },
  loadAuditTrail: async scope => {
    // Newest first; up to 5 pages of 100 (the full history belongs on a paged screen, not in memory).
    const all: ApiAuditEntry[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i++) {
      const url: string = `${apiBaseUrl}/v1/audit-log?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page: { data: ApiAuditEntry[]; page: { nextCursor: string | null } } = await fetchJson(url, { headers: scopeHeaders(scope) });
      all.push(...page.data);
      cursor = page.page.nextCursor;
      if (!cursor) break;
    }
    return all.map(mapApiAuditEntry);
  }
});

export const getSystemManagementRepository = (): SystemManagementRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpSystemManagementRepository(config.apiBaseUrl) : mockSystemManagementRepository;
};
