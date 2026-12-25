// Plays a short piece of a real game from a prepared board and lets a test check the outcome: `new Play({ mine: [...] }).cast('Opt')`.
// Both players start with two of each basic land; mana is free. Questions not answered by the test are answered by the bot.
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { addMana, drive, nameOf, pend, respond } from './helpers.js';
import { setup, c } from './boardSetup.js';

export interface Board { mine?: string[]; hand?: string[]; library?: string[]; graveyard?: string[]; theirs?: string[]; theirHand?: string[]; theirLibrary?: string[];
  /** boards of a third and fourth player, in turn order */
  others?: string[][] }
/** Answers to the questions asked along the way. Names are card names; 'me' and 'opp' are the players. */
export interface Answers { targets?: string[]; option?: RegExp; cards?: string[]; number?: number }

const BASICS = ['Plains', 'Swamp', 'Mountain', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain', 'Island', 'Forest'];
type Decision = ReturnType<typeof pend>['decision'];

export class Play {
  readonly game: GameImpl;
  readonly me: PlayerId;
  readonly opp: PlayerId;

  constructor(b: Board) {
    const s = setup([...BASICS, ...(b.mine ?? [])], [], [...BASICS, ...(b.theirs ?? [])], [], 2 + (b.others?.length ?? 0));
    this.game = s.game; this.me = s.me; this.opp = s.opp;
    const { lists } = this.game.g.s;
    const extra = this.game.g.alivePlayers().map((p) => p.id).filter((p) => p !== this.me && p !== this.opp);
    extra.forEach((p, i) => { lists[p].hand = []; for (const n of [...BASICS, ...b.others![i]]) this.game.g.s.objects[createCardObject(this.game.g, c(n).id, p, 'battlefield').id].ctrlTs = 0; });
    lists[this.me].hand = []; lists[this.opp].hand = [];
    const add = (who: PlayerId, zone: 'hand' | 'graveyard' | 'library', names: string[] = []) => { for (const n of names) createCardObject(this.game.g, c(n).id, who, zone); };
    add(this.me, 'hand', b.hand); add(this.me, 'graveyard', b.graveyard); add(this.me, 'library', b.library);
    add(this.opp, 'hand', b.theirHand); add(this.opp, 'library', b.theirLibrary);
    this.refresh();
  }

  private refresh() { this.game.g.touch(); this.game.refreshPending(); }
  private name(id: string) { return this.game.g.s.objects[id] ? nameOf(this.game, id as ObjectId) : id; }

  private answer(d: Decision, a: Answers): unknown {
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind === 'chooseTargets' && a.targets) {
      const left = [...a.targets];
      const targets = Object.fromEntries(d.specs.map((sp) => {
        const got: typeof sp.legal = [];
        for (let i = 0; i < left.length && got.length < sp.max;) {
          const want = left[i] === 'opp' ? this.opp : left[i] === 'me' ? this.me : left[i];
          const hit = sp.legal.find((t) => !got.includes(t) && (t.kind === 'player' ? t.id === want : this.name(t.id) === want));
          if (hit) { got.push(hit); left.splice(i, 1); } else i++;
        }
        return [sp.id, got];
      }));
      return { kind: 'targets', targets };
    }
    if (d.kind === 'chooseOption') {
      const pick = d.options.filter((o) => (a.option ? a.option.test(o.label) : /^(yes|pay)$/i.test(o.id)));
      if (pick.length) return { kind: 'options', ids: pick.slice(0, d.max).map((o) => o.id) };
    }
    if (d.kind === 'chooseCards' && a.cards) {
      const ids: string[] = [];
      for (const n of a.cards) { const hit = d.from.find((id) => !ids.includes(id) && this.name(id) === n); if (hit && ids.length < d.max) ids.push(hit); }
      if (ids.length && ids.length >= d.min) return { kind: 'cards', cards: ids };
    }
    if (d.kind === 'chooseNumber' && a.number !== undefined) return { kind: 'number', value: a.number };
    return undefined;
  }

  private take(match: (a: { type: string; card?: string; label: string }) => boolean, a: Answers): this {
    addMana(this.game, this.me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 });
    this.game.refreshPending();
    const d = pend(this.game).decision;
    const action = d.kind === 'priority' ? d.actions.find((x) => match(x as never)) : undefined;
    if (!action) throw new Error('that action is not offered');
    respond(this.game, { kind: 'action', actionId: action.id });
    drive(this.game, (p, gm) => {
      const { stack, pending } = gm.g.s;
      if (p.decision.kind === 'priority') return stack.length || pending.length ? undefined : 'stop';
      return (this.answer(p.decision, a) ?? botRespond(gm, p.player as PlayerId)) as never;
    });
    return this;
  }
  cast(card: string, a: Answers = {}) { return this.take((x) => x.type === 'cast' && !!x.card && this.name(x.card) === card, a); }
  activate(card: string, label: RegExp = /./, a: Answers = {}) { return this.take((x) => x.type === 'activate' && !!x.card && this.name(x.card) === card && label.test(x.label), a); }

  /** Attack the opponent, unblocked, and play to my second main phase. `use` picks an action offered on the way (ninjutsu). */
  attack(cards: string[], use?: RegExp, a: Answers = {}): this {
    let declared = false, used = false;
    drive(this.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') {
        if (gm.g.s.step === 'main2' || gm.g.s.activePlayer !== this.me) return 'stop';
        const hit = use && !used && p.player === this.me ? d.actions.find((x) => use.test(x.label)) : undefined;
        if (hit) { used = true; return { kind: 'action', actionId: hit.id }; }
        return undefined;
      }
      if (d.kind === 'declareAttackers') {
        const going = declared ? [] : d.attackers.filter((x) => cards.includes(this.name(x.id)));
        declared = true;
        return { kind: 'attackers', attacks: going.map((x) => ({ attacker: x.id, target: x.canAttack[0] })) };
      }
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      return (this.answer(d, a) ?? botRespond(gm, p.player as PlayerId)) as never;
    });
    return this;
  }

  /** Play on, nobody attacking, to the opponent's first main phase. */
  toOpponentsTurn(a: Answers = {}): this { return this.toMain(this.opp, a); }
  /** ... and on through their turn to my next first main phase. */
  toMyNextTurn(a: Answers = {}): this { return this.toMain(this.opp, a).toMain(this.me, a); }
  private toMain(who: PlayerId, a: Answers): this {
    drive(this.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') return gm.g.s.activePlayer === who && gm.g.s.step === 'main1' ? 'stop' : undefined;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
      return (this.answer(d, a) ?? botRespond(gm, p.player as PlayerId)) as never;
    });
    return this;
  }

  counters(card: string, counters: Record<string, number>): this { Object.assign(this.find(card).counters, counters); this.refresh(); return this; }
  find(card: string, who: PlayerId = this.me) {
    const o = this.all(card, who)[0];
    if (!o) throw new Error(`${card} is not on the battlefield`);
    return o;
  }
  all(card: string, who: PlayerId = this.me) { const { battlefield, objects } = this.game.g.s; return battlefield.map((id) => objects[id]).filter((o) => o.controller === who && this.name(o.id) === card); }
  size(card: string, who: PlayerId = this.me) { const ch = chars(this.game.g, this.find(card, who)); return `${ch.power}/${ch.toughness}`; }
  zone(zone: 'hand' | 'graveyard' | 'library' | 'exile', who: PlayerId = this.me) { return this.game.g.s.lists[who][zone].map((id) => this.name(id)); }
  life(who: PlayerId = this.me) { return this.game.g.player(who).life; }
  /** The game log with card names filled in. */
  log() { return this.game.g.s.log.map((l) => l.text.replace(/\[\[(\w+)\]\]/g, (_m, i: string) => l.refs?.[i]?.name ?? this.name(i))); }
}
