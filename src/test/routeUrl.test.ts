import { describe, expect, it } from 'vitest';
import { ERP_MODULES } from '@/src/navigation/erpHierarchy';
import { pathToRoute, routeToPath, routeTitle } from '@/src/navigation/routeUrl';
import type { ERPRouteState } from '@/src/types/erp';

const allRoutes = (): ERPRouteState[] => {
  const routes: ERPRouteState[] = [{ view: 'dashboard' }, { view: 'ai' }];
  for (const m of ERP_MODULES) {
    routes.push({ view: 'module', moduleId: m.id });
    for (const fa of m.functionalAreas) {
      routes.push({ view: 'functional_area', moduleId: m.id, functionalAreaId: fa.id });
      for (const p of fa.processes) {
        routes.push({ view: 'process', moduleId: m.id, functionalAreaId: fa.id, processId: p.id });
        for (const t of p.transactions) {
          routes.push({ view: 'transaction', moduleId: m.id, functionalAreaId: fa.id, processId: p.id, transactionId: t.id });
        }
      }
    }
  }
  return routes;
};

describe('route <-> URL', () => {
  it('round-trips every page in the navigation hierarchy', () => {
    const routes = allRoutes();
    expect(routes.length).toBeGreaterThan(200);
    for (const r of routes) expect(pathToRoute(routeToPath(r))).toEqual(r);
  });

  it('builds readable paths', () => {
    expect(routeToPath({ view: 'dashboard' })).toBe('/');
    expect(routeToPath({ view: 'ai' })).toBe('/ai');
    expect(routeToPath({ view: 'module', moduleId: 'financial-accounting' })).toBe('/m/financial-accounting');
  });

  it('falls back to the deepest valid level for unknown ids', () => {
    const m = ERP_MODULES[0];
    expect(pathToRoute('/nope')).toEqual({ view: 'dashboard' });
    expect(pathToRoute('/m/not-a-module')).toEqual({ view: 'dashboard' });
    expect(pathToRoute(`/m/${m.id}/not-an-area`)).toEqual({ view: 'module', moduleId: m.id });
    const fa = m.functionalAreas[0];
    expect(pathToRoute(`/m/${m.id}/${fa.id}/x/y`)).toEqual({ view: 'functional_area', moduleId: m.id, functionalAreaId: fa.id });
  });

  it('titles pages after the deepest level', () => {
    expect(routeTitle({ view: 'module', moduleId: 'financial-accounting' })).toMatch(/— AFE$/);
    expect(routeTitle({ view: 'dashboard' })).toBe('Artify Financial Ecosystem');
  });
});
