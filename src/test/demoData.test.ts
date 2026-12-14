import { describe, expect, it } from 'vitest';
import { isDemoDataKey, resetDemoData } from '@/src/utils/demoData';

describe('resetDemoData', () => {
  it('clears saved module state in any key style but keeps theme, language and unrelated keys', () => {
    localStorage.clear();
    const demo = ['artify_sm_users', 'artify_erp_hr_employees', 'artify_bnk_audit_trail', 'ARTIFY_ERP_BANKING_TREASURY_V2_x', 'artify_erp_projects_master_state_v2_projects'];
    const keep = { artify_erp_theme: 'dark', artify_erp_locale: 'ar', 'other-app': '1' };
    demo.forEach(k => localStorage.setItem(k, '[]'));
    Object.entries(keep).forEach(([k, v]) => localStorage.setItem(k, v));

    expect(resetDemoData()).toBe(demo.length);
    expect(demo.every(k => localStorage.getItem(k) === null)).toBe(true);
    expect(Object.entries(keep).every(([k, v]) => localStorage.getItem(k) === v)).toBe(true);
  });

  it('recognises only demo keys', () => {
    expect(isDemoDataKey('artify_erp_theme')).toBe(false);
    expect(isDemoDataKey('ARTIFY_ERP_LOCALE')).toBe(false);
    expect(isDemoDataKey('artify_erp_hr_leaves')).toBe(true);
    expect(isDemoDataKey('theme')).toBe(false);
  });
});
