// Board interaction state machine: which objects/players are clickable for the pending decision and what a click does.
import { useCallback, useState } from 'react';
import type { Decision, DecisionResponse, GameView, ManaPool, ObjectId, PlayerId, TargetRef } from '@commandery/shared';
import { useToasts } from '../net/stores';
import { activeSpec, hasRef, nextDefender, sameRef, soleAction, tapKey, toggleBlock, toggleRef, type TapChoice } from './helpers';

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

export interface Interaction {
  st: IxState;
  patch(f: (s: IxState) => Partial<IxState>): void;
  hl: Record<ObjectId, string>;
  playerHl: Record<PlayerId, string>;
  tags: Record<ObjectId, string>;
  onObjectClick(id: ObjectId): void;
  onPlayerClick(id: PlayerId): void;
}

function objectName(view: GameView, id: ObjectId): string {
  return view.objects[id]?.name ?? 'That card';
}

export function useInteraction(view: GameView, decision: Decision | null, attachPick: { card: ObjectId; done(to: ObjectId): void } | null, act?: (r: DecisionResponse) => void): Interaction {
  const did = decision?.id ?? null;
  const [store, setStore] = useState<{ id: number | null; st: IxState }>({ id: null, st: INIT_IX });
  const st = store.id === did ? store.st : INIT_IX;
  const patch = useCallback(
    (f: (s: IxState) => Partial<IxState>) => setStore((prev) => {
      const cur = prev.id === did ? prev.st : INIT_IX;
      return { id: did, st: { ...cur, ...f(cur) } };
    }),
    [did],
  );

  const hl: Record<ObjectId, string> = {};
  const playerHl: Record<PlayerId, string> = {};
  const tags: Record<ObjectId, string> = {};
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
          const n = Object.values(st.blocks).filter((l) => l.includes(a)).length;
          if (n) tags[a] = `blocked x${n}`;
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
        for (const id of st.cards) hl[id] = 'selected';
        break;
      }
      default:
        break;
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
          if (s.taps.some((t) => t.id === id)) return { taps: s.taps.filter((t) => t.id !== id), srcPick: null };
          const combos = srcs.flatMap((x) => x.options.map((_, option) => ({ id, ability: x.ability, option })));
          if (combos.length === 1) return { taps: [...s.taps, combos[0]!], srcPick: null };
          return { srcPick: s.srcPick === id ? null : id };
        });
        break;
      }
      case 'chooseCards': {
        if (!decision.from.includes(id)) break;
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
  return { st, patch, hl, playerHl, tags, onObjectClick, onPlayerClick };
}
