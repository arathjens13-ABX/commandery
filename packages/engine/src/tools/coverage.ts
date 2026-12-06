// `npm run coverage -w @commandery/engine`: measures how much of every Commander-legal card the interpreter automates.
// Writes data/generated/support.json and data/generated/coverage-report.md.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardSupport } from '../support.js';
import { DATA_DIR, loadDbSync, loadPrecons } from './shared.js';

const db = loadDbSync();
const legal = [...db.byId.values()].filter((c) => c.legal.commander === 'legal' || c.legal.duelCommander === 'legal');
const support: Record<string, { level: string; unsupported: string[] }> = {};
const counts = { full: 0, partial: 0, manual: 0 };
const reason = new Map<string, { n: number; manual: number }>();
for (const c of db.byId.values()) {
  const r = cardSupport(c);
  support[c.id] = { level: r.level, unsupported: r.unsupported };
}
for (const c of legal) {
  const r = support[c.id];
  counts[r.level as 'full']++;
  for (const u of r.unsupported) {
    const e = reason.get(u) ?? { n: 0, manual: 0 };
    e.n++;
    if (r.level === 'manual') e.manual++;
    reason.set(u, e);
  }
}
writeFileSync(join(DATA_DIR, 'support.json'), JSON.stringify(support));

const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) : '0.0') + '%';
// precon coverage (what players actually meet first)
const pre = loadPrecons();
const pc = { full: 0, partial: 0, manual: 0, total: 0 };
for (const p of pre) for (const e of p.cards) {
  const c = db.byName.get(e.name.toLowerCase());
  if (!c) continue;
  pc.total += e.count;
  pc[support[c.id].level as 'full'] += e.count;
}
const lines: string[] = [];
lines.push('# Engine coverage report', '');
lines.push(`Commander-legal cards analysed: ${legal.length}`, '');
lines.push('| level | cards | share |', '|---|---:|---:|');
for (const k of ['full', 'partial', 'manual'] as const) lines.push(`| ${k} | ${counts[k]} | ${pct(counts[k], legal.length)} |`);
lines.push('', `Precon card slots (weighted by copies): full ${pct(pc.full, pc.total)}, partial ${pct(pc.partial, pc.total)}, manual ${pct(pc.manual, pc.total)} of ${pc.total}`, '');
lines.push('## Most common unsupported features (cards affected / of which fully manual)', '', '| feature | cards | manual |', '|---|---:|---:|');
for (const [k, v] of [...reason.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 80)) lines.push(`| ${k} | ${v.n} | ${v.manual} |`);
writeFileSync(join(DATA_DIR, 'coverage-report.md'), lines.join('\n') + '\n');
console.log(`coverage: ${legal.length} legal cards: full ${pct(counts.full, legal.length)}, partial ${pct(counts.partial, legal.length)}, manual ${pct(counts.manual, legal.length)}`);
console.log(`precons (weighted): full ${pct(pc.full, pc.total)}, partial ${pct(pc.partial, pc.total)}, manual ${pct(pc.manual, pc.total)}`);
for (const [k, v] of [...reason.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 40)) console.log(`  ${String(v.n).padStart(5)}  ${k}`);
