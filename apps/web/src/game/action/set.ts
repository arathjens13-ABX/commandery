// A stage over the boards for the styles with a look of their own (film, arcade, comic, living art, battlefield). It covers the
// boards but never the hand, the stack or the buttons, and one tap closes it. Only big moments get it: every small fight in
// full costume would get old quickly, so those are played as "cards that fight".
import type { CardView } from '@commandery/shared';
import { isBigFight, type FightResult, type Fight, type Strike } from '../scenes';
import { bare } from '../stackGroups';
import type { Beat, Director, StyleScenes } from './director';
import { cards, isBigStrike, staged, standDown } from './fight';
import { EASE, type Pt } from './show';

type Css = Partial<Record<string, string | number>>;
export const nameOf = (o: CardView) => bare(o.name ?? 'Face-down creature');
/** "Transcendent Dragon and Haughty Djinn", or "Bear and 3 more". */
export const names = (os: CardView[]): string => (os.length > 2 ? `${nameOf(os[0]!)} and ${os.length - 1} more` : os.map(nameOf).join(' and '));

export class Stage {
  readonly el: HTMLDivElement;
  readonly w: number;
  readonly h: number;
  readonly phone: boolean;
  /** Whatever a style wants to find again in its next scene. */
  parts: Record<string, HTMLElement> = {};
  constructor(readonly d: Director, readonly cls: string) {
    const box = d.frame();
    const { phone } = d.room();
    this.phone = phone;
    this.w = box.w;
    this.h = box.h;
    this.el = d.show.add(`ax-set ax-set-${cls}`, box);
    Object.assign(this.el.style, { width: `${this.w}px`, height: `${this.h}px` });
    this.el.classList.toggle('ax-set-phone', phone);
    d.stage = this;
  }
  get show() { return this.d.show; }
  put(cls: string, css: Css = {}, text = '', parent: HTMLElement = this.el): HTMLDivElement {
    const e = document.createElement('div');
    e.className = cls;
    e.textContent = text;
    for (const [k, v] of Object.entries(css)) if (k.startsWith('--')) e.style.setProperty(k, String(v)); else Object.assign(e.style, { [k]: v });
    parent.appendChild(e);
    return e;
  }
  art(o: CardView | undefined, cls: string, css: Css = {}, parent?: HTMLElement): HTMLDivElement {
    const e = this.put(cls, css, '', parent);
    this.d.hands.mountArt(o, e);
    return e;
  }
  card(o: CardView, cls: string, css: Css = {}, parent?: HTMLElement): HTMLDivElement {
    const e = this.put(cls, css, '', parent);
    this.d.hands.mountCard(o, e);
    return e;
  }
  /** Moves to `to` and stays there. */
  move(e: HTMLElement, from: Css, to: Css, ms: number, easing: string = EASE.out): Promise<void> {
    Object.assign(e.style, to);
    return this.show.play(e, [from as Keyframe, to as Keyframe], ms, { easing });
  }
  /** The middle of something on the stage, in window coordinates, where sparks and numbers are drawn. */
  at(e: Element, fx = 0.5, fy = 0.5): Pt {
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width * fx, y: r.top + r.height * fy };
  }
  shake(px: number): void {
    void this.show.play(this.el, [{ translate: '0 0' }, { translate: `${-px}px ${px / 2}px` }, { translate: `${px * 0.7}px ${-px / 2}px` }, { translate: `${-px * 0.3}px 0` }, { translate: '0 0' }], 320);
  }
  clear(): void {
    for (const c of [...this.el.children]) this.d.remove(c as HTMLElement);
    this.parts = {};
  }
  async close(): Promise<void> {
    if (this.d.stage === this) this.d.stage = null;
    await this.show.play(this.el, [{ opacity: 1 }, { opacity: 0 }], 240);
    this.d.remove(this.el);
  }
}

/** One look: what its stage shows at each moment. */
export interface Look {
  cls: string;
  /** `fast`: the damage is already in, so get to it. */
  block(s: Stage, f: Fight, fast: boolean): Promise<void>;
  hit(s: Stage, f: FightResult): Promise<void>;
  end(s: Stage, f: FightResult): Promise<void>;
  /** Several fights at once: first how they line up, then (with `results`) how they end. Without it they fight as cards. */
  together?(s: Stage, fights: Fight[], results?: FightResult[]): Promise<void>;
  /** A player takes a big hit from creatures nobody blocked. Calls `land` for each as it lands. Without it they fight as cards. */
  strike?(s: Stage, x: Strike): Promise<void>;
  removal(s: Stage, b: Extract<Beat, { kind: 'removal' }>): Promise<void>;
  /** One trigger of a chain resolved. The stage stays open for the next one. */
  step(s: Stage, b: Extract<Beat, { kind: 'step' }>): Promise<void>;
}

const bigCard = (o: CardView) => o.isCommander || (o.power ?? 0) >= 4 || !!o.types?.includes('planeswalker');
/** The one fight that gets the stage. Several at once are easier to follow side by side, as cards. */
const lead = <F extends Fight>(fights: F[]): F | null => (fights.length === 1 && isBigFight(fights[0]!) ? fights[0]! : null);

/** From here on a hit nobody blocked is worth a look of its own, when a style has one. */
const FILMED_HIT = 6;

export function onStage(look: Look): StyleScenes {
  /** All of these fights fit on the stage together, and at least one of them matters. */
  const fits = (fights: Fight[]) => !!look.together && fights.length > 1 && staged(fights).length === fights.length && fights.some(isBigFight);
  const open = async (d: Director, keep = false): Promise<Stage> => {
    if (d.stage instanceof Stage && keep) return d.stage;
    await rest(d);
    const s = new Stage(d, look.cls);
    void d.show.play(s.el, [{ opacity: 0 }, { opacity: 1 }], 180);
    return s;
  };
  const rest = async (d: Director) => {
    await d.stage?.close();
    if (d.standing.fights.size) await standDown(d);
  };
  return {
    claim: cards.claim,
    async block(d, b) {
      const f = lead(b.fights);
      if (fits(b.fights)) return look.together!(await open(d), b.fights);
      if (!f) { await rest(d); return cards.block(d, b); }
      await look.block(await open(d), f, false);
    },
    async damage(d, b) {
      const f = lead(b.fights);
      let s = d.stage as Stage | null;
      if (fits(b.fights)) {
        s ??= await open(d);
        await look.together!(s, b.fights, b.fights);
        return s.close();
      }
      if (!f) { await s?.close(); return cards.damage(d, b); }
      if (!s) await look.block((s = await open(d)), f, true);
      await look.hit(s, f);
      await look.end(s, f);
      await s.close();
    },
    async strike(d, b) {
      const [x] = b.strikes;
      if (!look.strike || b.strikes.length !== 1 || !x || !(isBigStrike(x) || x.total >= FILMED_HIT)) { await rest(d); return cards.strike(d, b); }
      const s = await open(d);
      await look.strike(s, x);
      await s.close();
    },
    async removal(d, b) {
      if (!b.victims.some(bigCard)) { await rest(d); return cards.removal(d, b); }
      const s = await open(d);
      await look.removal(s, b);
      await s.close();
    },
    async step(d, b) {
      if (b.total < 2) return cards.step(d, b);
      await look.step(await open(d, true), b);
    },
    rest,
    hold: 700,
  };
}
