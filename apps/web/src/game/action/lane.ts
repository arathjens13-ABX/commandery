// "Middle lane": the board stays where it is, and a lane opens over the middle bar with the attacker at one end and whoever
// it meets at the other. Damage runs down the lane as a bolt that carries its number, toughness breaks away where it lands,
// and what comes back runs the other way.
import type { CardView } from '@commandery/shared';
import { placesBefore, quake, tileEl } from '../BoardMotion';
import { isBigFight, whyText, type Fight, type FightResult, type Strike } from '../scenes';
import { bare, who } from '../stackGroups';
import { claims, land } from './claims';
import type { Director, StyleScenes } from './director';
import { FLIGHT, isBigStrike, lift } from './fight';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import type { LaneRow, LaneTile } from './LaneStrip';
import { joined, kinBlow } from './kinFx';
import { EASE, mid, type Box, type Pt } from './show';

const small = () => innerWidth < 700;
/** More blockers than this are shown as small pictures. */
const SIDE_BY_SIDE = 3;
const MOST_SMALL = () => (small() ? 12 : 20);
const MOST_ROWS = () => (small() ? 3 : 6);
const RED = '#ff7a5c';
const BLUE = '#7cc0ff';

const name = (o: CardView) => bare(o.name ?? 'Face-down creature');
const left = (o: CardView) => Math.max(0, (o.toughness ?? 0) - o.damage);
const power = (o: CardView) => Math.max(0, o.power ?? 0);

/** The fights that get a lane: big ones first. The order must not change once damage is known, or the lanes would jump. */
export function laned<F extends Fight>(fights: F[]): F[] {
  const big = (f: Fight) => Number(isBigFight({ attacker: f.attacker, target: f.target, blockers: f.blockers }));
  const all = [...fights].sort((a, b) => big(b) - big(a)).slice(0, MOST_ROWS());
  return all.some((f) => f.blockers.length > SIDE_BY_SIDE) ? all.slice(0, small() ? 1 : 2) : all;
}
/** Blockers are dealt with one after the other, a crowd in one sweep. */
const turnsOf = (f: Fight) => (f.blockers.length > SIDE_BY_SIDE ? 1 : f.blockers.length);

// How long the parts of a fight take (ms). The board is told when the dead fall, so these are fixed.
const OPEN = 280;
const BOLT = 330;
const PAUSE = 170;
const VERDICT = 300;
const STAGGER = 160;
/** From the start of the scene until the dead of the `i`th lane fall. */
export const fallsAt = (f: Fight, i: number): number => OPEN + i * STAGGER + turnsOf(f) * (BOLT + PAUSE) + VERDICT;

const fightRow = (f: Fight, many: boolean): LaneRow => {
  const crowd = f.blockers.length > SIDE_BY_SIDE;
  const most = crowd ? MOST_SMALL() : SIDE_BY_SIDE;
  return {
    key: f.attacker.id, sign: 'Blocked', from: PALETTE[elementOf(f.attacker)][0], to: PALETTE[elementOf(f.blockers[0])][0],
    left: [{ card: f.attacker, name: name(f.attacker), says: 'Attacks', big: `${power(f.attacker)}`, tough: left(f.attacker), color: RED }],
    right: f.blockers.slice(0, most).map((o) => ({ card: o, name: name(o), says: 'Blocks', tough: left(o), color: BLUE })),
    small: crowd || (many && f.blockers.length > 1),
    more: Math.max(0, f.blockers.length - most),
  };
};

/** The lanes that are open. The scenes change the tiles and draw them again. */
class Lanes {
  constructor(readonly d: Director, readonly rows: LaneRow[]) { this.draw(); d.standing.fights.set('lane', []); }
  draw(): void { this.d.hands.lane({ rows: this.rows.map((r) => ({ ...r })) }); }
  el(row: number, side: 'left' | 'right', i: number): HTMLElement | null {
    return document.querySelector(`.ax-lane [data-lane="${row}-${side}-${i}"]`);
  }
}
async function close(d: Director): Promise<void> {
  d.hands.lane(null);
  d.standing.fights.clear();
}
const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

/** Something runs down the lane from one tile to another and lands. `side` keeps the two directions apart. Returns where it landed. */
async function bolt(d: Director, a: Element | null, b: Element | null, kind: Kind, text: string, hard: number, side = 0, by?: CardView, all?: Element[]): Promise<Pt | null> {
  if (!a || !b) { await d.show.wait(BOLT); return null; }
  const [from, to] = [boxOf(a), boxOf(b)];
  const dir = to.x > from.x ? 1 : -1;
  const s = { x: dir > 0 ? from.x + from.w : from.x, y: mid(from).y + side * from.h * 0.22 };
  const e = { x: dir > 0 ? to.x + 6 : to.x + to.w - 6, y: mid(to).y + side * to.h * 0.22 };
  const el = d.show.add('ax-bolt', { x: 0, y: 0 }, text);
  el.style.setProperty('--c', PALETTE[kind][0]);
  el.style.setProperty('--l', PALETTE[kind][2]);
  const at = (p: Pt, k: number) => `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) scale(${k})`;
  if (!d.show.over) {
    d.fx.trail(el, PALETTE[kind], BOLT / d.show.rate);
    if (by) void kinBlow(d.show, d.fx, by, s, joined((all ?? [b]).map(boxOf)), { power: hard > 0.7 ? 1.2 : 0.8, landAt: BOLT });
    d.fx.burst(s, PALETTE[kind], 10, 0.35, { dir: dir > 0 ? 0 : Math.PI, fan: 0.9 });
  }
  await d.show.play(el, [{ transform: at(s, 0.3), opacity: 0 }, { transform: at({ x: s.x - dir * 6, y: s.y }, 1.25), opacity: 1, offset: 0.3 }, { transform: at(e, 1), opacity: 1 }], BOLT, { easing: EASE.in, fill: 'forwards' });
  el.remove();
  if (!d.show.over) d.fx.hit(e, dir > 0 ? 0 : Math.PI, kind, by ? hard * 0.5 : hard);
  return e;
}

/** A tile takes damage: its toughness breaks off and the number stands over it. */
function wound(d: Director, l: Lanes, t: LaneTile, el: Element | null, n: number, tiny: boolean): void {
  t.hurt = n;
  t.state = 'hit';
  t.says = `Takes ${n}`;
  if (!el || d.show.over) return;
  const r = boxOf(el);
  const pips = el.querySelector('.ax-pips');
  if (pips) d.fx.chips(mid(boxOf(pips)), ['#7fd89a', '#c9ffd9', '#4fa86c'], Math.min(14, n * 3), 0.45);
  d.show.number({ x: r.x + r.w * (tiny ? 0.5 : 0.82), y: r.y + r.h / 2 }, `−${n}`, tiny ? 'ax-num-small' : '');
}

/** The tile itself falls to pieces, and its place in the lane stays empty. */
function crumble(d: Director, el: HTMLElement | null, colors: readonly string[]): void {
  if (!el || d.show.over) return;
  const r = boxOf(el);
  const look = getComputedStyle(el);
  const n = r.w > 120 ? 6 : 3;
  // jagged cuts from top to bottom
  const cuts = Array.from({ length: n + 1 }, (_, i) => [0, 1, 2].map((k) => (i === 0 ? 0 : i === n ? 100 : ((i + (Math.random() - 0.5) * 0.7 + (k === 1 ? 0.18 : 0)) / n) * 100)));
  for (let i = 0; i < n; i++) {
    const bit = d.show.add('ax-shard', { x: r.x, y: r.y });
    const part = el.cloneNode(true) as HTMLElement;
    part.removeAttribute('data-lane');
    Object.assign(part.style, { width: `${r.w}px`, height: `${r.h}px`, maxWidth: 'none', background: look.backgroundColor, color: look.color, font: look.font, animation: 'none', filter: 'saturate(.5) brightness(.8)' });
    bit.appendChild(part);
    const [a, b] = [cuts[i]!, cuts[i + 1]!];
    bit.style.clipPath = `polygon(${a[0]}% 0, ${b[0]}% 0, ${b[1]}% 50%, ${b[2]}% 100%, ${a[2]}% 100%, ${a[1]}% 50%)`;
    bit.style.transformOrigin = `${((i + 0.5) / n) * 100}% 50%`;
    const out = (i + 0.5) / n - 0.5;
    const spin = (Math.random() - 0.5) * 70;
    void d.show.flash(bit, [0, 0.25, 0.5, 0.75, 1].map((k) => ({ transform: `translate(${out * 70 * k}px, ${-18 * k + 130 * k * k}px) rotate(${spin * k}deg)`, opacity: k < 0.5 ? 1 : 2 - 2 * k, offset: k })), 620 + Math.random() * 220, { easing: 'linear' });
  }
  d.fx.streaks(mid(r), ['#ffffff', colors[2]!], n * 2, 0.7);
  d.fx.smoke(mid(r), n, r.w * 0.3);
}

/** One lane from the first bolt to the verdict. */
async function duel(d: Director, l: Lanes, row: number, f: FightResult): Promise<void> {
  const r = l.rows[row]!;
  const me = r.left[0]!;
  const big = isBigFight(f);
  const [mine, crowd] = [elementOf(f.attacker), turnsOf(f) < f.blockers.length];
  const { show } = d;
  const from = () => l.el(row, 'left', 0);
  let rest = Math.max(power(f.attacker), f.blockers.reduce((n, o) => n + (f.took[o.id] ?? 0), 0));
  const back = f.took[f.attacker.id] ?? 0;
  /** Everything the blockers deal comes back in one go, while the last bolt is still under way. */
  const answer = async () => {
    if (!back) return;
    const i = Math.max(0, f.blockers.findIndex((o) => power(o) > 0));
    await bolt(d, l.el(row, 'right', Math.min(i, r.right.length - 1)), from(), elementOf(f.blockers[i]), `${back}`, big ? 0.6 : 0.45, 1, f.blockers[i]);
    wound(d, l, me, from(), back, false);
    l.draw();
  };
  const turns = turnsOf(f);
  for (let i = 0; i < turns; i++) {
    const hit = crowd ? f.blockers.reduce((n, o) => n + (f.took[o.id] ?? 0), 0) : (f.took[f.blockers[i]!.id] ?? 0);
    const reply = i === turns - 1 ? answer() : null;
    if (hit) {
      // what is left of its power, after what this blocker gets
      rest -= hit;
      me.big = `${Math.max(0, rest)}`;
      l.draw();
      const to = l.el(row, 'right', i);
      const at = await bolt(d, from(), to, mine, `${hit}`, Math.min(1, 0.5 + hit * (big ? 0.06 : 0.03)), reply && back ? -1 : 0, f.attacker, crowd ? r.right.flatMap((_, k) => l.el(row, 'right', k) ?? []) : undefined);
      if (big && at && !show.over) quake(crowd ? 4 : 2, PALETTE[mine][1]);
      for (const [k, t] of (crowd ? r.right : [r.right[i]!]).entries()) {
        const n = f.took[t.card!.id] ?? 0;
        if (!n) continue;
        // through a crowd the blow runs on from the first to the last
        if (crowd) void show.wait(k * 22).then(() => { wound(d, l, t, l.el(row, 'right', k), n, true); l.draw(); });
        else wound(d, l, t, to, n, !!r.small);
      }
      l.draw();
    } else await show.wait(BOLT);
    await reply;
    await show.wait(PAUSE);
  }
  await show.wait(VERDICT);
  me.big = `${power(f.attacker)}`;
  r.sign = 'Damage';
  for (const [side, tiles] of [['left', r.left], ['right', r.right]] as const) for (const [i, t] of tiles.entries()) {
    const o = t.card!;
    if (f.dead.includes(o.id)) {
      crumble(d, l.el(row, side, i), PALETTE[elementOf(o)]);
      t.state = 'dead';
      t.says = 'Dies';
      const el = l.el(row, side, i);
      const pile = under.delete(o.id) && !o.isToken ? d.pile({ owner: o.owner, dest: 'graveyard' }) : null;
      if (el && pile && !show.over) d.fx.wisps(mid(boxOf(el)), mid(pile), PALETTE[elementOf(o)], crowd ? 3 : 9, 560);
    } else {
      t.state = undefined;
      t.says = t.hurt ? 'Survives' : 'Unhurt';
    }
  }
  l.draw();
}

// ------------------------------------------------------------------ nobody blocked ----
const MOST_STRIKERS = 3;
const strikeRow = (d: Director, s: Strike): LaneRow => {
  const color = PALETTE[elementOf(s.hits[0]!.attacker)][0];
  return {
    key: `hit-${s.player}`, sign: 'Unblocked', from: color, to: color,
    left: s.hits.slice(0, MOST_STRIKERS).map((h) => ({ card: h.attacker, name: name(h.attacker), says: 'Unblocked', big: `${h.amount}`, color: RED })),
    right: [{ card: commander(d, s.player), name: who(d.view, s.player), says: 'Life', big: `${s.life + s.total}`, color: BLUE }],
    leftMore: Math.max(0, s.hits.length - MOST_STRIKERS),
  };
};
const commander = (d: Director, pid: string): CardView | undefined => Object.values(d.view.objects).find((o) => o.isCommander && o.owner === pid);

async function strike(d: Director, strikes: Strike[]): Promise<void> {
  const { show } = d;
  const l = new Lanes(d, strikes.map((s) => strikeRow(d, s)));
  await show.wait(OPEN + 260);
  await Promise.all(strikes.map(async (s, row) => {
    await show.wait(row * STAGGER);
    const r = l.rows[row]!;
    const goal = r.right[0]!;
    const big = isBigStrike(s);
    let life = s.life + s.total;
    for (const [i, h] of s.hits.slice(0, MOST_STRIKERS).entries()) {
      const kind = elementOf(h.attacker);
      const last = i === r.left.length - 1;
      const el = l.el(row, 'right', 0);
      const at = await bolt(d, l.el(row, 'left', i), el, kind, `${h.amount}`, big && last ? 1.1 : 0.6, 0, h.attacker);
      // the real life total drops now too
      const others = last ? s.hits.slice(MOST_STRIKERS) : [];
      for (const x of [h, ...others]) land(x.attacker.id);
      life -= h.amount + others.reduce((n, x) => n + x.amount, 0);
      goal.big = `${life}`;
      goal.state = undefined;
      l.draw();
      if (at && el && !show.over) {
        if (big && last) quake(s.life <= 0 ? 8 : 4, PALETTE[kind][1]);
        const b = boxOf(el);
        show.number({ x: b.x + b.w * 0.55, y: b.y + b.h / 2 }, `−${h.amount}`, h.amount >= 5 ? 'hit-num-huge' : '');
        void show.play(el, [{ translate: '0 0' }, { translate: '14px 0' }, { translate: '-5px 0' }, { translate: '0 0' }], 300);
      }
      if (big && last) await show.freeze(s.life <= 0 ? 180 : 80);
      await show.wait(PAUSE);
    }
    goal.says = `${s.total} damage`;
    if (s.life <= 0) {
      crumble(d, l.el(row, 'right', 0), PALETTE.R);
      goal.state = 'dead';
      goal.says = 'Out of life';
    }
    l.draw();
  }));
  await show.wait(1000);
  await close(d);
}

/** Cards the board leaves to the lane; the others go to their pile in the board's own way. */
const under = new Set<string>();
/** The lane lies over this card's place on the board, so the lane alone shows it falling. */
function covered(id: string): boolean {
  const l = document.querySelector('.ax-lane')?.getBoundingClientRect();
  const r = placesBefore().get(id);
  return !!l && !!r && r.y < l.bottom && r.y + r.h > l.top && r.x < l.right;
}

export const lane: StyleScenes = {
  claim(b) {
    if (b.kind === 'block') for (const f of laned(b.fights)) claims.blocks.add(f.attacker.id);
    if (b.kind === 'damage') for (const [i, f] of laned(b.fights).entries()) for (const o of [f.attacker, ...f.blockers]) {
      claims.blows.add(o.id);
      if (f.dead.includes(o.id)) { const c = covered(o.id); if (c) under.add(o.id); claims.exits.set(o.id, c ? false : fallsAt(f, i)); };
    }
    if (b.kind === 'strike') for (const s of b.strikes.slice(0, MOST_ROWS())) for (const h of s.hits) claims.strikes.add(h.attacker.id);
    if (b.kind === 'removal') for (const e of b.exits) claims.exits.set(e.id, FLIGHT);
  },
  async attack(d, b) {
    const by = new Map<string, typeof b.attacks>();
    for (const a of b.attacks) by.set(a.to, [...(by.get(a.to) ?? []), a]);
    const rows = [...by].slice(0, MOST_ROWS()).map(([to, as]): LaneRow => {
      const all = [...as].sort((x, y) => power(y.attacker) - power(x.attacker));
      const color = PALETTE[elementOf(all[0]!.attacker)][0];
      return {
        key: to, sign: 'Attack', from: color, to: color,
        left: all.slice(0, MOST_STRIKERS).map(({ attacker: o }) => ({ card: o, name: name(o), says: 'Attacks', big: `${power(o)}`, color: RED })),
        right: [{ card: as[0]!.card, name: to, says: `${as.reduce((n, a) => n + power(a.attacker), 0)} damage coming`, big: as[0]!.life === undefined ? undefined : `${as[0]!.life}`, color: as[0]!.color }],
        leftMore: Math.max(0, all.length - MOST_STRIKERS),
      };
    });
    new Lanes(d, rows);
    await d.show.wait(1500);
  },
  async block(d, b) {
    const fights = laned(b.fights);
    const l = new Lanes(d, fights.map((f) => fightRow(f, fights.length > 2)));
    await d.show.wait(320);
    // the shields go up in front of the blockers
    for (const [row, r] of l.rows.entries()) for (const i of r.right.keys()) {
      const el = l.el(row, 'right', i);
      if (!el || d.show.over || i % (r.small ? 4 : 1)) continue;
      const t = boxOf(el);
      const at = { x: t.x, y: t.y + t.h / 2 };
      d.fx.streaks(at, [BLUE, '#ffffff'], 7, 0.5, { dir: Math.PI, fan: 1.1, size: 2.6 });
      d.fx.flash(at, 46, BLUE, 260);
    }
    await d.show.wait(580);
  },
  async damage(d, b) {
    const fights = laned(b.fights);
    const l = new Lanes(d, fights.map((f) => fightRow(f, fights.length > 2)));
    await d.show.wait(OPEN);
    await Promise.all(fights.map(async (f, i) => { await d.show.wait(i * STAGGER); await duel(d, l, i, f); }));
    await d.show.wait(1250);
    await close(d);
  },
  strike: (d, b) => strike(d, b.strikes.slice(0, MOST_ROWS())),
  async removal(d, b) {
    const kind = elementOf(b.card);
    const c = PALETTE[kind];
    const verb = b.verb === 'Exiled' ? 'Exiles' : b.verb === 'Destroyed' ? 'Destroys' : b.verb === 'Killed' ? 'Kills' : b.verb === 'Returned' ? 'Returns' : 'Removes';
    const most = b.victims.length > SIDE_BY_SIDE ? MOST_SMALL() : SIDE_BY_SIDE;
    const l = new Lanes(d, [{
      key: b.spell.id, sign: verb, from: c[0], to: c[0],
      left: [{ card: b.card, name: bare(b.spell.name), says: b.spell.kind === 'spell' ? 'Spell' : 'Ability', color: '#ffd257' }],
      right: b.victims.slice(0, most).map((o) => ({ card: o, name: name(o), says: `${o.power ?? ''}${o.power === undefined ? '' : `/${o.toughness}`}`, color: BLUE })),
      small: b.victims.length > SIDE_BY_SIDE, more: Math.max(0, b.victims.length - most),
    }]);
    await d.show.wait(FLIGHT - BOLT);
    const r = l.rows[0]!;
    const light = b.verb === 'Exiled' || b.verb === 'Returned';
    await Promise.all(r.right.slice(0, 5).map((_, i) => bolt(d, l.el(0, 'left', 0), l.el(0, 'right', i), light ? 'W' : kind, '', 0.6)));
    for (const [i, t] of r.right.entries()) {
      const el = l.el(0, 'right', i);
      if (light) {
        if (el && !d.show.over) { d.fx.rays(mid(boxOf(el)), '#ffe9a8', 150, 700); d.fx.motes(boxOf(el), PALETTE.W, 700); }
        t.state = 'gone';
      } else {
        crumble(d, el, PALETTE[elementOf(t.card)]);
        t.state = 'dead';
      }
      t.says = whyText({ verb: b.verb, by: bare(b.spell.name) }).split(' by ')[0]!;
    }
    l.draw();
    await d.show.wait(1500);
    await close(d);
  },
  async step(d, b) {
    // a light runs from the step to the card on the table that did it
    const id = b.step.card?.id;
    const from = document.querySelector('.ax-chain [data-at-work]');
    const to = id ? tileEl(id) : null;
    if (from && to && !d.show.over) {
      d.fx.wisps(mid(boxOf(from)), mid(boxOf(to)), PALETTE[elementOf(b.step.card)], 8, 300);
      await d.show.wait(300);
    }
    await lift(d, id);
  },
  rest: close,
  hold: 1200,
};
