// Copies of the real cards leave their places, meet around the middle bar, crash into each other and break apart or go
// home. My mix is made of these scenes, and the other styles use them for whatever is not worth their full show.
import type { CardView, ObjectId } from '@commandery/shared';
import { findEl, quake, tileEl } from '../BoardMotion';
import type { Exit } from '../boardFlow';
import { lifeSel } from '../HitFx';
import { isBigFight, whyText, type Fight, type FightResult, type Strike } from '../scenes';
import { bare } from '../stackGroups';
import { claims, land } from './claims';
import type { Director, StyleScenes } from './director';
import { elementOf, PALETTE, type Element } from './fx';
import { isRanged } from './kin';
import { around, joined, kinBlow } from './kinFx';
import { EASE, mid, type Actor, type Box, type Pt } from './show';

const BLUE = '#7cc0ff';
const small = () => innerWidth < 700;
/** Up to this many blockers stand side by side at full size and are hit one by one; more than that come as a crowd. */
const SIDE_BY_SIDE = 4;
export const isCrowd = (f: Fight): boolean => f.blockers.length > SIDE_BY_SIDE;
/** The most cards a crowd shows. Further blockers are counted on a label and keep the board's own motion. */
const MOST_BLOCKERS = () => (small() ? 12 : 16);
const MOST_FIGHTS = 6;
/** How many card widths a fight takes up, and how many fit next to each other before the cards get too small to read. */
const units = (f: Fight): number => (isCrowd(f) ? (small() ? 3.5 : 6) : Math.max(1, f.blockers.length));
const GAP = 0.5;
const room = () => (small() ? innerWidth / 84 : (innerWidth * 0.72) / 97);

/** The fights that get the stage: big ones first, as many as fit. The rest keep the board's own motion. */
export function staged<F extends Fight>(fights: F[]): F[] {
  let used = -GAP;
  return [...fights].sort((a, b) => Number(isBigFight(b)) - Number(isBigFight(a))).slice(0, MOST_FIGHTS).filter((f, i) => {
    const need = units(f) + GAP;
    if (i && used + need > room()) return false;
    used += need;
    return true;
  });
}
const cast = (f: Fight): CardView[] => [f.attacker, ...f.blockers.slice(0, MOST_BLOCKERS())];

export function claimFight(fights: Fight[], damage: boolean): void {
  for (const f of staged(fights)) {
    claims.blocks.add(f.attacker.id);
    if (!damage) continue;
    for (const o of cast(f)) {
      claims.blows.add(o.id);
      claims.exits.set(o.id, false);
    }
  }
}

export function label(a: Actor, text: string, cls = ''): void {
  a.el.querySelector('.ax-label')?.remove();
  if (!text) return;
  const l = document.createElement('span');
  l.className = `ax-label ${cls}`;
  l.textContent = text;
  a.el.appendChild(l);
}

/** `size`: the width of the blockers' cards. */
interface Spot { attacker: Pt; blockers: Pt[]; up: number; size: number }
/** Attacker on one side of the middle bar, its blockers on the other; several fights stand next to each other. */
function spots(d: Director, fights: Fight[]): { w: number; at: Spot[] } {
  const { box, top, bottom, phone } = d.room();
  const wide = fights.map(units);
  const all = wide.reduce((a, b) => a + b, 0) + (fights.length - 1) * GAP;
  const w = Math.min(phone ? 104 : 136, (box.w - 24) / all / 1.1, (Math.min(top - box.y, box.y + box.h - bottom) - 14) / 1.4 + 20);
  const h = w * 1.4;
  let x = box.x + box.w / 2 - (all * w * 1.1) / 2;
  const at = fights.map((f, i): Spot => {
    const span = wide[i]! * w * 1.1;
    // my creatures always fight from my side of the table
    const below = f.attacker.controller === d.view.you || !f.blockers.some((b) => b.controller === d.view.you);
    const ys = { up: top - h / 2 - 2, down: bottom + h / 2 + 2 };
    const cx = x + span / 2;
    const up = below ? -1 : 1;
    const n = cast(f).length - 1;
    let size = w;
    let blockers = Array.from({ length: n }, (_, k): Pt => ({ x: x + w * 1.1 * (k + 0.5), y: below ? ys.up : ys.down }));
    if (isCrowd(f)) {
      // a crowd stands closer together, in two ranks when it is large; the first blockers stand in front
      size = w * 0.74;
      const rear = n > 8 ? Math.floor(n / 2) : 0;
      const front = n - rear;
      const step = Math.min(size * 1.08, (span - size) / (front - 1));
      const near = below ? top - size * 0.7 - 2 : bottom + size * 0.7 + 2;
      blockers = blockers.map((_, k) => {
        const [i, of] = k < front ? [k, front] : [k - front, rear];
        return { x: cx + (i - (of - 1) / 2) * step, y: near + (k < front ? 0 : up * size * 0.66) };
      });
    }
    x += span + w * GAP * 1.1;
    return { attacker: { x: cx, y: below ? ys.down : ys.up }, blockers, up, size };
  });
  return { w, at };
}

/** Which element each side fights with: the attacker's, and that of the first blocker. */
export const sides = (f: Fight): [Element, Element] => [elementOf(f.attacker), elementOf(f.blockers[0])];

/** The ground the fight is fought on: the table goes dark around it, and each side is lit in the colour of its creature. */
function ground(d: Director, fights: Fight[], w: number, at: Spot[]): void {
  const { box, top, bottom } = d.room();
  const pad = d.show.add('ax-pad', { x: box.x, y: top - w * 1.8 });
  const tall = bottom - top + w * 3.6;
  Object.assign(pad.style, { width: `${box.w}px`, height: `${tall}px` });
  // the middle bar says what is going on, so it stays bright
  pad.style.setProperty('--gap', `${w * 1.8}px`);
  const lights = fights.flatMap((f, i) => {
    const s = at[i]!;
    const wide = units(f) * w * 0.55 + w * 1.5;
    const [a, b] = sides(f);
    const glow = (p: Pt, c: string, r: number) => `radial-gradient(ellipse ${r}px ${w * 1.15}px at ${p.x - box.x}px ${p.y - (top - w * 1.8)}px, ${c}66, ${c}22 55%, #0000)`;
    return [glow(s.attacker, PALETTE[a][0], w * 2.1), glow(d.middle(s.blockers), PALETTE[b][0], wide)];
  });
  pad.style.backgroundImage = [...lights, 'radial-gradient(ellipse 62% 54% at 50% 50%, #000e 0, #000b 50%, #0000 100%)'].join(',');
  void d.show.play(pad, [{ opacity: 0 }, { opacity: 1 }], 300);
  d.standing.extra.push(pad);
  fights.forEach((f, i) => {
    const s = at[i]!;
    const [a, b] = sides(f);
    const here = (p: Pt, wide: number): Box => ({ x: p.x - wide / 2, y: p.y - w * 0.8, w: wide, h: w * 1.6 });
    d.fx.motes(here(s.attacker, w * 2.4), PALETTE[a], 1700);
    d.fx.motes(here(d.middle(s.blockers), w * (units(f) + 1.2)), PALETTE[b], 1700);
  });
}

/** The cards take their places. `fast` when the damage is already in. */
export async function enter(d: Director, fights: Fight[], fast = false): Promise<void> {
  const { w, at } = spots(d, fights);
  ground(d, fights, w, at);
  const ms = fast ? 260 : 460;
  /** Up off the table in an arc, tipped into the turn, and down on its spot with some weight. */
  const jump = (a: Actor, p: Pt) => a.path([
    { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 - 26, s: 1.22, rot: 0, ry: Math.max(-24, Math.min(24, (p.x - a.x) / 14)), rx: 10, lift: 60 },
    { ...p, s: 1, ry: 0, rx: 0, lift: 0 },
  ], [ms * 0.55, ms * 0.45], EASE.io);
  await Promise.all(fights.map(async (f, i) => {
    const s = at[i]!;
    const [mine, theirs] = sides(f);
    const actors = cast(f).map((o, k) => d.card(o, k ? s.size : w));
    const crowd = isCrowd(f);
    const between = Math.min(fast ? 40 : 170, (fast ? 200 : 700) / f.blockers.length);
    for (const o of cast(f)) d.hide(o.id);
    d.standing.fights.set(f.attacker.id, actors);
    const [att, ...blk] = actors as [Actor, ...Actor[]];
    // the rear rank lies underneath
    if (crowd) for (const [k, b] of blk.entries()) if (s.blockers[k]!.y !== s.blockers[0]!.y) att.el.before(b.el);
    att.el.classList.add('ax-red');
    d.fx.trail(att.el, PALETTE[mine], ms * 0.9 / d.show.rate);
    void jump(att, s.attacker).then(() => { if (!d.show.over) d.fx.dust({ x: att.x, y: att.y + att.h * 0.46 }, w); });
    await d.show.wait(fast ? 60 : 220 + i * 80);
    await Promise.all(blk.map(async (b, k) => {
      await d.show.wait(k * between);
      b.el.classList.add('ax-blue');
      await jump(b, s.blockers[k]!);
      if (!crowd) label(b, 'Blocks');
      if (d.show.over) return;
      // the shield comes down in front of the attacker, which gives way a little
      const edge = { x: b.x, y: b.y - s.up * b.h * 0.5 };
      if (!crowd || k % 3 === 0) d.fx.ring(edge, BLUE, w * 0.95, 420, 8, 0.45);
      d.fx.streaks(edge, [BLUE, '#ffffff', PALETTE[theirs][1]], crowd ? 4 : 9, 0.6, { dir: s.up > 0 ? -Math.PI / 2 : Math.PI / 2, fan: 1.3, size: 2.6 });
      void d.show.play(att.el, [{ translate: '0 0' }, { translate: `0 ${-s.up * 9}px` }, { translate: '0 0' }], 240);
    }));
    const more = f.blockers.length - blk.length;
    if (more) label(blk.at(-1)!, `+${more} more`);
    label(att, f.blockers.length > 1 ? `Blocked ×${f.blockers.length}` : 'Blocked');
  }));
}

/** Everything lying around the blow gives a little, less the further away it is. */
export function shove(at: Pt, reach: number, px: number): void {
  let n = 0;
  for (const t of document.querySelectorAll<HTMLElement>('.nx-boards .tile, .seats .tile')) {
    const r = t.getBoundingClientRect();
    const dx = r.left + r.width / 2 - at.x;
    const dy = r.top + r.height / 2 - at.y;
    const far = Math.hypot(dx, dy) || 1;
    if (!r.width || far > reach || ++n > 40) continue;
    const k = px * (1 - far / reach);
    t.animate([{ translate: '0 0' }, { translate: `${(dx / far) * k}px ${(dy / far) * k}px`, offset: 0.25 }, { translate: '0 0' }], { duration: 420, delay: far * 0.25, easing: 'ease-out' });
  }
}

/** A card takes `n` damage: it flashes, is knocked back and shows the number. */
export function hurt(d: Director, a: Actor, n: number, away: number, big: boolean): void {
  if (d.show.over) return;
  const face = a.el.querySelector(':scope > .card');
  if (face) void d.show.play(face, [{ filter: 'brightness(2.8) saturate(.2)' }, { filter: 'none' }], 300);
  d.show.number({ x: a.x, y: a.y }, `−${n}`, n >= 5 ? 'hit-num-huge' : '');
  const y = a.y;
  void a.path([{ y: y + away * (big ? 26 : 16), rx: away * -16, rot: a.rot + (Math.random() * 10 - 5) }, { y: y + away * 8, rx: 0 }], [130, 260]);
}

export async function blow(d: Director, f: FightResult, big: boolean): Promise<void> {
  const actors = d.standing.fights.get(f.attacker.id);
  if (!actors) return;
  const [att, ...blk] = actors as [Actor, ...Actor[]];
  const { show, fx } = d;
  const [mine] = sides(f);
  const home = att.at;
  const up = Math.sign(d.middle(blk.map((b) => b.at)).y - home.y) || -1;
  for (const a of actors) label(a, '');
  const hit = blk.map((b, i) => ({ b, n: f.took[f.blockers[i]!.id] ?? 0 })).filter((x) => x.n > 0);
  // a big attacker goes for its blockers one after the other, so it is plain who takes how much;
  // a small one hits them all at once, and so does one that is up against a crowd
  const crowd = isCrowd(f);
  const far = isRanged(f.attacker);
  const turns = big && !crowd && hit.length > 1 ? hit.slice(0, 3).map((x, i) => (i === 2 ? hit.slice(2) : [x])) : [hit.length ? hit : blk.map((b) => ({ b, n: 0 }))];
  for (const [i, who] of turns.entries()) {
    // the rank that stands closest is the one it runs into
    const goal = { x: d.middle(who.map((x) => x.b.at)).x, y: who.reduce((y, x) => (up < 0 ? Math.max(y, x.b.y) : Math.min(y, x.b.y)), who[0]!.b.y) };
    const lean = Math.max(-16, Math.min(16, (goal.x - att.x) / 8));
    // back and up, then in
    await att.to({ x: att.x - lean, y: home.y - up * (big ? 30 : 20), s: big ? 1.2 : 1.1, rot: -lean / 2, rx: up * 16, ry: lean, lift: big ? 70 : 36 }, big ? (i ? 200 : 320) : 200, EASE.io);
    const target = joined(who.map((x) => around(x.b.at, x.b.w, x.b.h)));
    if (far) {
      void att.to({ x: (att.x + goal.x) / 2, y: home.y + up * 10, s: 1.12, rot: lean / 3, rx: up * -20, ry: 0, lift: 20 }, 150, EASE.out);
      await kinBlow(show, fx, f.attacker, { x: (att.x + goal.x) / 2, y: home.y + up * att.h * 0.3 }, target, { power: big ? 1.2 : 0.8 });
    } else {
      if (big) fx.trail(att.el, PALETTE[mine], 170 / show.rate);
      await att.to({ x: goal.x, y: goal.y - up * att.h * 0.6, s: 1.1, rot: lean / 2, rx: up * -22, ry: 0, lift: 6 }, big ? 130 : 110, EASE.in);
      void kinBlow(show, fx, f.attacker, att.at, target, { power: big ? 1.2 : 0.8 });
    }
    if (!show.over) {
      const point = { x: goal.x, y: goal.y - up * att.h * 0.32 };
      const most = Math.max(...who.map((x) => x.n));
      fx.hit(far ? { x: goal.x, y: goal.y } : point, up * Math.PI / 2, mine, (big ? Math.min(1.5, 0.85 + most * 0.07) : 0.65) * (far ? 0.4 : 0.6));
      shove(point, big ? 460 : 240, big ? 16 : 7);
      if (big) quake(i ? 3 : 5, PALETTE[mine][1]);
    }
    for (const x of who) {
      if (!x.n) continue;
      if (!crowd) { hurt(d, x.b, x.n, up, big); continue; }
      // the blow runs through the crowd from where it lands
      void show.wait(Math.hypot(x.b.x - goal.x, x.b.y - goal.y) * 0.7).then(() => {
        if (!show.over) fx.streaks(x.b.at, PALETTE[mine], 6, 0.7);
        hurt(d, x.b, x.n, up, false);
      });
    }
    // the instant of contact holds
    await show.freeze(big ? 90 : 40);
    await att.to({ x: goal.x, y: far ? home.y : goal.y - up * att.h * 0.84, s: 1.02, rx: 0, rot: 0, lift: 20 }, far ? 260 : 170);
  }
  // and what comes back
  const back = f.took[f.attacker.id];
  if (crowd) await show.wait(260);
  if (back) {
    const from = blk.find((_, i) => !f.dead.includes(f.blockers[i]!.id)) ?? blk[0]!;
    const i = blk.indexOf(from);
    const at = { x: att.x, y: att.y + up * att.h * 0.34 };
    if (big) {
      // a crowd strikes back together
      for (const b of crowd ? blk : [from]) {
        const y = b.y;
        void b.path([{ y: y - up * 26, rx: up * 14 }, { y, rx: 0 }], [110, 240]);
      }
      await show.wait(100);
    }
    await kinBlow(show, fx, f.blockers[i], { x: from.x, y: from.y - up * from.h * 0.3 }, around(att.at, att.w, att.h), { power: big ? 1.2 : 0.8 });
    if (!show.over) fx.hit(at, -up * Math.PI / 2, elementOf(f.blockers[i]), big ? 0.4 : 0.3);
    hurt(d, att, back, -up, false);
  }
  await show.wait(big ? 460 : 280);
}

/** A card breaks along cracks that run out from the blow. Each piece keeps its part of the picture. */
export function shatter(d: Director, a: Actor, from: Pt = a.at, crowd = false): void {
  const face = a.el.querySelector<HTMLElement>(':scope > .card');
  if (!face || d.show.over) return;
  const px = Math.max(20, Math.min(80, 50 + ((from.x - a.x) / a.w) * 100));
  const py = Math.max(20, Math.min(80, 50 + ((from.y - a.y) / a.h) * 100));
  const n = crowd ? 5 : small() ? 6 : 8;
  const cuts = Array.from({ length: n }, (_, i) => ({ a: ((i + Math.random() * 0.6 - 0.3) / n) * Math.PI * 2, r: 20 + Math.random() * 14 }));
  const p = (an: number, r: number) => `${px + Math.cos(an) * r}% ${py + Math.sin(an) * r}%`;
  for (let i = 0; i < n; i++) for (const outer of crowd ? [true] : [false, true]) {
    const c = cuts[i]!;
    const e = { ...cuts[(i + 1) % n]! };
    if (i === n - 1) e.a += Math.PI * 2;
    const m = (c.a + e.a) / 2;
    const bit = d.show.add('ax-card ax-bit', { x: 0, y: 0 });
    const part = face.cloneNode(true) as HTMLElement;
    part.style.filter = 'saturate(.45) brightness(.85)';
    bit.appendChild(part);
    bit.style.width = `${a.w}px`;
    bit.style.height = `${a.h}px`;
    bit.style.clipPath = `polygon(${(outer ? [crowd ? `${px}% ${py}%` : p(c.a, c.r), p(c.a, 170), p(m, 190), p(e.a, 170), ...(crowd ? [] : [p(e.a, e.r)])] : [`${px}% ${py}%`, p(c.a, c.r), p(e.a, e.r)]).join(',')})`;
    bit.style.transformOrigin = `${px + Math.cos(m) * (outer ? 45 : 14)}% ${py + Math.sin(m) * (outer ? 45 : 14)}%`;
    const v = (outer ? 1 : 1.6) * (0.6 + Math.random() * 0.7);
    const go = { x: Math.cos(m) * 80 * v, y: Math.sin(m) * 70 * v };
    const spin = (Math.random() - 0.5) * 220;
    const tip = (Math.random() - 0.5) * 260;
    const pose = (k: number): Keyframe => ({
      transform: `translate(${a.x - a.w / 2 + go.x * k}px, ${a.y - a.h / 2 + go.y * k + 150 * k * k}px) perspective(800px) rotate(${a.rot + spin * k}deg) rotateY(${tip * k}deg) scale(${a.s * (1 - k * 0.25)})`,
      opacity: k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45, offset: k,
    });
    void d.show.flash(bit, [0, 0.2, 0.4, 0.6, 0.8, 1].map(pose), 760 + Math.random() * 300, { easing: 'cubic-bezier(.15,.6,.5,1)' });
  }
}

/** A card that is gone leaves its light behind, which is drawn into the pile it went to. */
async function toPile(d: Director, at: Pt, o: CardView, dest: Exit['dest'], colors: readonly string[], n = 12): Promise<void> {
  const pile = o.isToken ? null : d.pile({ owner: o.owner, dest });
  if (!pile || d.show.over) return d.show.wait(200);
  d.fx.wisps(at, mid(pile), colors, n, 560);
  await d.show.wait(560);
  if (!d.show.over) d.fx.ring(mid(pile), colors[1]!, Math.max(30, pile.w), 360, 4);
}

/** The dead crack and break apart, the others go home. */
export async function after(d: Director, f: FightResult): Promise<void> {
  const actors = d.standing.fights.get(f.attacker.id);
  if (!actors) return;
  const all = [f.attacker, ...f.blockers];
  const [mine, theirs] = sides(f);
  const dead = actors.filter((_, i) => f.dead.includes(all[i]!.id));
  await Promise.all(actors.map(async (a, i) => {
    const o = all[i]!;
    if (!dead.includes(a)) {
      if (dead.length) await d.show.wait(420);
      return goHome(d, a, o);
    }
    a.el.classList.add('ax-dead');
    void d.show.play(a.el, [{ translate: '0 0' }, { translate: '-4px 2px' }, { translate: '4px -2px' }, { translate: '-3px -1px' }, { translate: '0 0' }], 260);
    await d.show.wait(280 + dead.indexOf(a) * Math.min(130, 500 / dead.length));
    const killer = i ? mine : theirs;
    if (!d.show.over) {
      shatter(d, a, { x: a.x, y: a.y + (i ? 1 : -1) * (Math.sign(actors[0]!.y - (actors[1]?.y ?? 0)) || 1) * a.h * 0.25 }, dead.length > SIDE_BY_SIDE);
      d.fx.streaks(a.at, ['#ffffff', PALETTE[killer][2]], 14, 0.9);
      d.fx.smoke(a.at, 5, a.w * 0.3);
    }
    d.hide(o.id, false);
    const at = a.at;
    d.remove(a.el);
    await d.show.wait(240);
    await toPile(d, at, o, 'graveyard', PALETTE[elementOf(o)], dead.length > SIDE_BY_SIDE ? 4 : 12);
  }));
  d.standing.fights.delete(f.attacker.id);
}

async function goHome(d: Director, a: Actor, o: CardView): Promise<void> {
  label(a, '');
  const el = tileEl(o.id);
  const now = d.view.objects[o.id];
  if (el && now?.zone === 'battlefield') {
    const r = el.getBoundingClientRect();
    const turned = r.width > r.height;
    await a.to({ x: r.left + r.width / 2, y: r.top + r.height / 2, s: (turned ? r.height : r.width) / a.w, rot: turned ? 90 : 0, rx: 0, ry: 0, lift: 0 }, 380, EASE.io);
  } else await a.to({ s: 0.7, op: 0, lift: 0 }, 260);
  d.hide(o.id, false);
  d.remove(a.el);
}

/** No damage came: everyone goes home. */
export async function standDown(d: Director): Promise<void> {
  const cards = [...d.standing.fights.values()].flat();
  d.standing.fights.clear();
  const ids = new Map(cards.map((a) => [a, a.el.dataset.card as ObjectId]));
  await Promise.all([clearPads(d), ...cards.map((a) => goHome(d, a, d.view.objects[ids.get(a)!] ?? ({ id: ids.get(a)! } as CardView)))]);
}
export async function clearPads(d: Director): Promise<void> {
  const pads = d.standing.extra;
  d.standing.extra = [];
  await Promise.all(pads.map(async (p) => { await d.show.play(p, [{ opacity: 1 }, { opacity: 0 }], 260); d.remove(p); }));
}

/** The spell itself flies to its target, and the target goes the way the spell says: it breaks, dissolves in light, or is swept away. */
export const FLIGHT = 560;
export async function spellTakes(d: Director, b: Parameters<NonNullable<StyleScenes['removal']>>[1]): Promise<void> {
  const { show, fx } = d;
  const from = d.before.get(`stack:${b.spell.id}`) ?? d.seat(b.spell.controller);
  const phone = d.room().phone;
  const w = phone ? 92 : 112;
  const kind = elementOf(b.card);
  const c = PALETTE[kind];
  // the victims come up off the table, so everybody sees who it is
  const victims = b.victims.map((o) => {
    const a = d.card(o, phone ? 84 : 104, d.before.get(o.id) ?? d.seat(o.controller));
    a.el.classList.add('ax-red');
    const half = a.w * 0.6;
    void a.to({ x: Math.min(Math.max(a.x, half), innerWidth - half), s: 1, rot: 0, lift: 34 }, 300, EASE.back);
    return a;
  });
  const goal = d.middle(victims.map((v) => v.at));
  if (b.card && !b.card.faceDown) {
    const s = d.card({ ...b.card, tapped: false }, w, from);
    s.el.classList.add('ax-gold');
    await s.to({ x: (s.x * 2 + goal.x) / 3, y: (s.y + goal.y) / 2 - 40, s: 1.12, rx: 8, lift: 60 }, 280, EASE.io);
    fx.trail(s.el, c, (FLIGHT - 280) / show.rate);
    await s.to({ ...goal, s: 0.72, rot: 10, rx: -18, lift: 10 }, FLIGHT - 280, EASE.in);
    void s.to({ s: 0.3, op: 0 }, 120).then(() => d.remove(s.el));
  } else await show.wait(FLIGHT);
  if (!show.over) {
    const dir = Math.atan2(goal.y - mid(from).y, goal.x - mid(from).x);
    for (const v of victims) fx.hit(v.at, dir, b.verb === 'Exiled' ? 'W' : kind, 0.8);
    shove(goal, 260, 8);
    show.tag({ x: goal.x, y: Math.max(...victims.map((v) => v.y + v.h / 2)) + 8 }, whyText({ verb: b.verb, by: bare(b.spell.name) }));
  }
  await show.freeze(70);
  await Promise.all(victims.map(async (a, i) => {
    const o = b.victims[i]!;
    const dest = b.exits[i]?.dest ?? 'graveyard';
    const at = a.at;
    if (dest === 'graveyard' || dest === 'gone') {
      a.el.classList.add('ax-dead');
      await show.wait(200);
      shatter(d, a);
      if (!show.over) fx.smoke(at, 5, a.w * 0.3);
      d.remove(a.el);
      await show.wait(200);
      return toPile(d, at, o, dest, PALETTE[elementOf(o)]);
    }
    if (dest === 'exile') {
      if (!show.over) { fx.rays(at, '#ffe9a8', 190, 760); fx.motes({ x: at.x - a.w / 2, y: at.y - a.h / 2, w: a.w, h: a.h }, PALETTE.W, 600); }
      const face = a.el.querySelector(':scope > .card');
      if (face) void show.play(face, [{ filter: 'none' }, { filter: 'brightness(3.4) saturate(0)' }], 480, { fill: 'forwards' });
      await a.to({ y: at.y - 34, s: 0.92, op: 0, lift: 70 }, 620, EASE.in);
      d.remove(a.el);
      return toPile(d, { x: at.x, y: at.y - 34 }, o, dest, PALETTE.W);
    }
    // back to a hand, a library or the command zone: the whole card goes
    const pile = d.pile({ owner: o.owner, dest });
    fx.trail(a.el, PALETTE.U, 480 / show.rate);
    await a.path([{ y: at.y - 40, s: 1.05, ry: 180, lift: 70 }, { ...(pile ? mid(pile) : { x: at.x, y: at.y - 160 }), s: 0.3, ry: 360, op: 0.2, lift: 0 }], [240, 320], EASE.io);
    d.remove(a.el);
  }));
}

// ------------------------------------------------------------------ nobody blocked ----
/** Creatures of one side that get a card of their own when they reach a player. The rest are shown by the board. */
const MOST_STRIKERS = 4;
/** The player's life total, if it is on screen. */
export const face = (pid: string): HTMLElement | null => {
  for (const sel of lifeSel(pid).split(', ')) {
    const el = findEl(sel);
    const r = el?.getBoundingClientRect();
    if (r?.width && r.bottom > 0 && r.top < innerHeight) return el;
  }
  return null;
};
/** Enough to matter: a third of what the player had left, 8 or more, or the end of them. */
export const isBigStrike = (s: Strike): boolean => s.total >= 8 || s.life <= 0 || s.total * 3 >= s.life + s.total || s.hits.some((h) => h.attacker.isCommander);

export function claimStrikes(strikes: Strike[]): void {
  for (const s of strikes) if (face(s.player)) for (const h of s.hits.slice(0, MOST_STRIKERS)) claims.strikes.add(h.attacker.id);
}

/** How a creature gets from its place to the player it hits. */
export type Run = (d: Director, a: Actor, o: CardView, goal: Pt, big: boolean) => Promise<void>;
/** Up over its own place, back a little, then straight at the player. */
const leap: Run = async (d, a, o, goal, big) => {
  const dir = Math.atan2(goal.y - a.y, goal.x - a.x);
  const lean = Math.max(-20, Math.min(20, (goal.x - a.x) / 18));
  await a.path([{ s: 1, rot: 0, rx: 8, lift: 46 }, { x: a.x - Math.cos(dir) * 34, y: a.y - Math.sin(dir) * 34, s: 1.14, rot: -lean / 2, ry: lean, rx: 14, lift: 70 }], [200, big ? 260 : 170], EASE.io);
  d.fx.trail(a.el, PALETTE[elementOf(o)], 230 / d.show.rate);
  await a.to({ x: goal.x - Math.cos(dir) * a.h * 0.56, y: goal.y - Math.sin(dir) * a.h * 0.56, s: 0.9, rot: lean / 2, ry: 0, rx: -20, lift: 8 }, 210, EASE.in);
};

/** Each unblocked creature goes for the player and strikes their life total, which drops as it lands. */
export async function strike(d: Director, b: Parameters<NonNullable<StyleScenes['strike']>>[1], run: Run = leap): Promise<void> {
  const { show, fx } = d;
  if (d.isStanding) await standDown(d);
  for (const s of b.strikes) {
    const r = face(s.player)?.getBoundingClientRect();
    if (!r?.width) { for (const h of s.hits) land(h.attacker.id); continue; }
    const goal = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const phone = d.room().phone;
    const big = isBigStrike(s);
    const w = phone ? 84 : big && s.hits.length === 1 ? 132 : 108;
    await Promise.all(s.hits.slice(0, MOST_STRIKERS).map(async (h, i, l) => {
      const o = h.attacker;
      const el = elementOf(o);
      await show.wait(i * (l.length > 2 ? 170 : 260));
      const a = d.card(o, w);
      d.hide(o.id);
      a.el.classList.add('ax-red');
      const dir = Math.atan2(goal.y - a.y, goal.x - a.x);
      const far = isRanged(o);
      const start = a.at;
      await run(d, a, o, far ? { x: start.x + (goal.x - start.x) * 0.5, y: start.y + (goal.y - start.y) * 0.5 } : goal, big);
      const last = i === l.length - 1;
      const landing = kinBlow(show, fx, o, a.at, around(goal, big ? 170 : 120), { power: big ? 1.2 : 0.8 });
      if (far) await landing;
      if (!show.over) {
        fx.hit(goal, dir, el, (big && last ? Math.min(1.5, 0.9 + h.amount * 0.06) : 0.7) * 0.6);
        shove(goal, big && last ? 420 : 220, big && last ? 14 : 6);
        if (big && last) quake(s.life <= 0 ? 9 : 5, PALETTE[el][1]);
      }
      land(o.id);
      // beside the life total, so the total stays readable while it drops
      if (!show.over) show.number({ x: goal.x + (goal.x > 150 ? -1 : 1) * (phone ? 58 : 78), y: goal.y + i * (phone ? 22 : 32) }, `−${h.amount}`, h.amount >= 5 ? 'hit-num-huge' : '');
      if (l.length === 1 || last) await show.freeze(s.life <= 0 ? 200 : big ? 90 : 40);
      await a.to({ x: a.x - Math.cos(dir) * 80, y: a.y - Math.sin(dir) * 80, s: 1, rot: 0, rx: 0, lift: 40 }, 180);
      await goHome(d, a, o);
    }));
  }
}

/** The card whose trigger resolves steps up for a moment, where it is, in the light of its colour. */
export async function lift(d: Director, id: ObjectId | undefined): Promise<void> {
  const el = id ? tileEl(id) : null;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.width && !d.show.over) {
    const c = PALETTE[elementOf(d.view.objects[id!])];
    d.fx.ring(mid({ x: r.left, y: r.top, w: r.width, h: r.height }), c[1], r.width * 1.1, 520, 5);
    d.fx.motes({ x: r.left, y: r.top, w: r.width, h: r.height }, c, 420);
  }
  await d.show.play(el, [{ scale: '1', filter: 'none' }, { scale: '1.5', filter: 'drop-shadow(0 0 14px #ffd257) brightness(1.15)', offset: 0.35 }, { scale: '1.5', filter: 'drop-shadow(0 0 14px #ffd257)', offset: 0.6 }, { scale: '1', filter: 'none' }], 620, { composite: 'add' });
}

/** Several fights, one just after the other, from taking their places to going home. */
export async function playFights(d: Director, fights: FightResult[], how: typeof blow): Promise<void> {
  if (!fights.every((f) => d.standing.fights.has(f.attacker.id))) {
    if (d.isStanding) await standDown(d);
    await enter(d, fights, true);
  }
  await Promise.all(fights.map(async (f, i) => { await d.show.wait(i * 160); await how(d, f, isBigFight(f)); }));
  await Promise.all([clearPads(d), ...fights.map((f) => after(d, f))]);
  if (d.isStanding) await standDown(d);
}

/** The scenes the styles have in common. */
export const cards: Required<Pick<StyleScenes, 'claim' | 'block' | 'damage' | 'strike' | 'removal' | 'step' | 'rest'>> = {
  claim(b) {
    if (b.kind === 'block' || b.kind === 'damage') claimFight(b.fights, b.kind === 'damage');
    if (b.kind === 'removal') for (const e of b.exits) claims.exits.set(e.id, false);
    if (b.kind === 'removal') claims.flight = FLIGHT;
    if (b.kind === 'strike') claimStrikes(b.strikes);
  },
  async block(d, b) {
    if (d.isStanding) await standDown(d);
    await enter(d, staged(b.fights));
  },
  async damage(d, b) {
    const fights = staged(b.fights);
    await playFights(d, fights, blow);
  },
  strike: (d, b) => strike(d, b),
  removal: spellTakes,
  step: (d, b) => lift(d, b.step.card?.id),
  rest: standDown,
};
