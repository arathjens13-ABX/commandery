// script.ts FILE SCRIPTS [RANKS]: plays written-out combos round after round
import { readFileSync } from 'node:fs';
import type { Decision, DecisionResponse, LegalAction, ManaSymbol, TargetRef } from '@commandery/shared';
import { createCardObject } from '../../src/ops.js';
import { chars } from '../../src/characteristics.js';
import { table, type Combo } from './find.js';
import { must } from '../helpers.js';
import { loadDbSync } from '../../src/tools/shared.js';

/** One line per combo: `rank | +zone card, card; set-up steps | steps of one round`
 * step: `label > answer, answer`. `!` at the end keeps priority, `~` lets one thing resolve, `attack A, B` attacks, `next` goes to your next turn, `end` to the end step */
export interface Script { rank: number; once?: boolean; put: [string, string[]][]; first: string[]; round: string[] }
export interface Played { rank: number; ok: boolean; rounds: number; why?: string; offer?: string; result?: string; log: string[]; change: string }

const list = (s: string) => s.split(',').map((x) => x.trim().replace(/@/g, ',')).filter(Boolean);
export function parse(text: string): Script[] {
  return text.split('\n').filter((l) => /^\d+\*? *\|/.test(l)).map((l) => {
    const [rank, before = '', after = ''] = l.split('|').map((x) => x.trim());
    const pre = before!.split(';').map((x) => (x.trim()[0] === '+' ? x.trim().replace(/@/g, ',') : x.trim())).filter(Boolean), steps = after!.split(';').map((x) => x.trim()).filter(Boolean);
    return { once: /\*/.test(rank!), rank: parseInt(rank!, 10), put: pre.filter((x) => x[0] === '+').map((x) => { const i = x.indexOf(' '); return [x.slice(1, i), x.slice(i + 1).split(' & ').map((y) => y.trim())]; }), first: pre.filter((x) => x[0] !== '+'), round: steps };
  });
}

const RUNS = 'runs on';
export function play(co: Combo, sc: Script, rounds = 3): Played {
  const db = loadDbSync();
  const { game, me } = table(co), g = game.g;
  const nm = (id: string) => { const o = g.obj(id) ?? g.s.lki[id]?.obj; return o ? chars(g, o).name : id; };
  const out: Played = { rank: sc.rank, ok: false, rounds: 0, log: [], change: '' };
  const from = g.s.log.length;
  for (const [zone, names] of sc.put) for (const raw of names) {
    const tapped = raw.startsWith('tapped '), m = /^(.*?)(?: \{(\w+) (\d+)\})?$/.exec(raw.replace(/^tapped /, ''))!;
    if (zone === 'mana') { for (const c of raw.toUpperCase().replace(/\s/g, '')) g.player(me).mana[c as ManaSymbol]++; continue; }
    if (zone === 'energy') { g.player(me).counters.ENERGY = Number(raw); continue; }
    if (zone === 'life') { g.player(me).life = Number(raw); continue; }
    if (zone === 'tap') { for (const o of g.battlefieldOf(me)) if (nm(o.id) === raw) o.tapped = true; continue; }
    if (zone === 'attach') { const [a, b] = raw.split(' to ') as [string, string]; const x = [...g.battlefieldOf(me), ...g.s.lists[me].hand.map((i) => g.mustObj(i))].find((o) => nm(o.id) === a)!; if (x.zone === 'hand') { g.s.lists[me].hand = g.s.lists[me].hand.filter((i) => i !== x.id); g.s.battlefield.push(x.id); x.zone = 'battlefield'; } if (/bestow/i.test(JSON.stringify(chars(g, x).keywords))) x.cast = { from: 'hand', x: 0, kicked: 0, alt: 'bestow', manaSpent: 3, colorsSpent: [] }; x.attachedTo = g.battlefieldOf(me).find((o) => nm(o.id) === b && o !== x)!.id; continue; }
    if (zone === 'put') { const o = g.battlefieldOf(me).find((o) => nm(o.id) === m[1]); if (!o) throw new Error('no ' + m[1]); o.counters[m[2]!] = Number(m[3]); continue; }
    if (zone === 'player') { const [a, b] = raw.split(' = ') as [string, string]; (g.battlefieldOf(me).find((o) => nm(o.id) === a)!.chosen as Record<string, unknown>).player = b === 'me' ? me : 'p2'; continue; }
    if (zone === 'color') { const [a, b] = raw.split(' = ') as [string, string]; (g.battlefieldOf(me).find((o) => nm(o.id) === a)!.chosen as Record<string, unknown>).color = b; continue; }
    if (zone === 'back') { const o = g.battlefieldOf(me).find((o) => nm(o.id) === raw)!; o.faceIndex = 1; g.touch(); continue; }
    if (zone === 'choose') { const [a, b] = raw.split(' = ') as [string, string]; (g.battlefieldOf(me).find((o) => nm(o.id) === a)!.chosen as Record<string, unknown>).type = b; continue; }
    if (zone === 'clear') { g.s.lists[me][raw as 'hand'] = []; continue; }
    if (zone === 'gone') { const o = [...g.battlefieldOf(me), ...(['hand', 'graveyard', 'library'] as const).flatMap((z) => g.s.lists[me][z].map((i) => g.mustObj(i)))].find((o) => nm(o.id) === raw)!; g.s.battlefield = g.s.battlefield.filter((i) => i !== o.id); for (const z of ['hand', 'graveyard', 'library'] as const) g.s.lists[me][z] = g.s.lists[me][z].filter((i) => i !== o.id); continue; }
    const d = db.byName.get(m[1]!.toLowerCase()); if (!d) throw new Error('missing ' + m[1]);
    const who = zone.startsWith('their') ? 'p2' : me, z = zone.replace('their', '').toLowerCase() as 'battlefield';
    const o = createCardObject(g, d.id, who as never, z === ('field' as never) ? 'battlefield' : z);
    o.ctrlTs = 0; o.tapped = tapped;
    if (m[2]) o.counters[m[2]] = Number(m[3]);
    if (/Planeswalker/i.test(JSON.stringify(d.faces[0]!.types))) o.counters.LOYALTY ??= Number(d.faces[0]!.loyalty ?? 5) || 5;
  }
  g.touch(); game.refreshPending();
  const say = (r: DecisionResponse) => { const q = game.pending()!; must(game.respond(q.player, q.decision.id, r)); };
  const fail = (why: string) => { throw new Error(why); };
  const offers = (d: Decision) => { const rep = d.kind === 'priority' ? d.actions.find((a) => a.type === 'special' && a.special === 'repeat') : undefined; if (rep && 'costText' in rep) out.offer = rep.costText; };
  const settle = (want: string[], mode: string) => {
    let asked = 0, passed = false;
    for (let i = 0; i < 400; i++) {
      if (game.isOver()) return;
      const q = game.pending()!, d = q.decision as Decision;
      if (d.kind === 'priority') {
        offers(d);
        if (q.player === me && (mode === '!' || !g.s.stack.length || (mode === '~' && passed))) break;
        if (q.player === me) passed = true;
        say({ kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id });
        continue;
      }
      asked++;
      const mine = q.player === me, src = d.sourceId ? nm(d.sourceId) : g.asking.at(-1)?.name ?? '';
      // `Card:answer` answers only that card's question
      const fits = (w: string) => { const m = /^([^:]+):(.+)$/.exec(w); return !m ? w : src.startsWith(m[1]!) ? m[2]! : null; };
      const use = (test: (w: string) => boolean) => { if (!mine) return undefined; const k = want.findIndex((w) => { const f = fits(w.replace(/^\*/, '')); return f !== null && test(f); }); if (k < 0) return undefined; const w = want[k]!; if (w[0] !== '*') want.splice(k, 1); return fits(w.replace(/^\*/, ''))!; };
      const called = (id: string, w: string) => id === w || g.s.stack.some((it) => it.id === id && it.sourceName === w) || nm(id) === w || (w === 'opp' && id === 'p2') || (w === 'me' && id === me) || (w === 'basic' && /^(Plains|Island|Swamp|Mountain|Forest|Wastes)$/.test(nm(id))) || (w === 'tapped' && !!g.obj(id)?.tapped) || (w.startsWith('token ') && !!g.obj(id)?.isToken && nm(id) === w.slice(6)) || (w.startsWith('nontoken ') && !g.obj(id)?.isToken && nm(id) === w.slice(9)) || (w.startsWith('tapped ') && !!g.obj(id)?.tapped && nm(id) === w.slice(7)) || (w.startsWith('untapped ') && !g.obj(id)?.tapped && nm(id) === w.slice(9)) || (w.startsWith('hidden ') && !!g.obj(id)?.faceDown && g.def(g.mustObj(id))?.name === w.slice(7)) || (w.startsWith('card ') && !!g.obj(id) && g.def(g.mustObj(id))?.name.split(' //')[0] === w.slice(5)) || (w.startsWith('copy ') && g.s.stack.some((it) => it.id === id && it.isCopy && it.sourceName === w.slice(5))) || (w.startsWith('spell ') && g.s.stack.some((it) => it.id === id && it.sourceName === w.slice(6)));
      const takes = (all: string[], max: number) => { const own = (x: string) => g.obj(x)?.controller === me, ids = [...all.filter(own), ...all.filter((x) => !own(x))]; const got: string[] = []; while (got.length < max) { let hit: string | undefined; const w = use((w) => { hit = ids.find((x) => !got.includes(x) && called(x, w)); return !!hit; }); if (!w || !hit) break; got.push(hit); } return got; };
      if (d.kind === 'chooseTargets') {
        const t: Record<string, TargetRef[]> = {};
        for (const s of d.specs) { const ids = use((w) => w === 'none') ? [] : takes(s.legal.map((x) => x.id), s.max); t[s.id] = (ids.length || s.min === 0 ? ids.map((x) => s.legal.find((y) => y.id === x)!) : s.legal.slice(0, s.min)); }
        if ((d as { decline?: string }).decline && !Object.values(t).flat().length) say({ kind: 'cancel' }); else say({ kind: 'targets', targets: t });
      } else if (d.kind === 'chooseCards') {
        const named = takes(d.from, d.max), ids = named.length ? named : use((w) => w === 'none') ? [] : use((w) => w === 'all') ? d.from.slice(0, d.max) : named;
        say({ kind: 'cards', cards: ids.length >= d.min ? ids : [...ids, ...d.from.filter((x) => !ids.includes(x))].slice(0, d.min) });
      } else if (d.kind === 'chooseOption') {
        let o = d.options.find(() => false);
        use((w) => { o = d.options.find((x) => !x.disabled && (x.id === w || x.label === w || (w.startsWith('/') && new RegExp(w.slice(1), 'i').test(x.label)))); return !!o; });
        if (o && d.max > 1) {
          const got = [o];
          while (got.length < d.max) { let more: typeof o; use((w) => { if (w[0] !== '/') return false; more = d.options.find((x) => !x.disabled && !got.includes(x) && new RegExp(w.slice(1), 'i').test(x.label)); return !!more; }); if (!more) break; got.push(more); }
          say({ kind: 'options', ids: got.map((x) => x.id) }); continue;
        }
        o ??= d.options.find((x) => /^(yes|pay)$/.test(x.id) && !x.disabled) ?? d.options.find((x) => !x.disabled);
        say({ kind: 'options', ids: d.min > 1 ? d.options.slice(0, d.min).map((x) => x.id) : [o!.id] });
      } else if (d.kind === 'payMana') { const no = !mine ? undefined : use((w) => w === 'cancel'); say(no || !d.canAutoPay ? { kind: 'cancel' } : { kind: 'payMana', auto: true }); }
      else if (d.kind === 'chooseMana') { const c = use((w) => /^[WUBRGC]$/.test(w) && d.colors.includes(w as never)) ?? d.colors[0]!; say({ kind: 'mana', mana: Array(d.amount).fill(c) }); }
      else if (d.kind === 'chooseNumber') { const n = use((w) => /^\d+$/.test(w) || w === 'max'); say({ kind: 'number', value: n === 'max' ? d.max : n ? Math.max(d.min, Math.min(d.max, Number(n))) : d.max > 50 ? d.min : d.max }); }
      else if (d.kind === 'arrange') {
        const first = d.piles[0]!; const order: string[] = [];
        // `first X` and `last X` order triggers
        for (const w of want.filter((w) => /^\*?first /.test(w))) { const hit = d.cards.find((x) => called(x, w.replace(/^\*?first /, '')) && !order.includes(x)); if (hit) { order.push(hit); if (w[0] !== '*') want.splice(want.indexOf(w), 1); } }
        say({ kind: 'arrange', piles: Object.fromEntries(d.piles.map((p) => [p.id, p === first ? [...order, ...d.cards.filter((x) => !order.includes(x))] : []])) } as never);
      } else if (d.kind === 'declareBlockers') say({ kind: 'blockers', blocks: [] });
      else if (d.kind === 'declareAttackers') return;
      else if (d.kind === 'distribute') say({ kind: 'distribute', amounts: [{ ref: d.targets[0]!.ref, amount: d.total }] } as never);
      else fail('asked ' + d.kind);
    }
    if (asked > 60 && g.s.stack.length && mode !== '!' && mode !== '~') throw new Error(RUNS);
  };
  const walk = (until: () => boolean, want: string[], attack?: string[]) => {
    const attacking = !!attack;
    for (let i = 0; i < 900 && !game.isOver(); i++) {
      const q = game.pending()!, d = q.decision;
      if (d.kind === 'declareAttackers' && q.player === me && attack) {
        const names = [...attack], att = d.attackers.filter((a) => { const k = names.findIndex((n) => n === 'all' || nm(a.id) === n || (n.startsWith('token ') && !!g.obj(a.id)?.isToken && nm(a.id) === n.slice(6))); if (k < 0) return false; if (names[k] !== 'all') names.splice(k, 1); return true; });
        if (!att.length) fail(`cannot attack with ${attack.join()}`);
        say({ kind: 'attackers', attacks: att.map((a) => ({ attacker: a.id, target: a.canAttack[0]! })) }); attack = undefined;
        continue;
      }
      if (d.kind === 'declareAttackers' && q.player === me && attacking) { unused(want); return; }
      if (d.kind === 'declareAttackers') { say({ kind: 'attackers', attacks: [] }); continue; }
      if (d.kind === 'priority') { if (q.player === me && !attack && until()) return; say({ kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id }); continue; }
      settle(want, '!');
    }
  };
  let held = false;
  const unused = (want: string[]) => { const left = want.filter((w) => w[0] !== '*'); if (left.length && !game.isOver()) fail('never asked for: ' + left.join(', ')); };
  const step = (raw: string) => {
    const [what = '', answers = ''] = raw.split(/ ?>/).map((x) => x.trim()), want = list(answers);
    const t = g.s.turn;
    if (/^attack /.test(what)) { const n = g.s.log.length; return walk(() => !g.s.stack.length && g.s.log.slice(n).some((l) => /Combat damage/.test(l.text)), want, list(what.slice(7))); }
    if (/^strike /.test(what)) return walk(() => !g.s.stack.length, want, list(what.slice(7)));
    if (/^foe /.test(what)) {
      for (let i = 0; i < 300 && !game.isOver(); i++) {
        const q = game.pending()!, d = q.decision, a = q.player !== me && d.kind === 'priority' ? d.actions.find((x) => new RegExp(what.slice(4).replace(/!$/, ''), 'i').test(x.label)) : undefined;
        if (a) { say({ kind: 'action', actionId: a.id }); return settle(want, what.endsWith('!') ? '!' : ''); }
        if (d.kind === 'priority') say({ kind: 'action', actionId: d.actions.find((x) => x.type === 'pass' && !x.until)!.id });
        else if (d.kind === 'declareAttackers') say({ kind: 'attackers', attacks: [] });
        else settle([], '!');
      }
      return fail(`they never could: ${what.slice(4)}`);
    }
    // what the next opponent can do in their main phase, and an attack on you with everything
    if (what === 'theirs' || what === 'they attack') {
      for (let i = 0; i < 600 && !game.isOver(); i++) {
        const q = game.pending()!, d = q.decision, note = (x: string[]) => g.log(`** ${nm(q.player)} can: ${x.join(' / ') || 'nothing'}`);
        if (what === 'theirs' && d.kind === 'priority' && q.player !== me && g.s.activePlayer === q.player && g.s.step === 'main1' && !g.s.stack.length) { note(d.actions.map((x) => x.label).filter((x) => !/^(Pass|Undo)/.test(x))); return; }
        if (what === 'they attack' && g.s.activePlayer !== me && g.s.step === 'main2') { note([]); return; }
        if (d.kind === 'declareAttackers' && what === 'they attack' && q.player !== me) {
          const go = d.attackers.filter((a) => a.canAttack.some((t) => t.id === me));
          note(go.map((a) => 'attack you with ' + nm(a.id)));
          say({ kind: 'attackers', attacks: go.map((a) => ({ attacker: a.id, target: a.canAttack.find((t) => t.id === me)! })) });
          for (let k = 0; k < 40 && g.s.step !== 'main2' && !game.isOver(); k++) { const d2 = game.pending()!.decision; if (d2.kind === 'priority') say({ kind: 'action', actionId: d2.actions.find((a) => a.type === 'pass' && !a.until)!.id }); else settle(want, '!'); }
          return;
        }
        if (d.kind === 'priority') say({ kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id });
        else if (d.kind === 'declareAttackers') say({ kind: 'attackers', attacks: [] });
        else settle(want, '!');
      }
      return;
    }
    if (what === 'next!') return walk(() => g.s.turn > t && g.s.activePlayer === me && g.s.step === 'main1' && !!g.s.stack.length, want);
    if (what === 'next') return walk(() => g.s.turn > t && g.s.activePlayer === me && g.s.step === 'main1' && !g.s.stack.length, want);
    if (what === 'combat') return walk(() => g.s.step === 'beginCombat' && !g.s.stack.length, want);
    if (what === 'main2') return walk(() => g.s.step === 'main2' && !g.s.stack.length, want);
    if (what === 'end') return walk(() => (g.s.turn > t || g.s.step === 'end') && !g.s.stack.length, want);
    if (what === 'pass') return settle(want, '');
    if (what === '~') return settle(want, '~');
    if (/^wait /.test(what)) { for (let k = 0; k < 60; k++) { const d = game.pending()!.decision; if (d.kind === 'priority' && d.actions.some((x) => new RegExp(what.slice(5), 'i').test(x.label))) return; settle(want, '~'); } return fail(`waited for ${what.slice(5)}`); }
    const mode = /[!~]$/.exec(what)?.[0] ?? '', label = what.replace(/[!~]$/, '');
    const times = /^(\d+)x /.exec(label), re = new RegExp(label.replace(/^\d+x /, '').replace(/@/g, ','), 'i');
    for (let k = 0; k < Number(times?.[1] ?? 1); k++) {
      if (game.pending()!.decision.kind === 'declareAttackers') walk(() => true, []);
      const d = game.pending()!.decision; if (d.kind !== 'priority') return fail('not at priority: ' + d.kind);
      const a = d.actions.find((x: LegalAction) => re.test(x.label) && !/^Pass/.test(x.label));
      if (!a) { const off = d.actions.map((x) => x.label).filter((x) => !/^(Forest|Plains|Island|Swamp|Mountain|Wastes|Pass|Undo)/.test(x)); return fail(`not offered: ${label} [${off.join(' / ').slice(0, 260)}]`); }
      say({ kind: 'action', actionId: a.id });
      settle(times ? [...want] : want, mode);
      if (!times && !held && game.pending()?.decision.kind === 'priority') unused(want);
    }
    if (held && !mode) held = false; if (mode) held = true;
  };
  const seen = () => { const m = new Map<string, number>(); const add = (k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n); for (const p of g.s.players) { add('life ' + p.id, p.life); add('library ' + p.id, g.s.lists[p.id].library.length); } for (const [c, n] of Object.entries(g.player(me).mana)) add(`{${c}}`, n); for (const o of g.battlefieldOf(me)) { add(`${nm(o.id)}${o.isToken ? '*' : ''}${o.tapped ? ' (tapped)' : ''}`); for (const [k, n] of Object.entries(o.counters)) add(`${k} on ${nm(o.id)}`, n); } for (const i of g.s.lists[me].hand) add('hand ' + nm(i)); for (const p of g.alivePlayers()) if (p.id !== me) add('their permanents', g.battlefieldOf(p.id).length); add('turn', g.s.turn); return m; };
  const diff = (a: Map<string, number>, b: Map<string, number>) => [...new Set([...a.keys(), ...b.keys()])].map((k) => [k, (b.get(k) ?? 0) - (a.get(k) ?? 0)] as const).filter(([, n]) => n).map(([k, n]) => `${n > 0 ? '+' : ''}${n} ${k}`).join(', ');
  let was = seen();
  try {
    for (const s of sc.first) step(s);
    for (let r = 0; r < (sc.once ? 1 : rounds) && !game.isOver(); r++) {
      was = seen();
      for (const s of sc.round) { if (game.isOver()) break; step(s); }
      out.rounds++; out.change = diff(was, seen());
      const d = game.pending()?.decision; if (d) offers(d);
    }
    out.ok = true;
  } catch (e) { const m = (e as Error).message.split('\n')[0]!; if (m === RUNS) { out.ok = true; out.result = 'goes on by itself'; out.change = diff(was, seen()); } else out.why = m.slice(0, 420); }
  if (game.isOver()) { const w = game.result()?.winner; out.ok = true; out.result = w === me ? 'won' : w ? 'lost' : 'draw'; }
  out.log = g.s.log.slice(from).map((l) => l.text.replace(/\[\[(\w+)\]\]/g, (_m, i: string) => l.refs?.[i]?.name ?? nm(i)));
  return out;
}

if (process.argv[1]?.endsWith('script.ts')) {
  const top = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Combo[], only = process.argv[4]?.split(',').map(Number);
  for (const sc of parse(readFileSync(process.argv[3]!, 'utf8'))) {
    if (only && !only.includes(sc.rank)) continue;
    const co = top[sc.rank]!;
    let r: Played; try { r = play(co, sc); } catch (e) { r = { rank: sc.rank, ok: false, rounds: 0, log: [], change: '', why: 'set-up: ' + (e as Error).message.split('\n')[0] }; }
    console.log(`${r.ok ? 'OK ' : 'BAD'} ${sc.rank} ${co.cards.map((x) => x.n.split(',')[0]).join(' + ')} x${r.rounds} ${r.result ?? ''} | ${r.change.slice(0, 230)} | ${r.offer ? 'offers ' + r.offer : '-'}${r.why ? '\n      ' + r.why : ''}`);
    if (!r.ok || process.env.L) for (const l of r.log.slice(-Number(process.env.L ?? 4))) console.log('        ' + l.slice(0, 170));
  }
}
