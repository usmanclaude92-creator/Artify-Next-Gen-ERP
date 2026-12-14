// Regenerates docs/governance/02-module-hierarchy.md and 02a-module-hierarchy-level-4.md from the hierarchy the
// application ships (src/navigation/data). Run from apps/api so tsx is available:
//   cd apps/api && npx tsx ../../scripts/generate-hierarchy-doc.ts
// src/test/docsConsistency.test.ts fails when the committed files differ from this output.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ERP_MODULES } from '../src/navigation/erpHierarchy.ts';
import { renderHierarchyDocs } from './hierarchyDoc.ts';

const root = resolve(import.meta.dirname, '..');
const { overview, level4 } = renderHierarchyDocs(ERP_MODULES as never);
writeFileSync(resolve(root, 'docs/governance/02-module-hierarchy.md'), overview);
writeFileSync(resolve(root, 'docs/governance/02a-module-hierarchy-level-4.md'), level4);
console.log('hierarchy docs written');
