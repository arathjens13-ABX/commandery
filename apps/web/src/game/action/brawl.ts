// "Cards that fight": how a card fights follows from what it can do. One that flies dives out of the air, one with trample
// ploughs through whatever is in front of it, first strike is over before the other side has moved, and so on.
import type { CardView } from '@commandery/shared';
import { findEl, quake, tileEl } from '../BoardMotion';
import { lifeSel } from '../HitFx';
import type { FightResult } from '../scenes';
import type { Director, StyleScenes } from './director';
import { cards, hurt, isCrowd, label, playFights, shove, sides, staged, strike, type Run } from './fight';
import { elementOf, PALETTE } from './fx';
import { around, kinBlow } from './kinFx';
import { EASE, mid, type Actor, type Pt } from './show';

export type Move = 'stab' | 'plough' | 'dive' | 'slam' | 'charge';
const has = (o: CardView, ...words: string[]): boolean => o.keywords.some((k) => words.includes(k.toLowerCase()));

/** How a creature goes in. Of several abilities, the one that says most about this hit. */
export function moveOf(o: CardView): Move {
  if (has(o, 'first strike', 'double strike')) return 'stab';
  if (has(o, 'trample')) return 'plough';
  if (has(o, 'flying')) return 'dive';
  return (o.power ?? 0) >= 6 ? 'slam' : 'charge';
}
/** What its label says while it goes in: the abilities you can see at work. */
export function moveWords(o: CardView): string {
  return ['Double strike', 'First strike', 'Trample', 'Flying', 'Deathtouch', 'Lifelink'].filter((w) => has(o, w.toLowerCase())).slice(0, 2).join(', ');
}

const clamp = (n: number, most: number) => Math.max(-most, Math.min(most, n));
const toward = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x);

/** From where it stands to `goal`, in its own way. Ends at the moment of contact. */
async function goIn(d: Director, a: Actor, o: CardView, goal: Pt, big: boolean): Promise<void> {
  const { show, fx } = d;
  const c = PALETTE[elementOf(o)];
  const dir = toward(a.at, goal);
  const lean = clamp((goal.x - a.x) / 10, 18);
  const down = Math.sin(dir) > 0 ? 1 : -1;
  const back = (px: number): Pt => ({ x: a.x - Math.cos(dir) * px, y: a.y - Math.sin(dir) * px });
  switch (moveOf(o)) {
    case 'stab':
      // drawn back, and there
      await a.to({ ...back(22), s: 1.05, rot: -lean, ry: 26, lift: 24 }, 190, EASE.io);
      fx.trail(a.el, ['#ffffff', c[2]], 90 / show.rate);
      return a.to({ ...goal, s: 1.05, rot: lean / 2, ry: 0, lift: 8 }, 75, EASE.in);
    case 'plough': {
      // scrapes the ground twice, then comes low and does not stop
      const { x, y } = a;
      for (let i = 0; i < 2; i++) {
        fx.dust({ x: a.x, y: a.y + a.h * 0.45 }, a.w);
        await a.path([{ y: y - Math.sin(dir) * 16, rot: i ? 4 : -4, lift: 6 }, { y, rot: 0 }], [100, 80]);
      }
      Object.assign(a, { x, y });
      fx.trail(a.el, ['#c9a77a', c[0], c[1]], 260 / show.rate);
      return a.to({ ...goal, s: 1.16, rx: down * 14, lift: 4 }, big ? 260 : 210, EASE.in);
    }
    case 'dive':
      // straight up, out of reach, a breath, and down
      await a.to({ ...back(14), s: big ? 1.42 : 1.28, rx: -10, ry: lean, rot: -lean / 3, lift: 130 }, 340, EASE.out);
      await a.to({ x: (a.x * 3 + goal.x) / 4, lift: 145 }, 120, EASE.lin);
      fx.trail(a.el, c, 170 / show.rate);
      return a.to({ ...goal, s: 0.98, rx: down * -26, ry: 0, rot: lean / 2, lift: 2 }, 160, EASE.in);
    case 'slam':
      // jumps, turns flat over its victim and comes down with all its weight
      await a.to({ x: (a.x + goal.x) / 2, y: (a.y + goal.y) / 2 - 24, s: 1.4, rot: -lean, rx: down * -20, lift: 105 }, 380, EASE.out);
      return a.to({ ...goal, s: 1.12, rot: 0, rx: 0, lift: 0 }, 130, EASE.in);
    default:
      await a.to({ ...back(26), s: 1.1, rot: -lean / 2, rx: down * -14, lift: 40 }, 210, EASE.io);
      fx.trail(a.el, c, 130 / show.rate);
      return a.to({ ...goal, s: 1.06, rot: lean / 2, rx: down * 18, lift: 6 }, 120, EASE.in);
  }
}

/** What the blow looks like where it lands: the colour of the card, and on top of it what it can do. */
function contact(d: Director, at: Pt, dir: number, o: CardView, power: number, w: number): void {
  const { fx } = d;
  const c = PALETTE[elementOf(o)];
  const move = moveOf(o);
  const reach = w * 0.45;
  void kinBlow(d.show, fx, o, { x: at.x - Math.cos(dir) * reach, y: at.y - Math.sin(dir) * reach }, around({ x: at.x + Math.cos(dir) * reach, y: at.y + Math.sin(dir) * reach }, w * 1.15, w * 1.5), { power });
  fx.hit(at, dir, elementOf(o), power * 0.6);
  if (move === 'stab') fx.slash(at, dir + 0.35, w * 2.1, '#ffffff', 260, 16);
  if (move === 'slam' || move === 'dive') { fx.ring(at, c[2], w * 2, 620, 10, 0.42); fx.dust(at, w * 1.5); }
  if (has(o, 'deathtouch')) { fx.smoke(at, 9, w * 0.35, '#1d3a14', 0.55); fx.burst(at, ['#8dff5a', '#b98cff', '#4f1d7a'], 16, 0.35, { g: -0.0001 }); }
}
/** Life drawn out of the wound, to the player who gets it. */
function drains(d: Director, at: Pt, o: CardView): void {
  if (!has(o, 'lifelink')) return;
  const r = findEl(lifeSel(o.controller))?.getBoundingClientRect();
  if (r?.width) d.fx.wisps(at, mid({ x: r.left, y: r.top, w: r.width, h: r.height }), PALETTE.W, 9, 620);
}

/** One fight. Both sides take their damage in the same clash, as the rules have it, unless one of them is quicker. */
export async function brawl(d: Director, f: FightResult, big: boolean): Promise<void> {
  const actors = d.standing.fights.get(f.attacker.id);
  if (!actors) return;
  const [att, ...blk] = actors as [Actor, ...Actor[]];
  const { show, fx } = d;
  const me = f.attacker;
  const move = moveOf(me);
  const [mine] = sides(f);
  const homes = blk.map((b) => b.at);
  const up = Math.sign(d.middle(homes).y - att.y) || -1;
  const start = att.at;
  const crowd = isCrowd(f);
  // out of the air it comes down on top of them
  const above = move === 'dive' || move === 'slam';
  if (above) att.el.style.zIndex = '2';
  const quick = has(me, 'first strike', 'double strike');
  for (const a of actors) label(a, '');
  const words = moveWords(me);
  if (words) label(att, words);
  const all = blk.map((b, i) => ({ b, o: f.blockers[i]!, n: f.took[f.blockers[i]!.id] ?? 0 }));
  const hit = all.filter((x) => x.n > 0);
  const turns = big && !crowd && hit.length > 1 ? hit.slice(0, 3).map((x, i) => (i === 2 ? hit.slice(2) : [x])) : [hit.length ? hit : all];
  const back = f.took[me.id] ?? 0;
  /** The blockers get theirs in: with the last clash, or after it when the attacker was too quick for them. */
  const strikeBack = () => {
    if (!back || show.over) return;
    const who = all.find((x) => has(x.o, 'deathtouch')) ?? all.find((x) => !f.dead.includes(x.o.id)) ?? all[0]!;
    const at = { x: att.x, y: att.y + up * att.h * 0.3 };
    contact(d, at, (-up * Math.PI) / 2, who.o, 0.6, who.b.w * 0.8);
    for (const x of all) drains(d, at, x.o);
    hurt(d, att, back, -up, false);
  };

  for (const [i, who] of turns.entries()) {
    const last = i === turns.length - 1;
    const near = { x: d.middle(who.map((x) => x.b.at)).x, y: who.reduce((y, x) => (up < 0 ? Math.max(y, x.b.y) : Math.min(y, x.b.y)), who[0]!.b.y) };
    // the blockers do not wait for it: they come forward and the two sides meet
    const meet = quick ? 0 : att.h * 0.2;
    const goal = { x: near.x, y: near.y - up * (att.h * (above ? 0.36 : 0.62) + meet) };
    const run = goIn(d, att, me, goal, big);
    if (meet) for (const x of who) void x.b.path([{ y: x.b.y + up * 12, rx: up * -10, lift: 20 }, { y: x.b.y - up * (meet - 12), rx: up * 14, lift: 8 }], [above ? 380 : 220, 130], EASE.io);
    await run;
    const point = { x: goal.x, y: goal.y + up * att.h * (above ? 0.2 : 0.36) };
    if (!show.over) {
      const most = Math.max(...who.map((x) => x.n));
      contact(d, point, (up * Math.PI) / 2, me, big ? Math.min(1.5, 0.85 + most * 0.07) : 0.65, att.w);
      drains(d, point, me);
      shove(point, big ? (move === 'slam' ? 620 : 460) : 240, big ? (move === 'slam' ? 24 : 16) : 7);
      if (big) quake(i ? 3 : 5, PALETTE[mine][1]);
    }
    for (const x of who) if (x.n) {
      if (crowd) void show.wait(Math.hypot(x.b.x - goal.x, x.b.y - goal.y) * 0.7).then(() => hurt(d, x.b, x.n, up, false));
      else hurt(d, x.b, x.n, up, big);
    }
    if (last && !quick) strikeBack();
    await show.freeze(big ? 100 : 45);
    if (show.over) break;
    if (move === 'plough') {
      // straight on, with whoever is in the way
      const far = att.h * (big ? 0.34 : 0.22);
      fx.dust({ x: att.x, y: att.y + att.h * 0.3 }, att.w * 1.4);
      for (const x of who) void x.b.to({ y: x.b.y + up * far, rot: x.b.rot + (x.b.x < att.x ? -9 : 9) }, 260);
      await att.to({ y: att.y + up * far, lift: 6 }, 260);
    } else if (move === 'stab' && has(me, 'double strike')) {
      await att.to({ y: att.y - up * 34, rot: 8 }, 90);
      await att.to({ y: goal.y, rot: -6 }, 70, EASE.in);
      if (!show.over) fx.slash(point, (up * Math.PI) / 2 - 0.5, att.w * 2.1, '#ffffff', 260, 16);
    }
    // and off again, spun round a little by the clash
    await att.to({ x: last ? (start.x + goal.x) / 2 : goal.x, y: start.y + up * 6, s: 1, rot: clamp((start.x - goal.x) / 20, 6), rx: 0, ry: 0, lift: 12 }, move === 'stab' ? 130 : 200);
  }
  if (quick) {
    if (crowd) await show.wait(200);
    // whoever is still standing answers now
    if (back) for (const x of all) if (!f.dead.includes(x.o.id) || crowd) { const y = x.b.y; void x.b.path([{ y: y - up * 34, rx: up * 14 }, { y, rx: 0 }], [130, 240]); }
    if (back) await show.wait(120);
    strikeBack();
  }
  label(att, '');
  att.el.style.zIndex = '';
  // the survivors show what they have been through until they are back in their places
  for (const [i, a] of actors.entries()) {
    const o = [me, ...f.blockers][i]!;
    if (f.took[o.id] && !f.dead.includes(o.id)) a.el.classList.add('ax-scar');
  }
  await show.wait(big ? 480 : 300);
}

/** The same ways of going in, against a player. */
const run: Run = (d, a, o, goal, big) => {
  const words = moveWords(o);
  if (words) label(a, words);
  const dir = toward(a.at, goal);
  return goIn(d, a, o, { x: goal.x - Math.cos(dir) * a.h * 0.56, y: goal.y - Math.sin(dir) * a.h * 0.56 }, big);
};

export const brawlers: StyleScenes = {
  ...cards,
  damage: (d, b) => playFights(d, staged(b.fights), brawl),
  strike: (d, b) => strike(d, b, run),
  /** The card whose trigger resolves jumps and comes down on the table with a thump. */
  async step(d, b) {
    const el = b.step.card && tileEl(b.step.card.id);
    const r = el?.getBoundingClientRect();
    if (!el || !r?.width) return;
    await d.show.play(el, [{ translate: '0 0', scale: '1' }, { translate: '0 -26px', scale: '1.35', offset: 0.55, easing: EASE.in }, { translate: '0 0', scale: '1' }], 360, { composite: 'add' });
    if (d.show.over) return;
    const at = { x: r.left + r.width / 2, y: r.bottom };
    d.fx.ring({ ...at, y: at.y - 6 }, PALETTE[elementOf(b.step.card)][1], r.width * 1.3, 480, 6, 0.4);
    d.fx.dust(at, r.width * 1.4);
    shove(at, 170, 6);
    await d.show.wait(140);
  },
};
