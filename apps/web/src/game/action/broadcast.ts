// "Match broadcast": big fights are played on a floodlit pitch, with a scoreboard, a marker pen, a replay from the other
// camera and a red card for whoever dies. Removal goes to the video review, and several fights at once are shown side by side.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare, who } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import { nameOf, names, type Look, type Stage } from './set';
import { doing } from './words';
import { EASE, type Pt } from './show';

const NS = 'http://www.w3.org/2000/svg';
const line = (parent: HTMLElement, tag: string, text: string, cls = ''): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  parent.appendChild(e);
  return e;
};
/** Something drawn by hand with a yellow marker, in window coordinates. It fades by itself. */
function pen(s: Stage, path: string, box: { x: number; y: number; w: number; h: number }, stay: number): void {
  if (s.show.over) return;
  const e = document.createElementNS(NS, 'svg');
  e.setAttribute('class', 'live-pen');
  e.setAttribute('viewBox', '0 0 100 100');
  e.setAttribute('preserveAspectRatio', 'none');
  e.innerHTML = `<path pathLength="100" vector-effect="non-scaling-stroke" d="${path}"/>`;
  Object.assign(e.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
  s.d.layer.appendChild(e);
  void s.show.play(e.firstElementChild!, [{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], 380, { easing: 'ease-in-out' }).then(() => s.show.wait(stay)).then(() => s.show.play(e, [{ opacity: 1 }, { opacity: 0 }], 180)).then(() => e.remove());
}
const CIRCLE = 'M70 6 C30 -6 -2 22 3 55 C8 92 48 104 78 90 C106 74 104 22 62 7 C50 3 40 5 34 9';
function mark(s: Stage, el: HTMLElement, stay = 800): void {
  const r = el.getBoundingClientRect();
  pen(s, CIRCLE, { x: r.left - r.width * 0.2, y: r.top - r.height * 0.1, w: r.width * 1.4, h: r.height * 1.2 }, stay);
}

interface Spot { x: number; z: number; y?: number; ry?: number; rx?: number; s?: number }
interface Player { o?: CardView; el: HTMLElement; at: Spot; shadow: HTMLElement }
interface Camera { x?: number; y?: number; z?: number; rx: number; ry: number }
const WIDE: Camera = { rx: -24, ry: 0 };

const stand = ({ x, z, y = 0, ry = 0, rx = 0, s = 1 }: Spot) => `translate3d(${x}px, ${-y}px, ${z}px) rotateY(${ry}deg) rotateX(${rx}deg) scale(${s})`;
const ground = ({ x, z, s = 1 }: Spot) => `translate3d(${x}px, 0, ${z}px) rotateX(90deg) scale(${s})`;

/** The pitch, its cameras and everybody on it. Cards stand upright on the grass. */
class Pitch {
  readonly world: HTMLElement;
  players = new Map<string, Player>();
  /** How far from the middle a side may stand, and how large everything is drawn. */
  readonly reach: number;
  private readonly size: number;
  private camera: Camera = WIDE;
  constructor(readonly s: Stage) {
    this.size = Math.min(1.3, s.h / (s.phone ? 465 : 530));
    this.reach = Math.min(330, s.w / this.size / 2 - 95);
    s.put('live-sky');
    this.world = s.put('live-world');
    s.put('live-turf', {}, '', this.world);
    s.put('live-stand', {}, '', this.world);
    s.put('live-boards', {}, '', this.world);
    s.put('live-net', {}, '', this.world).style.transform = `translate3d(${this.reach + 60}px, 0, 0) rotateY(-68deg)`;
    this.world.style.transform = this.view(WIDE);
    s.put('live-beams');
  }
  private view({ x = 0, y = 0, z = 0, rx, ry }: Camera): string {
    return `scale(${this.size}) translateZ(${z}px) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(${-x}px, ${-y}px, 0)`;
  }
  /** Each half of the stands wears the colour of its side. */
  fans(left: CardView | undefined, right: CardView | undefined): void {
    this.world.style.setProperty('--home', PALETTE[elementOf(left)][0]);
    this.world.style.setProperty('--away', PALETTE[elementOf(right)][0]);
  }
  /** The crowd jumps up. */
  cheer(): void {
    const e = this.world.querySelector('.live-stand');
    if (e) void this.s.show.play(e, [0, 7, 0, 5, 0].map((y) => ({ translate: `0 ${-y}px` })), 520, { easing: 'ease-in-out' });
  }
  look(to: Camera, ms: number, easing: string = EASE.io): Promise<void> {
    const from = this.view(this.camera);
    this.camera = to;
    this.world.style.transform = this.view(to);
    return ms ? this.s.show.play(this.world, [{ transform: from }, { transform: this.view(to) }], ms, { easing }) : Promise.resolve();
  }
  add(id: string, o: CardView | undefined, at: Spot): Player {
    const shadow = this.s.put('live-shadow', { transform: ground(at) }, '', this.world);
    const el = o ? this.s.card(o, 'live-card', { transform: stand(at) }, this.world) : this.s.put('live-card', { transform: stand(at) }, '', this.world);
    const p = { o, el, at, shadow };
    this.players.set(id, p);
    return p;
  }
  move(p: Player, to: Partial<Spot>, ms: number, easing: string = EASE.out): Promise<void> {
    const from = p.at;
    p.at = { ...from, ...to };
    p.el.style.transform = stand(p.at);
    p.shadow.style.transform = ground(p.at);
    void this.s.show.play(p.shadow, [{ transform: ground(from) }, { transform: ground(p.at) }], ms, { easing });
    return this.s.show.play(p.el, [{ transform: stand(from) }, { transform: stand(p.at) }], ms, { easing });
  }
  /** Where a player's chest is in the window. */
  chest(p: Player): Pt { return this.s.at(p.el, 0.5, 0.42); }
}
const pitches = new WeakMap<Stage, Pitch>();
const pitch = (s: Stage): Pitch => {
  let p = pitches.get(s);
  if (!p) pitches.set(s, (p = new Pitch(s)));
  return p;
};

// ---------------------------------------------------------------- the pictures over the picture ----
/** The scoreboard: damage dealt against damage taken. */
function board(s: Stage, left: string, right: string, a: string | number = 0, b: string | number = 0): { set(a: string | number, b: string | number): void } {
  s.parts.board?.remove();
  const el = (s.parts.board = s.put('live-board'));
  line(el, 'span', left);
  const l = line(el, 'b', `${a}`);
  const r = line(el, 'b', `${b}`);
  line(el, 'span', right);
  void s.show.play(el, [{ transform: 'translateY(-60px)' }, { transform: 'none' }], 260);
  const set = (e: HTMLElement, v: string | number) => {
    if (e.textContent === `${v}`) return;
    e.textContent = `${v}`;
    void s.show.play(e, [{ transform: 'scale(1.7)', background: '#fff' }, { transform: 'none' }], 380);
  };
  return { set: (x, y) => { set(l, x); set(r, y); } };
}
function badge(s: Stage, text: 'Live' | 'Replay' | 'Review'): void {
  s.parts.badge?.remove();
  s.parts.badge = s.put(`live-badge live-badge-${text.toLowerCase()}`, {}, text);
}
/** The strip at the bottom that says what is happening. */
function lower(s: Stage, small: string, big: string): void {
  s.parts.lower?.remove();
  const el = (s.parts.lower = s.put('live-lower'));
  line(el, 'small', small);
  line(el, 'b', big);
  void s.show.play(el, [{ transform: 'translateX(-40px)', clipPath: 'inset(0 100% 0 0)' }, { transform: 'none', clipPath: 'inset(0 0 0 0)' }], 280);
}
/** A band sweeps across; `behind` happens while it hides the picture. */
async function wipe(s: Stage, text: string, behind: () => void): Promise<void> {
  const w = s.put('live-wipe', {}, text);
  await s.show.play(w, [{ transform: 'translateX(-110%)' }, { transform: 'none' }], 220, { easing: EASE.io });
  behind();
  await s.show.wait(110);
  void s.show.flash(w, [{ transform: 'none' }, { transform: 'translateX(110%)' }], 240, { easing: EASE.io });
}

// ---------------------------------------------------------------- the match ----
const MOST = (s: Stage) => (s.phone ? 8 : 15);
/** The defenders' formation: a few stand wide apart, a crowd in ranks behind each other. */
function formation(n: number, reach: number): Spot[] {
  if (n <= 3) return Array.from({ length: n }, (_, i) => ({ x: n === 1 ? reach * 0.72 : reach * (0.4 + (0.62 * i) / (n - 1)), z: n === 1 ? 0 : [-70, 70, -70][i]! }));
  const rank = Math.min(5, Math.ceil(n / Math.ceil(n / 5)));
  const ranks = Math.ceil(n / rank);
  return Array.from({ length: n }, (_, i) => ({ x: reach * 0.12 + ((reach * 1.02) / Math.max(1, rank - 1)) * (i % rank), z: 120 - (Math.floor(i / rank) * 300) / Math.max(1, ranks - 1), s: 0.6 }));
}
const took = (f: FightResult, o: CardView) => f.took[o.id] ?? 0;
const sum = (f: FightResult) => f.blockers.reduce((n, o) => n + took(f, o), 0);

async function lineUp(s: Stage, f: Fight, fast: boolean): Promise<void> {
  const p = pitch(s);
  p.fans(f.attacker, f.blockers[0]);
  badge(s, 'Live');
  board(s, nameOf(f.attacker), f.blockers.length > 1 ? `${f.blockers.length} blockers` : nameOf(f.blockers[0]!));
  p.world.style.transform = '';
  void p.look({ rx: -34, ry: -12, z: -240 }, 0);
  void p.look(WIDE, fast ? 650 : 1100);
  const a = p.add(f.attacker.id, f.attacker, { x: -p.reach - 420, z: 0, ry: 18 });
  lower(s, 'Attacking', `${nameOf(f.attacker)}${f.attacker.power === undefined ? '' : `, ${f.attacker.power} power`}`);
  await p.move(a, { x: -p.reach * 0.8, ry: 10 }, fast ? 340 : 520);
  await s.show.wait(fast ? 40 : 200);
  const shown = f.blockers.slice(0, MOST(s));
  const spots = formation(shown.length, p.reach);
  const bs = shown.map((o, i) => p.add(o.id, o, { ...spots[i]!, x: spots[i]!.x + p.reach + 420, ry: -18 }));
  lower(s, f.blockers.length > 1 ? `${f.blockers.length} blockers` : 'The block', names(f.blockers));
  if (f.blockers.length > shown.length) s.parts.more = s.put('live-more', {}, `+${f.blockers.length - shown.length} more`);
  await Promise.all(bs.map(async (b, i) => { await s.show.wait(i * (bs.length > 3 ? 35 : 110)); await p.move(b, { x: spots[i]!.x, ry: -10 }, 460); }));
  if (bs.length <= 3) for (const b of bs) mark(s, b.el, fast ? 250 : 900);
  await s.show.wait(fast ? 220 : 550);
}

/** One charge: the attacker runs in, everyone it damages goes flying, and the score goes up. */
async function charge(p: Pitch, a: Player, targets: { p: Player; n: number }[], kind: Kind, hard: number, scored: () => void): Promise<void> {
  const { s } = p;
  const home = { ...a.at };
  const first = targets[0]!.p;
  const goal = { x: Math.min(...targets.map((t) => t.p.at.x)) - (first.at.s === undefined ? 118 : 90), z: targets.length > 1 ? 40 : first.at.z + 6 };
  await p.move(a, { x: home.x - 46, ry: 26, rx: -8 }, 200, EASE.io);
  if (!s.show.over) s.d.fx.trail(a.el, PALETTE[kind], 240 / s.show.rate);
  await p.move(a, { ...goal, ry: -8, rx: 10 }, 190, EASE.in);
  scored();
  p.cheer();
  for (const [i, t] of targets.entries()) {
    const at = p.chest(t.p);
    if (!s.show.over) {
      if (i < 5) s.d.fx.hit(at, 0, kind, targets.length > 3 ? 0.6 : hard);
      s.show.number({ x: at.x + 10, y: at.y - 40 }, `−${t.n}`);
    }
    const was = { ...t.p.at };
    void p.move(t.p, { x: was.x + 54, y: 16, ry: 34, rx: -14 }, 130).then(() => p.move(t.p, { ...was, y: 0 }, 420, EASE.back));
  }
  s.shake(4 + hard * 3);
  await s.show.freeze(80 + hard * 50);
  await p.move(a, home, 300, EASE.io);
}
/** The blockers hit back. */
async function answer(p: Pitch, a: Player, bs: Player[], n: number, kind: Kind, scored: () => void): Promise<void> {
  const { s } = p;
  const homes = bs.map((b) => ({ ...b.at }));
  const wide = Math.min(3, bs.length);
  await Promise.all(bs.map((b, i) => p.move(b, { x: a.at.x + 110 + (i % wide) * 34, z: (i % wide) * 26 - 20, ry: 8, rx: 10 }, 230, EASE.in)));
  scored();
  const at = p.chest(a);
  if (!s.show.over) {
    s.d.fx.hit(at, Math.PI, kind, 1);
    s.show.number({ x: at.x - 6, y: at.y - 40 }, `−${n}`);
  }
  s.shake(6);
  const was = { ...a.at };
  void p.move(a, { x: was.x - 50, y: 12, ry: -30, rx: -14 }, 130).then(() => p.move(a, { ...was, y: 0 }, 420, EASE.back));
  await s.show.freeze(110);
  await Promise.all(bs.map((b, i) => p.move(b, homes[i]!, 320, EASE.io)));
}

/** The referee shows a red card, and off they go. */
async function sentOff(p: Pitch, x: Player): Promise<void> {
  const { s } = p;
  const at = s.at(x.el, 0.5, 0);
  const red = s.d.show.add('live-red', { x: at.x, y: at.y - 8 });
  void s.show.flash(red, [{ opacity: 0, transform: 'translateY(26px) rotate(-30deg)' }, { opacity: 1, transform: 'translateY(-14px) rotate(8deg)', offset: 0.22 }, { opacity: 1, transform: 'translateY(-14px) rotate(4deg)', offset: 0.8 }, { opacity: 0, transform: 'translateY(-26px)' }], 1000);
  await s.show.wait(330);
  void s.show.play(x.el.firstElementChild ?? x.el, [{ filter: 'none' }, { filter: 'grayscale(1) brightness(.6)' }], 260, { fill: 'forwards' });
  await p.move(x, { rx: -86, y: 3 }, 330, EASE.in);
  const down = s.at(x.el);
  if (!s.show.over) s.d.fx.dust(down, 70, '#8fae7c');
  s.shake(2);
  await s.show.wait(140);
  x.shadow.style.opacity = '0';
  x.el.style.opacity = '0';
  await s.show.play(x.el, [{ opacity: 1 }, { opacity: 0 }], 260);
}

/** The goal: a player whose creatures did not get in the way. */
async function goal(s: Stage, x: Strike): Promise<void> {
  const p = pitch(s);
  const view = s.d.view;
  const name = who(view, x.player);
  let life = x.life + x.total;
  p.world.classList.add('live-goal');
  badge(s, 'Live');
  const score = board(s, name, 'life', life, '');
  const keeper = p.add('keeper', Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player), { x: p.reach * 0.95, z: -10, ry: -22 });
  p.fans(x.hits[0]!.attacker, keeper.o);
  const team = x.hits.slice(0, s.phone ? 4 : 6);
  void p.look({ rx: -30, ry: 14, z: -200 }, 0);
  void p.look(WIDE, 900);
  lower(s, 'Nobody in the way', x.hits.length > 1 ? `${names(x.hits.map((h) => h.attacker))} on goal` : `${nameOf(x.hits[0]!.attacker)} is through on goal`);
  const runners = team.map((h, i) => p.add(h.attacker.id, h.attacker, { x: -p.reach - 400, z: team.length === 1 ? 0 : -150 + (300 * i) / (team.length - 1), ry: 16, s: team.length > 2 ? 0.75 : 1 }));
  await Promise.all(runners.map(async (r, i) => { await s.show.wait(i * 80); await p.move(r, { x: -p.reach * 0.75 }, 460); }));
  await s.show.wait(380);
  for (const [i, h] of team.entries()) {
    const last = i === team.length - 1;
    const landed = last ? x.hits.slice(i) : [h];
    const n = landed.reduce((m, y) => m + y.amount, 0);
    if (last) void p.look({ rx: -12, ry: 20, x: p.reach * 0.6, y: -60, z: 170 }, 480);
    await charge(p, runners[i]!, [{ p: keeper, n }], elementOf(h.attacker), last ? 1.4 : 0.8, () => {
      for (const y of landed) land(y.attacker.id);
      life -= n;
      score.set(life, '');
      const net = p.world.querySelector('.live-net');
      if (net) void s.show.play(net, [{ rotate: 'y 0deg' }, { rotate: 'y 9deg', offset: 0.25 }, { rotate: 'y -4deg', offset: 0.6 }, { rotate: 'y 0deg' }], 620);
      lower(s, `${x.total} damage`, x.life <= 0 ? `Full time: ${doing(view, x.player, 'is')} out` : `${doing(view, x.player, 'goes')} from ${x.life + x.total} to ${x.life}`);
    });
  }
  if (x.life <= 0) await sentOff(p, keeper);
  await s.show.wait(750);
}

/** Side by side, "around the grounds": each fight has a picture and a score of its own. */
interface Ground { el: HTMLElement; a: HTMLElement; bs: { o: CardView; el: HTMLElement }[]; score: HTMLElement }
const grounds = new WeakMap<Stage, Map<string, Ground>>();
function venue(s: Stage, grid: HTMLElement, f: Fight): Ground {
  const el = s.put('live-ground', {}, '', grid);
  const a = s.card(f.attacker, 'live-mini', {}, el);
  const score = s.put('live-score', {}, '0 – 0', el);
  const side = s.put('live-side', {}, '', el);
  const bs = f.blockers.slice(0, 3).map((o) => ({ o, el: s.card(o, 'live-mini', {}, side) }));
  if (f.blockers.length > 3) s.put('live-plus', {}, `+${f.blockers.length - 3}`, side);
  return { el, a, bs, score };
}

export const broadcast: Look = {
  cls: 'live',
  block: lineUp,
  async hit(s, f) {
    const p = pitch(s);
    const a = p.players.get(f.attacker.id);
    if (!a) return;
    const mine = elementOf(f.attacker);
    const back = took(f, f.attacker);
    const score = board(s, nameOf(f.attacker), f.blockers.length > 1 ? `${f.blockers.length} blockers` : nameOf(f.blockers[0]!));
    const on = f.blockers.flatMap((o) => { const b = p.players.get(o.id); return b && took(f, o) ? [{ p: b, n: took(f, o) }] : []; });
    const waves = on.length > 3 ? [on] : on.map((t) => [t]);
    let dealt = 0;
    for (const w of waves) {
      const n = waves.length === 1 ? sum(f) : w.reduce((x, t) => x + t.n, 0);
      await charge(p, a, w, mine, Math.min(1.4, 0.8 + n * 0.07), () => {
        dealt += n;
        score.set(dealt, 0);
        lower(s, `${n} damage`, w.length > 1 ? `to ${names(w.map((t) => t.p.o!))}` : `to ${nameOf(w[0]!.p.o!)}`);
      });
    }
    const strong = f.blockers.filter((o) => (o.power ?? 0) > 0);
    if (back) {
      await answer(p, a, strong.flatMap((o) => p.players.get(o.id) ?? []), back, elementOf(strong[0] ?? f.blockers[0]), () => {
        score.set(dealt, back);
        lower(s, `${back} damage back`, `to ${nameOf(f.attacker)}`);
      });
    }
    // a second look at the best moment, slowly and from down on the grass; not when more is waiting
    const best = [...on].sort((x, y) => y.n - x.n)[0];
    if (!best || s.show.over || s.show.rate > 1) return s.show.wait(250);
    await wipe(s, 'Replay', () => {
      badge(s, 'Replay');
      void p.look({ rx: -5, ry: 38, x: best.p.at.x * 0.45, y: -70, z: 150 }, 0);
      s.el.classList.add('live-slow');
    });
    const fatal = f.dead.includes(best.p.o!.id);
    lower(s, `${best.n} damage`, fatal ? `enough to kill ${nameOf(best.p.o!)}` : `${nameOf(best.p.o!)} survives it`);
    void p.look({ rx: -8, ry: 26, x: best.p.at.x * 0.6, y: -80, z: 230 }, 1500, 'linear');
    mark(s, best.p.el, 500);
    await s.show.wait(160);
    s.show.speed(0.55);
    await charge(p, a, [best], mine, 1.1, () => {});
    // whatever came in meanwhile sets the pace again
    if (s.show.rate === 0.55) s.show.speed(1);
    await wipe(s, 'Live', () => {
      badge(s, 'Live');
      s.el.classList.remove('live-slow');
      void p.look(WIDE, 0);
    });
  },
  async end(s, f) {
    const p = pitch(s);
    const out = [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id));
    lower(s, out.length ? 'Sent off' : 'Full time', out.length ? names(out) : 'Nobody dies');
    await Promise.all(out.flatMap((o) => p.players.get(o.id) ?? []).map(async (x, i) => { await s.show.wait(Math.min(i * 130, 500)); await sentOff(p, x); }));
    const a = p.players.get(f.attacker.id);
    if (a && out.length && !f.dead.includes(f.attacker.id)) {
      lower(s, 'Still standing', nameOf(f.attacker));
      await p.look({ rx: -14, ry: -10, x: a.at.x, y: -40, z: 170 }, 480);
      return s.show.wait(320);
    }
    await s.show.wait(out.length ? 350 : 800);
  },
  async together(s, fights, results) {
    let all = grounds.get(s);
    if (!all) {
      badge(s, 'Live');
      const cols = s.phone ? Math.min(2, fights.length) : fights.length > 3 ? Math.ceil(fights.length / 2) : fights.length;
      const rows = Math.ceil(fights.length / cols);
      const grid = s.put('live-grid', { gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` });
      const most = Math.max(...fights.map((f) => Math.min(3, f.blockers.length)));
      grid.style.setProperty('--w', `${Math.floor(Math.min((s.w / cols - 30) / (1.9 + (most - 1) * 0.55), ((s.h - 170) / rows - 20) / 1.4, 150))}px`);
      all = new Map(fights.map((f) => [f.attacker.id, venue(s, grid, f)]));
      grounds.set(s, all);
      lower(s, 'Around the grounds', `${fights.length} fights at once`);
      await Promise.all([...all.values()].map(async (g, i) => { await s.show.wait(i * 90); await s.show.play(g.el, [{ opacity: 0, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 260); }));
      await s.show.wait(results ? 400 : 750);
    }
    if (!results) return;
    await Promise.all(results.map(async (f, i) => {
      const g = all.get(f.attacker.id);
      if (!g) return;
      await s.show.wait(i * 240);
      void s.show.play(g.a, [{ transform: 'none' }, { transform: 'translateX(-14%) rotate(-5deg)', offset: 0.35 }, { transform: 'translateX(52%) rotate(5deg)', offset: 0.55 }, { transform: 'none' }], 620, { easing: 'linear' });
      await s.show.wait(330);
      const blow = (el: HTMLElement, n: number, kind: Kind, dir: 1 | -1) => {
        if (!n || s.show.over) return;
        const at = s.at(el, 0.5, 0.42);
        s.d.fx.hit(at, dir > 0 ? 0 : Math.PI, kind, 0.6);
        s.show.number(at, `−${n}`);
        void s.show.play(el, [{ transform: 'none' }, { transform: `translateX(${dir * 12}%) rotate(${dir * 9}deg)`, offset: 0.25 }, { transform: 'none' }], 420);
      };
      for (const b of g.bs) blow(b.el, took(f, b.o), elementOf(f.attacker), 1);
      g.score.textContent = `${sum(f)} – 0`;
      s.shake(3);
      await s.show.wait(260);
      blow(g.a, took(f, f.attacker), elementOf(f.blockers[0]), -1);
      g.score.textContent = `${sum(f)} – ${took(f, f.attacker)}`;
      void s.show.play(g.score, [{ transform: 'scale(1.4)' }, { transform: 'none' }], 300);
    }));
    await s.show.wait(420);
    const out = results.flatMap((f) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id)));
    lower(s, out.length ? 'Sent off' : 'Full time', out.length ? names(out) : 'Nobody dies');
    await Promise.all(results.flatMap((f) => {
      const g = all.get(f.attacker.id);
      if (!g) return [];
      return [{ o: f.attacker, el: g.a }, ...g.bs].filter((x) => f.dead.includes(x.o.id)).map(async ({ el }) => {
        const red = s.put('live-red live-red-mini', {}, '', el);
        await s.show.play(red, [{ opacity: 0, transform: 'translateY(20px) rotate(-30deg)' }, { opacity: 1, transform: 'rotate(8deg)' }], 220);
        await s.show.wait(300);
        await s.move(el, { opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(30%) rotate(12deg)' }, 380, EASE.in);
      });
    }));
    await s.show.wait(500);
  },
  strike: goal,
  /** Removal goes to the video review. */
  async removal(s, b) {
    badge(s, 'Review');
    const room = s.put('live-booth');
    const n = Math.min(b.victims.length, s.phone ? 4 : 7);
    const w = Math.floor(Math.min(s.h * 0.4, (s.w * 0.6) / Math.max(1, n) - 10, s.phone ? 120 : 210));
    const screen = s.put('live-screen', { '--w': `${w}px` }, '', room);
    const cards = b.victims.slice(0, n).map((o) => s.card(o, 'live-mini', {}, screen));
    if (b.victims.length > n) s.put('live-plus', {}, `+${b.victims.length - n}`, screen);
    const spell = b.card ? s.card(b.card, 'live-mini live-spell', { '--w': `${Math.floor(Math.min(s.h * 0.36, s.w * 0.2))}px` }, room) : null;
    if (spell) void s.show.play(spell, [{ transform: 'translateX(120%) rotate(12deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], 380);
    lower(s, 'Video review', `${bare(b.spell.name)} on ${names(b.victims)}`);
    await s.show.play(room, [{ opacity: 0 }, { opacity: 1 }], 200);
    if (cards.length === 1) mark(s, cards[0]!, 500);
    await s.show.wait(950);
    const word = b.verb;
    const stamp = s.put('live-verdict', {}, word, room);
    void s.show.play(stamp, [{ transform: 'translate(-50%, -50%) rotate(-8deg) scale(2.4)', opacity: 0 }, { transform: 'translate(-50%, -50%) rotate(-8deg) scale(1)', opacity: 1 }], 200, { easing: EASE.in });
    await s.show.wait(190);
    lower(s, 'The decision', `${names(b.victims)}: ${word.toLowerCase()}`);
    s.shake(6);
    const light = word === 'Exiled' || word === 'Returned';
    if (!s.show.over) for (const c of cards) s.d.fx.streaks(s.at(c), PALETTE[light ? 'W' : elementOf(b.card)], 14, 1);
    await s.show.freeze(90);
    await s.show.wait(260);
    await Promise.all(cards.map((c, i) => s.show.wait(i * 50).then(() => s.move(c, { filter: 'none', opacity: 1, transform: 'none' }, light ? { filter: 'brightness(3)', opacity: 0, transform: 'translateY(-14%) scale(1.06)' } : { filter: 'grayscale(1) brightness(.4)', opacity: 0, transform: 'translateY(16%) rotate(6deg)' }, 520, EASE.in))));
    await s.show.wait(480);
  },
  // a chain keeps to the table, with a caption (see live.ts)
  step: () => Promise.resolve(),
};
