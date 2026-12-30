// Comic book style.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare, who } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import { heardFalling, heardLeaving, thudFor } from './heard';
import { NOISE, wayOf } from './kin';
import { kinBlow } from './kinFx';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE } from './show';
import { did, doing, outcome, removed } from './words';
interface Rect { x: number; y: number; w: number; h: number }
interface Panel { el: HTMLElement; in: HTMLElement; r: Rect }
const SOUND: Record<Kind, readonly string[]> = {
  R: ['Krakoom!', 'Fwoosh!', 'Blam!'], U: ['Splash!', 'Kssh!', 'Whap!'], G: ['Crunch!', 'Thoom!', 'Stomp!'],
  B: ['Skrrk!', 'Slash!', 'Thunk!'], W: ['Shing!', 'Wham!', 'Klang!'], M: ['Klonk!', 'Bam!', 'Klang!'],
};
const sound = (o: CardView | undefined, i = 0) => { const way = o?.types?.includes('creature') ? wayOf(o) : 'breath'; const all = way === 'breath' ? SOUND[elementOf(o)] : NOISE[way]; return all[i % all.length]!; };
const PAPER = '#fbf6e6';
const LEAN = 26;

const place = (r: Rect, first: boolean, last: boolean) => ({ left: `calc(${r.x}% - ${first ? 0 : LEAN / 2}px)`, width: `calc(${r.w}% + ${(first ? 0 : LEAN / 2) + (last ? 0 : LEAN / 2)}px)` });

class Page {
  readonly el: HTMLElement;
  private view = 'none';
  constructor(readonly s: Stage) {
    this.el = s.put('com-page');
    this.el.style.transform = this.view;
  }
  panel(r: Rect, { first = true, last = true, cls = '', quiet = false } = {}): Panel {
    const { s } = this;
    const el = s.put(`com-panel ${cls}`, {
      ...place(r, first, last), top: `${r.y}%`, height: `${r.h}%`,
      '--l': first ? '0px' : `${LEAN}px`, '--r': last ? '0px' : `${LEAN}px`,
    }, '', this.el);
    const p = { el, in: s.put('com-in', {}, '', el), r };
    if (!quiet) void s.show.play(el, [{ transform: 'scale(1.35) rotate(2.5deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], 190, { easing: EASE.in });
    return p;
  }
  squeeze(ps: Panel[], x: number, w: number): Promise<unknown> {
    const { s } = this;
    return Promise.all(ps.map((p, i) => {
      const r = row(ps.length, i, p.r.y, p.r.h, x, w);
      const first = x < 2 && !i;
      const last = x + w > 98 && i === ps.length - 1;
      const from = { left: p.el.style.left, width: p.el.style.width };
      p.r = r;
      p.el.style.setProperty('--l', first ? '0px' : `${LEAN}px`);
      p.el.style.setProperty('--r', last ? '0px' : `${LEAN}px`);
      return s.move(p.el, from, place(r, first, last), 200, EASE.in);
    }));
  }
  async look(r: Rect | null, ms = 380, most = 2.1): Promise<void> {
    const { s } = this;
    let next = 'none';
    if (r) {
      const k = Math.min(most, 94 / r.w, 90 / r.h);
      const at = (mid: number) => Math.min(0, Math.max(100 - 100 * k, 50 - mid * k));
      next = `translate(${(at(r.x + r.w / 2) * s.w) / 100}px, ${(at(r.y + r.h / 2) * s.h) / 100}px) scale(${k})`;
    }
    const from = this.view;
    this.view = next;
    await s.move(this.el, { transform: from }, { transform: next }, ms, EASE.io);
  }
  sound(text: string, x: number, y: number, size = 1, kind: Kind = 'R'): HTMLElement {
    const { s } = this;
    const w = s.put('com-pow', { left: `${x}%`, top: `${y}%`, '--k': size, '--pow': PALETTE[kind][0] }, '', this.el);
    s.put('com-pow-in', {}, text, w);
    const tilt = -7 + ((text.length * 5) % 9);
    w.style.transform = `rotate(${tilt}deg)`;
    void s.show.play(w, [{ transform: `scale(.2) rotate(${tilt + 24}deg)` }, { transform: `scale(1.18) rotate(${tilt - 4}deg)`, offset: 0.6 }, { transform: `rotate(${tilt}deg)` }], 240);
    return w;
  }
}
const pages = new WeakMap<Stage, Page>();
const pageOf = (s: Stage): Page => {
  const p = pages.get(s) ?? new Page(s);
  pages.set(s, p);
  return p;
};
const caption = (s: Stage, p: Panel, text: string, cls = '') => s.put(`com-cap ${cls}`, {}, text, p.in);
const bubble = (s: Stage, p: Panel, text: string, css: Record<string, string> = {}) => {
  const b = s.put('com-bubble', css, text, p.in);
  void s.show.play(b, [{ transform: 'scale(0)' }, { transform: 'scale(1.1)', offset: 0.7 }, { transform: 'none' }], 220);
  return b;
};
const art = (s: Stage, o: CardView | undefined, parent: HTMLElement, cls = '') => {
  const a = s.art(o, `com-art ${cls}`, {}, parent);
  void s.show.play(a, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }], 2600, { easing: 'ease-out', fill: 'forwards' });
  return a;
};
const FACES = (s: Stage) => (s.phone ? 9 : 10);
const crowd = (s: Stage, p: Panel, os: CardView[]): Map<string, HTMLElement> => {
  const shown = os.slice(0, FACES(s));
  const cols = shown.length <= 3 ? shown.length : shown.length <= 4 ? 2 : shown.length <= 6 ? 3 : 5;
  const g = s.put('com-mob', { gridTemplateColumns: `repeat(${cols}, 1fr)` }, '', p.in);
  const all = new Map(shown.map((o) => {
    const f = s.put('com-face', {}, '', g);
    s.art(o, 'com-art', {}, f);
    return [o.id, f] as const;
  }));
  if (os.length > shown.length) caption(s, p, `+${os.length - shown.length} more`, 'com-low');
  return all;
};
const ending = (s: Stage, text: string, cls = '') => {
  const e = s.put(`com-end ${cls}`, {}, text);
  void s.show.play(e, [{ scale: '1.6', opacity: 0 }, { scale: '1', opacity: 1 }], 180, { easing: EASE.in });
};
const row = (n: number, i: number, y: number, h: number, x = 1.5, w = 97): Rect => {
  const gap = 1.2;
  const each = (w - gap * (n - 1)) / n;
  return { x: x + i * (each + gap), y, w: each, h };
};

// ------------------------------------------------------------------ leaving the page ----
async function rip(s: Stage, el: HTMLElement): Promise<void> {
  const host = el.parentElement;
  if (!host || s.show.over) { el.style.visibility = 'hidden'; return; }
  heardFalling(s.at(el).x);
  const jag = Array.from({ length: 9 }, (_, i) => ({ x: 50 + (i % 2 ? 5 : -5) + (4 - i) * 3, y: i * 12.5 }));
  const edge = jag.map((p) => `${p.x}% ${p.y}%`);
  const halves = [1, -1].map((dir) => {
    const h = s.put('com-rip', { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` }, '', host);
    const cut = s.put('com-rip-in', { clipPath: `polygon(${dir < 0 ? '0 0, ' : '100% 0, '}${edge.join(', ')}, ${dir < 0 ? '0' : '100%'} 100%)` }, '', h);
    const copy = el.cloneNode(true) as HTMLElement;
    copy.classList.add('com-copy');
    cut.appendChild(copy);
    return { h, dir };
  });
  el.style.visibility = 'hidden';
  await Promise.all(halves.map(({ h, dir }) => s.show.play(h, [{ transform: 'none' }, { transform: `translate(${dir * 5}%, 0) rotate(${dir * 4}deg)`, offset: 0.25, easing: 'cubic-bezier(.5,0,1,.6)' }, { transform: `translate(${dir * 26}%, ${s.h * 1.1}px) rotate(${dir * 38}deg)` }], 820, { fill: 'forwards' })));
  halves.forEach(({ h }) => h.remove());
}
async function rub(s: Stage, el: HTMLElement): Promise<void> {
  const inner = el.querySelector<HTMLElement>('.com-in') ?? el;
  const pics = [...inner.querySelectorAll<HTMLElement>('.com-art')];
  await Promise.all(pics.map((a) => s.move(a, { filter: 'none' }, { filter: 'grayscale(1) contrast(.55) brightness(2.3)' }, 380)));
  const eraser = s.put('com-eraser', {}, '', inner);
  const n = 5;
  for (let i = 0; i < n; i++) {
    const back = i % 2 === 1;
    const swipe = s.put('com-swipe', { top: `${(100 / n) * i - 2}%`, height: `${100 / n + 4}%`, transformOrigin: back ? '100% 50%' : '0 50%', background: PAPER }, '', inner);
    const y = `${(100 / n) * (i + 0.5)}%`;
    void s.show.play(eraser, [{ left: back ? '100%' : '0%', top: y }, { left: back ? '0%' : '100%', top: y }], 130, { easing: 'linear' });
    await s.show.play(swipe, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 130, { easing: 'linear' });
  }
  eraser.remove();
}

// ------------------------------------------------------------------ one fight ----
interface Story { page: Page; attacker: Panel; faces: Map<string, HTMLElement> }
const stories = new WeakMap<Stage, Story>();
const TOP = { y: 2.5, h: 46 };
const LOW = { y: 51, h: 46.5 };

async function meet(s: Stage, f: Fight, fast: boolean): Promise<void> {
  const page = pageOf(s);
  const a = page.panel({ x: 1.5, ...TOP, w: 43 }, { last: false, cls: 'com-near' });
  art(s, f.attacker, a.in);
  s.put('com-speed', {}, '', a.in);
  caption(s, a, `${nameOf(f.attacker)} attacks!`);
  void page.look(a.r, 0);
  await s.show.wait(fast ? 420 : 720);
  const many = f.blockers.length > 3;
  const n = many ? 1 : f.blockers.length;
  const faces = new Map<string, HTMLElement>();
  const area = { x: 45.7, w: 52.8 };
  void page.look({ ...area, ...TOP }, 340, 1.6);
  await s.show.wait(160);
  for (let i = 0; i < n; i++) {
    const p = page.panel(row(n, i, TOP.y, TOP.h, area.x, area.w), { first: false, last: i === n - 1, cls: 'com-near' });
    if (many) for (const [id, el] of crowd(s, p, f.blockers)) faces.set(id, el);
    else { art(s, f.blockers[i], p.in); faces.set(f.blockers[i]!.id, p.el); }
    await s.show.wait(150);
    s.shake(2);
    bubble(s, p, many ? 'Together!' : ['Not so fast!', 'Me too!', 'And me!'][i]!);
    await s.show.wait(fast ? 160 : 300);
  }
  stories.set(s, { page, attacker: a, faces });
  await s.show.wait(fast ? 120 : 300);
}
const inPanel = (s: Stage, el: HTMLElement, by: CardView, dir: 1 | -1, power: number, half = true): Promise<void> => {
  const r = el.getBoundingClientRect();
  const clip = { x: r.left, y: r.top, w: r.width, h: r.height };
  const w = r.width * (half ? 0.5 : 0.9);
  const to = { x: dir > 0 ? r.right - w - r.width * 0.03 : r.left + r.width * 0.03, y: r.top + r.height * 0.1, w, h: r.height * 0.75 };
  return kinBlow(s.show, s.d.fx, by, { x: dir > 0 ? r.left + r.width * (half ? 0.3 : 0) : r.right - r.width * (half ? 0.3 : 0), y: r.top + r.height * 0.5 }, to, { power, clip });
};
async function smack(s: Stage, page: Page, r: Rect, ends: { first: boolean; last: boolean }, x: { by: CardView; on: CardView; n: number; text: string; from: 1 | -1; loud: string; big: boolean }): Promise<void> {
  const p = page.panel(r, { ...ends, cls: 'com-blow com-near' });
  const on = s.put(`com-side com-side-${x.from > 0 ? 'r' : 'l'}`, {}, '', p.in);
  art(s, x.on, on);
  const by = s.put(`com-side com-side-${x.from > 0 ? 'l' : 'r'} com-by`, {}, '', p.in);
  art(s, x.by, by);
  s.put('com-speed', {}, '', p.in);
  void page.look(r, 300);
  await s.show.play(by, [{ transform: `translateX(${-x.from * 105}%)` }, { transform: `translateX(${-x.from * 55}%)`, offset: 0.55, easing: EASE.in }, { transform: `translateX(${x.from * 9}%)` }], 430);
  void s.show.play(by, [{ transform: `translateX(${x.from * 9}%)` }, { transform: 'none' }], 260);
  await inPanel(s, p.el, x.by, x.from, x.big ? 1.2 : 0.8);
  void s.show.play(on, [{ transform: 'none', filter: 'brightness(1.8)' }, { transform: `translateX(${x.from * 13}%) rotate(${x.from * 5}deg)`, filter: 'none', offset: 0.35 }, { transform: 'none' }], 380);
  page.sound(x.loud, r.x + r.w * (x.from > 0 ? 0.4 : 0.62), r.y + r.h * 0.2, x.big ? 0.62 : 0.5, elementOf(x.by));
  const hurt = s.put('com-num', { [x.from > 0 ? 'right' : 'left']: '9%' }, `−${x.n}`, p.in);
  void s.show.play(hurt, [{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], 160, { easing: EASE.in });
  s.d.fx.chips(s.at(p.el, 0.5, 0.45), ['#111111', '#ffe45c', '#ffffff'], x.big ? 20 : 10, 0.7);
  s.shake(x.big ? 6 : 3);
  if (!s.show.over) thudFor(x.n);
  caption(s, p, x.text, 'com-low');
  await s.show.freeze(x.big ? 90 : 40);
  await s.show.wait(620);
}

async function blows(s: Stage, f: FightResult): Promise<void> {
  const st = stories.get(s);
  if (!st) return;
  const took = f.blockers.filter((o) => f.took[o.id]);
  const all = took.reduce((n, o) => n + f.took[o.id]!, 0);
  const back = f.took[f.attacker.id] ?? 0;
  const parts: Parameters<typeof smack>[4][] = [];
  if (took.length > 2) parts.push({ by: f.attacker, on: [...took].sort((a, b) => f.took[b.id]! - f.took[a.id]!)[0]!, n: all, text: `${all} damage to ${took.length} blockers`, from: 1, loud: sound(f.attacker), big: true });
  else took.forEach((o, i) => parts.push({ by: f.attacker, on: o, n: f.took[o.id]!, text: `${f.took[o.id]} to ${nameOf(o)}`, from: 1, loud: sound(f.attacker, i), big: i === took.length - 1 && all >= 5 }));
  if (back) {
    const by = [...f.blockers].sort((a, b) => (b.power ?? 0) - (a.power ?? 0))[0]!;
    parts.push({ by, on: f.attacker, n: back, text: `${back} to ${nameOf(f.attacker)}`, from: -1, loud: sound(by), big: back >= 5 });
  }
  if (!parts.length) {
    const p = st.page.panel({ x: 1.5, ...LOW, w: 97 });
    art(s, f.attacker, p.in);
    bubble(s, p, '...');
    caption(s, p, 'No damage at all.', 'com-low');
    await st.page.look(p.r, 300);
    return s.show.wait(700);
  }
  for (const [i, x] of parts.entries()) await smack(s, st.page, row(parts.length, i, LOW.y, LOW.h), { first: !i, last: i === parts.length - 1 }, x);
}

async function finish(s: Stage, f: FightResult): Promise<void> {
  const st = stories.get(s);
  if (!st) return;
  await st.page.look(null, 420);
  ending(s, outcome(f), 'com-mid');
  const gone = [...(f.dead.includes(f.attacker.id) ? [st.attacker.el] : []), ...f.blockers.flatMap((o) => (f.dead.includes(o.id) ? st.faces.get(o.id) ?? [] : []))];
  await Promise.all(gone.map(async (el, i) => { await s.show.wait(i * Math.min(170, 700 / gone.length)); s.shake(3); await rip(s, el); }));
  await s.show.wait(gone.length ? 500 : 1000);
}

// ------------------------------------------------------------------ several fights ----
interface Strip { a: HTMLElement; bs: Map<string, HTMLElement>; r: Rect }
const strips = new WeakMap<Stage, Map<string, Strip>>();
async function spread(s: Stage, fights: Fight[], results?: FightResult[]): Promise<void> {
  const page = pageOf(s);
  let all = strips.get(s);
  if (!all) {
    all = new Map();
    strips.set(s, all);
    const cols = fights.length > 3 || (fights.length === 2 && !s.phone) ? 2 : 1;
    const rows = Math.ceil(fights.length / cols);
    const h = (97 - 1.5 * (rows - 1)) / rows;
    for (const [i, f] of fights.entries()) {
      const r = { ...row(cols, i % cols, 0, h, 1.5, 97), y: 1.5 + Math.floor(i / cols) * (h + 1.5) };
      const half = (r.w - 0.8) / 2;
      const a = page.panel({ ...r, w: half }, { last: false, cls: 'com-strip' });
      art(s, f.attacker, a.in);
      caption(s, a, nameOf(f.attacker));
      const b = page.panel({ ...r, x: r.x + half + 0.8, w: half }, { first: false, cls: 'com-strip' });
      all.set(f.attacker.id, { a: a.el, bs: crowd(s, b, f.blockers), r });
      s.shake(2);
      await s.show.wait(results ? 110 : 200);
    }
    await s.show.wait(results ? 260 : 500);
  }
  if (!results) return;
  await Promise.all(results.map(async (f, i) => {
    const t = all.get(f.attacker.id);
    if (!t) return;
    await s.show.wait(i * 260);
    const mark = async (el: HTMLElement | undefined, n: number | undefined, by: CardView, dir: 1 | -1) => {
      if (!el || !n || s.show.over) return;
      await inPanel(s, el, by, dir, 0.8, false);
      if (s.show.over) return;
      const num = s.put('com-num com-num-mid', {}, `−${n}`, el.querySelector<HTMLElement>('.com-in') ?? el);
      void s.show.play(num, [{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], 160, { easing: EASE.in });
      void s.show.play(el, [{ transform: 'none' }, { transform: 'rotate(2deg) scale(1.04)', offset: 0.3 }, { transform: 'none' }], 260);
    };
    if (Object.values(f.took).some(Boolean)) page.sound(sound(f.attacker, i), t.r.x + t.r.w / 2, t.r.y + t.r.h * 0.5, results.length > 2 ? 0.42 : 0.6, elementOf(f.attacker));
    for (const o of f.blockers) void mark(t.bs.get(o.id), f.took[o.id], f.attacker, 1);
    void mark(t.a, f.took[f.attacker.id], f.blockers[0]!, -1);
    s.shake(3);
  }));
  await s.show.wait(700);
  const dead = results.flatMap((f) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id)));
  ending(s, dead.length ? `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.` : 'Nobody dies.');
  await Promise.all(results.flatMap((f) => {
    const t = all.get(f.attacker.id);
    return t ? [...(f.dead.includes(f.attacker.id) ? [t.a] : []), ...f.blockers.flatMap((o) => (f.dead.includes(o.id) ? t.bs.get(o.id) ?? [] : []))] : [];
  }).map((el) => rip(s, el)));
  await s.show.wait(650);
}

// ------------------------------------------------------------------ nobody blocked ----
async function splash(s: Stage, x: Strike): Promise<void> {
  const view = s.d.view;
  const page = pageOf(s);
  const team = x.hits.slice(0, s.phone ? 2 : 3);
  const mine = team.map((h, i) => {
    const p = page.panel(row(team.length, i, 2.5, 95), { first: !i, last: i === team.length - 1 });
    art(s, h.attacker, p.in);
    s.put('com-speed', {}, '', p.in);
    return p;
  });
  caption(s, mine[0]!, x.hits.length > 1 ? `Nobody stops ${names(x.hits.map((h) => h.attacker))}!` : `Nobody stops ${nameOf(x.hits[0]!.attacker)}!`);
  await s.show.wait(760);
  void page.squeeze(mine, 1.5, 56);
  const p = page.panel({ x: 58.7, y: 2.5, w: 39.8, h: 95 }, { first: false, cls: 'com-blow' });
  art(s, Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player), p.in, 'com-tall');
  s.put('com-speed', {}, '', p.in);
  let life = x.life + x.total;
  const total = s.put('com-life', {}, '', p.in);
  s.put('com-life-who', {}, who(view, x.player), total);
  const b = total.appendChild(document.createElement('b'));
  b.textContent = `${life}`;
  bubble(s, p, 'Uh-oh.', { top: '26%' });
  await s.show.wait(560);
  for (const [i, h] of team.entries()) {
    const last = i === team.length - 1;
    const landed = last ? x.hits.slice(i) : [h];
    const n = landed.reduce((m, y) => m + y.amount, 0);
    const from = mine[i]!.el;
    from.style.zIndex = '3';
    await s.show.play(from, [{ transform: 'none' }, { transform: 'translateX(-3%) scale(.97)', offset: 0.45, easing: EASE.in }, { transform: 'translateX(16%) scale(1.07) rotate(2deg)' }], 400);
    void s.show.play(from, [{ transform: 'translateX(16%) scale(1.07) rotate(2deg)' }, { transform: 'none' }], 300);
    await inPanel(s, p.el, h.attacker, 1, last ? 1.3 : 0.8, false);
    for (const y of landed) land(y.attacker.id);
    life -= n;
    b.textContent = `${life}`;
    void s.show.play(b, [{ transform: 'scale(1.8)' }, { transform: 'none' }], 300);
    page.sound(sound(h.attacker, i), 63 + (i % 2) * 12, 40 + i * 13, last ? 1 : 0.7, elementOf(h.attacker));
    void s.show.play(p.in, [{ translate: '0 0' }, { translate: '5% 0' }, { translate: '-2% 0' }, { translate: '0 0' }], 300);
    s.d.fx.chips(s.at(p.el, 0.2, 0.5), ['#111111', '#ffe45c', '#ffffff'], 18, 0.8, { dir: 0, fan: 1.2 });
    s.shake(last ? 7 : 3);
    if (!s.show.over) thudFor(n);
    if (last) await s.show.freeze(110);
    await s.show.wait(last ? 260 : 200);
  }
  ending(s, x.life <= 0 ? `${doing(view, x.player, 'is')} out. The end!` : `${doing(view, x.player, 'goes')} from ${x.life + x.total} to ${x.life}.`);
  if (x.life <= 0) { await s.show.wait(300); await rip(s, p.el); }
  await s.show.wait(1000);
}

export const comic: Look = {
  cls: 'comic',
  block: meet,
  hit: blows,
  end: finish,
  together: spread,
  strike: splash,
  async removal(s, b) {
    const page = pageOf(s);
    const n = Math.min(3, b.victims.length);
    const shown = b.victims.slice(0, n).map((o, i) => {
      const p = page.panel(row(n, i, 2.5, 95), { first: !i, last: i === n - 1 });
      art(s, o, p.in);
      return p;
    });
    caption(s, shown[0]!, n > 1 ? `${names(b.victims)}...` : `${nameOf(b.victims[0]!)}...`);
    await s.show.wait(620);
    void page.squeeze(shown, 42.7, 55.8);
    const spell = page.panel({ x: 1.5, y: 2.5, w: 40, h: 95 }, { last: false });
    art(s, b.card, spell.in);
    caption(s, spell, `${bare(b.spell.name)}!`);
    s.shake(4);
    await s.show.wait(260);
    bubble(s, shown[0]!, n > 1 ? 'Look out!' : 'Uh-oh.');
    await s.show.wait(620);
    const gone = b.verb === 'Exiled';
    const home = b.verb === 'Returned';
    page.sound(gone ? 'Poof!' : home ? 'Whoosh!' : sound(b.card), 70, 40, 1, gone || home ? 'U' : elementOf(b.card));
    s.shake(5);
    ending(s, `${names(b.victims)}. ${removed(b)}.`);
    await s.show.wait(420);
    if ((gone || home) && !s.show.over) heardLeaving(b);
    s.el.querySelectorAll('.com-pow').forEach((e) => void s.show.play(e, [{ opacity: 1 }, { opacity: 0 }], 200, { fill: 'forwards' }));
    await Promise.all(shown.map(async (p, i) => {
      await s.show.wait(i * 110);
      if (gone) return rub(s, p.el);
      if (!home) return rip(s, p.el);
      return s.show.play(p.el, [{ transform: 'none' }, { transform: 'translateX(-6%) rotate(-2deg)', offset: 0.3 }, { transform: `translateX(${s.w}px) rotate(12deg)` }], 620, { easing: EASE.in, fill: 'forwards' });
    }));
    await s.show.wait(750);
  },
  async step(s, b) {
    const i = b.past.length % 3;
    const old = i ? null : pages.get(s);
    if (old) pages.delete(s);
    const fresh = !pages.has(s);
    const page = pageOf(s);
    if (old) {
      s.el.appendChild(old.el);
      void s.show.play(old.el, [{ transform: 'perspective(1600px) rotateY(0deg)' }, { transform: 'perspective(1600px) rotateY(-96deg)' }], 420, { easing: EASE.in, fill: 'forwards' }).then(() => s.d.remove(old.el));
      await s.show.wait(260);
    }
    const draw = (x: typeof b.step, k: number, quiet: boolean) => {
      const r = s.phone ? { x: 1.5, y: 1.5 + k * 32.6, w: 97, h: 31.4 } : row(3, k, 2.5, 95);
      const p = page.panel(r, { first: s.phone || !k, last: s.phone || k === 2, quiet });
      if (quiet) s.art(x.card, 'com-art', {}, p.in); else art(s, x.card, p.in);
      caption(s, p, k ? `Then ${x.name}!` : `${x.name}!`);
      caption(s, p, did({ ...b, step: x }), 'com-low');
      return r;
    };
    if (fresh) b.past.slice(b.past.length - i).forEach((x, k) => draw(x, k, true));
    const r = draw(b.step, i, false);
    await s.show.wait(170);
    page.sound(sound(b.step.card, i), r.x + r.w * (s.phone ? 0.72 : 0.5), r.y + r.h * 0.5, s.phone ? 0.6 : 0.75, elementOf(b.step.card));
    s.shake(3);
    await s.show.wait(760);
  },
};
