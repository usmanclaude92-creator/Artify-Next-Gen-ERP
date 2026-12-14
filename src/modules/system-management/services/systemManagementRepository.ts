// ==========================================
// MODULE 01: SYSTEM MANAGEMENT. Repository (plan T-13a).
// Where the store gets companies. In demo mode (the default) the store keeps its own seed and browser storage, unchanged.
// With the API (VITE_DATA_SOURCE=http) companies come from GET /v1/companies. The API holds only code, name, country,
// base currency and status today; every other screen field is filled with a neutral placeholder and is NOT stored
// anywhere until the company master data model is decided (docs/adr/0003-module-01-on-the-api-plan.md, T-13b).
// ==========================================

import { fetchJson, getDataSourceConfig, type DataSourceKind } from '@/src/services/dataSource';
import type { Company } from '../types';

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

export interface SystemManagementRepository {
  readonly kind: DataSourceKind;
  /** The companies the signed-in user can access, or null in demo mode (the store keeps its own seed). */
  loadCompanies(): Promise<Company[] | null>;
}

export const mockSystemManagementRepository: SystemManagementRepository = {
  kind: 'mock',
  loadCompanies: async () => null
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
  }
});

export const getSystemManagementRepository = (): SystemManagementRepository => {
  const config = getDataSourceConfig();
  return config.kind === 'http' && config.apiBaseUrl ? createHttpSystemManagementRepository(config.apiBaseUrl) : mockSystemManagementRepository;
};
