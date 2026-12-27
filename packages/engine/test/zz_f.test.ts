import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { unknownFilterParts } from '../src/filters.js';
import '../src/index.js';
it('filters', () => {
  const specs = JSON.parse(readFileSync('/tmp/specs.json', 'utf8')) as Record<string, (string | number)[]>;
  const by: Record<string, { n: number; ex: string[] }> = {};
  for (const [spec, v] of Object.entries(specs)) {
    let u: string[] = [];
    try { u = unknownFilterParts(spec); } catch { continue; }
    for (const part of u) { const e = (by[part] ??= { n: 0, ex: [] }); e.n += v[v.length - 1] as number; if (e.ex.length < 3) e.ex.push(`${v[0]}: ${spec.slice(0, 80)}`); }
  }
  writeFileSync('/tmp/rich/f.txt', Object.entries(by).sort((a, b) => b[1].n - a[1].n).slice(0, 80).map(([k, v]) => `${k} ${v.n} ${v.ex.join(' || ')}`).join('\n'));
});
