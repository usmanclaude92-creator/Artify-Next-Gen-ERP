/**
 * Dev-only interface details. The development site (Vercel project afe-dev) sets VITE_SITE_MODE=dev; production leaves it unset.
 * Read at call time so tests can stub it. Shown only in dev: the "Phase 1 Architecture Active" badge, the architecture heading in
 * the sidebar, and the module and area numbers (01, 01.02) in the menu.
 */
export const isDevSite = (): boolean => import.meta.env.VITE_SITE_MODE === 'dev';
