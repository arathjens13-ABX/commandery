// hand.ts FILE RANK "label>target,target" ... : plays the named actions in order and says what is offered
import { readFileSync } from 'node:fs';
import { table } from './find.js';
import { must } from '../helpers.js';
const L = JSON.parse(readFileSync(process.argv[2]!, 'utf8'));
const { game, me } = table(L[Number(process.argv[3])]), g = game.g;
const nm = (id: string) => { const o = g.obj(id); return o ? g.nameOf(o) : id; };
let from = g.s.log.length;
const flush = () => { for (const l of g.s.log.slice(from)) console.log('     ' + l.text.replace(/\[\[(\w+)\]\]/g, (_m, i: string) => l.refs?.[i]?.name ?? nm(i)).slice(0, 170)); from = g.s.log.length; };
const say = (r: any) => { const q = game.pending()!; must(game.respond(q.player, q.decision.id, r)); };
const settle = (want: string[], hold: boolean) => {
  for (let i = 0; i < 300; i++) {
    if (game.isOver()) return console.log('OVER');
    const q = game.pending()!, d = q.decision as any;
    const takes = (ids: string[], max: number) => { const out: string[] = []; for (const w of [...want]) { const hit = ids.find((x) => !out.includes(x) && (nm(x) === w || x === w)); if (hit && out.length < max) { out.push(hit); want.splice(want.indexOf(w), 1); } } return out; };
    if (d.kind === 'priority') { if (q.player === me && (hold || !g.s.stack.length)) return; say({ kind: 'action', actionId: d.actions.find((a: any) => a.type === 'pass' && !a.until).id }); }
    else if (d.kind === 'chooseTargets') say({ kind: 'targets', targets: Object.fromEntries(d.specs.map((s: any) => { const ids = takes(s.legal.map((t: any) => t.id), s.max); console.log('   ? ' + d.prompt, '|', s.prompt, '->', ids.map(nm)); return [s.id, ids.length ? ids.map((x) => s.legal.find((t: any) => t.id === x)) : s.legal.slice(0, s.min)]; })) });
    else if (d.kind === 'chooseCards') { const ids = takes(d.from, d.max); console.log('   ? ' + d.prompt, d.from.map(nm).join(), '->', ids.map(nm)); say({ kind: 'cards', cards: ids.length >= d.min ? ids : [...ids, ...d.from.filter((x: string) => !ids.includes(x))].slice(0, d.min) }); }
    else if (d.kind === 'chooseOption') { const o = d.options.find((o: any) => want.some((w) => o.label === w || o.id === w)) ?? d.options.find((o: any) => /^(yes|pay)$/.test(o.id)) ?? d.options.find((o: any) => !o.disabled); want = want.filter((w) => w !== o.label && w !== o.id); console.log('   ? ' + d.prompt, d.options.map((x: any) => x.label).join(' / '), '->', o.label); say({ kind: 'options', ids: [o.id] }); }
    else if (d.kind === 'payMana') say({ kind: 'payMana', auto: true });
    else if (d.kind === 'chooseMana') { const c = want.find((w) => d.colors.includes(w)) ?? d.colors[0]; want = want.filter((w) => w !== c); say({ kind: 'mana', mana: Array(d.amount).fill(c) }); }
    else if (d.kind === 'chooseNumber') { const n = want.find((w) => /^\d+$/.test(w)); console.log('   ? ' + d.prompt, d.min, d.max, d.stops ?? ''); if (n) want.splice(want.indexOf(n), 1); say({ kind: 'number', value: n ? Number(n) : d.max }); }
    else if (d.kind === 'arrange') say({ kind: 'arrange', piles: Object.fromEntries(d.piles.map((p: any, i: number) => [p.id, i ? [] : d.cards])) });
    else return console.log('stuck', d.kind);
  }
};
for (const a of process.argv.slice(4)) {
  const [what, targets = ''] = a.split('>'), hold = what!.endsWith('!'), re = new RegExp(what!.replace(/!$/, ''), 'i');
  const d = game.pending()!.decision as any, act = d.actions?.find((x: any) => re.test(x.label));
  console.log('#', a, act ? '' : `NOT OFFERED: ${d.actions?.map((x: any) => x.label).filter((x: string) => !/^(Forest|Plains|Island|Swamp|Mountain|Pass)/.test(x)).join(' | ')}`);
  if (act) { say({ kind: 'action', actionId: act.id }); settle(targets.split(',').filter(Boolean), hold); }
  flush(); if (g.combo?.ended) console.log('  ended:', g.combo.ended.slice(0, 200));
  const e = game.pending()?.decision as any;
  console.log('  mana', JSON.stringify(g.player(me).mana), 'stack', g.s.stack.map((i) => i.sourceName).join(), 'offer', e?.actions?.find((x: any) => x.special === 'repeat')?.costText);
}
