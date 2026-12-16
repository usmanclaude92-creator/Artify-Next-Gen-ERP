import type { Database } from './connect.ts';
import { companies, fiscalPeriods, memberships, numberSeries, tenants, users } from './schema.ts';
import { FINANCE_DEMO_COMPANY, seedFinanceDemo } from './seedFinance.ts';
import { seedO2CDemo } from './seedO2C.ts';
import { seedP2PDemo } from './seedP2P.ts';
import { seedTreasuryDemo } from './seedTreasury.ts';

/**
 * The "Demo Holding" tenant (plan B8): the same fictional companies and people the web demo shows,
 * so the site can run on the database with the same content. All data here is fictional.
 * Safe to run repeatedly.
 */
export const DEMO_TENANT_CODE = 'demo';

const COMPANIES = [
  { code: 'HOLD-01', name: 'Artify Global Holding Co.', country: 'Oman', baseCurrency: 'OMR' },
  { code: 'IND-02', name: 'Artify Industrial & Manufacturing LLC', country: 'Oman', baseCurrency: 'OMR' },
  { code: 'CON-03', name: 'Artify Engineering & Contracting WLL', country: 'UAE', baseCurrency: 'AED' },
  { code: 'TECH-04', name: 'Artify Intelligent Technologies SAOC', country: 'Saudi Arabia', baseCurrency: 'SAR' }
] as const;

type CompanyCode = (typeof COMPANIES)[number]['code'];
const ALL: CompanyCode[] = ['HOLD-01', 'IND-02', 'CON-03', 'TECH-04'];

export const DEMO_USERS = [
  { subject: 'demo-cfo', fullName: 'Nasser Al-Harthy', email: 'nasser.alharthy@demo.artify.test', admin: true, role: 'cfo', limit: '5000000.000', in: ALL },
  { subject: 'demo-ceo', fullName: 'Tariq Al-Said', email: 'tariq.alsaid@demo.artify.test', admin: false, role: 'ceo', limit: '10000000.000', in: ALL },
  { subject: 'demo-coo', fullName: 'Fatima Al-Balushi', email: 'fatima.albalushi@demo.artify.test', admin: false, role: 'coo', limit: '1000000.000', in: ['HOLD-01', 'IND-02'] as CompanyCode[] },
  { subject: 'demo-finance', fullName: 'Zaid Al-Habsi', email: 'zaid.alhabsi@demo.artify.test', admin: false, role: 'finance_manager', limit: '250000.000', in: ['HOLD-01', 'IND-02'] as CompanyCode[] },
  { subject: 'demo-procurement', fullName: 'Hamad Al-Lawati', email: 'hamad.allawati@demo.artify.test', admin: false, role: 'procurement_manager', limit: '150000.000', in: ['IND-02', 'CON-03'] as CompanyCode[] },
  { subject: 'demo-projects', fullName: 'Eng. Salem Al-Maamari', email: 'salem.almaamari@demo.artify.test', admin: false, role: 'project_director', limit: '500000.000', in: ['CON-03'] as CompanyCode[] },
  { subject: 'demo-auditor', fullName: 'Dr. Evelyn Reed', email: 'evelyn.reed@demo.artify.test', admin: false, role: 'auditor', limit: null, in: ALL },
  // Procure-to-pay personas (plan T-17a, D-45, D-55): fictional, in the finance demo company only.
  { subject: 'demo-buyer', fullName: 'Aisha Al-Rawahi', email: 'aisha.alrawahi@demo.artify.test', admin: false, role: 'buyer', limit: null, in: ['HOLD-01'] as CompanyCode[] },
  { subject: 'demo-receiver', fullName: 'Khalid Al-Siyabi', email: 'khalid.alsiyabi@demo.artify.test', admin: false, role: 'receiver', limit: null, in: ['HOLD-01'] as CompanyCode[] },
  { subject: 'demo-ap', fullName: 'Maryam Al-Kindi', email: 'maryam.alkindi@demo.artify.test', admin: false, role: 'ap_clerk', limit: null, in: ['HOLD-01'] as CompanyCode[] },
  // Order-to-cash personas (plan T-18a, D-94): fictional, in the finance demo company only.
  { subject: 'demo-sales', fullName: 'Yousuf Al-Hinai', email: 'yousuf.alhinai@demo.artify.test', admin: false, role: 'sales_rep', limit: null, in: ['HOLD-01'] as CompanyCode[] },
  { subject: 'demo-credit', fullName: 'Layla Al-Farsi', email: 'layla.alfarsi@demo.artify.test', admin: false, role: 'credit_controller', limit: '100000.000', in: ['HOLD-01'] as CompanyCode[] },
  { subject: 'demo-dispatch', fullName: 'Saif Al-Mamari', email: 'saif.almamari@demo.artify.test', admin: false, role: 'dispatcher', limit: null, in: ['HOLD-01'] as CompanyCode[] },
  { subject: 'demo-ar', fullName: 'Huda Al-Zadjali', email: 'huda.alzadjali@demo.artify.test', admin: false, role: 'ar_clerk', limit: null, in: ['HOLD-01'] as CompanyCode[] }
] as const;

const SERIES = [
  ['JV', 'JV'],
  ['PO', 'PO'],
  ['INV', 'INV'],
  ['PAY', 'PAY'],
  ['GRN', 'GRN'],
  ['SO', 'SO']
] as const;

const FISCAL_YEAR = 2026;

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

export async function seedDemo(db: Database) {
  await db.insert(tenants).values({ code: DEMO_TENANT_CODE, name: 'Demo Holding' }).onConflictDoNothing();
  const tenant = (await db.query.tenants.findFirst({ where: (t, { eq }) => eq(t.code, DEMO_TENANT_CODE) }))!;

  await db.insert(companies).values(COMPANIES.map(c => ({ ...c, tenantId: tenant.id }))).onConflictDoNothing();
  const companyRows = await db.query.companies.findMany({ where: (c, { eq }) => eq(c.tenantId, tenant.id) });
  const companyId = (code: string) => companyRows.find(c => c.code === code)!.id;

  await db
    .insert(users)
    .values(DEMO_USERS.map(u => ({ tenantId: tenant.id, subject: u.subject, email: u.email, fullName: u.fullName, isTenantAdmin: u.admin })))
    .onConflictDoNothing();
  const userRows = await db.query.users.findMany({ where: (u, { eq }) => eq(u.tenantId, tenant.id) });

  await db
    .insert(memberships)
    .values(
      DEMO_USERS.flatMap(u =>
        u.in.map(code => ({
          userId: userRows.find(r => r.subject === u.subject)!.id,
          companyId: companyId(code),
          roles: [u.role],
          approvalLimit: u.limit
        }))
      )
    )
    .onConflictDoNothing();

  await db
    .insert(numberSeries)
    .values(companyRows.flatMap(c => SERIES.map(([documentType, prefix]) => ({ companyId: c.id, documentType, prefix, padding: 4 }))))
    .onConflictDoNothing();

  await db
    .insert(fiscalPeriods)
    .values(
      companyRows.flatMap(c =>
        Array.from({ length: 12 }, (_, i) => ({
          companyId: c.id,
          fiscalYear: FISCAL_YEAR,
          periodNo: i + 1,
          startsOn: iso(FISCAL_YEAR, i + 1, 1),
          endsOn: iso(FISCAL_YEAR, i + 1, lastDay(FISCAL_YEAR, i + 1)),
          status: (i < 6 ? 'CLOSED' : 'OPEN') as 'CLOSED' | 'OPEN'
        }))
      )
    )
    .onConflictDoNothing();

  await seedFinanceDemo(db, tenant.id, companyId(FINANCE_DEMO_COMPANY));
  await seedP2PDemo(db, tenant.id, companyId(FINANCE_DEMO_COMPANY));
  await seedO2CDemo(db, tenant.id, companyId(FINANCE_DEMO_COMPANY));
  await seedTreasuryDemo(db, tenant.id, companyId(FINANCE_DEMO_COMPANY));

  return { tenantId: tenant.id };
}
