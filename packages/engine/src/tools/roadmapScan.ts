// one-off: dump remaining gaps for the roadmap
import { writeFileSync } from 'node:fs';
import { cardSupport } from '../support.js';
import { loadDbSync, loadPrecons } from './shared.js';
const db = loadDbSync();
const legal = [...db.byId.values()].filter((c) => c.legal.commander === 'legal' || c.legal.duelCommander === 'legal');
const pre = new Map<string, number>();
for (const p of loadPrecons()) for (const e of p.cards) pre.set(e.name.toLowerCase(), (pre.get(e.name.toLowerCase()) ?? 0) + e.count);
const out = [];
for (const c of legal) { const r = cardSupport(c); if (r.level !== 'full') out.push({ name: c.name, level: r.level, un: r.unsupported, precon: pre.get(c.name.toLowerCase()) ?? 0 }); }
writeFileSync('/tmp/rm/gaps.json', JSON.stringify({ total: legal.length, out }));
console.log(out.length);
