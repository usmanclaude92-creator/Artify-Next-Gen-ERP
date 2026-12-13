import { describe, expect, it } from 'vitest';
import * as lucide from 'lucide-react';
import { NAV_ICONS } from '@/src/components/common/navIcons';
import { ERP_MODULES, ERP_SEARCH_INDEX } from '@/src/navigation/erpHierarchy';

const iconNames = (): string[] => {
  const names = new Set<string>();
  const add = (n?: string) => n && names.add(n);
  for (const m of ERP_MODULES) {
    add(m.icon);
    for (const fa of m.functionalAreas) {
      add(fa.icon);
      for (const p of fa.processes) add(p.icon);
    }
  }
  for (const item of ERP_SEARCH_INDEX) add(item.icon);
  return [...names];
};

describe('navigation icons', () => {
  it('every icon named in the navigation data is in NAV_ICONS', () => {
    expect(iconNames().filter(n => !NAV_ICONS[n])).toEqual([]);
  });

  it('every NAV_ICONS entry is a real lucide icon', () => {
    const lib = lucide as unknown as Record<string, unknown>;
    expect(Object.keys(NAV_ICONS).filter(n => !lib[n])).toEqual([]);
  });
});
