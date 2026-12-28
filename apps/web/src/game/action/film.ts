// "Film camera": big fights cut to a film. Every shot has depth (a sharp subject over a soft background that moves at another
// speed) and a camera that does something: it pushes in, whips round, is thrown back by a blow. The dead burn away like
// film stuck in the projector.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import { kinBlow } from './kinFx';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE, type Pt } from './show';
import { did, doing, outcome, them } from './words';

/** Blockers up to this many get a shot of their own; more stand together in one wide shot. */
const CLOSE_UPS = 3;
const ROW = (s: Stage) => (s.phone ? 6 : 10);

interface Shot { el: HTMLElement; front: HTMLElement; back: HTMLElement; o?: CardView }
interface Camera { scale?: [number, number]; x?: [number, number]; y?: [number, number]; roll?: [number, number]; ms?: number; easing?: string }

const subtitle = (s: Stage, text: string) => {
  s.parts.sub?.remove();
  s.parts.sub = s.put('film-sub', {}, text);
};

/** The camera on the move. The subject moves a little more than what is behind it. */
function dolly(s: Stage, shot: Shot, { scale = [1.08, 1.02], x = [0, 0], y = [0, 0], roll = [0, 0], ms = 2600, easing = 'linear' }: Camera): Promise<void> {
  const at = (i: 0 | 1, deep: number): Keyframe => ({ transform: `translate(${x[i] * deep}%, ${y[i] * deep}%) rotate(${roll[i]}deg) scale(${1 + (scale[i] - 1) * deep})` });
  const go = (el: HTMLElement, deep: number) => s.show.play(el, [at(0, deep), at(1, deep)], ms, { easing, fill: 'forwards' });
  void go(shot.back, 0.45);
  return go(shot.front, 1);
}
function shoot(s: Stage, scene: HTMLElement, o: CardView | undefined, cam: Camera, css: Record<string, string | number> = {}): Shot {
  const el = s.put('film-shot', { '--tint': PALETTE[elementOf(o)][0], ...css }, '', scene);
  const back = s.art(o, 'film-back', {}, el);
  const front = s.art(o, 'film-front', {}, el);
  s.put('film-light', {}, '', el);
  const shot = { el, front, back, o };
  void dolly(s, shot, cam);
  return shot;
}
/** The next scene. The one before it is cut away at once, or thrown out of the frame by a whip of the camera. */
function cut(s: Stage, whip: -1 | 0 | 1 = 0): HTMLElement {
  const old = s.parts.scene;
  const scene = s.put('film-scene');
  s.parts.scene = scene;
  if (!whip || !old) { if (old) s.d.remove(old); return scene; }
  void s.show.play(old, [{ transform: 'none', filter: 'blur(0px)' }, { transform: `translateX(${-whip * 105}%) scaleX(1.5)`, filter: 'blur(7px)' }], 190, { easing: EASE.in, fill: 'forwards' }).then(() => s.d.remove(old));
  void s.show.play(scene, [{ transform: `translateX(${whip * 105}%) scaleX(1.5)`, filter: 'blur(7px)' }, { transform: 'none', filter: 'blur(0px)' }], 230, { easing: EASE.out });
  return scene;
}
const white = (s: Stage, k = 1, ms = 260) => void s.show.flash(s.put('film-white'), [{ opacity: k }, { opacity: 0 }], ms);

const lens = (s: Stage, el: Element, by: CardView | undefined, power: number, from = 0): Promise<void> => {
  const r = el.getBoundingClientRect();
  const clip = { x: r.left, y: r.top, w: r.width, h: r.height };
  const to = { x: r.left + r.width * 0.2, y: r.top + r.height * 0.14, w: r.width * 0.6, h: r.height * 0.7 };
  return kinBlow(s.show, s.d.fx, by, { x: r.left + r.width * (from ? 0.62 : 0.38), y: r.bottom }, to, { power, clip });
};

/** A shot of its subject taking a blow: the camera is thrown back and time nearly stops. */
async function struck(s: Stage, shot: Shot, n: number, by: CardView | undefined, from: number, hard: number, at: Pt = s.at(shot.el, 0.5, 0.48)): Promise<void> {
  await lens(s, shot.el, by, 1.3, from);
  if (!s.show.over) {
    s.d.fx.hit(at, from, elementOf(by), hard * 0.45);
    s.show.number({ x: at.x + 14, y: at.y - 26 }, `−${n}`, 'hit-num-huge film-num');
  }
  s.shake(4 + hard * 3);
  void s.show.play(shot.front, [{ filter: 'brightness(2.6) contrast(1.2)' }, { filter: 'none' }], 360);
  await s.show.freeze(110 + hard * 60);
}

/** Smooth noise from 0 to 1, the same everywhere the picture is burning from the inside out. */
function noise(w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (const [cell, weight] of [[46, 0.5], [19, 0.28], [8, 0.14], [3, 0.08]] as const) {
    const cols = Math.ceil(w / cell) + 2;
    const grid = Array.from({ length: cols * (Math.ceil(h / cell) + 2) }, Math.random);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [gx, gy] = [Math.floor(x / cell), Math.floor(y / cell)];
      const ease = (t: number) => t * t * (3 - 2 * t);
      const [u, v] = [ease(x / cell - gx), ease(y / cell - gy)];
      const g = (a: number, b: number) => grid[(gy + b) * cols + gx + a]!;
      out[y * w + x]! += weight * ((g(0, 0) * (1 - u) + g(1, 0) * u) * (1 - v) + (g(0, 1) * (1 - u) + g(1, 1) * u) * v);
    }
  }
  return out;
}
/** The picture catches fire and burns away: ragged holes grow, each with a glowing edge. Drawn small and scaled up. */
async function burn(s: Stage, el: HTMLElement, ms: number): Promise<void> {
  const r = el.getBoundingClientRect();
  const w = Math.max(60, Math.min(420, Math.round(r.width / 3)));
  const h = Math.max(20, Math.min(420, Math.round((w * r.height) / (r.width || 1))));
  const c = document.createElement('canvas');
  c.className = 'film-burn';
  c.width = w;
  c.height = h;
  el.appendChild(c);
  const ctx = c.getContext('2d');
  if (!s.show.over) s.d.fx.motes({ x: r.left, y: r.top + r.height * 0.2, w: r.width, h: r.height * 0.7 }, PALETTE.R, ms);
  const done = s.show.play(c, [{ '--burn': 0 }, { '--burn': 1 }] as Keyframe[], ms, { easing: 'cubic-bezier(.4,.1,.7,.8)', fill: 'forwards' });
  if (ctx && !s.show.over) {
    const n = noise(w, h);
    const img = ctx.createImageData(w, h);
    const draw = () => {
      if (!c.isConnected) return;
      const t = 0.1 + Number(getComputedStyle(c).getPropertyValue('--burn')) * 0.95;
      for (let i = 0; i < n.length; i++) {
        // how far the fire still is from this spot
        const d = n[i]! - t;
        const [red, green, blue, a] = d < 0 ? [5, 5, 7, 255] : d < 0.014 ? [255, 226, 140, 255] : d < 0.04 ? [255, 110, 32, 235] : d < 0.16 ? [30, 8, 0, 230 * (1 - (d - 0.04) / 0.12)] : [0, 0, 0, 0];
        img.data.set([red!, green!, blue!, a!], i * 4);
      }
      ctx.putImageData(img, 0, 0);
      requestAnimationFrame(draw);
    };
    draw();
  }
  await done;
  el.style.visibility = 'hidden';
}
/** Light swallows the picture, then fades. */
async function bleach(s: Stage, el: HTMLElement, ms: number): Promise<void> {
  const r = el.getBoundingClientRect();
  if (!s.show.over) s.d.fx.motes({ x: r.left, y: r.top, w: r.width, h: r.height }, PALETTE.W, ms);
  const light = s.put('film-glow', {}, '', el);
  await s.show.play(light, [{ opacity: 0, transform: 'scale(.2)' }, { opacity: 1, transform: 'scale(1)' }], ms * 0.55, { easing: 'ease-in', fill: 'forwards' });
  await s.show.play(el, [{ opacity: 1 }, { opacity: 0 }], ms * 0.45, { easing: 'ease-out', fill: 'forwards' });
}

/** Attacker on one side of a slanted cut, its blockers on the other, both pushing in. It stays up until something happens. */
function faceOff(s: Stage, f: { attacker: CardView; blockers: CardView[] }): { a: Shot; bs: Shot[] } {
  const scene = cut(s);
  const n = Math.min(CLOSE_UPS, f.blockers.length);
  const slow = { ms: 5200, easing: 'cubic-bezier(.1,.6,.3,1)' };
  const side = (at: string) => s.put(`film-half film-half-${at}`, {}, '', scene);
  const [l, r] = [side('a'), side('b')];
  const a = shoot(s, l, f.attacker, { scale: [1.02, 1.16], ...slow });
  const bs = f.blockers.slice(0, n).map((o, i) => shoot(s, r, o, { scale: [1.02, 1.12], ...slow }, s.phone ? { left: `${(100 / n) * i}%`, width: `${100 / n}%` } : { top: `${(100 / n) * i}%`, height: `${100 / n}%` }));
  const [from, to] = s.phone ? ['translateY(-100%)', 'translateY(100%)'] : ['translateX(-100%)', 'translateX(100%)'];
  void s.show.play(l, [{ transform: s.phone ? to! : from! }, { transform: 'none' }], 240);
  void s.show.play(r, [{ transform: s.phone ? from! : to! }, { transform: 'none' }], 240);
  return { a, bs };
}
/** A whole crowd in one wide shot, with the camera travelling along it. */
function crowd(s: Stage, scene: HTMLElement, os: CardView[]): Shot[] {
  const line = s.put('film-line', {}, '', scene);
  const n = Math.min(ROW(s), os.length);
  const shots = os.slice(0, n).map((o, i) => shoot(s, line, o, { scale: [1.15, 1.05] }, { left: `${(100 / n) * i}%`, width: `${100 / n + 1.6}%` }));
  if (os.length > n) s.put('film-more', {}, `+${os.length - n} more`, scene);
  void s.show.play(line, [{ transform: 'translateX(5%) scale(1.18)' }, { transform: 'translateX(-1%) scale(1.04)' }], 2600, { easing: EASE.out, fill: 'forwards' });
  return shots;
}
/** The attacker comes straight at the camera. */
async function charge(s: Stage, o: CardView, whip: -1 | 0 | 1 = 0): Promise<void> {
  const a = shoot(s, cut(s, whip), o, { scale: [1.04, 1.1], ms: 300 });
  if (whip) await s.show.wait(190);
  s.d.fx.trail(a.front, PALETTE[elementOf(o)], 260 / s.show.rate);
  await dolly(s, a, { scale: [1.1, 2.3], y: [0, 5], roll: [0, -3], ms: 270, easing: EASE.in });
  white(s, 0.85, 200);
}

const took = (f: FightResult, o: CardView) => f.took[o.id] ?? 0;

/** One frame of the split screen: a fight of its own, attacker below, blockers above. */
function pane(s: Stage, scene: HTMLElement, f: Fight, i: number, n: number): { el: HTMLElement; a: Shot; bs: Shot[] } {
  const cols = s.phone ? Math.min(2, n) : n > 3 ? Math.ceil(n / 2) : n;
  const rows = Math.ceil(n / cols);
  const [row, col] = [Math.floor(i / cols), i % cols];
  const here = Math.min(cols, n - row * cols);
  const el = s.put('film-pane', { left: `${(100 / here) * col}%`, width: `${100 / here}%`, top: `${(100 / rows) * row}%`, height: `${100 / rows}%` }, '', scene);
  const slow = { scale: [1.02, 1.12] as [number, number], ms: 5200, easing: 'cubic-bezier(.1,.6,.3,1)' };
  const up = f.blockers.slice(0, CLOSE_UPS);
  const bs = up.map((o, k) => shoot(s, el, o, slow, { left: `${(100 / up.length) * k}%`, width: `${100 / up.length}%`, height: '52%' }));
  const a = shoot(s, el, f.attacker, slow, { top: '50%', height: '50%' });
  a.el.classList.add('film-low');
  if (f.blockers.length > up.length) s.put('film-more', {}, `+${f.blockers.length - up.length} more`, el);
  return { el, a, bs };
}
let panes: { stage: Stage; by: Map<string, ReturnType<typeof pane>> } | null = null;

export const film: Look = {
  cls: 'film',
  async together(s, fights, results) {
    if (panes?.stage !== s) {
      const scene = cut(s);
      panes = { stage: s, by: new Map(fights.map((f, i) => [f.attacker.id, pane(s, scene, f, i, fights.length)])) };
      subtitle(s, `${fights.length} fights at once.`);
      await Promise.all([...panes.by.values()].map(async (p, i) => {
        p.el.style.opacity = '0';
        await s.show.wait(i * 110);
        p.el.style.opacity = '';
        await s.show.play(p.el, [{ transform: `translateY(${i % 2 ? 60 : -60}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 260);
      }));
      await s.show.wait(results ? 350 : 700);
    }
    if (!results) return;
    const by = panes.by;
    // the blows land one frame after the other, then everyone who died burns at the same time
    await Promise.all(results.map(async (f, i) => {
      const p = by.get(f.attacker.id);
      if (!p) return;
      await s.show.wait(i * 230);
      void s.show.play(p.a.el, [{ transform: 'none' }, { transform: 'translateY(-28%) scale(1.12)', offset: 0.45 }, { transform: 'none' }], 480, { easing: EASE.io });
      await s.show.wait(200);
      const hurt = async (x: Shot, by: CardView | undefined) => {
        const n = took(f, x.o!);
        if (!n || s.show.over) return;
        await lens(s, x.el, by, 0.8);
        if (s.show.over) return;
        const at = s.at(x.el);
        s.d.fx.hit(at, 0, elementOf(by), 0.35);
        s.show.number(at, `−${n}`, 'film-num');
        void s.show.play(x.front, [{ filter: 'brightness(2.4)' }, { filter: 'none' }], 320);
      };
      for (const x of p.bs) void hurt(x, f.attacker);
      s.shake(3);
      await s.show.wait(170);
      await hurt(p.a, f.blockers[0]);
    }));
    await s.show.wait(450);
    const dead = results.flatMap((f) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id)));
    subtitle(s, dead.length ? `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.` : 'Nobody dies.');
    await Promise.all(results.flatMap((f) => {
      const p = by.get(f.attacker.id);
      return p ? [p.a, ...p.bs].filter((x) => f.dead.includes(x.o!.id)).map((x) => burn(s, x.el, 950)) : [];
    }));
    await s.show.wait(dead.length ? 450 : 600);
  },
  async block(s, f, fast) {
    // a slow push in on the attacker, then a whip round to whoever stands in its way
    shoot(s, cut(s), f.attacker, { scale: [1.02, 1.2], ms: fast ? 700 : 1100, easing: 'cubic-bezier(.3,0,.4,1)' });
    s.d.fx.motes(s.d.frame(), PALETTE[elementOf(f.attacker)], fast ? 500 : 1200);
    subtitle(s, `${nameOf(f.attacker)} attacks${f.attacker.power === undefined ? '' : ` with ${f.attacker.power} power`}.`);
    await s.show.wait(fast ? 420 : 820);
    const many = f.blockers.length > CLOSE_UPS;
    subtitle(s, many ? `${f.blockers.length} creatures stand in the way.` : `${names(f.blockers)} ${f.blockers.length > 1 ? 'stand' : 'stands'} in the way.`);
    if (many) crowd(s, cut(s, 1), f.blockers);
    else {
      const scene = cut(s, 1);
      const n = f.blockers.length;
      f.blockers.forEach((o, i) => shoot(s, scene, o, { scale: [1.16, 1.04], x: [i % 2 ? -4 : 4, 0], ms: 900, easing: EASE.out }, { left: `${(100 / n) * i}%`, width: `${100 / n}%` }));
    }
    await s.show.wait(fast ? 460 : 720);
    if (!many) faceOff(s, f);
    await s.show.wait(fast ? 320 : 620);
  },

  async hit(s, f) {
    const mine = elementOf(f.attacker);
    const back = took(f, f.attacker);
    const hit = f.blockers.filter((o) => took(f, o) > 0);
    if (f.blockers.length > CLOSE_UPS) {
      await charge(s, f.attacker);
      const shots = crowd(s, cut(s), f.blockers);
      subtitle(s, `${hit.reduce((n, o) => n + took(f, o), 0)} damage to ${names(hit)}.`);
      // the blow runs along the line
      for (const x of shots) {
        const n = took(f, x.o!);
        if (!n) continue;
        const at = s.at(x.el);
        void lens(s, x.el, f.attacker, 0.8).then(() => { if (!s.show.over) { s.d.fx.hit(at, 0, mine, 0.4); s.show.number(at, `−${n}`, 'film-num'); } });
        s.shake(4);
        await s.show.wait(150);
      }
      await s.show.wait(420);
    } else for (const [i, o] of hit.entries()) {
      // straight at the lens, and on the cut it lands on the blocker
      await charge(s, f.attacker, i ? -1 : 0);
      const b = shoot(s, cut(s), o, { scale: [1.5, 1.08], roll: [2.5, 0], ms: 900, easing: EASE.out });
      subtitle(s, `${took(f, o)} damage to ${nameOf(o)}.`);
      await struck(s, b, took(f, o), f.attacker, 0, Math.min(1.5, 0.85 + took(f, o) * 0.07));
      await s.show.wait(hit.length > 2 ? 280 : 420);
    }
    if (back) {
      const from = f.blockers.find((o) => (o.power ?? 0) > 0) ?? f.blockers[0]!;
      const a = shoot(s, cut(s, 1), f.attacker, { scale: [1.4, 1.1], roll: [-2.5, 0], ms: 900, easing: EASE.out });
      subtitle(s, `${nameOf(f.attacker)} takes ${back}.`);
      await s.show.wait(170);
      await struck(s, a, back, from, Math.PI, 0.9);
      await s.show.wait(420);
    }
  },

  async end(s, f) {
    subtitle(s, outcome(f));
    const dead = [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id));
    if (!dead.length) {
      if (f.blockers.length > CLOSE_UPS) shoot(s, cut(s), f.attacker, { scale: [1.12, 1.02], ms: 1000 });
      else faceOff(s, f);
      return s.show.wait(850);
    }
    // one last look at the fallen, side by side
    const scene = cut(s);
    const shots = dead.length > CLOSE_UPS ? crowd(s, scene, dead) : dead.map((o, i, l) => shoot(s, scene, o, { scale: [1.1, 1.02], ms: 1700 }, { left: `${(100 / l.length) * i}%`, width: `${100 / l.length}%` }));
    await s.show.wait(240);
    await Promise.all(shots.map(async (x, i) => { await s.show.wait(i * Math.min(140, 500 / shots.length)); await burn(s, x.el, 950); }));
    // whoever is left walks out of the smoke
    if (f.dead.includes(f.attacker.id)) return s.show.wait(150);
    subtitle(s, `${nameOf(f.attacker)} survives.`);
    shoot(s, cut(s), f.attacker, { scale: [1, 1.08], ms: 1100 });
    void s.show.play(s.parts.scene!, [{ opacity: 0 }, { opacity: 1 }], 260);
    await s.show.wait(620);
  },

  /** Unblocked and hard: the last thing the player sees. */
  async strike(s, x: Strike) {
    const view = s.d.view;
    const face = Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player);
    let life = x.life + x.total;
    shoot(s, cut(s), x.hits[0]!.attacker, { scale: [1.02, 1.18], ms: 900, easing: 'cubic-bezier(.3,0,.4,1)' });
    subtitle(s, x.hits.length > 1 ? `Nothing stands between ${names(x.hits.map((h) => h.attacker))} and ${them(view, x.player)}.` : `Nothing stands between ${nameOf(x.hits[0]!.attacker)} and ${them(view, x.player)}.`);
    await s.show.wait(850);
    const shown = x.hits.slice(0, CLOSE_UPS);
    for (const [i, h] of shown.entries()) {
      await charge(s, h.attacker, i ? 1 : 0);
      const last = i === shown.length - 1;
      const landed = last ? x.hits.slice(i) : [h];
      const n = landed.reduce((m, y) => m + y.amount, 0);
      const p = shoot(s, cut(s), face, { scale: [1.5, 1.08], roll: [2.5, 0], ms: 1200, easing: EASE.out });
      const total = s.put('film-life', {}, `${life}`, s.parts.scene);
      subtitle(s, `${doing(view, x.player, 'takes')} ${n}.`);
      for (const y of landed) land(y.attacker.id);
      life -= n;
      await struck(s, p, n, h.attacker, 0, last ? 1.4 : 0.9);
      total.textContent = `${life}`;
      void s.show.play(total, [{ transform: 'scale(1.7)', color: '#ff6a4a' }, { transform: 'none', color: '#fff' }], 420);
      await s.show.wait(last ? 750 : 260);
      if (last && x.life <= 0) {
        subtitle(s, `${doing(view, x.player, 'is')} out of life.`);
        await burn(s, p.el, 1100);
      }
    }
  },

  async removal(s, b) {
    const kind = elementOf(b.card);
    shoot(s, cut(s), b.card, { scale: [1.02, 1.18], ms: 900, easing: 'cubic-bezier(.3,0,.4,1)' });
    subtitle(s, `${bare(b.spell.name)}.`);
    await s.show.wait(760);
    const scene = cut(s, 1);
    const many = b.victims.length > CLOSE_UPS;
    const shots = many ? crowd(s, scene, b.victims) : b.victims.map((o, i, l) => shoot(s, scene, o, { scale: [1.22, 1.04], ms: 1500, easing: EASE.out }, { left: `${(100 / l.length) * i}%`, width: `${100 / l.length}%` }));
    subtitle(s, `${names(b.victims)} ${b.victims.length > 1 ? 'are' : 'is'} ${b.verb.toLowerCase()}.`);
    await s.show.wait(330);
    const light = b.verb === 'Exiled' || b.verb === 'Returned';
    white(s, light ? 0.8 : 0.5, 320);
    s.shake(5);
    if (!s.show.over && !light) for (const x of shots) s.d.fx.hit(s.at(x.el, 0.5, 0.48), 0, kind, many ? 0.6 : 1);
    await s.show.freeze(110);
    await s.show.wait(160);
    await Promise.all(shots.map((x) => (light ? bleach : burn)(s, x.el, 950)));
    await s.show.wait(160);
  },

  async step(s, b) {
    // each trigger of a chain is a cut of its own, whipped to from the other side every time
    const way = b.step.done % 2 ? 1 : -1;
    const x = shoot(s, cut(s, s.parts.scene ? way : 0), b.step.card, { scale: [1.2, 1.04], x: [way * 4, 0], ms: 1300, easing: EASE.out });
    subtitle(s, `${b.step.name}. ${did(b)}.`);
    await s.show.wait(260);
    if (!s.show.over) { const at = s.at(x.el, 0.5, 0.48); const c = PALETTE[elementOf(b.step.card)]; s.d.fx.ring(at, c[1], s.h * 0.45, 520); s.d.fx.streaks(at, c, 16, 1.1); }
    void dolly(s, x, { scale: [1.12, 1.04], ms: 700, easing: EASE.out });
    await s.show.wait(700);
  },
};
