// Living art style.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare, who } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE } from './fx';
import { heardFalling, heardLeaving } from './heard';
import { wayOf } from './kin';
import { attackWith } from './kinFx';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE, type Box, type Pt } from './show';
import { alive, deadOf, did, doing, lives, outcome, removed } from './words';

// ------------------------------------------------------------------ paintings ----
interface Painting { el: HTMLElement; body: HTMLElement; o?: CardView }
function paint(s: Stage, parent: HTMLElement, o: CardView | undefined, cls: string, plain = false): Painting {
  const el = s.put(`liv-paint ${cls}`, {}, '', parent);
  const body = s.put('liv-body', {}, '', el);
  s.art(o, 'liv-back', {}, body);
  if (!plain) {
    const deep = s.art(o, 'liv-deep', {}, body);
    const heart = s.art(o, 'liv-heart', {}, body);
    const turn = 3 + Math.random();
    void s.show.play(deep, [{ transform: 'scale(1.03) translate(-.5%, .4%)' }, { transform: 'scale(1.09) translate(.6%, -.8%)' }, { transform: 'scale(1.03) translate(-.5%, .4%)' }], turn * 1000, { easing: 'ease-in-out', iterations: 4 });
    void s.show.play(heart, [{ transform: 'scale(1.05) translate(-.8%, .8%)' }, { transform: 'scale(1.17) translate(1%, -1.6%)' }, { transform: 'scale(1.05) translate(-.8%, .8%)' }], turn * 1000, { easing: 'ease-in-out', iterations: 4 });
  }
  return { el, body, o };
}
const tileOf = (s: Stage, o: CardView | undefined, el: HTMLElement): Pt => {
  const r = el.getBoundingClientRect();
  if (!o) return { x: r.width / 2, y: r.height / 2 };
  const b = s.d.place(o);
  return { x: b.x + b.w / 2 - r.left, y: b.y + b.h / 2 - r.top };
};
const pour = (s: Stage, p: Painting, ms: number, out = false): Promise<void> => {
  const at = tileOf(s, p.o, p.el);
  const full = Math.hypot(Math.max(at.x, p.el.offsetWidth - at.x), Math.max(at.y, p.el.offsetHeight - at.y)) + 20;
  const open = { clipPath: `circle(${full}px at ${at.x}px ${at.y}px)` };
  const shut = { clipPath: `circle(0px at ${at.x}px ${at.y}px)` };
  return s.show.play(p.el, out ? [open, shut] : [shut, open], ms, { easing: out ? EASE.in : 'cubic-bezier(.45,0,.25,1)', fill: out ? 'forwards' : 'none' });
};
const lunge = (s: Stage, p: Painting, dir: number) =>
  void s.show.play(p.body, [{ scale: '1', translate: '0 0', filter: 'none' }, { scale: '.97', translate: `0 ${-dir * 2}%`, filter: 'none', offset: 0.25 }, { scale: '1.16', translate: `0 ${dir * 7}%`, filter: 'brightness(1.35) saturate(1.2)', offset: 0.55 }, { scale: '1', translate: '0 0', filter: 'none' }], 760);
const flinch = (s: Stage, p: Painting) =>
  void s.show.play(p.body, [{ filter: 'brightness(1.7)', translate: '0 0' }, { filter: 'brightness(1.1)', translate: '1.6% 0', offset: 0.25 }, { translate: '-1% 0', offset: 0.5 }, { filter: 'none', translate: '0 0' }], 420);

// ------------------------------------------------------------------ the front line ----
interface Col { p: Painting; cut: HTMLElement; edge: HTMLElement; x: number; w: number; level: number; from: number; to: number; t: number; ms: number; storm: number }
const rect = (e: Element): Box => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const POINTS = 20;
const HEAD = 0.16;
const slide = (low: boolean, level: number) => `translateY(${(low ? 1 - HEAD : -HEAD) * (1 - Math.min(1, Math.max(0, level))) * 100}%)`;
class Front {
  readonly el: HTMLElement;
  readonly one: Painting;
  readonly cols: Col[];
  readonly low: boolean;
  private time = Math.random() * 9;
  constructor(readonly s: Stage, one: CardView | undefined, many: CardView[], oneLow: boolean, level: number, parent: HTMLElement = s.el) {
    this.low = oneLow;
    this.el = s.put('liv-field', {}, '', parent);
    this.one = paint(s, this.el, one, 'liv-one', false);
    const w = 100 / many.length;
    this.cols = many.map((o, i) => {
      const edge = s.put('liv-edge', { left: `${i * w}%`, width: `${w + 0.1}%`, '--c': PALETTE[elementOf(one)][1], '--l': PALETTE[elementOf(one)][2] }, '', this.el);
      const cut = s.put('liv-cut', { left: `${i * w}%`, width: `${w + 0.1}%` }, '', this.el);
      const p = paint(s, cut, o, 'liv-col', many.length > 3);
      return { p, cut, edge, x: i, w, level, from: level, to: level, t: 1, ms: 1, storm: 0 };
    });
    let was = performance.now();
    const tick = () => {
      if (!this.el.isConnected) return;
      const now = performance.now();
      const dt = Math.min(60, now - was) * s.show.pace;
      was = now;
      this.time += dt / 1000;
      for (const c of this.cols) {
        c.t = s.show.over ? 1 : Math.min(1, c.t + dt / c.ms);
        const e = c.t * c.t * (3 - 2 * c.t);
        c.level = c.from + (c.to - c.from) * e;
        c.storm = Math.max(0, c.storm - dt / 900);
      }
      this.draw();
      requestAnimationFrame(tick);
    };
    this.draw();
    requestAnimationFrame(tick);
  }
  private draw(): void {
    const least = Math.min(...this.cols.map((c) => c.level));
    this.one.body.style.transform = slide(this.low, 1 - least);
    for (const c of this.cols) {
      const quiet = Math.min(1, Math.max(0, Math.min(c.level, 1 - c.level) * 8));
      const amp = 1.5 * quiet + 5 * c.storm;
      const line = (more: number) => Array.from({ length: POINTS + 1 }, (_, i) => {
        const x = i / POINTS;
        const u = (c.x + x) * (c.w / 100) * 16;
        const y = c.level * 100 + more + amp * (Math.sin(u + this.time * 2.6) * 0.6 + Math.sin(u * 2.3 - this.time * 3.7) * 0.4);
        return `${(x * 100).toFixed(1)}% ${(this.low ? y : 100 - y).toFixed(2)}%`;
      });
      const far = this.low ? 0 : 100;
      const shape = (more: number) => `polygon(0% ${far - (this.low ? 10 : -10)}%,${line(more).join(',')},100% ${far - (this.low ? 10 : -10)}%)`;
      c.p.body.style.transform = slide(!this.low, c.level);
      c.cut.style.clipPath = shape(0);
      c.edge.style.clipPath = `polygon(${[...line(quiet * (1.6 + c.storm * 3)), ...line(-0.3).reverse()].join(',')})`;
      c.edge.style.visibility = quiet ? 'visible' : 'hidden';
    }
  }
  push(c: Col, to: number, ms: number, storm = 1): void {
    Object.assign(c, { from: c.level, to, t: 0, ms, storm });
  }
  at(c: Col): Pt {
    const r = this.el.getBoundingClientRect();
    const y = this.low ? c.level : 1 - c.level;
    return { x: r.left + (r.width * (c.x + 0.5) * c.w) / 100, y: r.top + r.height * Math.min(0.9, Math.max(0.1, y)) };
  }
  middle(c: Col): Pt {
    const r = this.el.getBoundingClientRect();
    const y = this.low ? c.level / 2 : 1 - c.level / 2;
    return { x: r.left + (r.width * (c.x + 0.5) * c.w) / 100, y: r.top + r.height * Math.min(0.88, Math.max(0.12, y)) };
  }
  area(c: Col): Box {
    const r = this.el.getBoundingClientRect();
    const h = r.height * Math.min(0.9, Math.max(0.24, c.level));
    return { x: r.left + (r.width * c.x * c.w) / 100, y: this.low ? r.top : r.bottom - h, w: (r.width * c.w) / 100, h };
  }
  oneArea(cols: Col[] = this.cols): Box {
    const r = this.el.getBoundingClientRect();
    const h = r.height * Math.min(0.9, Math.max(0.24, 1 - Math.max(...cols.map((c) => c.level))));
    return { x: r.left, y: this.low ? r.bottom - h : r.top, w: r.width, h };
  }
  strikeCol(c: Col, by: CardView | undefined, power: number): Promise<void> {
    const to = this.area(c);
    const one = this.oneMiddle();
    return attackWith(this.s.show, this.s.d.fx, wayOf(by), { from: { x: (one.x + to.x + to.w / 2) / 2, y: this.at(c).y + (this.low ? 1 : -1) * this.el.offsetHeight * 0.12 }, to, clip: rect(this.el), kind: elementOf(by), power });
  }
  strikeOne(by: Col[], power: number): Promise<void> {
    const full = this.oneArea(by);
    return Promise.all(by.slice(0, 4).map((c, i, all) => {
      const w = Math.min(full.w, Math.max(full.w / all.length, full.h * 1.5));
      const x = Math.min(full.x + full.w - w, Math.max(full.x, this.at(c).x - w / 2));
      return this.s.show.wait(i * 90).then(() => attackWith(this.s.show, this.s.d.fx, wayOf(c.p.o), { from: { x: this.at(c).x, y: this.at(c).y + (this.low ? -1 : 1) * this.el.offsetHeight * 0.08 }, to: { ...full, x, w }, clip: rect(this.el), kind: elementOf(c.p.o), power: all.length > 2 ? 0.6 : power }));
    })).then(() => undefined);
  }
  oneMiddle(): Pt {
    const r = this.el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height * (this.low ? 0.72 : 0.28) };
  }
  colour(c: Col, o: CardView | undefined): void {
    const p = PALETTE[elementOf(o)];
    c.edge.style.setProperty('--c', p[1]);
    c.edge.style.setProperty('--l', p[2]);
  }
  spray(c: Col, o: CardView | undefined, dir: number, power: number): void {
    const { s } = this;
    if (s.show.over) return;
    const m = this.at(c);
    const wide = (this.el.offsetWidth * c.w) / 100;
    const kind = elementOf(o);
    const n = Math.max(1, Math.min(5, Math.round(wide / 130)));
    for (let i = 0; i < n; i++) s.d.fx.burst({ x: m.x + ((i + 0.5) / n - 0.5) * wide, y: m.y }, PALETTE[kind], 16 * power, 0.6, { dir: (dir * Math.PI) / 2, fan: 0.9 });
  }
  leave(c: Col): void {
    c.p.el.classList.add('liv-gone');
  }
}
const label = (s: Stage, low: boolean, text: string, css: Record<string, string> = {}, parent: HTMLElement = s.el) => {
  const e = s.put('liv-name', { ...(low ? { bottom: '4%' } : { top: '3%' }), ...css }, text, parent);
  void s.show.play(e, [{ opacity: 0, letterSpacing: '.12em' }, { opacity: 1, letterSpacing: '0' }], 320);
  return e;
};
const banner = (s: Stage, text: string) => {
  s.el.querySelectorAll('.liv-name, .liv-more').forEach((e) => e.remove());
  const e = s.put('liv-name liv-mid', {}, text);
  void s.show.play(e, [{ opacity: 0, scale: '1.2' }, { opacity: 1, scale: '1' }], 240);
};
const MOST = (s: Stage) => (s.phone ? 6 : 10);

// ------------------------------------------------------------------ one fight ----
const isLow = (s: Stage, f: Fight) => f.attacker.controller === s.d.view.you || !f.blockers.some((o) => o.controller === s.d.view.you);
const fronts = new WeakMap<Stage, Map<string, Front>>();
const frontOf = (s: Stage, f: Fight) => fronts.get(s)?.get(f.attacker.id);
const keep = (s: Stage, f: Fight, x: Front) => { const m = fronts.get(s) ?? new Map<string, Front>(); m.set(f.attacker.id, x); fronts.set(s, m); return x; };

async function meet(s: Stage, f: Fight, fast: boolean): Promise<void> {
  const low = isLow(s, f);
  const shown = f.blockers.slice(0, MOST(s));
  const x = keep(s, f, new Front(s, f.attacker, shown, low, 0));
  const up = low ? -1 : 1;
  const tag = label(s, low, `${nameOf(f.attacker)} attacks`);
  await pour(s, x.one, 520);
  lunge(s, x.one, up);
  await s.show.wait(fast ? 160 : 420);
  for (const [i, c] of x.cols.entries()) {
    x.push(c, 0.5, 520, 1);
    x.colour(c, c.p.o);
    await s.show.wait(shown.length > 3 ? 45 : 130);
    if (shown.length <= 3) label(s, !low, nameOf(shown[i]!), { left: `${c.x * c.w + 1}%`, right: 'auto', width: `${c.w - 2}%` });
  }
  if (shown.length > 3) label(s, !low, `${f.blockers.length} blockers`);
  tag.textContent = nameOf(f.attacker);
  if (f.blockers.length > shown.length) s.put('liv-more', low ? { top: '12%' } : { bottom: '13%' }, `+${f.blockers.length - shown.length} more`);
  await s.show.wait(fast ? 380 : 620);
}

async function surge(s: Stage, x: Front, f: FightResult, quick = false): Promise<void> {
  const fwd = x.low ? -1 : 1;
  const struck = x.cols.filter((c) => f.took[c.p.o!.id]);
  if (struck.length) {
    lunge(s, x.one, fwd);
    await s.show.wait(200);
    const crowd = quick || struck.length > 3;
    if (crowd) await Promise.all(struck.map((c, i) => s.show.wait(i * 40).then(() => x.strikeCol(c, f.attacker, 0.7))));
    for (const c of struck) {
      if (!crowd) await x.strikeCol(c, f.attacker, 1.2);
      const n = f.took[c.p.o!.id]!;
      const share = f.dead.includes(c.p.o!.id) ? 1 : Math.min(0.8, n / lives(c.p.o!));
      x.colour(c, f.attacker);
      x.spray(c, f.attacker, fwd, crowd ? 0.4 : 0.7);
      flinch(s, c.p);
      const at = x.middle(c);
      x.push(c, 0.5 - 0.36 * share, 460, 1);
      s.show.number(at, `−${n}`, crowd ? '' : 'hit-num-huge');
      if (!crowd) await s.show.wait(330);
    }
    s.shake(quick ? 2 : 4);
    if (!quick) await s.show.freeze(80);
    await s.show.wait(quick ? 420 : 700);
  }
  const back = f.took[f.attacker.id];
  if (back) {
    const hitters = x.cols.filter((c) => (c.p.o!.power ?? 0) > 0);
    const by = hitters.length ? hitters : x.cols;
    for (const c of by) lunge(s, c.p, -fwd);
    await s.show.wait(180);
    await x.strikeOne(by, quick ? 0.7 : 1.2);
    const share = f.dead.includes(f.attacker.id) ? 1 : Math.min(0.8, back / lives(f.attacker));
    for (const c of by) {
      x.colour(c, c.p.o);
      x.spray(c, c.p.o, -fwd, by.length > 3 ? 0.4 : 0.7);
      x.push(c, c.level + (0.9 - c.level) * (0.25 + 0.55 * share), 460, 1);
    }
    flinch(s, x.one);
    s.show.number(x.oneMiddle(), `−${back}`, quick ? '' : 'hit-num-huge');
    s.shake(quick ? 2 : 4);
    await s.show.wait(quick ? 420 : 640);
    if (!f.dead.includes(f.attacker.id)) for (const c of by) x.push(c, f.dead.includes(c.p.o!.id) ? 0.2 : 0.5, 420, 0.5);
  }
}
async function settle(s: Stage, x: Front, f: FightResult): Promise<void> {
  const lost = x.cols.filter((c) => f.dead.includes(c.p.o!.id));
  const fallen = f.dead.includes(f.attacker.id);
  for (const c of lost) x.leave(c);
  if ((fallen || lost.length) && !s.show.over) heardFalling();
  if (fallen) x.one.el.classList.add('liv-gone');
  if (fallen && lost.length === x.cols.length) {
    const r = x.el.getBoundingClientRect();
    if (!s.show.over) s.d.fx.motes({ x: r.left, y: r.top + r.height * 0.2, w: r.width, h: r.height * 0.7 }, PALETTE.R, 900);
    await s.move(x.el, { filter: 'none', opacity: 1 }, { filter: 'grayscale(1) brightness(.35) blur(5px)', opacity: 0 }, 900, 'ease-in');
    return;
  }
  const kept = x.cols.filter((c) => !lost.includes(c));
  void Promise.all(lost.map((c) => s.move(c.p.body, { filter: 'none' }, { filter: 'grayscale(1) brightness(.5)' }, 500)));
  if (fallen) {
    void s.move(x.one.body, { filter: 'none' }, { filter: 'grayscale(1) brightness(.4)' }, 500);
    for (const c of lost) { x.colour(c, undefined); x.push(c, -0.12, 620, 0.8); }
    for (const c of kept) { x.colour(c, c.p.o); x.push(c, 1.12, 800, 1.2); }
  } else for (const c of lost) { x.colour(c, f.attacker); x.push(c, -0.12, 800, 1.2); }
  await s.show.wait(820);
}

export const living: Look = {
  cls: 'living',
  block: meet,
  async hit(s, f) {
    const x = frontOf(s, f);
    if (x) await surge(s, x, f);
  },
  async end(s, f) {
    const x = frontOf(s, f);
    if (!x) return;
    banner(s, outcome(f));
    await settle(s, x, f);
    const [last] = alive(f);
    if (last && deadOf(f).length) lunge(s, last === f.attacker ? x.one : (x.cols.find((c) => c.p.o === last)?.p ?? x.one), 0);
    await s.show.wait(700);
  },
  async together(s, fights, results) {
    let all = fronts.get(s);
    if (!all) {
      const cols = s.phone ? Math.min(2, fights.length) : fights.length > 3 ? Math.ceil(fights.length / 2) : fights.length;
      const grid = s.put('liv-hall', { gridTemplateColumns: `repeat(${cols}, 1fr)` });
      for (const f of fights) {
        const pane = s.put('liv-pane', {}, '', grid);
        const low = isLow(s, f);
        const x = keep(s, f, new Front(s, f.attacker, f.blockers.slice(0, 5), low, 0, pane));
        label(s, low, nameOf(f.attacker), {}, pane).classList.add('liv-us');
        label(s, !low, f.blockers.length > 1 ? `${f.blockers.length} blockers` : nameOf(f.blockers[0]!), {}, pane).classList.add('liv-them');
        void pour(s, x.one, 460);
        await s.show.wait(results ? 60 : 110);
      }
      all = fronts.get(s)!;
      await s.show.wait(300);
      for (const x of all.values()) for (const c of x.cols) { x.colour(c, c.p.o); x.push(c, 0.5, 480, 1); }
      await s.show.wait(results ? 500 : 800);
    }
    if (!results) return;
    await Promise.all(results.map(async (f, i) => {
      const x = all.get(f.attacker.id);
      if (!x) return;
      await s.show.wait(i * 220);
      await surge(s, x, f, true);
      if (f.dead.includes(f.attacker.id)) x.el.parentElement?.querySelector('.liv-us')?.remove();
      if (f.blockers.every((o) => f.dead.includes(o.id))) x.el.parentElement?.querySelector('.liv-them')?.remove();
      await settle(s, x, f);
    }));
    const dead = results.flatMap(deadOf);
    banner(s, dead.length ? `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.` : 'Nobody dies.');
    await s.show.wait(850);
  },
  async strike(s, x: Strike) {
    const view = s.d.view;
    const low = x.player === view.you;
    const face = Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player);
    const team = x.hits.slice(0, s.phone ? 4 : 6);
    const fr = new Front(s, face, team.map((h) => h.attacker), low, 1.1);
    const down = low ? 1 : -1;
    label(s, !low, x.hits.length > 1 ? `Nobody stops ${names(x.hits.map((h) => h.attacker))}` : `Nobody stops ${nameOf(x.hits[0]!.attacker)}`);
    await Promise.all(fr.cols.map((c) => pour(s, c.p, 520)));
    await s.show.wait(260);
    for (const c of fr.cols) { fr.colour(c, c.p.o); fr.push(c, 0.45, 480, 0.8); }
    let life = x.life + x.total;
    const total = s.put('liv-life', low ? { bottom: '6%' } : { top: '6%' });
    s.put('liv-life-who', {}, who(view, x.player), total);
    const b = total.appendChild(document.createElement('b'));
    b.textContent = `${life}`;
    await s.show.wait(760);
    const share = Math.min(1, x.total / Math.max(1, x.life + x.total));
    for (const [i, c] of fr.cols.entries()) {
      const last = i === fr.cols.length - 1;
      const landed = last ? x.hits.slice(i) : [x.hits[i]!];
      const n = landed.reduce((m, y) => m + y.amount, 0);
      lunge(s, c.p, down);
      await s.show.wait(160);
      await fr.strikeOne([c], last ? 1.3 : 0.9);
      fr.spray(c, c.p.o, down, last ? 1.5 : 0.9);
      fr.push(c, Math.min(0.86, 0.6 + share * 0.3), 420, 1.4);
      flinch(s, fr.one);
      for (const y of landed) land(y.attacker.id);
      life -= n;
      b.textContent = `${life}`;
      s.show.number({ x: fr.at(c).x, y: fr.at(c).y - 30 * down }, `−${n}`, 'hit-num-huge');
      void s.show.play(b, [{ transform: 'scale(1.7)', color: '#ff6a4a' }, { transform: 'none', color: '#fff' }], 420);
      s.shake(last ? 6 : 3);
      if (last) await s.show.freeze(110);
      await s.show.wait(last ? 620 : 170);
    }
    if (x.life <= 0) {
      fr.one.el.classList.add('liv-gone');
      void s.move(fr.one.body, { filter: 'none' }, { filter: 'grayscale(1) brightness(.35)' }, 500);
      for (const c of fr.cols) fr.push(c, 1.12, 900, 1.3);
      total.remove();
      banner(s, `${doing(view, x.player, 'is')} out of life.`);
      return s.show.wait(1500);
    }
    for (const c of fr.cols) fr.push(c, 0.5, 520, 0.4);
    s.el.querySelectorAll('.liv-name').forEach((e) => e.remove());
    label(s, !low, `${doing(view, x.player, 'goes')} from ${x.life + x.total} to ${x.life}.`);
    await s.show.wait(950);
  },
  async removal(s, b) {
    const shown = b.victims.slice(0, s.phone ? 3 : 5);
    const low = b.victims[0]!.controller !== s.d.view.you;
    const fr = new Front(s, b.card, shown, low, 1.1);
    label(s, !low, names(b.victims));
    await Promise.all(fr.cols.map((c) => pour(s, c.p, 520)));
    await s.show.wait(240);
    for (const c of fr.cols) { fr.colour(c, b.card); fr.push(c, 0.55, 560, 1); }
    label(s, low, bare(b.spell.name));
    await s.show.wait(850);
    lunge(s, fr.one, low ? -1 : 1);
    await s.show.wait(330);
    for (const c of fr.cols) { fr.spray(c, b.card, low ? -1 : 1, shown.length > 2 ? 0.7 : 1.2); flinch(s, c.p); fr.leave(c); }
    s.shake(5);
    await s.show.freeze(90);
    banner(s, removed(b));
    if (!s.show.over) heardLeaving(b);
    if (b.verb === 'Returned') {
      await Promise.all(fr.cols.map((c) => s.show.play(c.p.body, [{ opacity: 1, scale: '1' }, { opacity: 0, scale: '.5' }], 620, { easing: EASE.in, fill: 'forwards' })));
    } else if (b.verb === 'Exiled') {
      for (const c of fr.cols) if (!s.show.over) s.d.fx.rays(fr.middle(c), '#ffe9a8', 260, 800);
      for (const c of fr.cols) c.cut.style.background = '#fffdf2';
      await Promise.all(fr.cols.map((c) => s.move(c.p.body, { filter: 'none', opacity: 1 }, { filter: 'brightness(4) saturate(0) blur(6px)', opacity: 0 }, 760, 'ease-in')));
    } else {
      for (const c of fr.cols) void s.move(c.p.body, { filter: 'none' }, { filter: 'grayscale(1) brightness(.4)' }, 480);
    }
    for (const c of fr.cols) fr.push(c, -0.12, 700, 1.2);
    await s.show.wait(1250);
  },
  async step(s, b) {
    const old = [...s.el.children] as HTMLElement[];
    const p = paint(s, s.el, b.step.card, 'liv-one');
    const poured = pour(s, p, 480);
    await s.show.wait(200);
    label(s, true, `${b.step.name}: ${did(b)}`);
    await poured;
    old.forEach((e) => s.d.remove(e));
    lunge(s, p, 0);
    if (!s.show.over) s.d.fx.hit(s.at(s.el, 0.5, 0.45), -Math.PI / 2, elementOf(b.step.card), 1);
    await s.show.wait(640);
  },
};
