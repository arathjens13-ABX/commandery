// "Arcade fighter": a versus screen, then the cards fight it out in an arena made of the defender's art. Damage lands blow by
// blow, with a counter and health bars that show one block for each point of toughness, until the K.O.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare, who } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import { isRanged, SPECIAL, wayOf } from './kin';
import { joined, kinBlow } from './kinFx';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE, type Pt } from './show';
import { did, doing, lives, outcome, removed } from './words';

// ---------------------------------------------------------------- big words and bands ----
const word = (s: Stage, text: string, cls = '') => {
  s.parts.word?.remove();
  const w = (s.parts.word = s.put(`arc-word ${cls}`, {}, text));
  void s.show.play(w, [{ transform: 'rotate(-5deg) scale(2.6)', opacity: 0 }, { transform: 'rotate(-5deg) scale(1)', opacity: 1 }], 170, { easing: EASE.in }).then(() => s.shake(4));
  return w;
};
const band = (s: Stage, o: CardView | undefined, big: string, small: string, dir = 1) => {
  const b = s.put('arc-band');
  s.art(o, 'arc-band-art', {}, b);
  s.put('arc-speed', { '--dir': dir }, '', b);
  const t = s.put('arc-band-text', {}, '', b);
  s.put('arc-band-big', {}, big, t);
  s.put('arc-band-small', {}, small, t);
  void s.show.play(b, [{ transform: `rotate(-4deg) translateX(${-110 * dir}%)` }, { transform: 'rotate(-4deg) translateX(0)' }], 220, { easing: EASE.out });
  return b;
};
/** The picture of a special move cuts in, and is gone again. */
async function cutIn(s: Stage, o: CardView | undefined, big: string, small: string, dir = 1): Promise<void> {
  const b = band(s, o, big, small, dir);
  await s.show.wait(620);
  await s.show.play(b, [{ transform: 'rotate(-4deg) translateX(0)' }, { transform: `rotate(-4deg) translateX(${115 * dir}%)` }], 180, { easing: EASE.in, fill: 'forwards' });
  s.d.remove(b);
}
/** "3 damage", counting up while the blows land. */
function count(s: Stage, side: 'l' | 'r', n: number): void {
  s.parts.combo?.remove();
  const c = (s.parts.combo = s.put(`arc-combo arc-combo-${side}`));
  s.put('arc-combo-n', {}, `${n}`, c);
  s.put('arc-combo-t', {}, 'damage', c);
  void s.show.play(c, [{ transform: 'scale(1.6) rotate(-4deg)' }, { transform: 'rotate(-4deg)' }], 130);
}

// ---------------------------------------------------------------- health ----
interface Bar { el: HTMLElement; now: number; full: number; hit(n: number): void }
/** One block for each point, up to where they would be too thin to count. A pale rest shows what the last blows took. */
function bar(s: Stage, name: string, full: number, side: 'l' | 'r', row = 0, parent = s.el, cls = ''): Bar {
  const el = s.put(`arc-bar arc-bar-${side} ${cls}`, { '--row': row }, '', parent);
  s.put('arc-name', {}, name, el);
  const track = s.put('arc-track', { '--cells': full <= 16 ? full : 1 }, '', el);
  const lost = s.put('arc-lost', {}, '', track);
  const hp = s.put('arc-hp', {}, '', track);
  const left = document.createElement('b');
  left.textContent = `${full}`;
  track.appendChild(left);
  void s.show.play(el, [{ transform: 'scaleX(0)' }, { transform: 'none' }], 240);
  const b: Bar = {
    el, now: full, full,
    hit(n) {
      const from = `scaleX(${b.now / full})`;
      b.now = Math.max(0, b.now - n);
      const to = `scaleX(${b.now / full})`;
      hp.style.transform = to;
      lost.style.transform = to;
      void s.show.play(lost, [{ transform: from }, { transform: from, offset: 0.55 }, { transform: to }], 700);
      left.textContent = `${b.now}`;
      el.classList.toggle('arc-low', b.now * 3 <= full);
      void s.show.play(el, [{ translate: '0 0' }, { translate: '-5px 3px' }, { translate: '4px -2px' }, { translate: '0 0' }], 180);
    },
  };
  return b;
}

// ---------------------------------------------------------------- the arena ----
interface Spot { x: number; y: number; rot?: number; s?: number }
interface Fighter { o?: CardView; el: HTMLElement; body: HTMLElement; at: Spot; bar?: Bar; side: 1 | -1 }
const css = ({ x, y, rot = 0, s = 1 }: Spot) => `translate(${x}px, ${-y}px) rotate(${rot}deg) scale(${s})`;

class Arena {
  readonly fighters = new Map<string, Fighter>();
  readonly w: number;
  private readonly scene: HTMLElement;
  private readonly back: HTMLElement;
  constructor(readonly s: Stage, home: CardView | undefined) {
    this.scene = s.put('arc-arena');
    this.back = s.art(home, 'arc-back', {}, this.scene);
    s.put('arc-floor', {}, '', this.scene);
    this.w = Math.min(s.h * (s.phone ? 0.36 : 0.35), s.w * 0.25);
  }
  add(id: string, o: CardView | undefined, side: 1 | -1, at: Spot): Fighter {
    const el = this.s.put('arc-fighter', { width: `${this.w}px`, height: `${this.w * 1.4}px`, marginLeft: `${-this.w / 2}px`, transform: css(at), zIndex: Math.round(500 - at.y) }, '', this.scene);
    const body = o ? this.s.card(o, 'arc-body', {}, el) : this.s.put('arc-body', {}, '', el);
    body.style.animationDelay = `${-Math.random()}s`;
    const f: Fighter = { o, el, body, at, side };
    this.fighters.set(id, f);
    return f;
  }
  to(f: Fighter, at: Partial<Spot>, ms: number, easing: string = EASE.out): Promise<void> {
    const from = css(f.at);
    f.at = { ...f.at, ...at };
    f.el.style.transform = css(f.at);
    return this.s.show.play(f.el, [{ transform: from }, { transform: css(f.at) }], ms, { easing });
  }
  chest(f: Fighter): Pt { return this.s.at(f.el, 0.5, 0.42); }
  /** The background slides against the action. */
  pan(x: number, ms: number): void {
    const from = getComputedStyle(this.back).transform;
    this.back.style.transform = `translateX(${x}px) scale(1.12)`;
    void this.s.show.play(this.back, [{ transform: from }, { transform: this.back.style.transform }], ms, { easing: EASE.io });
  }
  /** Copies left behind by a dash, fading. */
  ghosts(f: Fighter, to: number, n = 4): void {
    if (this.s.show.over) return;
    for (let i = 1; i <= n; i++) {
      const g = this.s.put('arc-ghost', { width: `${this.w}px`, height: `${this.w * 1.4}px`, marginLeft: `${-this.w / 2}px`, transform: css({ ...f.at, x: f.at.x + ((to - f.at.x) * i) / (n + 1), rot: f.side * 5 }) }, '', this.scene);
      g.appendChild(f.body.cloneNode(true));
      void this.s.show.wait(i * 25).then(() => this.s.show.flash(g, [{ opacity: 0.7 }, { opacity: 0 }], 300));
    }
  }
  /** Everything but the fighters goes dark for a moment. */
  dim(ms: number): void { void this.s.show.flash(this.s.put('arc-dim', {}, '', this.scene), [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], ms); }
}
const arenas = new WeakMap<Stage, Arena>();

/** `a` goes for `t` and lands `n` damage in quick blows, the last one heavy. */
async function combo(ar: Arena, a: Fighter, ts: { f: Fighter; n: number }[], total: number, start: number, step: (n: number) => void): Promise<void> {
  const { s } = ar;
  const kind = elementOf(a.o);
  const home = { ...a.at };
  const t = ts[0]!.f;
  const near = t.at.x - a.side * ar.w * (0.78 + 0.1 * (t.at.s ?? 1));
  await ar.to(a, { x: home.x - a.side * 26, rot: -a.side * 7 }, 120, EASE.io);
  ar.ghosts(a, near);
  await ar.to(a, { x: near, y: t.at.y, rot: a.side * 8 }, 130, EASE.in);
  const blows = Math.min(total, ts.length > 1 ? 3 : 5);
  let done = 0;
  for (let i = 1; i <= blows; i++) {
    const last = i === blows;
    const upTo = Math.round((total * i) / blows);
    const n = upTo - done;
    done = upTo;
    if (last) {
      const boxes = ts.slice(0, 6).map((x) => { const r = x.f.el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      const blast = kinBlow(s.show, s.d.fx, a.o, ar.chest(a), joined(boxes), { power: total >= 3 ? 1.3 : 0.8, clip: s.d.frame() });
      if (isRanged(a.o)) {
        void s.show.play(a.el, [{ transform: css(a.at) }, { transform: css({ ...a.at, x: near - a.side * 30, rot: -a.side * 12 }), offset: 0.5 }, { transform: css(a.at) }], 260);
        await blast;
      }
    }
    void s.show.play(a.el, [{ transform: css(a.at) }, { transform: css({ ...a.at, x: near + a.side * ar.w * (last ? 0.32 : 0.16), y: a.at.y + (last ? 24 : i % 2 ? 10 : 0), rot: a.side * (last ? 20 : i % 2 ? 14 : 2) }), offset: 0.4 }, { transform: css(a.at) }], last ? 220 : 120, { easing: 'linear' });
    if (last) await s.show.wait(50);
    step(n);
    count(s, a.side > 0 ? 'l' : 'r', start + done);
    for (const [k, x] of ts.entries()) {
      const p = ar.chest(x.f);
      if (!s.show.over && k < 6) {
        if (last) { s.d.fx.hit(p, a.side > 0 ? 0 : Math.PI, kind, (ts.length > 3 ? 0.6 : Math.min(1.4, 0.8 + total * 0.07)) * 0.6); s.show.number({ x: p.x + a.side * 12, y: p.y - 46 }, `−${x.n}`); }
        else { s.d.fx.slash({ x: p.x + (Math.random() - 0.5) * 30, y: p.y + (Math.random() - 0.5) * 50 }, i % 2 ? -0.7 : 0.8, ar.w * 0.9, PALETTE[kind][1], 160, 12); }
      }
      void s.show.play(x.f.el, [{ transform: css(x.f.at) }, { transform: css({ ...x.f.at, x: x.f.at.x + a.side * (last ? 40 : 11), rot: a.side * (last ? 14 : 5) }), offset: 0.25 }, { transform: css(x.f.at) }], last ? 380 : 110);
      // only the last blow lights up: a flash with every quick one would flicker
      if (last) void s.show.play(x.f.body, [{ filter: 'brightness(2.2)' }, { filter: 'none' }], 240);
    }
    if (last) { s.shake(9); await s.show.freeze(130); await s.show.wait(110); } else { s.shake(2); await s.show.wait(95); }
  }
  await ar.to(a, home, 220, EASE.io);
}
/** Thrown through the air, down on the floor, and blinking out. */
async function knockOut(ar: Arena, f: Fighter): Promise<void> {
  const { s } = ar;
  f.el.classList.add('arc-ko');
  const dir = -f.side;
  const { y } = f.at;
  const x = Math.min(Math.max(f.at.x, s.w * 0.2), s.w * 0.8) - dir * 60;
  await ar.to(f, { x: x + dir * 70, y: y + s.h * 0.16, rot: dir * 40 }, 210, 'cubic-bezier(.1,.7,.5,1)');
  await ar.to(f, { x: x + dir * 105, y: y - ar.w * 0.34, rot: dir * 88 }, 210, EASE.in);
  if (!s.show.over) s.d.fx.dust(s.at(f.el), 90, '#c9bfae');
  s.shake(5);
  await s.show.wait(120);
  await s.show.play(f.el, [{ opacity: 1 }, { opacity: 0 }, { opacity: 1 }, { opacity: 0 }], 620, { easing: 'steps(1, end)', fill: 'forwards' });
  f.el.style.opacity = '0';
}

// ---------------------------------------------------------------- who stands where ----
const MOST = (s: Stage) => (s.phone ? 8 : 12);
function lineUp(ar: Arena, n: number): Spot[] {
  const { s, w } = ar;
  if (n === 1) return [{ x: s.w * 0.72, y: 0 }];
  if (n <= 3) return Array.from({ length: n }, (_, i) => ({ x: s.w * (0.58 + (0.29 * i) / (n - 1)), y: i % 2 ? 0 : s.h * 0.05 }));
  const rows = n > 4 ? 2 : 1;
  const cols = Math.ceil(n / rows);
  const k = Math.min(0.62, (s.w * 0.5) / cols / w);
  return Array.from({ length: n }, (_, i) => ({ x: s.w * 0.47 + ((s.w * 0.46) / Math.max(1, cols - 1)) * (i % cols), y: Math.floor(i / cols) * w * 1.4 * k * 0.82, s: k }));
}
const half = (s: Stage, o: CardView | undefined, side: 'l' | 'r', i = 0, n = 1) => {
  const e = s.art(o, `arc-half arc-${side}`, side === 'r' && n > 1 ? { '--i': i, '--n': n } : {});
  void s.show.play(e, [{ transform: `translateX(${side === 'l' ? '-100%' : '100%'})` }, { transform: 'none' }], 260, { easing: EASE.back });
  return e;
};
const took = (f: FightResult, o: CardView) => f.took[o.id] ?? 0;
const sum = (f: FightResult) => f.blockers.reduce((n, o) => n + took(f, o), 0);

/** The versus screen slides apart, and there they stand. */
async function versus(s: Stage, f: Fight, fast: boolean): Promise<void> {
  const l = half(s, f.attacker, 'l');
  const ln = s.put('arc-title arc-title-l', {}, nameOf(f.attacker));
  await s.show.wait(fast ? 120 : 260);
  const shown = f.blockers.slice(0, 3);
  const rs = shown.map((o, i) => half(s, o, 'r', i, shown.length));
  const rn = s.put('arc-title arc-title-r', {}, names(f.blockers));
  await s.show.wait(220);
  const vs = word(s, f.blockers.length > 1 ? `${f.blockers.length} on 1` : 'Versus', 'arc-blue');
  await s.show.wait(fast ? 380 : 780);
  const ar = new Arena(s, f.blockers[0]);
  arenas.set(s, ar);
  const a = ar.add(f.attacker.id, f.attacker, 1, { x: s.w * 0.2, y: 0 });
  a.bar = bar(s, nameOf(f.attacker), lives(f.attacker), 'l');
  const team = f.blockers.slice(0, MOST(s));
  const spots = lineUp(ar, team.length);
  const crowd = f.blockers.length > 3 ? bar(s, `${f.blockers.length} blockers`, f.blockers.reduce((n, o) => n + lives(o), 0), 'r') : null;
  team.forEach((o, i) => { ar.add(o.id, o, -1, spots[i]!).bar = crowd ?? bar(s, nameOf(o), lives(o), 'r', i); });
  if (f.blockers.length > team.length) s.put('arc-more', {}, `+${f.blockers.length - team.length} more`);
  for (const e of [ln, rn, vs]) e.remove();
  void s.show.play(l, [{ transform: 'none' }, { transform: 'translateX(-105%)' }], 260, { easing: EASE.io, fill: 'forwards' }).then(() => s.d.remove(l));
  await Promise.all(rs.map((r) => s.show.play(r, [{ transform: 'none' }, { transform: 'translateX(105%)' }], 260, { easing: EASE.io, fill: 'forwards' }).then(() => s.d.remove(r))));
  const go = word(s, 'Fight!');
  await s.show.wait(fast ? 260 : 480);
  void s.show.flash(go, [{ transform: 'rotate(-5deg) scale(1)', opacity: 1 }, { transform: 'rotate(-5deg) scale(1.6)', opacity: 0 }], 160);
}

/** The boss at the end of the game: a player nobody stands in front of. */
async function boss(s: Stage, x: Strike): Promise<void> {
  const view = s.d.view;
  const name = who(view, x.player);
  const face = Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player);
  const ar = new Arena(s, face);
  const b = ar.add('boss', face, -1, { x: s.w * 0.74, y: 0, s: 1.2 });
  const life = bar(s, name, x.life + x.total, 'r', 0, s.el, 'arc-boss');
  const team = x.hits.slice(0, s.phone ? 4 : 6);
  const k = team.length > 2 ? 0.7 : 1;
  const fs = team.map((h, i) => ar.add(h.attacker.id, h.attacker, 1, { x: -s.w * 0.2, y: team.length > 2 ? (i % 2) * s.h * 0.1 : 0, s: k }));
  void Promise.all(fs.map((f, i) => ar.to(f, { x: s.w * (team.length === 1 ? 0.22 : 0.08 + (0.36 * i) / (team.length - 1)) }, 320)));
  const w = word(s, 'No blockers!');
  await s.show.wait(720);
  w.remove();
  let dealt = 0;
  for (const [i, h] of team.entries()) {
    const last = i === team.length - 1;
    const landed = last ? x.hits.slice(i) : [h];
    const n = landed.reduce((m, y) => m + y.amount, 0);
    if (last && n >= 5) { ar.dim(700); await cutIn(s, h.attacker, nameOf(h.attacker), `${SPECIAL[wayOf(h.attacker)]}, ${n} damage`); }
    ar.pan(-26 * (i + 1), 500);
    let first = true;
    await combo(ar, fs[i]!, [{ f: b, n }], n, dealt, (m) => {
      if (first) for (const y of landed) land(y.attacker.id);
      first = false;
      life.hit(m);
    });
    dealt += n;
  }
  if (x.life <= 0) {
    word(s, 'Game over', 'arc-red');
    s.put('arc-line', {}, `${doing(view, x.player, 'is')} out of the game.`);
    await knockOut(ar, b);
  } else s.put('arc-line', {}, `${doing(view, x.player, 'goes')} from ${x.life + x.total} to ${x.life}.`);
  await s.show.wait(750);
}

/** Several fights: a row of machines, each with its own game on. */
interface Cabinet { f: Fight; a: HTMLElement; bs: { o: CardView; el: HTMLElement; bar?: Bar }[]; bar: Bar }
const halls = new WeakMap<Stage, Map<string, Cabinet>>();
function cabinet(s: Stage, grid: HTMLElement, f: Fight): Cabinet {
  const el = s.put('arc-cab', {}, '', grid);
  s.art(f.blockers[0], 'arc-back', {}, el);
  const a = s.card(f.attacker, 'arc-mini', {}, el);
  const side = s.put('arc-side', {}, '', el);
  const bs = f.blockers.slice(0, 3).map((o) => ({ o, el: s.card(o, 'arc-mini', {}, side) }));
  const mine = bar(s, '', lives(f.attacker), 'l', 0, el);
  const theirs = bar(s, '', f.blockers.reduce((n, o) => n + lives(o), 0), 'r', 0, el);
  return { f, a, bs: bs.map((b) => ({ ...b, bar: theirs })), bar: mine };
}

export const arcade: Look = {
  cls: 'arcade',
  block: versus,
  async hit(s, f) {
    const ar = arenas.get(s);
    const a = ar?.fighters.get(f.attacker.id);
    if (!ar || !a) return;
    const on = f.blockers.flatMap((o) => { const x = ar.fighters.get(o.id); return x && took(f, o) ? [{ f: x, n: took(f, o) }] : []; });
    const all = sum(f);
    if (all >= 5) { ar.dim(700); await cutIn(s, f.attacker, nameOf(f.attacker), `${SPECIAL[wayOf(f.attacker)]}, ${all} damage`); }
    let dealt = 0;
    for (const w of on.length > 3 ? [on] : on.map((t) => [t])) {
      const n = on.length > 3 ? all : w[0]!.n;
      ar.pan(-30, 400);
      await combo(ar, a, w, n, dealt, (m) => w[0]!.f.bar?.hit(m));
      dealt += n;
    }
    const back = took(f, f.attacker);
    if (back) {
      const hitters = f.blockers.flatMap((o) => { const x = ar.fighters.get(o.id); return x && (o.power ?? 0) > 0 ? [x] : []; });
      const lead = hitters[0] ?? ar.fighters.get(f.blockers[0]!.id)!;
      ar.pan(24, 400);
      // the others jump in behind the first
      void Promise.all(hitters.slice(1, 4).map(async (x, i) => {
        const home = { ...x.at };
        await s.show.wait(140 + i * 60);
        ar.ghosts(x, a.at.x + ar.w * 1.3, 3);
        await ar.to(x, { x: a.at.x + ar.w * (1 + i * 0.35), y: 30 + i * 26, rot: -10 }, 160, EASE.in);
        await s.show.wait(330);
        await ar.to(x, home, 240, EASE.io);
      }));
      await combo(ar, lead, [{ f: a, n: back }], back, 0, (m) => a.bar?.hit(m));
    }
    s.parts.combo?.remove();
    await s.show.wait(120);
  },
  async end(s, f) {
    const ar = arenas.get(s);
    if (!ar) return;
    const dead = f.dead.length;
    const mine = f.dead.includes(f.attacker.id);
    const theirs = f.blockers.filter((o) => f.dead.includes(o.id)).length;
    if (!dead) {
      word(s, 'Draw', 'arc-blue');
      s.put('arc-line', {}, outcome(f));
      return s.show.wait(950);
    }
    word(s, mine && theirs ? 'Double K.O.' : theirs > 1 ? `${theirs}× K.O.` : 'K.O.', 'arc-red');
    s.put('arc-line', {}, outcome(f));
    await Promise.all([f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id)).flatMap((o) => ar.fighters.get(o.id) ?? []).map(async (x, i) => { await s.show.wait(Math.min(400, i * 110)); await knockOut(ar, x); }));
    const left = f.blockers.filter((o) => !f.dead.includes(o.id));
    if (mine === !left.length) return s.show.wait(250); // nobody left, or both sides still there
    const winners = [...(mine ? left : [f.attacker])].flatMap((o) => ar.fighters.get(o.id) ?? []);
    s.el.querySelectorAll('.arc-line').forEach((e) => e.remove());
    word(s, mine ? (left.length > 1 ? 'The blockers win' : `${nameOf(left[0]!)} wins`) : took(f, f.attacker) ? `${nameOf(f.attacker)} wins` : 'Perfect!', 'arc-win');
    await Promise.all(winners.map(async (x, i) => {
      await s.show.wait(i * 50);
      const at = { ...x.at };
      for (const h of [34, 20]) { await ar.to(x, { y: at.y + h }, 120, 'ease-out'); await ar.to(x, at, 110, 'ease-in'); }
    }));
    await s.show.wait(380);
  },
  async together(s, fights, results) {
    let all = halls.get(s);
    if (!all) {
      const cols = s.phone ? Math.min(2, fights.length) : fights.length > 3 ? Math.ceil(fights.length / 2) : fights.length;
      const rows = Math.ceil(fights.length / cols);
      const most = Math.max(...fights.map((f) => Math.min(3, f.blockers.length)));
      const grid = s.put('arc-hall', { gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)`, '--w': `${Math.floor(Math.min((s.w / cols - 40) / (1.9 + (most - 1) * 0.55), (s.h / rows - 62) / 1.4, 160))}px` });
      all = new Map(fights.map((f) => [f.attacker.id, cabinet(s, grid, f)]));
      halls.set(s, all);
      const w = word(s, `${fights.length} fights!`);
      await s.show.wait(results ? 450 : 750);
      w.remove();
    }
    if (!results) return;
    await Promise.all(results.map(async (f, i) => {
      const c = all.get(f.attacker.id);
      if (!c) return;
      await s.show.wait(i * 230);
      const blow = (from: HTMLElement, to: { el: HTMLElement; n: number }[], by: CardView | undefined, dir: 1 | -1) => {
        void s.show.play(from, [{ transform: 'none' }, { transform: `translateX(${dir * 55}%) rotate(${dir * 14}deg)`, offset: 0.4 }, { transform: 'none' }], 320, { easing: 'linear' });
        const hits = to.filter((t) => t.n);
        const boxes = hits.map((t) => { const r = t.el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
        return (boxes.length ? kinBlow(s.show, s.d.fx, by, s.at(from), joined(boxes), { power: 0.8, landAt: 130 }) : s.show.wait(130)).then(() => {
          for (const t of to) {
            if (!t.n || s.show.over) continue;
            const at = s.at(t.el, 0.5, 0.42);
            s.d.fx.hit(at, dir > 0 ? 0 : Math.PI, elementOf(by), 0.35);
            s.show.number(at, `−${t.n}`);
            void s.show.play(t.el, [{ transform: 'none', filter: 'brightness(3)' }, { transform: `translateX(${dir * 14}%) rotate(${dir * 10}deg)`, filter: 'none', offset: 0.3 }, { transform: 'none' }], 340);
          }
          s.shake(3);
        });
      };
      await blow(c.a, c.bs.map((b) => ({ el: b.el, n: took(f, b.o) })), f.attacker, 1);
      c.bs[0]?.bar?.hit(sum(f));
      await s.show.wait(260);
      if (took(f, f.attacker)) {
        await blow(c.bs[0]!.el, [{ el: c.a, n: took(f, f.attacker) }], f.blockers[0], -1);
        c.bar.hit(took(f, f.attacker));
      }
    }));
    await s.show.wait(450);
    const dead = results.flatMap((f) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id)));
    word(s, dead.length ? `${dead.length > 1 ? `${dead.length}× ` : ''}K.O.` : 'Draw', dead.length ? 'arc-red' : 'arc-blue');
    s.put('arc-line', {}, dead.length ? `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.` : 'Nobody dies.');
    await Promise.all(results.flatMap((f) => {
      const c = all.get(f.attacker.id);
      return c ? [{ o: f.attacker, el: c.a }, ...c.bs].filter((x) => f.dead.includes(x.o.id)).map(async ({ el }) => {
        el.classList.add('arc-ko');
        await s.show.play(el, [{ transform: 'none' }, { transform: 'translateY(-22%) rotate(30deg)', offset: 0.5 }, { transform: 'translateY(30%) rotate(86deg)' }], 380, { fill: 'forwards' });
        await s.show.play(el, [{ opacity: 1 }, { opacity: 0 }, { opacity: 1 }, { opacity: 0 }], 620, { easing: 'steps(1, end)', fill: 'forwards' });
      }) : [];
    }));
    await s.show.wait(450);
  },
  strike: boss,
  /** The spell cuts in as a special move, and its target takes it standing. */
  async removal(s, b) {
    const ar = new Arena(s, b.victims[0]);
    const n = Math.min(b.victims.length, s.phone ? 4 : 7);
    const k = n > 3 ? 0.62 : n > 1 ? 0.85 : 1.15;
    const fs = b.victims.slice(0, n).map((o, i) => ar.add(o.id, o, -1, { x: s.w * (n === 1 ? 0.5 : 0.14 + (0.72 * i) / (n - 1)), y: 0, s: k }));
    if (b.victims.length > n) s.put('arc-more', {}, `+${b.victims.length - n} more`);
    await s.show.wait(260);
    ar.dim(720);
    await cutIn(s, b.card, bare(b.spell.name), n > 1 ? `on ${b.victims.length} cards` : `on ${nameOf(b.victims[0]!)}`, -1);
    const light = b.verb === 'Exiled' || b.verb === 'Returned';
    const kind: Kind = light ? 'W' : elementOf(b.card);
    for (const f of fs) {
      if (s.show.over) break;
      const p = ar.chest(f);
      s.d.fx.slash(p, -0.7, ar.w * 1.8, PALETTE[kind][1], 240, 24);
      s.d.fx.hit(p, 0, kind, n > 3 ? 0.6 : 1.2);
      void s.show.play(f.body, [{ filter: 'brightness(2.4)' }, { filter: 'none' }], 320);
    }
    s.shake(8);
    await s.show.freeze(130);
    word(s, `${b.verb}!`, light ? 'arc-blue' : 'arc-red');
    s.put('arc-line', {}, `${names(b.victims)}. ${removed(b)}.`);
    await Promise.all(fs.map(async (f, i) => {
      await s.show.wait(i * 70);
      if (!light) return knockOut(ar, f);
      // out of the ring: straight up and away
      f.el.classList.add('arc-ko');
      await ar.to(f, { y: 30, rot: -8 }, 130, 'ease-out');
      ar.ghosts(f, f.at.x, 1);
      await ar.to(f, { y: s.h * 1.25, rot: 380, s: 0.4 }, 520, EASE.in);
    }));
    await s.show.wait(520);
  },
  async step(s, b) {
    const old = s.parts.band;
    s.parts.band = band(s, b.step.card, b.step.name, did(b), b.step.done % 2 ? 1 : -1);
    const n = b.past.reduce((k, x) => k + x.done, 0) + b.step.done;
    if (n > 1) {
      s.parts.combo?.remove();
      const c = (s.parts.combo = s.put('arc-combo arc-combo-r'));
      s.put('arc-combo-n', {}, `${n}`, c);
      s.put('arc-combo-t', {}, 'hits', c);
      void s.show.play(c, [{ transform: 'scale(2) rotate(-4deg)' }, { transform: 'rotate(-4deg)' }], 160);
    }
    await s.show.wait(230);
    s.shake(3);
    if (old) s.d.remove(old);
    await s.show.wait(680);
  },
};
