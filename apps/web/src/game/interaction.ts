// Board interaction state machine: which objects/players are clickable for the pending decision and what a click does.
import { useCallback, useState } from 'react';
import { hasCombatTriggers, previewBlock } from './combatRead';
import { pickProblem, type CombatCost, type Decision, type DecisionResponse, type GameView, type ManaPool, type ObjectId, type PlayerId, type TargetRef } from '@commandery/shared';
import { useToasts } from '../net/stores';
import { activeSpec, hasRef, nextDefender, producedMana, sameRef, soleAction, tapKey, toggleBlock, toggleRef, type TapChoice } from './helpers';
import { allOf, costDemand, suggestFromHand, toMana } from './manaPick';

export interface IxState {
  actionCard: ObjectId | null;
  targets: Record<string, TargetRef[]>;
  attacks: Record<ObjectId, TargetRef>;
  atkPick: ObjectId | null;
  blocks: Record<ObjectId, ObjectId[]>;
  blkPick: ObjectId | null;
  taps: TapChoice[];
  srcPick: ObjectId | null;
  phyLife: number;
  usePool: Partial<ManaPool>;
  cards: ObjectId[];
}

export const INIT_IX: IxState = {
  actionCard: null,
  targets: {},
  attacks: {},
  atkPick: null,
  blocks: {},
  blkPick: null,
  taps: [],
  srcPick: null,
  phyLife: 0,
  usePool: {},
  cards: [],
};

export type PayState = CombatCost['creatures'][number]['state'];

const PAY_TAG: Record<PayState, string> = { now: 'Paying', waiting: 'Next', paid: 'Paid', unpaid: 'Not paid' };

export interface Interaction {
  st: IxState;
  patch(f: (s: IxState) => Partial<IxState>): void;
  hl: Record<ObjectId, string>;
  playerHl: Record<PlayerId, string>;
  tags: Record<ObjectId, string>;
  /** Paying for attackers or blockers: where each of them stands. */
  paying: Record<ObjectId, PayState>;
  onObjectClick(id: ObjectId): void;
  onPlayerClick(id: PlayerId): void;
}

/**
 * For a multi-option mana source clicked while paying: the option making a coloured symbol the cost still lacks once the
 * already-selected taps are counted (the most-needed one when several are short), or the first option when only generic
 * mana is left. Null for hybrid / Phyrexian / X costs or when nothing is needed, so the player still picks.
 */
export function neededOption<T extends { id: string; ability: number; option: number }>(cost: string, sources: { id: string; ability: number; options: string[][] }[], taps: { id: string; ability: number; option: number }[], combos: T[]): T | null {
  const need: Record<string, number> = {};
  let generic = 0;
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1]!;
    if (/^[WUBRGC]$/.test(sym)) need[sym] = (need[sym] ?? 0) + 1;
    else if (/^\d+$/.test(sym)) generic += Number(sym);
    else return null; // hybrid / phyrexian / X: let the player choose
  }
  let spare = 0;
  for (const t of taps) {
    const opt = sources.find((x) => x.id === t.id && x.ability === t.ability)?.options[t.option] ?? [];
    for (const sym of opt) {
      if ((need[sym] ?? 0) > 0) need[sym]!--;
      else spare++;
    }
  }
  const wanted = combos.filter((cb) => {
    const opt = sources.find((x) => x.id === cb.id && x.ability === cb.ability)?.options[cb.option] ?? [];
    return opt.some((sym) => (need[sym] ?? 0) > 0);
  });
  const colours = new Set(wanted.map((cb) => (sources.find((x) => x.id === cb.id && x.ability === cb.ability)?.options[cb.option] ?? []).join('')));
  if (colours.size === 1) return wanted[0]!;
  if (colours.size > 1) {
    let best: T | null = null;
    let bestN = 0;
    for (const cb of wanted) {
      const opt = sources.find((x) => x.id === cb.id && x.ability === cb.ability)?.options[cb.option] ?? [];
      const n = opt.reduce((a, sym) => a + (need[sym] ?? 0), 0);
      if (n > bestN) { best = cb; bestN = n; }
    }
    return best;
  }
  // nothing coloured left: any colour does for generic
  if (generic > spare || Object.values(need).every((n) => n === 0)) return combos[0] ?? null;
  return null;
}

function objectName(view: GameView, id: ObjectId): string {
  return view.objects[id]?.name ?? 'That card';
}

export function useInteraction(view: GameView, decision: Decision | null, attachPick: { card: ObjectId; done(to: ObjectId): void } | null, act?: (r: DecisionResponse) => void): Interaction {
  const did = decision?.id ?? null;
  const [store, setStore] = useState<{ id: number | null; st: IxState }>({ id: null, st: INIT_IX });
  // a pick the game made for the player (the only card on offer) starts out selected
  const suggested = decision?.kind === 'chooseCards' ? decision.suggested : undefined;
  const fresh = suggested ? { ...INIT_IX, cards: suggested } : INIT_IX;
  const st = store.id === did ? store.st : fresh;
  const patch = useCallback(
    (f: (s: IxState) => Partial<IxState>) => setStore((prev) => {
      const cur = prev.id === did ? prev.st : fresh;
      return { id: did, st: { ...cur, ...f(cur) } };
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [did],
  );

  const hl: Record<ObjectId, string> = {};
  const playerHl: Record<PlayerId, string> = {};
  const tags: Record<ObjectId, string> = {};
  const paying: Record<ObjectId, PayState> = {};
  const nameOfRef = (r: TargetRef) => (r.kind === 'player' ? (view.players.find((p) => p.id === r.id)?.name ?? r.id) : (view.objects[r.id]?.name ?? r.id));

  if (attachPick) {
    for (const [id, o] of Object.entries(view.objects)) if (o.zone === 'battlefield' && id !== attachPick.card) hl[id] = 'target';
  } else if (decision) {
    switch (decision.kind) {
      case 'priority': {
        for (const a of decision.actions) {
          if (!('card' in a)) continue;
          const can = !('affordable' in a) || a.affordable !== false;
          // a card is "playable" if any of its actions is affordable; otherwise it gets a faint hint
          if (can) hl[a.card] = 'playable';
          else if (!hl[a.card]) hl[a.card] = 'unaffordable';
        }
        if (st.actionCard) hl[st.actionCard] = 'selected';
        break;
      }
      case 'chooseTargets': {
        const spec = activeSpec(decision.specs, st.targets);
        for (const s of decision.specs) {
          for (const r of s.legal) {
            const mark = s === spec ? 'target' : 'legal';
            if (r.kind === 'object') hl[r.id] = hl[r.id] === 'target' ? 'target' : mark;
            else playerHl[r.id] = playerHl[r.id] === 'target' ? 'target' : mark;
          }
        }
        for (const list of Object.values(st.targets))
          for (const r of list) {
            if (r.kind === 'object') hl[r.id] = 'selected';
            else playerHl[r.id] = 'selected';
          }
        break;
      }
      case 'declareAttackers': {
        for (const a of decision.attackers) {
          hl[a.id] = 'playable';
          if (st.attacks[a.id]) {
            hl[a.id] = 'selected';
            tags[a.id] = '→ ' + nameOfRef(st.attacks[a.id]!);
          }
        }
        if (st.atkPick) {
          hl[st.atkPick] = 'picking';
          const a = decision.attackers.find((x) => x.id === st.atkPick);
          for (const r of a?.canAttack ?? []) {
            if (r.kind === 'player') playerHl[r.id] = 'target';
            else hl[r.id] = 'target';
          }
        }
        break;
      }
      case 'declareBlockers': {
        for (const a of decision.attackers) hl[a] = 'info';
        for (const b of decision.blockers) {
          hl[b.id] = 'playable';
          if (st.blocks[b.id]?.length) {
            hl[b.id] = 'selected';
            tags[b.id] = 'blocks ' + st.blocks[b.id]!.map((a) => view.objects[a]?.name ?? a).join(', ');
          }
        }
        for (const a of decision.attackers) {
          const bl = Object.entries(st.blocks).filter(([, l]) => l.includes(a)).map(([b]) => b);
          if (!bl.length) continue;
          tags[a] = `blocked x${bl.length}`;
          // preview who dies, on the tiles themselves
          const ao = view.objects[a];
          const bos = bl.map((b) => view.objects[b]).filter((x): x is NonNullable<typeof x> => !!x);
          if (!ao || bos.length !== bl.length) continue;
          const out = previewBlock(ao, bos, hasCombatTriggers);
          tags[a] += out.attacker === 'dies' ? ' · dies' : ' · survives';
          for (const b of bl) if (out.blockers[b] === 'dies' && tags[b] && !tags[b]!.endsWith(' · dies')) tags[b] += ' · dies';
        }
        if (st.blkPick) {
          hl[st.blkPick] = 'picking';
          const b = decision.blockers.find((x) => x.id === st.blkPick);
          for (const a of b?.canBlock ?? []) hl[a] = 'target';
        }
        break;
      }
      case 'payMana': {
        for (const s of decision.sources) hl[s.id] = 'playable';
        // until you pick sources yourself, show what auto pay would tap
        if (!st.taps.length)
          for (const t of decision.autoPlan ?? []) {
            hl[t.id] = 'autopay';
            const src = decision.sources.find((s) => s.id === t.id && s.ability === t.ability);
            tags[t.id] = `auto ${(src?.options[t.option] ?? []).join('')}`;
          }
        for (const t of st.taps) {
          hl[t.id] = 'selected';
          const src = decision.sources.find((s) => s.id === t.id && s.ability === t.ability);
          tags[t.id] = (src?.options[t.option] ?? []).join('');
        }
        if (st.srcPick) hl[st.srcPick] = 'picking';
        break;
      }
      case 'chooseCards': {
        for (const id of decision.from) hl[id] = 'legal';
        // "with different names", "total mana value 6 or less": grey out what no longer goes with the picks, and say why
        if (decision.rule && decision.max > 1)
          for (const id of decision.from) {
            const why = pickProblem(decision.rule, [...st.cards, id]);
            if (why && !st.cards.includes(id)) {
              hl[id] = 'nofit';
              tags[id] = why;
            }
          }
        for (const id of st.cards) hl[id] = 'selected';
        break;
      }
      default:
        break;
    }
    // Ghostly Prison: mark the creature this payment is for, and what became of the others. A creature that also makes the
    // mana keeps the word about that.
    // Ticking which ones to pay for: each says what it costs, and whether it comes along.
    if (decision.kind === 'chooseCards' && decision.combatCost)
      for (const id of decision.from) {
        const cost = decision.rule?.total?.value[id] ?? 0;
        tags[id] = st.cards.includes(id) ? `Pay ${cost}` : hl[id] === 'nofit' ? 'Too much mana' : 'Stays';
      }
    else for (const c of decision.combatCost?.creatures ?? []) {
      paying[c.id] = c.state;
      tags[c.id] = [PAY_TAG[c.state], tags[c.id]].filter(Boolean).join(' · ');
    }
  }

  const onObjectClick = (id: ObjectId) => {
    if (attachPick) {
      attachPick.done(id);
      return;
    }
    if (!decision) return;
    switch (decision.kind) {
      case 'priority': {
        const has = decision.actions.some((a) => 'card' in a && a.card === id);
        // one obvious action (play this land, cast this spell): just do it
        let sole = act ? soleAction(decision.actions, id) : null;
        // an ability activated from hand (cycling, channel...) is never the "obvious" click on a card in hand: a land with cycling
        // whose land drop is used up would otherwise get cycled by a click meant to play it. Show the action menu instead.
        if (sole && sole.type === 'activate' && view.objects[id]?.zone === 'hand') sole = null;
        if (sole && act) {
          act({ kind: 'action', actionId: sole.id });
          break;
        }
        const mine = decision.actions.filter((a) => 'card' in a && a.card === id);
        if (mine.length && mine.every((a) => 'affordable' in a && a.affordable === false)) {
          // never a silent click: say why nothing happened
          const a = mine[0]!;
          const cost = 'costText' in a && a.costText ? a.costText.replace(/\s*\(.*?\)\s*/g, '') : '';
          useToasts.getState().push(`${objectName(view, id)}: you can't pay for this right now${cost ? ` (needs ${cost}${/tax/.test('costText' in a ? a.costText : '') ? ', including commander tax' : ''})` : ''}.`);
        }
        patch((s) => ({ actionCard: has ? (s.actionCard === id ? null : id) : null }));
        break;
      }
      case 'chooseTargets': {
        const ref: TargetRef = { kind: 'object', id };
        patch((s) => {
          // toggle off if selected anywhere
          for (const sp of decision.specs) {
            if (hasRef(s.targets[sp.id] ?? [], ref)) return { targets: { ...s.targets, [sp.id]: (s.targets[sp.id] ?? []).filter((r) => !sameRef(r, ref)) } };
          }
          const spec = activeSpec(decision.specs, s.targets);
          const order = spec ? [spec, ...decision.specs.filter((x) => x !== spec)] : decision.specs;
          for (const sp of order) {
            if (!hasRef(sp.legal, ref)) continue;
            const cur = s.targets[sp.id] ?? [];
            if (cur.length >= sp.max && sp.max !== 1) continue;
            return { targets: { ...s.targets, [sp.id]: toggleRef(cur, ref, sp.max) } };
          }
          return {};
        });
        break;
      }
      case 'declareAttackers': {
        const a = decision.attackers.find((x) => x.id === id);
        if (a) {
          patch((s) => {
            if (s.attacks[id]) {
              // clicking an attacker again cycles its defender, then removes it from combat
              const next = nextDefender(a.canAttack, s.attacks[id]!);
              if (next) return { attacks: { ...s.attacks, [id]: next }, atkPick: null };
              const { [id]: _r, ...rest } = s.attacks;
              return { attacks: rest, atkPick: null };
            }
            if (a.canAttack.length === 1) return { attacks: { ...s.attacks, [id]: a.canAttack[0]! }, atkPick: null };
            return { atkPick: s.atkPick === id ? null : id };
          });
        } else {
          patch((s) => {
            const pick = decision.attackers.find((x) => x.id === s.atkPick);
            const ref: TargetRef = { kind: 'object', id };
            if (pick && hasRef(pick.canAttack, ref)) return { attacks: { ...s.attacks, [pick.id]: ref }, atkPick: null };
            return {};
          });
        }
        break;
      }
      case 'declareBlockers': {
        const isBlocker = decision.blockers.some((b) => b.id === id);
        patch((s) => {
          if (isBlocker) {
            if (s.blkPick === id) {
              const { [id]: _r, ...rest } = s.blocks;
              return { blkPick: null, blocks: rest };
            }
            return { blkPick: id };
          }
          if (s.blkPick && decision.attackers.includes(id)) return { blocks: toggleBlock(decision, s.blocks, s.blkPick, id) };
          return {};
        });
        break;
      }
      case 'payMana': {
        const srcs = decision.sources.filter((x) => x.id === id);
        if (!srcs.length) break;
        patch((s) => {
          // storage land (one mana per counter): each click adds one more mana, until the counters run out
          const unitSrc = srcs.find((x) => x.units);
          if (unitSrc) {
            const used = s.taps.filter((t) => t.id === id && t.ability === unitSrc.ability).length;
            if (used >= unitSrc.units! || s.taps.some((t) => t.id === id && t.ability !== unitSrc.ability)) return { taps: s.taps.filter((t) => t.id !== id), srcPick: null };
            const ucombos = unitSrc.options.map((_, option) => ({ id, ability: unitSrc.ability, option }));
            const pick = ucombos.length === 1 ? ucombos[0]! : neededOption(decision.cost, decision.sources, s.taps, ucombos) ?? ucombos[0]!;
            return { taps: [...s.taps, pick], srcPick: null };
          }
          if (s.taps.some((t) => t.id === id)) return { taps: s.taps.filter((t) => t.id !== id), srcPick: null };
          // "two mana in any combination of colors": start with the split the cost still needs (adjust it in the Pay box)
          const pickSrc = srcs.find((x) => x.pick);
          if (pickSrc?.pick) {
            const start = suggestFromHand(pickSrc.pick, costDemand(decision.cost, producedMana(decision, s.taps))) ?? allOf(pickSrc.pick, pickSrc.pick.colors[0]!);
            return { taps: [...s.taps, { id, ability: pickSrc.ability, option: 0, mana: toMana(pickSrc.pick, start) }], srcPick: null };
          }
          const combos = srcs.flatMap((x) => x.options.map((_, option) => ({ id, ability: x.ability, option })));
          if (combos.length === 1) return { taps: [...s.taps, combos[0]!], srcPick: null };
          // any-colour rocks and lands (Commander's Sphere, Arcane Signet, Command Tower): make the colour the cost still needs
          const pick = neededOption(decision.cost, decision.sources, s.taps, combos);
          if (pick) return { taps: [...s.taps, pick], srcPick: null };
          return { srcPick: s.srcPick === id ? null : id };
        });
        break;
      }
      case 'chooseCards': {
        if (!decision.from.includes(id)) break;
        if (decision.max > 1 && !st.cards.includes(id)) {
          // never a silent click: say why the card isn't added
          const why = pickProblem(decision.rule, [...st.cards, id]);
          const full = st.cards.length >= decision.max;
          if (why || full) {
            useToasts.getState().push(why ? `${objectName(view, id)} doesn't fit with your picks (${why}). Click a picked card to take it back.` : `You already picked ${decision.max}. Click a picked card to take it back.`);
            break;
          }
        }
        patch((s) => {
          if (s.cards.includes(id)) return { cards: s.cards.filter((c) => c !== id) };
          if (decision.max === 1) return { cards: [id] };
          if (s.cards.length >= decision.max) return {};
          return { cards: [...s.cards, id] };
        });
        break;
      }
      default:
        break;
    }
  };

  const onPlayerClick = (pid: PlayerId) => {
    if (!decision || attachPick) return;
    const ref: TargetRef = { kind: 'player', id: pid };
    if (decision.kind === 'chooseTargets') {
      patch((s) => {
        for (const sp of decision.specs) {
          if (hasRef(s.targets[sp.id] ?? [], ref)) return { targets: { ...s.targets, [sp.id]: (s.targets[sp.id] ?? []).filter((r) => !sameRef(r, ref)) } };
        }
        const spec = activeSpec(decision.specs, s.targets);
        const order = spec ? [spec, ...decision.specs.filter((x) => x !== spec)] : decision.specs;
        for (const sp of order) {
          if (!hasRef(sp.legal, ref)) continue;
          const cur = s.targets[sp.id] ?? [];
          if (cur.length >= sp.max && sp.max !== 1) continue;
          return { targets: { ...s.targets, [sp.id]: toggleRef(cur, ref, sp.max) } };
        }
        return {};
      });
    } else if (decision.kind === 'declareAttackers') {
      patch((s) => {
        const pick = decision.attackers.find((x) => x.id === s.atkPick);
        if (pick && hasRef(pick.canAttack, ref)) return { attacks: { ...s.attacks, [pick.id]: ref }, atkPick: null };
        return {};
      });
    }
  };

  void tapKey;
  return { st, patch, hl, playerHl, tags, paying, onObjectClick, onPlayerClick };
}
