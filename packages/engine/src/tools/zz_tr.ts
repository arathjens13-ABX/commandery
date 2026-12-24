import { readFileSync, readdirSync } from 'node:fs';
import { getTrigger, getReplacement, COMMON_PARAMS } from '../registry.js';
import '../index.js';
const root = '../../vendor/forge/forge-gui/res/cardsfolder';
const hit: Record<string, string[]> = {};
for (const d of readdirSync(root)) for (const f of (d.length === 1 ? readdirSync(`${root}/${d}`) : [])) {
  for (const line of readFileSync(`${root}/${d}/${f}`, 'utf8').split('\n')) {
    let m = /(?:^T:|^SVar:\w+:)(Mode\$ (\w+).*)$/.exec(line);
    let h: { handledParams: string[] } | undefined, mode = '', body = '';
    if (m && !/^(Continuous|Cant)/.test(m[2])) { mode = 'T ' + m[2]; h = getTrigger(m[2]) as never; body = m[1]; }
    else { m = /(?:^R:|^SVar:\w+:)(Event\$ (\w+).*)$/.exec(line); if (m) { mode = 'R ' + m[2]; h = getReplacement(m[2]) as never; body = m[1]; } }
    if (!h) continue;
    for (const part of body.split('|')) {
      const k = part.split('$')[0].trim();
      if (!k || (COMMON_PARAMS as Set<string>).has?.(k) || h.handledParams.includes(k) || /Description|^AI/.test(k)) continue;
      (hit[`${mode} ${k}`] ??= []).push(f.replace('.txt', ''));
    }
  }
}
for (const [k, v] of Object.entries(hit).sort((a, b) => b[1].length - a[1].length)) console.log(v.length, k, v.slice(0, 3).join(' '));
