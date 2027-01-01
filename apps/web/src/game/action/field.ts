// Standing battlefield style.
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult, Strike } from '../scenes';
import { bare } from '../stackGroups';
import { land } from './claims';
import { elementOf, PALETTE, type Element as Kind } from './fx';
import { heardFalling, heardLeaving } from './heard';
import { isRanged } from './kin';
import { around, joined, kinBlow } from './kinFx';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE, type Box, type Pt } from './show';
import { alive, deadOf, did, doing, outcome, removed, them } from './words';

interface Spot { x: number; z: number; y?: number; rx?: number; ry?: number; rz?: number; s?: number }
interface Camera { x?: number; y?: number; z?: number; rx: number; ry: number }
interface Unit { o: CardView; el: HTMLElement; shadow: HTMLElement; at: Spot; home: Spot; near: boolean }

const pose = ({ x, z, y = 0, rx = 0, ry = 0, rz = 0, s = 1 }: Spot) => `translate3d(${x}px, ${-y}px, ${z}px) rotateY(${ry}deg) rotateX(${rx}deg) rotateZ(${rz}deg) scale(${s})`;
const flat = ({ x, z, y = 0, s = 1 }: Spot) => `translate3d(${x}px, -1px, ${z}px) rotateX(90deg) scale(${s * Math.max(0.45, 1 - y / 420)})`;
const rectOf = (e: Element): Box => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const LAND: Record<Kind, { ground: string; far: string; sky: string }> = {
  W: { ground: '#a99a5c', far: '#d8c98a', sky: '#f3d9a0' },
  U: { ground: '#1f5f86', far: '#4d9cc4', sky: '#8fc6e6' },
  B: { ground: '#33303c', far: '#4f4860', sky: '#6c5a86' },
  R: { ground: '#6d3323', far: '#99502f', sky: '#ee7a3c' },
  G: { ground: '#35592a', far: '#4f8040', sky: '#a9cf8a' },
  M: { ground: '#57534e', far: '#7a746c', sky: '#b7aea2' },
};
const PROPS: Record<Kind, string> = { W: 'tent', U: 'ice', B: 'bare', R: 'peak', G: 'tree', M: 'pillar' };

const WIDE: Camera = { rx: -17, ry: -13 };
const FRONT = 170;
const BACK = -190;

class Field {
  readonly world: HTMLElement;
  readonly units = new Map<string, Unit>();
  readonly reach: number;
  private readonly size: number;
  private camera: Camera = { rx: -80, ry: 0, z: -160 };
  constructor(readonly s: Stage, near: CardView | undefined, far: CardView | undefined) {
    this.size = Math.min(1.3, s.h / (s.phone ? 400 : 500));
    this.reach = Math.min(360, s.w / this.size / 2 - 80);
    const [a, b] = [elementOf(near), elementOf(far)];
    s.el.style.setProperty('--sky', LAND[b].sky);
    s.el.style.setProperty('--haze', LAND[b].far);
    s.put('fld-sky');
    this.world = s.put('fld-world');
    s.put('fld-hills', { '--c': LAND[b].far }, '', this.world);
    s.put('fld-hills fld-hills-2', { '--c': LAND[b].ground }, '', this.world);
    s.put('fld-floor', { '--near': LAND[a].ground, '--far': LAND[b].ground, '--mid': LAND[b].far }, '', this.world);
    for (const [kind, z0, z1] of [[b, -520, -300], [b, -330, -120], [a, 40, 260]] as const) for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      s.put(`fld-prop fld-${PROPS[kind]}`, { transform: pose({ x: side * rnd(this.reach + 60, this.reach + 420), z: rnd(z0, z1), s: rnd(0.8, 1.7) }) }, '', this.world);
    }
    this.world.style.transform = this.view(this.camera);
    s.put('fld-haze');
  }
  private view({ x = 0, y = 0, z = 0, rx, ry }: Camera): string {
    return `scale(${this.size}) translateZ(${z}px) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(${-x}px, ${y}px, 0)`;
  }
  look(to: Camera, ms: number, easing: string = EASE.io): Promise<void> {
    const from = getComputedStyle(this.world).transform;
    this.camera = to;
    this.world.style.transform = this.view(to);
    this.world.getAnimations().forEach((a) => a.cancel());
    return this.s.show.play(this.world, [{ transform: from === 'none' ? this.view(to) : from }, { transform: this.view(to) }], ms, { easing });
  }
  add(o: CardView, home: Spot, near: boolean, id: string = o.id): Unit {
    const lying = { ...home, rx: near ? -88 : 88 };
    const shadow = this.s.put('fld-shadow', { transform: flat(home), '--c': PALETTE[elementOf(o)][0] }, '', this.world);
    const el = this.s.card(o, 'fld-card', { transform: pose(lying) }, this.world);
    const u = { o, el, shadow, at: lying, home, near };
    this.units.set(id, u);
    return u;
  }
  move(u: Unit, to: Partial<Spot>, ms: number, easing: string = EASE.out): Promise<void> {
    const from = u.at;
    u.at = { ...from, ...to };
    u.el.style.transform = pose(u.at);
    u.shadow.style.transform = flat(u.at);
    void this.s.show.play(u.shadow, [{ transform: flat(from) }, { transform: flat(u.at) }], ms, { easing });
    return this.s.show.play(u.el, [{ transform: pose(from) }, { transform: pose(u.at) }], ms, { easing });
  }
  async rise(u: Unit, ms = 380): Promise<void> {
    await this.move(u, { rx: u.near ? 9 : -9, y: 26 }, ms * 0.6, EASE.out);
    await this.move(u, { rx: 0, y: 0 }, ms * 0.4, EASE.in);
    this.thud(u, 0.7);
  }
  thud(u: Unit, k = 1): void {
    if (this.s.show.over) return;
    const w = 190 * k;
    const ring = this.s.put('fld-ring', { '--c': PALETTE[elementOf(u.o)][1] }, '', this.world);
    const at = (s: number) => `translate3d(${u.at.x}px, -2px, ${u.at.z}px) rotateX(90deg) scale(${s})`;
    void this.s.show.flash(ring, [{ transform: at(0.2), opacity: 1 }, { transform: at(1.5 * k), opacity: 0 }], 560, { easing: 'ease-out' });
    this.s.d.fx.dust(this.s.at(u.el, 0.5, 0.98), w * 0.55, LAND[elementOf(u.o)].far);
  }
  chest(u: Unit): Pt { return this.s.at(u.el, 0.5, 0.4); }
  box(u: Unit): Box { return rectOf(u.el); }

  async charge(u: Unit, ts: Unit[], power: number): Promise<void> {
    const { s } = this;
    const mid = ts.reduce((n, t) => n + t.at.x, 0) / ts.length;
    const front = u.near ? Math.max(...ts.map((t) => t.at.z)) : Math.min(...ts.map((t) => t.at.z));
    const dir = u.near ? -1 : 1;
    const target = () => joined(ts.map((t) => this.box(t)));
    const clip = s.d.frame();
    if (isRanged(u.o)) {
      await this.move(u, { z: u.home.z - dir * 26, rx: dir * -9, y: 0 }, 200, EASE.io);
      void this.move(u, { z: u.home.z + dir * 40, rx: dir * 12, y: 14 }, 170, EASE.out);
      return kinBlow(s.show, s.d.fx, u.o, this.chest(u), target(), { power, clip });
    }
    await this.move(u, { z: u.home.z - dir * 40, rx: dir * -12 }, 200, EASE.io);
    if (!s.show.over) s.d.fx.trail(u.el, PALETTE[elementOf(u.o)], 330 / s.show.rate);
    const goal = { x: mid + (mid > u.home.x ? -34 : 34), z: front - dir * 34 };
    await this.move(u, { x: (u.home.x + goal.x) / 2, z: (u.home.z + goal.z) / 2, y: 120, rx: dir * -6, rz: 5 }, 220, 'cubic-bezier(.2,.7,.5,1)');
    await this.move(u, { ...goal, y: 0, rx: dir * 15, rz: 0 }, 150, EASE.in);
    this.thud(u, 1.2);
    return kinBlow(s.show, s.d.fx, u.o, this.chest(u), target(), { power, clip });
  }
  back(u: Unit): Promise<void> { return this.move(u, { rx: 0, ry: 0, rz: 0, y: 0, ...u.home }, 320, EASE.io); }
  hurt(u: Unit, n: number, by: CardView, small = false): void {
    const { s } = this;
    if (!n || s.show.over) return;
    const at = this.chest(u);
    s.d.fx.hit(at, 0, elementOf(by), small ? 0.25 : 0.45);
    s.show.number({ x: at.x, y: at.y - 14 }, `−${n}`, small ? '' : 'hit-num-huge');
    const dir = u.near ? 1 : -1;
    void s.show.play(u.el.firstElementChild ?? u.el, [{ filter: 'brightness(1.9)' }, { filter: 'none' }], 300);
    void this.move(u, { z: u.home.z + dir * (small ? 16 : 44), rx: dir * -(small ? 10 : 20), y: small ? 0 : 12 }, 120).then(() => this.back(u));
  }
  async fall(u: Unit, wait: number): Promise<void> {
    const { s } = this;
    await s.show.wait(wait);
    u.el.classList.add('fld-dead');
    if (!s.show.over) heardFalling(this.chest(u).x);
    const side = u.near ? 1 : -1;
    await this.move(u, { rx: side * 14, z: u.at.z + side * 10 }, 180, EASE.io);
    await this.move(u, { rx: side * 87, y: 3 }, 300, EASE.in);
    this.thud(u);
    s.shake(3);
    await s.show.wait(160);
    if (!s.show.over) s.d.fx.wisps(s.at(u.el), { x: s.at(u.el).x, y: s.d.frame().y + 20 }, PALETTE[elementOf(u.o)], 8, 620);
    void s.show.play(u.shadow, [{ opacity: 1 }, { opacity: 0 }], 460, { fill: 'forwards' });
    await s.show.play(u.el, [{ transform: pose(u.at), opacity: 1 }, { transform: pose({ ...u.at, y: -34, s: (u.at.s ?? 1) * 0.94 }), opacity: 0 }], 520, { easing: EASE.in, fill: 'forwards' });
    u.el.style.opacity = '0';
  }
}
const fields = new WeakMap<Stage, Field>();

const say = (s: Stage, text: string) => {
  s.parts.say?.remove();
  const e = (s.parts.say = s.put('fld-say', {}, text));
  void s.show.play(e, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], 200);
};
const took = (f: FightResult, o: CardView) => f.took[o.id] ?? 0;
const MOST = (s: Stage) => (s.phone ? 8 : 14);

function ranks(n: number, x: number, z: number, wide: number, dir: number): Spot[] {
  if (n <= 3) return Array.from({ length: n }, (_, i) => ({ x: x + (i - (n - 1) / 2) * Math.min(wide / Math.max(1, n - 1), 190), z: z + (i % 2 ? dir * 40 : 0) }));
  const rows = n > 6 ? 2 : 1;
  const cols = Math.ceil(n / rows);
  return Array.from({ length: n }, (_, i) => {
    const r = Math.floor(i / cols);
    return { x: x + (i % cols - (cols - 1) / 2 + r * 0.5) * (wide / Math.max(1, cols - 1)) * 0.94, z: z + dir * r * 110, s: 0.68 };
  });
}
const attackerNear = (s: Stage, f: Fight) => f.attacker.controller === s.d.view.you || !f.blockers.some((b) => b.controller === s.d.view.you);

async function muster(s: Stage, f: Fight, fast: boolean): Promise<void> {
  const near = attackerNear(s, f);
  const shown = f.blockers.slice(0, MOST(s));
  const w = new Field(s, near ? f.attacker : f.blockers[0], near ? f.blockers[0] : f.attacker);
  fields.set(s, w);
  const few = shown.length <= 3;
  const lone = { x: few ? (near ? -w.reach * 0.45 : w.reach * 0.55) : near ? -w.reach * 0.8 : w.reach * 0.75, z: near ? FRONT : BACK };
  const a = w.add(f.attacker, lone, near);
  const many = ranks(shown.length, few ? (near ? w.reach * 0.35 : -w.reach * 0.38) : near ? w.reach * 0.2 : -w.reach * 0.25, near ? BACK : few ? FRONT : FRONT - 70, few ? w.reach * 1.05 : w.reach * 1.5, near ? -1 : 1);
  const bs = shown.map((o, i) => w.add(o, many[i]!, !near));
  say(s, `${nameOf(f.attacker)} attacks`);
  void w.look(WIDE, fast ? 620 : 950, 'cubic-bezier(.4,0,.2,1)');
  await s.show.wait(fast ? 260 : 480);
  await w.rise(a);
  await s.show.wait(fast ? 60 : 200);
  say(s, `${names(f.blockers)} ${f.blockers.length > 1 ? 'stand' : 'stands'} in the way`);
  if (f.blockers.length > shown.length) s.put('fld-more', {}, `+${f.blockers.length - shown.length} more`);
  await Promise.all(bs.map(async (b, i) => { await s.show.wait(i * (few ? 150 : 45)); await w.rise(b); }));
  void w.look({ ...WIDE, ry: -4 }, 5200, 'ease-in-out');
  await s.show.wait(fast ? 160 : 450);
}

async function clash(s: Stage, f: FightResult): Promise<void> {
  const w = fields.get(s);
  const a = w?.units.get(f.attacker.id);
  if (!w || !a) return;
  const hit = f.blockers.flatMap((o) => { const u = w.units.get(o.id); return u && took(f, o) ? [{ u, n: took(f, o) }] : []; });
  const crowd = hit.length > 3;
  for (const [i, ts] of (crowd ? [hit] : hit.map((h) => [h])).entries()) {
    const total = ts.reduce((n, t) => n + t.n, 0);
    const x = ts.reduce((n, t) => n + t.u.at.x, 0) / ts.length;
    say(s, `${crowd ? `${total} damage to ${ts.length} blockers` : `${total} damage to ${nameOf(ts[0]!.u.o)}`}`);
    void w.look({ rx: crowd ? -20 : -9, ry: i % 2 ? -19 : -12, x: x * 0.3, y: 20, z: crowd ? 0 : 130 }, 420);
    await w.charge(a, ts.map((t) => t.u), crowd || total >= 3 ? 1.3 : 0.8);
    for (const t of ts) w.hurt(t.u, t.n, f.attacker, crowd);
    s.shake(5);
    await s.show.freeze(90);
    await s.show.wait(isRanged(f.attacker) ? 260 : 120);
    await w.back(a);
    await s.show.wait(crowd ? 160 : 60);
  }
  const n = took(f, f.attacker);
  if (n) {
    const by = f.blockers.flatMap((o) => { const u = w.units.get(o.id); return u && (o.power ?? 0) > 0 ? [u] : []; });
    const team = by.length ? by : [...w.units.values()].filter((u) => u !== a);
    say(s, `${nameOf(f.attacker)} takes ${n}`);
    void w.look({ rx: -10, ry: -7, x: a.home.x * 0.35, y: 20, z: 110 }, 420);
    const lead = team.slice(0, 3);
    await Promise.all(lead.map(async (u, i) => { await s.show.wait(i * 110); await w.charge(u, [a], lead.length > 1 ? 0.8 : 1.2); }));
    w.hurt(a, n, lead[0]!.o);
    s.shake(5);
    await s.show.freeze(90);
    await s.show.wait(200);
    await Promise.all(lead.map((u) => w.back(u)));
  }
}

async function aftermath(s: Stage, f: FightResult): Promise<void> {
  const w = fields.get(s);
  if (!w) return;
  say(s, outcome(f));
  const gone = deadOf(f).flatMap((o) => w.units.get(o.id) ?? []);
  void w.look({ rx: -30, ry: 0, z: -70 }, 700);
  await s.show.wait(200);
  await Promise.all(gone.map((u, i) => w.fall(u, i * Math.min(170, 700 / gone.length))));
  const left = alive(f).flatMap((o) => w.units.get(o.id) ?? []);
  if (gone.length && left.length && left.length <= 3) {
    const x = left.reduce((n, u) => n + u.at.x, 0) / left.length;
    void w.look({ rx: -4, ry: left[0]!.near ? -10 : 10, x: x * 0.8, y: 10, z: left[0]!.near ? 40 : 240 }, 520);
    await s.show.wait(330);
    await Promise.all(left.map(async (u) => { await w.move(u, { y: 46 }, 150); await w.move(u, { y: 0 }, 130, EASE.in); w.thud(u); }));
  }
  await s.show.wait(gone.length ? 520 : 1000);
}

async function siege(s: Stage, x: Strike): Promise<void> {
  const { view } = s.d;
  const lord = Object.values(view.objects).find((o) => o.isCommander && o.owner === x.player);
  const w = new Field(s, x.hits[0]!.attacker, lord);
  fields.set(s, w);
  const wall = s.put('fld-wall', { transform: `translate3d(0, 0, ${BACK - 40}px)` }, '', w.world);
  const blocks = Array.from({ length: 21 }, (_, i) => s.put('fld-block', { left: `${(i % 7) * (100 / 7)}%`, top: `${Math.floor(i / 7) * 33.4}%` }, '', wall));
  const flag = s.put('fld-flag', { '--c': PALETTE[elementOf(lord)][0] }, '', wall);
  if (lord) s.art(lord, 'fld-flag-art', {}, flag);
  let life = x.life + x.total;
  const total = s.put('fld-life', {}, `${life}`, wall);
  const team = x.hits.slice(0, s.phone ? 3 : 5);
  const spots = ranks(team.length, team.length === 1 ? -w.reach * 0.5 : 0, FRONT, w.reach * 1.5, 1);
  const us = team.map((h, i) => w.add(h.attacker, spots[i]!, true));
  say(s, `Nobody stands between ${names(x.hits.map((h) => h.attacker))} and ${them(view, x.player)}`);
  void w.look({ rx: -14, ry: -12 }, 850, 'cubic-bezier(.4,0,.2,1)');
  await s.show.wait(420);
  await Promise.all(us.map(async (u, i) => { await s.show.wait(i * 80); await w.rise(u); }));
  await s.show.wait(260);
  for (const [i, h] of team.entries()) {
    const u = us[i]!;
    const last = i === team.length - 1;
    const landed = last ? x.hits.slice(i) : [h];
    const n = landed.reduce((m, y) => m + y.amount, 0);
    void w.look({ rx: -9, ry: i % 2 ? -10 : 10, y: 30, z: 90 }, 420);
    const far = isRanged(h.attacker);
    await w.move(u, { z: FRONT + 40, rx: 11 }, 190, EASE.io);
    if (far) void w.move(u, { z: FRONT - 60, rx: -11, y: 16 }, 170);
    else {
      if (!s.show.over) s.d.fx.trail(u.el, PALETTE[elementOf(h.attacker)], 340 / s.show.rate);
      await w.move(u, { x: u.home.x * 0.4, z: 0, y: 130, rx: 6 }, 220, 'cubic-bezier(.2,.7,.5,1)');
      await w.move(u, { x: u.home.x * 0.2, z: BACK + 10, y: 0, rx: -14 }, 160, EASE.in);
      w.thud(u, 1.3);
    }
    const target = rectOf(wall);
    const to = { x: target.x + target.w * 0.25, y: target.y, w: target.w * 0.5, h: target.h };
    await kinBlow(s.show, s.d.fx, h.attacker, w.chest(u), to, { power: last ? 1.3 : 0.8, clip: s.d.frame() });
    for (const y of landed) land(y.attacker.id);
    life -= n;
    total.textContent = `${life}`;
    if (!s.show.over) {
      const at = s.at(total);
      s.show.number({ x: at.x + 90, y: at.y }, `−${n}`, 'hit-num-huge');
      s.d.fx.chips(s.at(wall), ['#a59a8a', '#6f665b', '#d2c8b8'], last ? 30 : 14, 0.8);
      s.d.fx.dust(s.at(wall, 0.5, 0.95), 160);
    }
    void s.show.play(total, [{ transform: 'scale(1.7)', color: '#ff6a4a' }, { transform: 'none', color: '#fff' }], 420);
    void s.show.play(wall, [{ translate: '0 0' }, { translate: '7px 0' }, { translate: '-6px 0' }, { translate: '0 0' }], 300);
    const hole = blocks[[10, 9, 11, 3, 17][i % 5]!]!;
    if (n >= 3 && x.life > 0) void s.show.play(hole, [{ transform: 'none', opacity: 1 }, { transform: `translate(${rnd(-60, 60)}px, 130px) rotate(${rnd(-90, 90)}deg)`, opacity: 0 }], 620, { easing: EASE.in, fill: 'forwards' });
    s.shake(last ? 7 : 4);
    await s.show.freeze(last ? 120 : 60);
    await s.show.wait(far ? 220 : 100);
    await w.back(u);
  }
  if (x.life <= 0) {
    say(s, `${doing(view, x.player, 'is')} out of the game`);
    void w.look({ rx: -22, ry: 0, z: -60 }, 700);
    void s.show.play(flag, [{ transform: 'none' }, { transform: 'translateY(190px) rotate(38deg)', opacity: 0 }], 900, { easing: EASE.in, fill: 'forwards' });
    void s.show.play(total, [{ opacity: 1 }, { opacity: 0 }], 500, { fill: 'forwards' });
    await Promise.all(blocks.map((b, i) => s.show.wait(rnd(0, 380)).then(() => s.show.play(b, [{ transform: 'none', opacity: 1 }, { transform: `translate(${((i % 7) - 3) * 34}px, ${190 - Math.floor(i / 7) * 50}px) rotate(${rnd(-140, 140)}deg)`, opacity: 0 }], 760, { easing: EASE.in, fill: 'forwards' }))));
  } else say(s, `${doing(view, x.player, 'goes')} from ${x.life + x.total} to ${x.life}`);
  await s.show.wait(950);
}

async function war(s: Stage, fights: Fight[], results?: FightResult[]): Promise<void> {
  let w = fields.get(s);
  if (!w) {
    const near = attackerNear(s, fights[0]!);
    w = new Field(s, near ? fights[0]!.attacker : fights[0]!.blockers[0], near ? fights[0]!.blockers[0] : fights[0]!.attacker);
    fields.set(s, w);
    const n = fights.length;
    const step = (w.reach * 1.9) / n;
    const size = Math.min(0.95, step / 165);
    say(s, `${n} fights at once`);
    void w.look({ rx: -22, ry: -7, z: -30 }, results ? 600 : 900, 'cubic-bezier(.4,0,.2,1)');
    await s.show.wait(260);
    await Promise.all(fights.map(async (f, i) => {
      const x = (i - (n - 1) / 2) * step;
      await s.show.wait(i * 100);
      const a = w!.add(f.attacker, { x, z: near ? 110 : -130, s: size }, near);
      a.el.classList.add('fld-lead');
      const team = f.blockers.slice(0, 3);
      const bs = team.map((o, k) => w!.add(o, { x: x + (k - (team.length - 1) / 2) * step * 0.34, z: (near ? -130 : 110) + (k % 2) * 30, s: size * (team.length > 1 ? 0.72 : 1) }, !near));
      await w!.rise(a, 300);
      await Promise.all(bs.map((b) => w!.rise(b, 300)));
    }));
    await s.show.wait(results ? 160 : 500);
  }
  if (!results) return;
  void w.look({ rx: -14, ry: 8, z: 30 }, 2600, 'ease-in-out');
  await Promise.all(results.map(async (f, i) => {
    await s.show.wait(i * 210);
    const a = w!.units.get(f.attacker.id);
    if (!a) return;
    const hit = f.blockers.flatMap((o) => { const u = w!.units.get(o.id); return u && took(f, o) ? [u] : []; });
    if (hit.length) {
      await w!.charge(a, hit, 0.8);
      for (const u of hit) w!.hurt(u, took(f, u.o), f.attacker, true);
      s.shake(2);
      await s.show.wait(130);
      await w!.back(a);
    }
    const n = took(f, f.attacker);
    const by = f.blockers.flatMap((o) => { const u = w!.units.get(o.id); return u && (o.power ?? 0) > 0 ? [u] : []; })[0];
    if (!n || !by) return;
    await w!.charge(by, [a], 0.8);
    w!.hurt(a, n, by.o, true);
    await s.show.wait(130);
    await w!.back(by);
  }));
  const dead = results.flatMap(deadOf);
  say(s, dead.length ? `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}` : 'Nobody dies');
  await Promise.all(dead.flatMap((o) => w!.units.get(o.id) ?? []).map((u, i) => w!.fall(u, i * 70)));
  await s.show.wait(550);
}

export const battlefield: Look = {
  cls: 'field',
  block: muster,
  hit: clash,
  end: aftermath,
  together: war,
  strike: siege,
  async removal(s, b) {
    const w = new Field(s, b.victims[0], b.card);
    const shown = b.victims.slice(0, s.phone ? 4 : 6);
    const spots = ranks(shown.length, 0, 30, w.reach * 1.2, -1);
    const us = shown.map((o, i) => w.add(o, { ...spots[i]!, s: shown.length === 1 ? 1.15 : spots[i]!.s }, true));
    void w.look({ rx: -12, ry: -10 }, 700, 'cubic-bezier(.4,0,.2,1)');
    say(s, bare(b.spell.name));
    await s.show.wait(300);
    await Promise.all(us.map(async (u, i) => { await s.show.wait(i * 60); await w.rise(u, 300); }));
    const sky = s.art(b.card, 'fld-omen');
    s.el.insertBefore(sky, w.world);
    sky.style.opacity = '0.95';
    void s.show.play(sky, [{ opacity: 0, transform: 'scale(1.25)' }, { opacity: 0.95, transform: 'scale(1)' }], 520, { easing: EASE.out });
    void w.look({ rx: 2, ry: 8, y: -34 }, 620);
    await s.show.wait(700);
    const kind = elementOf(b.card);
    const light = b.verb === 'Exiled' || b.verb === 'Returned';
    void w.look({ rx: -16, ry: 4 }, 300, EASE.in);
    for (const u of us) {
      const r = w.box(u);
      const beam = s.d.show.add('fld-beam', { x: r.x + r.w / 2, y: s.d.frame().y });
      Object.assign(beam.style, { width: `${r.w * 0.9}px`, height: `${r.y + r.h - s.d.frame().y}px`, marginLeft: `${-r.w * 0.45}px` });
      beam.style.setProperty('--c', light ? '#fff1b8' : PALETTE[kind][1]);
      void s.show.flash(beam, [{ transform: 'scale(.1, 0)', opacity: 1 }, { transform: 'scale(.5, 1)', opacity: 1, offset: 0.14 }, { transform: 'scale(1, 1)', opacity: 0.9, offset: 0.4 }, { transform: 'scale(1.3, 1)', opacity: 0 }], light ? 1100 : 760);
    }
    await s.show.wait(130);
    if (!s.show.over) for (const u of us) { w.thud(u, 1.4); s.d.fx.hit(w.chest(u), Math.PI / 2, light ? 'W' : kind, us.length > 2 ? 0.5 : 0.9); }
    s.shake(6);
    say(s, `${names(b.victims)}: ${removed(b)}`);
    if (light && !s.show.over) heardLeaving(b);
    await s.show.freeze(90);
    await Promise.all(us.map(async (u, i) => {
      if (!light) return w.fall(u, 120 + i * 90);
      await s.show.wait(120 + i * 90);
      void s.show.play(u.shadow, [{ opacity: 1 }, { opacity: 0 }], 600, { fill: 'forwards' });
      if (!s.show.over) s.d.fx.motes(around(w.chest(u), 150, 200), PALETTE.W, 700);
      void s.show.play(u.el.firstElementChild ?? u.el, [{ filter: 'none', opacity: 1 }, { filter: 'brightness(3) saturate(0)', opacity: 0 }], 860, { easing: EASE.in, fill: 'forwards' });
      await w.move(u, { y: 230, ry: b.verb === 'Exiled' ? 0 : 200 }, 880, EASE.in);
    }));
    await s.show.wait(650);
  },
  async step(s, b) {
    let w = fields.get(s);
    if (!w) {
      fields.set(s, (w = new Field(s, b.step.card, b.step.card)));
      void w.look({ rx: -14, ry: -8 }, 620, 'cubic-bezier(.4,0,.2,1)');
    }
    const i = b.past.length % 3;
    const spot = (k: number): Spot => ({ x: (k - 1) * Math.min(230, w.reach * 0.72), z: k === 1 ? 0 : 50 });
    if (!i) {
      const old = [...w.units.values()];
      w.units.clear();
      await Promise.all(old.map((u) => w.move(u, { rx: 87 }, 200, EASE.in).then(() => { u.el.remove(); u.shadow.remove(); })));
    }
    if (!w.units.size) b.past.slice(b.past.length - i).forEach((p, k) => { if (p.card) void w.move(w.add(p.card, spot(k), true, `s${k}`), { rx: 0 }, 1); });
    say(s, `${b.step.name}: ${did(b)}`);
    void w.look({ rx: -12, ry: (1 - i) * 9, x: (i - 1) * 60 }, 460);
    if (b.step.card) {
      const u = w.add(b.step.card, spot(i), true, `s${i}`);
      await w.rise(u, 340);
      await w.move(u, { y: 58, s: 1.12 }, 170);
      await w.move(u, { y: 0, s: 1 }, 130, EASE.in);
      w.thud(u, 1.3);
      if (!s.show.over) s.d.fx.burst(w.chest(u), PALETTE[elementOf(b.step.card)], 14, 0.4);
    }
    await s.show.wait(480);
  },
};
