// Dev harness
import { useEffect, useMemo, useState } from 'react';
import type { CardView, Color, GameInput, GameView, PickRule, PlayerView, TargetRef, ZoneName } from '@commandery/shared';
import { withBlockBeats } from '../game/combatBeat';
import { GameTable } from '../game/GameTable';
import { setCardService, LocalService } from '../cards/service';
import { useCardCache } from '../cards/store';
import { SAMPLE_CARDS } from '../dev/sampleCards';
import { useSettings } from '../lib/settings';

const modules = import.meta.glob('../../../../packages/shared/fixtures/*.json', { eager: true, import: 'default' }) as Record<string, GameView>;

export interface Fixture {
  name: string;
  view: GameView;
}

export function loadFixtures(): Fixture[] {
  return Object.entries(modules)
    .map(([path, view]) => ({ name: path.replace(/^.*view-/, '').replace(/\.json$/, ''), view }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function withDemoCombat(view: GameView): GameView {
  const others = view.players.filter((p) => p.id !== view.you);
  const mine = view.you;
  const objects = { ...view.objects };
  const attackers: NonNullable<GameView['combat']>['attackers'] = [];
  others.forEach((p, i) => {
    const creatures = Object.values(objects).filter((o) => o.controller === p.id && o.zone === 'battlefield' && o.types?.includes('creature')).slice(0, 2);
    const target = i === 0 ? (others[1] ?? null)?.id ?? mine : mine;
    if (!target) return;
    for (const c of creatures) {
      const t = { kind: 'player' as const, id: target };
      objects[c.id] = { ...c, attacking: t, tapped: true };
      attackers.push({ id: c.id, target: t, blockedBy: [] });
    }
  });
  return { ...view, objects, combat: { attackers } };
}

export function withDemoStack(view: GameView): GameView {
  const opp = view.players.find((p) => p.id !== view.you);
  if (!opp || !view.you) return view;
  const me = view.you;
  const myCreature = Object.values(view.objects).find((o) => o.controller === me && o.zone === 'battlefield' && o.types?.includes('creature'));
  const stack: GameView['stack'] = [
    { id: 'demo-trig', controller: opp.id, kind: 'triggered', name: 'Soul Warden', text: 'Whenever another creature enters, you gain 1 life.', targets: [] },
    {
      id: 'demo-spell',
      controller: opp.id,
      kind: 'spell',
      name: 'Arc Lightning',
      text: 'Arc Lightning deals 3 damage divided as you choose among one, two, or three targets.',
      targets: [{ kind: 'player', id: me }, ...(myCreature ? [{ kind: 'object' as const, id: myCreature.id }] : [])],
    },
  ];
  const players = view.players.map((p) => (p.id === me ? { ...p, manaPool: { ...p.manaPool, R: 2, G: 1 } } : p));
  return { ...view, stack, players };
}

export function withDemoSymbols(view: GameView): GameView {
  const me = view.you ?? view.players[0]!.id;
  const seq = view.log.at(-1)?.seq ?? 0;
  const say = (i: number, text: string) => ({ ...(view.log.at(-1) ?? { ts: 0, kind: 'game' as const }), seq: seq + i, turn: view.turn, text, refs: undefined, player: me });
  const log = [
    ...view.log,
    say(1, 'Frontier Siege resolves: At the beginning of each of your main phases, add {G}{G}.'),
    say(2, `[[p:${me}]] activates Kitchen Finks: {1}{G/W}{B/P}, {T}: Add {C}{C} or {10}{E}`),
  ];
  const text = 'Whenever a player casts a spell, that player pays {2}{U/R} or {R/G/P}. {T}, {Q}: Add {W}{U}{B}{R}{G}{C}{S}.';
  const stack: GameView['stack'] = ['Smothering Tithe', 'Rhystic Study', 'Frontier Siege'].map((name, i) => ({ id: `sym-${i}`, controller: me, kind: 'triggered', name, text: i === 1 ? 'You may draw a card unless that player pays {1}{G}.' : text, targets: [], modes: i === 2 ? ['Khans: add {G}{G}'] : undefined }));
  const p = view.pending;
  if (!p?.mine) return { ...view, log, stack };
  let d = { ...p.decision, prompt: `${p.decision.prompt || 'You have priority'} ({X}{G}{G})` };
  if (d.kind === 'chooseOption') d = { ...d, options: d.options.map((o, i) => (i ? o : { ...o, label: 'Add {G}{G}', hint: 'costs {2}' })) };
  if (d.kind === 'manualResolve') d = { ...d, text: `${text}\nAdd {G}{G}.` };
  return { ...view, log, stack, pending: { ...p, decision: d } };
}

export function withLingering(view: GameView): GameView {
  const opp = view.players.find((p) => p.id !== view.you);
  if (!opp || !view.you) return view;
  const made = (pid: string) => Object.values(view.objects).filter((o) => o.controller === pid && o.zone === 'battlefield' && o.types?.includes('creature')).map((o) => o.id);
  const [mine, theirs] = [made(view.you), made(opp.id)];
  const lingering: GameView['lingering'] = [
    { id: 'g1', kind: 'soon', controller: opp.id, name: 'Woodfall Primus', sourceId: theirs[0], text: 'Blitz: sacrifice it at the beginning of the next end step', on: theirs.slice(0, 1) },
    { id: 'g2', kind: 'lasting', controller: view.you, name: 'Overrun', text: 'Gets +3/+3, has trample', on: mine, until: 'turn' },
    { id: 'g3', kind: 'lasting', controller: opp.id, name: 'Disrupt Decorum', text: `Is goaded by ${opp.name}: it attacks each combat, and someone else if able`, on: mine.slice(0, 1), until: 'nextTurn', untilPlayer: opp.id },
    { id: 'g4', kind: 'lasting', controller: view.you, name: 'Teferi, Temporal Archmage', text: 'You may activate loyalty abilities of planeswalkers you control on any player\'s turn any time you could cast an instant', until: 'game' },
    { id: 'g5', kind: 'always', controller: opp.id, name: 'Caldaia Guardian', text: 'Whenever Caldaia Guardian or another creature you control with mana value 4 or greater dies, create two 1/1 green and white Citizen creature tokens.' },
    { id: 'g6', kind: 'always', controller: view.you, name: 'Glorious Anthem', text: 'Creatures you control get +1/+1.' },
  ];
  return { ...view, lingering };
}

export function withBigStack(view: GameView): GameView {
  const [opp, opp2 = opp] = view.players.filter((p) => p.id !== view.you);
  if (!opp || !opp2 || !view.you) return view;
  const pile = (n: number, key: string, controller: string, name: string, text: string): GameView['stack'] =>
    Array.from({ length: n }, (_, i) => ({ id: `big-${key}-${i}`, controller, kind: 'triggered' as const, name, text, targets: [] }));
  const stack = [
    ...pile(20, 'a', opp2.id, 'Soul Warden', 'You gain 1 life.'),
    ...pile(1, 'b', view.you, 'Rhystic Study', 'You may draw a card unless that player pays {1}.'),
    ...pile(25, 'c', opp.id, 'Impact Tremors', 'Impact Tremors deals 1 damage to each opponent.'),
  ];
  const d = view.pending?.mine ? view.pending.decision : undefined;
  const pending = view.pending?.mine && d?.kind === 'priority'
    ? { ...view.pending, decision: { ...d, actions: [...d.actions, { id: 'big-pass', type: 'pass' as const, label: 'Let all 25 resolve', until: 'groupResolves' as const, count: 25 }] } }
    : view.pending;
  return { ...view, stack, pending };
}

export function asDuel(view: GameView, locked: boolean): GameView {
  const players = view.players.map((p) => ({
    ...p,
    life: Math.min(20, p.life),
    commanders: p.commanders.map((c, i) => (p.id === view.you && locked ? (i ? { ...c, locked, cost: undefined, castWait: undefined } : { ...c, timesCastFromCommandZone: 1 }) : c)),
  }));
  return { ...view, format: 'duel-commander', players };
}

export function asOathbreaker(view: GameView, state: string, two: boolean): GameView {
  const me = view.players.find((p) => p.id === view.you);
  const like = me && Object.values(view.objects).find((o) => o.isCommander && o.owner === me.id);
  if (!me || !like) return view;
  const objects = { ...view.objects };
  const d = view.pending?.mine ? view.pending.decision : undefined;
  const actions = d?.kind === 'priority' ? [...d.actions] : [];
  const commanders: PlayerView['commanders'] = [];
  const pairs: [walker: string, spell: string, cost: string][] = [['Chandra, Torch of Defiance', 'Lightning Bolt', '{R}'], ['Saheeli, Sublime Artificer', 'Expressive Iteration', '{U}{R}']];
  pairs.slice(0, two ? 2 : 1).forEach(([walker, spell, cost], i) => {
    const [w, s] = [`oath-w${i}`, `oath-s${i}`];
    const out = state !== 'waits' && i === 0;
    objects[w] = { ...like, id: w, name: walker, cardId: undefined, manaCost: '{2}{R}{R}', types: ['planeswalker'], typeLine: 'Legendary Planeswalker', power: undefined, toughness: undefined, loyalty: 4, zone: out ? 'battlefield' : 'command' };
    objects[s] = { ...objects[w]!, id: s, name: spell, manaCost: cost, types: ['instant'], typeLine: 'Instant', loyalty: undefined, isCommander: false, zone: state === 'cast' && i === 0 ? 'stack' : 'command' };
    commanders.push({ ...me.commanders[0]!, key: w, name: walker, objectId: w, zone: objects[w]!.zone, tax: 0, cost: '{2}{R}{R}', castWait: undefined });
    commanders.push({ ...me.commanders[0]!, key: s, name: spell, objectId: s, zone: objects[s]!.zone, tax: i ? 0 : 2, cost: i ? cost : '{2}{R}', signatureOf: w, castWait: out ? undefined : 'oathbreaker' });
    if (out && state === 'ready') actions.push({ id: `cast-${s}`, type: 'cast', label: `Cast ${spell}`, card: s, affordable: true } as (typeof actions)[number]);
  });
  commanders.sort((a, b) => Number(!!a.signatureOf) - Number(!!b.signatureOf));
  const old = new Set(me.commanders.map((c) => c.objectId));
  const command = commanders.filter((c) => c.zone === 'command').map((c) => c.objectId!);
  const field = commanders.filter((c) => c.zone === 'battlefield').map((c) => c.objectId!);
  const z = view.zones[me.id]!;
  return {
    ...view, objects, format: 'oathbreaker',
    zones: { ...view.zones, [me.id]: { ...z, command, battlefield: [...z.battlefield.filter((id) => !old.has(id)), ...field] } },
    players: view.players.map((p) => (p.id === me.id ? { ...p, life: 20, commanders } : { ...p, life: Math.min(20, p.life) })),
    pending: view.pending?.mine && d?.kind === 'priority' ? { ...view.pending, decision: { ...d, actions } } : view.pending,
  };
}

export function withCommander(view: GameView, state: string, tax: number, partner: boolean): GameView {
  const me = view.players.find((p) => p.id === view.you);
  const first = me?.commanders[0];
  const base = first?.objectId ? view.objects[first.objectId] : undefined;
  if (!me || !first || !base) return view;
  const zone = state === 'away' ? ('battlefield' as const) : ('command' as const);
  const pips = (base.manaCost ?? '{G}{W}{U}{B}').replace(/^\{(\d+)\}/, '');
  const generic = Number(/^\{(\d+)\}/.exec(base.manaCost ?? '')?.[1] ?? 0) + tax;
  const cost = `${generic ? `{${generic}}` : ''}${pips}`;
  const wait = state === 'mana' || state === 'timing' ? { castWait: state as 'mana' | 'timing' } : {};
  const objects = { ...view.objects, [base.id]: { ...base, zone } };
  const mine = [{ ...first, zone, tax, timesCastFromCommandZone: tax / 2, ...(zone === 'command' ? { cost, ...wait } : {}) }];
  if (partner) {
    objects.cmdr2 = { ...objects[base.id]!, id: 'cmdr2', zone: 'command' };
    mine.push({ ...first, key: `${first.key}:2`, objectId: 'cmdr2', zone: 'command', tax: 0, timesCastFromCommandZone: 0, cost: base.manaCost ?? '', castWait: 'mana' });
  }
  const z = view.zones[me.id]!;
  const without = (ids: string[]) => ids.filter((id) => id !== base.id);
  const zones = { ...view.zones, [me.id]: { ...z, command: [...without(z.command), ...(zone === 'command' ? [base.id] : []), ...(partner ? ['cmdr2'] : [])], battlefield: [...without(z.battlefield), ...(zone === 'battlefield' ? [base.id] : [])] } };
  const pd = view.pending;
  const actions = pd?.mine && pd.decision.kind === 'priority' ? pd.decision.actions.filter((a) => !('card' in a && a.card === base.id)) : [];
  if (state === 'ready') actions.push({ id: 'cmdr-cast', type: 'cast', card: base.id, alt: 'commander', label: `Cast ${base.name} from command zone`, costText: `${cost}${tax ? ` (incl. {${tax}} tax)` : ''}` });
  return {
    ...view, objects, zones,
    players: view.players.map((p) => (p.id === me.id ? { ...p, commanders: mine } : p)),
    pending: pd?.mine && pd.decision.kind === 'priority' ? { ...pd, decision: { ...pd.decision, actions } } : pd,
  };
}

export function withFoes(view: GameView, count: number, at: ZoneName, pair: boolean): GameView {
  const base = view.players.flatMap((p) => p.commanders).map((c) => c.objectId && view.objects[c.objectId]).find((o): o is CardView => !!o);
  if (!base) return view;
  const cards: [id: string, name: string, cost: string][] = [['kalamax-the-stormsire', 'Kalamax, the Stormsire', '{1}{G}{U}{R}'], ['shiko-and-narset-unified', 'Shiko and Narset, Unified', '{1}{U}{R}{W}'], ['anhelo-the-painter', 'Anhelo, the Painter', '{U}{B}{R}']];
  const seconds: typeof cards = [['thrasios-triton-hero', 'Thrasios, Triton Hero', '{G}{U}'], ['tymna-the-weaver', 'Tymna the Weaver', '{1}{W}{B}'], ['krenko-mob-boss', 'Krenko, Mob Boss', '{2}{R}{R}']];
  const players = view.players.filter((p) => p.id === view.you || view.players.filter((x) => x.id !== view.you).indexOf(p) < count);
  const objects = { ...view.objects };
  const zones = { ...view.zones };
  let i = -1;
  const out = players.map((p) => {
    if (p.id === view.you) return p;
    i++;
    const old = p.commanders.map((c) => c.objectId);
    const z = { ...zones[p.id]!, command: zones[p.id]!.command.filter((id) => !old.includes(id)) };
    const commanders = [cards[i]!, ...(pair ? [seconds[i]!] : [])].map(([cardId, name, cost], k): PlayerView['commanders'][number] => {
      const id = `foe${i}-${k}`;
      const zone = i === 2 && !k ? at : 'command';
      const tax = i === 1 && !k ? 4 : 0;
      const seen = zone !== 'hand' && zone !== 'library';
      if (seen) objects[id] = { ...base, id, cardId, name, manaCost: cost, owner: p.id, controller: p.id, zone, isCommander: true };
      if (zone === 'command' || zone === 'battlefield' || zone === 'graveyard' || zone === 'exile') z[zone] = [...z[zone], id];
      return { key: `${p.id}:${k}`, cardId, name, zone, tax, timesCastFromCommandZone: tax / 2, ...(seen ? { objectId: id } : {}), ...(zone === 'command' ? { cost: tax ? '{5}{U}{R}{W}' : cost } : {}) };
    });
    zones[p.id] = z;
    return { ...p, commanders };
  });
  return { ...view, players: out, objects, zones };
}

export function withWaitOnOpponent(view: GameView): GameView {
  const opp = view.players.find((p) => p.id !== view.you);
  if (!opp) return view;
  return { ...view, priorityPlayer: opp.id, pending: { player: opp.id, mine: false, kind: 'chooseTargets', prompt: `${opp.name} is choosing targets` } };
}

/** Gitaxian Probe */
export function withDemoReveal(view: GameView): GameView {
  const [opp, opp2] = view.players.filter((p) => p.id !== view.you);
  if (!opp || !view.you) return view;
  const mine = (view.zones[view.you]?.hand ?? []).map((id) => view.objects[id]).filter(Boolean);
  const objects = { ...view.objects };
  const known: string[] = [];
  mine.slice(0, 2).forEach((o, i) => {
    const id = `rv${i}`;
    objects[id] = { ...o!, id, owner: opp.id, controller: opp.id, zone: 'hand' };
    known.push(id);
  });
  const zones = { ...view.zones, [opp.id]: { ...view.zones[opp.id]!, hand: known } };
  const revealed: GameView['revealed'] = [{ id: 1, cards: known, by: opp.id, to: [view.you], reason: 'Gitaxian Probe' }];
  if (opp2 && mine[2]) {
    objects.rvTop = { ...mine[2]!, id: 'rvTop', owner: opp2.id, controller: opp2.id, zone: 'library' };
    zones[opp2.id] = { ...view.zones[opp2.id]!, libraryTopKnown: 'rvTop' };
    revealed.push({ id: 2, cards: ['rvTop'], by: opp2.id, to: 'all', reason: 'explore' });
  }
  return { ...view, objects, zones, revealed };
}

export function withDemoAftermath(view: GameView): GameView {
  const objects = { ...view.objects };
  const me = view.you;
  const mine = Object.values(objects).find((o) => o.controller === me && o.zone === 'battlefield' && o.types?.includes('creature'));
  const atk = view.combat?.attackers[0];
  const combat = view.combat ? { attackers: view.combat.attackers.map((a, i) => (i === 0 && mine ? { ...a, blockedBy: [mine.id] } : a)) } : null;
  if (mine && atk) {
    objects[mine.id] = { ...mine, blocking: [atk.id], damage: 2 };
    objects[atk.id] = { ...objects[atk.id]!, blockedBy: [mine.id], damage: 2 };
  }
  const gone = Object.values(objects).find((o) => o.controller !== me && o.zone === 'battlefield' && o.types?.includes('creature') && o.id !== atk?.id);
  const zones = { ...view.zones };
  if (gone) {
    delete objects[gone.id];
    zones[gone.controller] = { ...zones[gone.controller]!, battlefield: zones[gone.controller]!.battlefield.filter((id) => id !== gone.id) };
  }
  const combat2 = combat && gone ? { attackers: combat.attackers.filter((a) => a.id !== gone.id) } : combat;
  return { ...view, objects, zones, combat: combat2, version: view.version + 1 };
}

export function withDemoVariant(view: GameView, kind: string): GameView {
  const base = Object.values(view.objects)[0]!;
  const objects = { ...view.objects };
  const mk = (id: string, name: string, typeLine: string, text: string, cardId: string) => {
    objects[id] = { ...base, id, cardId, name, typeLine, text, types: [typeLine.split(' ')[0]!.toLowerCase()], zone: 'command', owner: view.activePlayer, controller: view.activePlayer, tapped: false, counters: {}, attachments: [], keywords: [] };
  };
  if (kind === 'archenemy') {
    const ae = view.players[1]?.id ?? view.you!;
    mk('sc1', 'The Very Soil Shall Shake', 'Ongoing Scheme', "Creatures you control get +2/+2 and have trample.\nWhen a creature you control dies, abandon this scheme.", 'the-very-soil-shall-shake');
    mk('sc2', 'Feed the Machine', 'Scheme', 'When you set this scheme in motion, target opponent chooses self or others. If that player chooses self, they sacrifice two creatures. If they choose others, each of your other opponents sacrifices a creature.', 'feed-the-machine');
    return { ...view, objects, players: view.players.map((p) => (p.id === ae ? { ...p, life: 60 } : p)), variant: { kind: 'archenemy', deckCount: 18, schemes: ['sc1', 'sc2'], archenemy: ae } };
  }
  mk('pl1', 'Tazeem', 'Plane — Zendikar', "Creatures can't block.\nWhenever chaos ensues, draw a card for each land you control.", 'tazeem');
  const d = view.pending?.mine && view.pending.decision.kind === 'priority' ? view.pending.decision : null;
  const die = { id: 'die', type: 'special' as const, card: 'pl1', special: 'planarDie' as const, label: 'Roll the planar die', costText: 'Free' };
  return {
    ...view, objects, variant: { kind: 'planechase', deckCount: 9, plane: 'pl1', dieCost: 0, rollsThisTurn: 0, schemes: [] },
    ...(d && view.pending?.mine ? { pending: { ...view.pending, decision: { ...d, actions: [...d.actions, die] } } } : {}),
  };
}

export function withDemoBoard(view: GameView): GameView {
  const objects = { ...view.objects };
  const zones = { ...view.zones };
  let n = 0;
  const base = Object.values(view.objects)[0]!;
  const add = (pid: string, zone: 'battlefield' | 'graveyard' | 'exile', name: string, typeLine: string, types: string[], extra: Partial<typeof base> = {}) => {
    const id = `bd${n++}`;
    objects[id] = { ...base, id, cardId: name === 'Sol Ring' ? 'sol-ring' : name.startsWith('Teferi') ? 'island' : name === 'Forest' ? 'forest' : name === 'Island' ? 'island' : name === 'Llanowar Elves' ? 'llanowar-elves' : `demo-${n}`, name, typeLine, types, owner: pid, controller: pid, zone, tapped: false, counters: {}, attachments: [], ...extra };
    zones[pid] = { ...zones[pid]!, [zone]: [...zones[pid]![zone], id] };
  };
  view.players.forEach((p, i) => {
    add(p.id, 'battlefield', 'Sol Ring', 'Artifact', ['artifact'], { tapped: i === 0, counters: i === 0 ? { CHARGE: 3 } : i === 1 ? { OIL: 2 } : {} });
    if (i !== 2) add(p.id, 'battlefield', 'Arcane Signet', 'Artifact', ['artifact']);
    add(p.id, 'battlefield', 'Rhystic Study', 'Enchantment', ['enchantment']);
    if (i % 2 === 0) add(p.id, 'battlefield', 'Teferi, Hero of Dominaria', 'Legendary Planeswalker — Teferi', ['planeswalker'], { counters: { loyalty: 4 } });
    add(p.id, 'battlefield', 'Llanowar Elves', 'Creature — Elf Druid', ['creature'], i === 0 ? { power: 3, toughness: 3, counters: { '+1/+1': 2 }, keywords: ['Flying', 'Trample'] } : { power: i === 1 ? 0 : 1, toughness: i === 1 ? 0 : 1, summoningSick: i === 1, counters: i === 1 ? { M1M1: 1 } : {} });
    if (i === 0) add(p.id, 'battlefield', 'Grizzly Bears', 'Creature — Bear', ['creature'], { power: 1, toughness: 1, keywords: ['Deathtouch', 'Lifelink', 'Vigilance'], summoningSick: true });
    for (let k = 0; k < (i === 0 ? 4 : 2); k++) add(p.id, 'battlefield', k % 2 ? 'Island' : 'Forest', 'Basic Land', ['land'], { tapped: k === 0 });
    add(p.id, 'graveyard', 'Lightning Bolt', 'Instant', ['instant']);
    if (i < 2) add(p.id, 'exile', 'Swords to Plowshares', 'Instant', ['instant']);
    if (i === 2) {
      const id = `bd${n++}`;
      objects[id] = { id, owner: p.id, controller: p.id, zone: 'exile', faceIndex: 0, faceDown: true, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {}, keywords: [], attachments: [] };
      zones[p.id] = { ...zones[p.id]!, exile: [...zones[p.id]!.exile, id] };
    }
  });
  return { ...view, objects, zones };
}

export function withDemoStats(view: GameView, step: number): GameView {
  const drops = [[0, 3, 0, 2], [5, 0, 4, 0], [0, 7, 0, 3], [2, 0, 9, 0], [0, 4, 0, 6], [6, 0, 3, 0], [0, 5, 0, 8], [3, 0, 6, 0]];
  const players = view.players.map((p, i) => {
    let life = 40;
    for (let k = 0; k < step; k++) life -= drops[k]![i % 4]!;
    return { ...p, life, turnStats: { spellsCast: i === 0 ? 3 : i, cardsDrawn: i === 0 ? 2 : 0, lifeGained: i === 1 ? 2 : 0, lifeLost: drops[Math.max(0, step - 1)]![i % 4]! }, landsPlayedThisTurn: i === 0 ? 1 : 0 };
  });
  const objects = { ...view.objects };
  const me = view.you!;
  const gy: string[] = [];
  const kinds = [['instant'], ['creature'], ['land'], ['sorcery'], ['artifact'], ['instant'], ['creature']];
  kinds.forEach((t, k) => {
    const id = `gy${k}`;
    objects[id] = { ...Object.values(view.objects)[0]!, id, name: `Card ${k + 1}`, types: t, zone: 'graveyard', owner: me, controller: me };
    gy.push(id);
  });
  return { ...view, players, objects, turn: 1 + step, version: view.version + step, zones: { ...view.zones, [me]: { ...view.zones[me]!, graveyard: gy } } };
}

/** Clone, Rite of Replication */
export function withDemoWhy(view: GameView, how: string): GameView {
  const me = view.you;
  if (!me || !view.pending?.mine) return view;
  const base = Object.values(view.objects).find((o) => o.cardId)!;
  const text = 'You may have Clone enter as a copy of any creature on the battlefield.' + (how === 'long' ? '\nWhenever Clone attacks, draw a card, then discard a card.\nAt the beginning of your upkeep, you may have Clone become a copy of another target creature until end of turn.\nWhen Clone dies, return it to its owner\'s hand.' : '');
  const card: CardView = { ...base, id: 'why-clone', cardId: undefined, name: 'Clone', typeLine: 'Creature — Shapeshifter', types: ['creature'], text, manaCost: '{3}{U}', colors: ['U'], power: 0, toughness: 0, zone: 'stack', owner: me, controller: me, counters: {}, attachments: [], tapped: false };
  const from = Object.values(view.objects).filter((o) => o.zone === 'battlefield' && o.types?.includes('creature')).map((o) => o.id);
  const bf = how === 'window' ? {} : { kind: 'chooseCards', purpose: 'other', from, min: 1, max: 1, cancellable: false, prompt: 'Choose a creature to copy' };
  const why = { name: 'Clone', stage: 'entering', by: me, card, text, ...(how === 'because' ? { because: 'Rite of Replication' } : {}) };
  const now = how === 'because' ? 'Rite of Replication' : 'Clone';
  return {
    ...view, stack: [], resolving: { id: 'why-now', sourceId: 'why-now', controller: me, kind: 'spell', name: now, text: now === 'Clone' ? text : "Create a token that's a copy of target creature.", targets: [] },
    pending: { ...view.pending, decision: { ...view.pending.decision, ...bf, sourceId: 'why-clone', why } as never },
  };
}

export function withDrawPrompt(view: GameView): GameView {
  if (!view.you) return view;
  return { ...view, step: 'draw', pending: { player: view.you, mine: true, decision: { id: 'd-draw', player: view.you, prompt: 'Draw your card for the turn', kind: 'chooseOption', purpose: 'turnDraw', options: [{ id: 'draw', label: 'Draw a card' }], min: 1, max: 1, cancellable: false } as never } };
}

export function withDemoSearch(view: GameView, max: number, rule?: string): GameView {
  if (!view.you || !view.pending?.mine) return view;
  const base = Object.values(view.objects).filter((o) => o.cardId && !o.isToken);
  if (!base.length) return view;
  const objects = { ...view.objects };
  const from = Array.from({ length: 14 }, (_, i) => {
    const id = `lib${i}`;
    objects[id] = { ...base[i % base.length]!, id, zone: 'library', owner: view.you!, controller: view.you!, tapped: false, attachments: [], counters: {}, damage: 0 };
    return id;
  });
  const by = <T,>(f: (o: CardView) => T) => Object.fromEntries(from.map((id) => [id, f(objects[id]!)]));
  const pick: PickRule | undefined =
    rule === 'names' ? { text: 'Each card must have a different name', distinct: { what: 'name', key: by((o) => o.name ?? '') } }
    : rule === 'total' ? { text: 'Total mana value 6 or less', total: { what: 'mana value', max: 6, value: by((o) => Number(o.id.slice(3)) % 5) } }
    : undefined;
  const decision = { ...view.pending.decision, kind: 'chooseCards', purpose: 'search', prompt: 'Search your library', from, min: 0, max, cancellable: false, ...(pick ? { rule: pick } : {}) } as never;
  return { ...view, objects, pending: { ...view.pending, decision } };
}

/** Lightning Bolt, Sol Ring */
export function withDemoPlay(view: GameView, step: number): GameView {
  const me = view.you;
  if (!me) return view;
  const objects = { ...view.objects };
  const zones = { ...view.zones };
  const hand = zones[me]!.hand;
  const ring = hand.find((id) => objects[id]?.name === 'Sol Ring');
  const bolt = hand.find((id) => objects[id]?.name === 'Lightning Bolt');
  let stack = view.stack;
  if (step >= 1 && ring) {
    // Sol Ring
    objects.pl1 = { ...objects[ring]!, id: 'pl1', zone: 'battlefield' };
    zones[me] = { ...zones[me]!, hand: zones[me]!.hand.filter((x) => x !== ring), battlefield: [...zones[me]!.battlefield, 'pl1'] };
    delete objects[ring];
  }
  if (step >= 1 && bolt) {
    objects.pl2 = { ...objects[bolt]!, id: 'pl2', zone: 'stack' };
    zones[me] = { ...zones[me]!, hand: zones[me]!.hand.filter((x) => x !== bolt) };
    delete objects[bolt];
    stack = [{ id: 'st-bolt', sourceId: 'pl2', cardId: objects.pl2.cardId, controller: me, kind: 'spell', name: 'Lightning Bolt', text: 'Lightning Bolt deals 3 damage to any target.', targets: [] }];
  }
  if (step >= 1) {
    const opp = view.players.find((p) => p.id !== me)!;
    objects.pl3 = { ...Object.values(view.objects).find((o) => o.name === 'Grizzly Bears' && o.controller === opp.id)!, id: 'pl3' };
    zones[opp.id] = { ...zones[opp.id]!, battlefield: [...zones[opp.id]!.battlefield, 'pl3'] };
    const players = view.players.map((p) => (p.id === opp.id ? { ...p, handCount: p.handCount - 1 } : p.id === me ? { ...p, handCount: p.handCount - 2 } : p));
    return { ...view, objects, zones, stack, players, version: view.version + 1 };
  }
  return view;
}

export function withDemoHits(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const o1 = opps[0]!;
  const o2 = opps[1] ?? o1;
  const mine = (view.zones[me]?.battlefield ?? []).filter((id) => view.objects[id]?.types?.includes('creature'));
  const theirs = (view.zones[o2.id]?.battlefield ?? []).filter((id) => view.objects[id]?.types?.includes('creature'));
  const objects = { ...view.objects };
  if (mine[0]) objects[mine[0]] = { ...objects[mine[0]]!, counters: { ...objects[mine[0]]!.counters, P1P1: 3 } };
  let players = view.players;
  let stack = view.stack;
  const log = [...view.log];
  let seq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const add = (text: string) => log.push({ seq: ++seq, turn: view.turn, text, kind: 'game' });
  const life = (pid: string, d: number) => (players = players.map((p) => (p.id === pid ? { ...p, life: p.life + d } : p)));
  if (step === 0) {
    stack = [{ id: 'st-hit', controller: me, kind: 'spell', name: 'Fire Lance', text: 'Fire Lance deals 3 damage to any target.', targets: [{ kind: 'player', id: o1.id }] }];
  }
  if (step >= 1) {
    add(`Fire Lance deals 3 damage to ${o1.name}.`);
    life(o1.id, -3);
  }
  if (step >= 2 && mine.length) {
    const parts = [`[[${mine[0]}]] deals 4 to ${o2.name}`];
    if (mine[1] && theirs[0]) parts.push(`[[${mine[1]}]] deals 2 to [[${theirs[0]}]]`);
    add(`Combat damage: ${parts.join('; ')}.`);
    life(o2.id, -4);
    if (mine[1] && theirs[0]) objects[theirs[0]] = { ...objects[theirs[0]]!, damage: (objects[theirs[0]]!.damage ?? 0) + 2 };
    add(`${view.players.find((p) => p.id === me)!.name} gains 4 life (lifelink from [[${mine[0]}]]).`);
    life(me, 4);
  }
  return { ...view, objects, players, stack, log, version: view.version + step + 1 };
}

/** Wrath of God */
export function withDemoBattle(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const objects = { ...view.objects };
  const zones = Object.fromEntries(Object.entries(view.zones).map(([k, z]) => [k, { ...z, battlefield: [...z.battlefield], graveyard: [...z.graveyard] }]));
  let players = view.players;
  let stack = view.stack;
  let combat = view.combat;
  const log = [...view.log];
  let seq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const add = (text: string) => log.push({ seq: ++seq, turn: view.turn, text, kind: 'game' });
  const creatures = (pid: string) => (zones[pid]?.battlefield ?? []).filter((id) => objects[id]?.types?.includes('creature'));
  const attackers = [...creatures(opps[0]!.id).slice(0, 2), ...(opps[1] ? creatures(opps[1].id).slice(0, 1) : [])];
  const blocker = creatures(me)[0];
  if (step >= 1 && step < 5) {
    for (const id of attackers) objects[id] = { ...objects[id]!, tapped: true, attacking: { kind: 'player', id: me } };
    combat = { attackers: attackers.map((id) => ({ id, target: { kind: 'player', id: me }, blockedBy: step >= 2 && blocker && id === attackers[0] ? [blocker] : [] })) };
  }
  if (step >= 2 && step < 5 && blocker && attackers[0]) objects[blocker] = { ...objects[blocker]!, blocking: [attackers[0]] };
  if (step >= 3) {
    const name = players.find((p) => p.id === me)!.name;
    const parts = attackers.slice(1).map((id, i) => `[[${id}]] deals ${i === 0 ? 6 : 2} to ${name}`);
    if (blocker && attackers[0]) parts.push(`[[${attackers[0]}]] deals 3 to [[${blocker}]]`, `[[${blocker}]] deals 2 to [[${attackers[0]}]]`);
    if (parts.length) add(`Combat damage: ${parts.join('; ')}.`);
    const lost = attackers.length > 2 ? 8 : attackers.length > 1 ? 6 : 0;
    players = players.map((p) => (p.id === me ? { ...p, life: p.life - lost } : p));
  }
  if (step === 4) {
    stack = [{ id: 'bt-wrath', controller: opps[0]!.id, kind: 'spell', name: 'Wrath of God', text: 'Destroy all creatures. They can\'t be regenerated.', targets: [] }];
  }
  if (step >= 5) {
    stack = [];
    combat = null;
    add('Wrath of God resolves.');
    for (const p of view.players) {
      for (const id of creatures(p.id)) {
        const o = objects[id]!;
        delete objects[id];
        zones[p.id]!.battlefield = zones[p.id]!.battlefield.filter((x) => x !== id);
        if (o.isToken) continue;
        const g = { ...o, id: `bt-gy-${id}`, zone: 'graveyard' as const, tapped: false, attacking: undefined, blocking: undefined };
        objects[g.id] = g;
        zones[o.owner]!.graveyard.push(g.id);
      }
    }
  }
  return { ...view, objects, zones, players, stack, combat, log, version: view.version + step + 1 };
}

export const DEMO_SPELLS = ['Doom Blade', 'Swords to Plowshares', 'Unsummon', 'Giant Growth', 'Lightning Bolt', 'Counterspell', 'Reviving Dose'] as const;

/** Rampant Growth */
export function withDemoSpells(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const [bob, cara, dan] = [opps[0]!, opps[1] ?? opps[0]!, opps[2] ?? opps[1] ?? opps[0]!];
  const objects = { ...view.objects };
  const zones = Object.fromEntries(Object.entries(view.zones).map(([k, z]) => [k, { ...z, battlefield: [...z.battlefield], graveyard: [...z.graveyard], exile: [...z.exile], hand: [...z.hand] }]));
  let players = view.players;
  let stack: GameView['stack'] = [];
  const log = [...view.log];
  let seq = view.log.reduce((m, e) => Math.max(m, e.seq), 0) + step * 10; // new lines get new numbers each step
  const add = (text: string) => log.push({ seq: ++seq, turn: view.turn, text, kind: 'game' });
  const creature = (pid: string) => zones[pid]!.battlefield.find((id) => objects[id]?.types?.includes('creature'));
  const base = Object.values(objects).find((o) => o.types?.includes('creature'))!;
  const life = (pid: string, d: number) => (players = players.map((p) => (p.id === pid ? { ...p, life: p.life + d } : p)));
  const move = (id: string | undefined, to: 'graveyard' | 'exile' | 'hand') => {
    if (!id) return;
    const o = objects[id]!;
    zones[o.owner]!.battlefield = zones[o.owner]!.battlefield.filter((x) => x !== id);
    if (to === 'hand') players = players.map((p) => (p.id === o.owner ? { ...p, handCount: p.handCount + 1 } : p));
    else {
      const nid = `${id}-${to}`;
      objects[nid] = { ...o, id: nid, zone: to };
      zones[o.owner]![to].push(nid);
    }
  };
  type Spell = { by: string; colors: Color[]; text: string; target: () => TargetRef[]; resolve: () => void };
  const spells: Record<(typeof DEMO_SPELLS)[number], Spell> = {
    'Doom Blade': { by: me, colors: ['B'], text: 'Destroy target nonblack creature.', target: () => [{ kind: 'object', id: creature(bob.id)! }], resolve: () => move(creature(bob.id), 'graveyard') },
    'Swords to Plowshares': { by: me, colors: ['W'], text: 'Exile target creature. Its controller gains life equal to its power.', target: () => [{ kind: 'object', id: creature(cara.id)! }], resolve: () => move(creature(cara.id), 'exile') },
    Unsummon: { by: me, colors: ['U'], text: "Return target creature to its owner's hand.", target: () => [{ kind: 'object', id: creature(dan.id)! }], resolve: () => move(creature(dan.id), 'hand') },
    'Giant Growth': {
      by: me,
      colors: ['G'],
      text: 'Target creature gets +3/+3 until end of turn.',
      target: () => [{ kind: 'object', id: creature(me)! }],
      resolve: () => {
        const id = creature(me)!;
        objects[id] = { ...objects[id]!, power: (objects[id]!.power ?? 0) + 3, toughness: (objects[id]!.toughness ?? 0) + 3 };
      },
    },
    'Lightning Bolt': {
      by: bob.id,
      colors: ['R'],
      text: 'Lightning Bolt deals 3 damage to any target.',
      target: () => [{ kind: 'player', id: me }],
      resolve: () => {
        life(me, -3);
        add(`Lightning Bolt deals 3 damage to ${players.find((p) => p.id === me)!.name}.`);
      },
    },
    Counterspell: { by: bob.id, colors: ['U'], text: 'Counter target spell.', target: () => [{ kind: 'object', id: 'sp-rampant' }], resolve: () => add('[[sp-rampant-gy]] is countered.') },
    'Reviving Dose': {
      by: me,
      colors: ['W'],
      text: 'You gain 3 life. Draw a card.',
      target: () => [],
      resolve: () => {
        life(me, 3);
        add(`${players.find((p) => p.id === me)!.name} gains 3 life.`);
      },
    },
  };
  const done = Math.floor(step / 2); // spells fully resolved
  DEMO_SPELLS.forEach((name, k) => {
    const sp = spells[name];
    const src = `sp-src-${k}`;
    if (k < done) {
      const before = log.length;
      sp.resolve();
      if (k !== done - 1 || step % 2 === 1) log.length = before;
      if (name === 'Counterspell') {
        objects['sp-rampant-gy'] = { ...base, id: 'sp-rampant-gy', cardId: undefined, owner: me, controller: me, zone: 'graveyard', name: 'Rampant Growth', types: ['sorcery'], colors: ['G'], counters: {}, attachments: [] };
        zones[me]!.graveyard.push('sp-rampant-gy');
      }
      return;
    }
    if (k === done && step % 2 === 1) {
      objects[src] = { ...base, id: src, cardId: undefined, owner: sp.by, controller: sp.by, zone: 'stack', name, types: ['instant'], colors: sp.colors, counters: {}, attachments: [] };
      if (name === 'Counterspell') {
        objects['sp-rampant-src'] = { ...base, id: 'sp-rampant-src', cardId: undefined, owner: me, controller: me, zone: 'stack', name: 'Rampant Growth', types: ['sorcery'], colors: ['G'], counters: {}, attachments: [] };
        stack.push({ id: 'sp-rampant', sourceId: 'sp-rampant-src', controller: me, kind: 'spell', name: 'Rampant Growth', text: 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.', targets: [] });
      }
      stack.push({ id: `sp-${k}`, sourceId: src, controller: sp.by, kind: 'spell', name, text: sp.text, targets: sp.target() });
    }
  });
  stack = [...stack];
  return { ...view, objects, zones, players, stack, log, version: view.version + step + 1 };
}

/** Cyclonic Rift */
export function withDemoMoments(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const [bob, cara, dan] = [opps[0]!, opps[1] ?? opps[0]!, opps[2] ?? opps[1] ?? opps[0]!];
  const objects = { ...view.objects };
  const zones = Object.fromEntries(Object.entries(view.zones).map(([k, z]) => [k, { ...z, battlefield: [...z.battlefield], graveyard: [...z.graveyard], hand: [...z.hand], command: [...z.command] }]));
  let players = view.players;
  let stack = view.stack;
  const log = [...view.log];
  let seq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const add = (text: string) => log.push({ seq: ++seq, turn: view.turn, text, kind: 'game' });
  const creatures = (pid: string) => zones[pid]!.battlefield.filter((id) => objects[id]?.types?.includes('creature'));
  const base = objects[creatures(me)[0] ?? Object.keys(objects)[0]!]!;
  objects['mo-eq'] = { ...base, id: 'mo-eq', cardId: undefined, name: 'Lightning Greaves', types: ['artifact'], subtypes: ['equipment'], power: undefined, toughness: undefined, counters: {}, attachments: [], isToken: false, isCommander: false, tapped: false };
  zones[me]!.battlefield.push('mo-eq');
  if (step >= 1) {
    const cmdId = zones[me]!.command[0];
    const c = cmdId ? objects[cmdId]! : { ...base, id: 'mo-cmd', name: 'Atraxa, Praetors\' Voice' };
    const id = 'mo-cmd-bf';
    objects[id] = { ...c, id, zone: 'battlefield', isCommander: true, tapped: false, counters: {}, attachments: [] };
    if (cmdId) zones[me]!.command = zones[me]!.command.filter((x) => x !== cmdId);
    zones[me]!.battlefield.unshift(id);
  }
  if (step === 2) stack = [{ id: 'mo-rift', controller: bob.id, kind: 'spell', name: 'Cyclonic Rift', text: 'Return target nonland permanent you don\'t control to its owner\'s hand.', targets: [] }];
  if (step >= 3) {
    objects['mo-rift-gy'] = { ...base, id: 'mo-rift-gy', cardId: undefined, owner: bob.id, controller: bob.id, zone: 'graveyard', name: 'Cyclonic Rift', types: ['instant'], counters: {}, attachments: [] };
    zones[bob.id]!.graveyard.push('mo-rift-gy');
    if (step === 3) add('[[mo-rift-gy]] is countered.');
  }
  if (step >= 4) {
    players = players.map((p) => (p.id === me ? { ...p, handCount: p.handCount + 4, libraryCount: p.libraryCount - 4 } : p.id === cara.id ? { ...p, libraryCount: p.libraryCount - 4 } : p));
    for (let i = 0; i < 4; i++) {
      const h = `mo-draw${i}`;
      objects[h] = { ...base, id: h, zone: 'hand', counters: {}, attachments: [] };
      zones[me]!.hand.push(h);
      const g = `mo-mill${i}`;
      objects[g] = { ...base, id: g, cardId: undefined, owner: cara.id, controller: cara.id, zone: 'graveyard', name: ['Sol Ring', 'Llanowar Elves', 'Swords to Plowshares', 'Island'][i], counters: {}, attachments: [] };
      zones[cara.id]!.graveyard.push(g);
    }
  }
  if (step >= 5) {
    const ids = [0, 1, 2, 3, 4].map((i) => `mo-tok${i}`);
    ids.forEach((id) => (objects[id] = { ...base, id, cardId: undefined, name: 'Saproling', isToken: true, isCommander: false, tokenScript: 'g_1_1_saproling', power: 1, toughness: 1, counters: {}, attachments: [], tapped: false }));
    zones[me]!.battlefield.push(...ids);
    const host = creatures(me).find((id) => !id.startsWith('mo-'));
    if (host) {
      objects['mo-eq'] = { ...objects['mo-eq']!, attachedTo: host };
      objects[host] = { ...objects[host]!, attachments: ['mo-eq'] };
    }
    const flip = creatures(bob.id)[0];
    if (flip) objects[flip] = { ...objects[flip]!, faceIndex: 1 };
  }
  if (step >= 6) players = players.map((p) => (p.id === dan.id ? { ...p, life: 0, status: 'lost' as const, lossReason: 'life total 0 or less' } : p));
  return { ...view, objects, zones, players, stack, log, version: view.version + step + 1 };
}

/** Ancient Silver Dragon, Contact Other Plane */
export function withDemoDice(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const meName = view.players.find((p) => p.id === me)!.name;
  const bob = view.players.find((p) => p.id !== me)!;
  const items = [
    { id: 'dc-1', controller: me, kind: 'triggered' as const, name: 'Ancient Silver Dragon', text: 'Roll a d20. Draw cards equal to the result. You have no maximum hand size for the rest of the game.', targets: [] },
    { id: 'dc-2', controller: bob.id, kind: 'spell' as const, name: 'Contact Other Plane', text: 'Roll a d20.\n1—9 | Draw a card.\n10—19 | Scry 2, then draw two cards.\n20 | Scry 3, then draw three cards.', targets: [] },
    { id: 'dc-3', controller: me, kind: 'triggered' as const, name: 'Ancient Silver Dragon', text: 'Roll a d20. Draw cards equal to the result.', targets: [] },
    { id: 'dc-4', controller: me, kind: 'triggered' as const, name: 'Ancient Silver Dragon', text: 'Roll a d20. Draw cards equal to the result.', targets: [] },
    { id: 'dc-5', controller: bob.id, kind: 'triggered' as const, name: 'Mana Crypt', text: 'At the beginning of your upkeep, flip a coin. If you lose the flip, Mana Crypt deals 3 damage to you.', targets: [] },
  ];
  const lines = [`${meName} rolls a d20: 14.`, `${bob.name} rolls a d20: 12.`, `${meName} rolls 2d20: 16 (ignoring 7) = 16.`, `${meName} rolls a d20: 20.`, `${bob.name} flips a coin and wins the flip.`];
  const log = [...view.log];
  let seq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
  for (let i = 0; i < Math.min(step, lines.length); i++) log.push({ seq: ++seq, turn: view.turn, text: lines[i]!, kind: 'game' });
  const stack = step < items.length ? [items[step]!] : [];
  return { ...view, stack, log, version: view.version + step + 1 };
}

export function withDemoMarks(view: GameView): GameView {
  const me = view.you ?? view.players[0]!.id;
  const objects = { ...view.objects };
  const field = [...(view.zones[me]?.battlefield ?? [])];
  const base = Object.values(objects).find((o) => o.zone === 'battlefield')!;
  const add = (id: string, name: string, extra: Partial<CardView>) => {
    objects[id] = { ...base, id, name, cardId: undefined, isToken: false, isCommander: false, owner: me, controller: me, zone: 'battlefield', tapped: false, damage: 0, text: '', attachments: [], counters: {}, keywords: [], types: ['creature'], typeLine: 'Creature', power: 2, toughness: 2, summoningSick: false, attacking: undefined, blocking: undefined, blockedBy: undefined, ...extra };
    field.push(id);
  };
  add('mk1', 'Marked Bear', { counters: { STUN: 1, SHIELD: 2 }, keywords: ['Flying'] });
  add('mk4', 'Shady Bear', { keywords: ['Ward:2'], suspected: true, summoningSick: true });
  add('mk2', 'Ring Bear', { counters: { P1P1: 2, FINALITY: 1 }, keywords: ['Ring-bearer:2'] });
  add('mk3', 'Old Walker', { counters: { LOYALTY: 4, SLIME: 1 }, types: ['planeswalker'], typeLine: 'Legendary Planeswalker', power: undefined, toughness: undefined });
  const players = view.players.map((p): PlayerView => (p.id === me ? { ...p, poison: 3, counters: { RAD: 3, ENERGY: 2, EXPERIENCE: 1 }, isMonarch: true, hasInitiative: true, hasCityBlessing: true, ringLevel: 2, speed: 4, dungeonsCompleted: ['Tomb of Annihilation'] } : { ...p, isMonarch: false, counters: { RAD: 1 }, poison: 1 }));
  return { ...view, objects, players, dayNight: 'night', zones: { ...view.zones, [me]: { ...view.zones[me]!, battlefield: field } } };
}

export function withDemoEffects(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const creatures = (pid: string) => (view.zones[pid]?.battlefield ?? []).filter((id) => view.objects[id]?.types?.includes('creature'));
  const objects = { ...view.objects };
  let players = view.players.map((p, i) => ({ ...p, isMonarch: i === 1 }));
  let dayNight: GameView['dayNight'] = 'day';
  if (step >= 1) players = players.map((p) => (p.id === opps[0]!.id ? { ...p, poison: p.poison + 3 } : p));
  if (step >= 2) players = players.map((p) => (p.id === me ? { ...p, counters: { ...p.counters, ENERGY: (p.counters.ENERGY ?? 0) + 2 }, isMonarch: true } : { ...p, isMonarch: false }));
  if (step >= 3) {
    const m = creatures(me)[0];
    if (m) objects[m] = { ...objects[m]!, counters: { ...objects[m]!.counters, P1P1: 2 }, power: (objects[m]!.power ?? 0) + 2, toughness: (objects[m]!.toughness ?? 0) + 2 };
    for (const o of opps.slice(1)) {
      const t = creatures(o.id)[0];
      if (t) objects[t] = { ...objects[t]!, counters: { ...objects[t]!.counters, M1M1: 1 }, power: (objects[t]!.power ?? 0) - 1, toughness: (objects[t]!.toughness ?? 0) - 1 };
    }
  }
  if (step >= 4) dayNight = 'night';
  return { ...view, objects, players, dayNight, version: view.version + step + 1 };
}

export function withDemoBlocks(view: GameView): GameView {
  const p = view.pending;
  if (!p?.mine || p.decision.kind !== 'declareBlockers' || !view.you) return view;
  const d = p.decision;
  const base = view.objects[d.attackers[0]!];
  if (!base) return view;
  const atkTo = { kind: 'player' as const, id: view.you };
  const objects = { ...view.objects };
  const mk = (id: string, controller: string, name: string, power: number, toughness: number, keywords: string[], extra: Record<string, unknown> = {}) => {
    objects[id] = { ...base, id, controller, owner: controller, name, power, toughness, keywords, cardId: undefined, isToken: true, typeLine: 'Creature', text: '', ...extra } as never;
  };
  const att = base.controller;
  // Grizzly Bears
  objects[base.id] = { ...base, power: 4, toughness: 4, keywords: ['Deathtouch', 'Trample'], attacking: atkTo, tapped: true };
  mk('dx1', att, 'Skyblade Duelist', 2, 2, ['Flying', 'First Strike'], { text: 'Flying, first strike\nWhenever Skyblade Duelist becomes blocked, it gets +1/+1 until end of turn.', attacking: atkTo, tapped: true });
  mk('dx2', att, 'Ogre Bruiser', 3, 3, ['Menace'], { text: 'Menace', attacking: atkTo, tapped: true });
  mk('dx3', att, 'Fen Stalker', 1, 1, ['Deathtouch', 'Lifelink'], { text: 'Deathtouch, lifelink', attacking: atkTo, tapped: true, colors: ['B'] });
  const me = view.you;
  mk('dy1', me, 'Tower Warden', 0, 5, ['Reach', 'Defender'], { text: 'Defender, reach' });
  mk('dy2', me, 'Elite Lancer', 2, 1, ['First Strike'], { text: 'First strike' });
  const attackers = [base.id, 'dx1', 'dx2', 'dx3'];
  const ground = [base.id, 'dx2', 'dx3'];
  const decision = {
    ...d,
    attackers,
    blockers: [
      { id: d.blockers[0]!.id, canBlock: ground, maxBlocks: 1 },
      { id: 'dy1', canBlock: attackers, maxBlocks: 1 },
      { id: 'dy2', canBlock: ground, maxBlocks: 1 },
    ],
    minBlockers: { dx2: 2 },
  };
  const zones = { ...view.zones } as GameView['zones'];
  const bf = (pid: string) => (zones as never as Record<string, { battlefield: string[] }>)[pid];
  if (bf(att)) (zones as never as Record<string, unknown>)[att] = { ...bf(att), battlefield: [...bf(att)!.battlefield, 'dx1', 'dx2', 'dx3'] };
  if (bf(me)) (zones as never as Record<string, unknown>)[me] = { ...bf(me), battlefield: [...bf(me)!.battlefield, 'dy1', 'dy2'] };
  return {
    ...view,
    objects,
    zones,
    combat: { attackers: attackers.map((id) => ({ id, target: atkTo, blockedBy: [] })) },
    pending: { ...p, decision },
  };
}

export function withDemoTrample(view: GameView, n: number, opts: { total?: number; walker?: boolean; plain?: boolean } = {}): GameView {
  const p = view.pending;
  const opp = view.players.find((x) => x.id !== view.you);
  const base = Object.values(view.objects).find((o) => o.zone === 'battlefield' && o.types?.includes('creature'));
  if (!p?.mine || p.decision.kind !== 'distribute' || !view.you || !opp || !base) return view;
  const total = opts.total ?? 9;
  const objects = { ...view.objects };
  const zones = { ...view.zones };
  const mk = (id: string, pid: string, extra: Partial<typeof base>) => {
    objects[id] = { ...base, id, owner: pid, controller: pid, damage: 0, counters: {}, attachments: [], keywords: [], ...extra };
    zones[pid] = { ...zones[pid]!, battlefield: [...zones[pid]!.battlefield, id] };
  };
  mk('tw', opp.id, { name: 'Teferi, Hero of Dominaria', cardId: undefined, typeLine: 'Legendary Planeswalker — Teferi', types: ['planeswalker'], power: undefined, toughness: undefined, loyalty: 4 });
  const defender = opts.walker ? { kind: 'object' as const, id: 'tw' } : { kind: 'player' as const, id: opp.id };
  mk('ta', view.you, { name: 'Colossal Dreadmaw', cardId: undefined, power: total, toughness: 9, keywords: opts.plain ? [] : ['Trample'], attacking: defender, tapped: true });
  const ids = Array.from({ length: n }, (_, i) => `tb${i}`);
  ids.forEach((id, i) => mk(id, opp.id, { power: 2, toughness: 3 + (i % 3), damage: i === 0 ? 1 : 0, keywords: i === 1 ? ['Indestructible'] : [], blocking: ['ta'] }));
  const targets = [...ids.map((id) => ({ ref: { kind: 'object' as const, id }, min: 0, lethal: objects[id]!.toughness! - objects[id]!.damage })), ...(opts.plain ? [] : [{ ref: defender, min: 0 }])];
  const decision = { ...p.decision, sourceId: 'ta', prompt: `Assign ${total} ${opts.plain ? 'combat' : 'trample'} damage from Colossal Dreadmaw`, total, targets, ...(opts.plain ? {} : { defender }) };
  return { ...view, objects, zones, combat: { attackers: [{ id: 'ta', target: defender, blockedBy: ids }] }, pending: { ...p, decision } };
}

export function withDemoGlide(view: GameView, step: number): GameView {
  const me = view.you ?? view.players[0]!.id;
  const opps = view.players.filter((p) => p.id !== me);
  const objects = { ...view.objects };
  const zones = Object.fromEntries(Object.entries(view.zones).map(([k, z]) => [k, { ...z, battlefield: [...z.battlefield], graveyard: [...z.graveyard], exile: [...z.exile], hand: [...z.hand] }]));
  let players = view.players;
  let stack = view.stack;
  const bf = (pid: string) => zones[pid]!.battlefield;
  const first = (pid: string, type: string) => bf(pid).find((id) => objects[id]?.types?.includes(type));
  const o1 = opps[0]!;
  const o2 = opps[1] ?? o1;
  const o3 = opps[2] ?? o2;
  if (step >= 1) {
    const base = objects[first(o1.id, 'creature')!]!;
    const ids = [0, 1, 2].map((i) => `gl-tok${i}`);
    ids.forEach((id) => (objects[id] = { ...base, id, cardId: undefined, name: 'Spirit', isToken: true, tokenScript: 'w_1_1_spirit_flying', power: 1, toughness: 1, counters: {} }));
    zones[o1.id]!.battlefield = [...ids, ...bf(o1.id)];
  }
  const myLands = bf(me).filter((id) => objects[id]?.types?.includes('land'));
  if (step === 1) {
    for (const id of myLands) objects[id] = { ...objects[id]!, tapped: true };
    stack = [{ id: 'gl-spell', controller: me, kind: 'spell', name: 'Fire Lance', text: 'Fire Lance deals 3 damage to any target.', targets: [] }];
  }
  if (step >= 2) {
    for (const id of myLands) objects[id] = { ...objects[id]!, tapped: true };
    const myCreature = first(me, 'creature');
    if (myCreature) objects[myCreature] = { ...objects[myCreature]!, tapped: true };
    const dies = first(o2.id, 'creature');
    if (dies) {
      const g = { ...objects[dies]!, id: 'gl-gy', zone: 'graveyard' as const };
      delete objects[dies];
      objects[g.id] = g;
      zones[o2.id]!.battlefield = bf(o2.id).filter((x) => x !== dies);
      zones[o2.id]!.graveyard.push(g.id);
    }
    const exiled = o3.id !== o2.id ? first(o3.id, 'creature') : bf(o1.id).find((id) => !id.startsWith('gl-') && objects[id]?.types?.includes('land'));
    if (exiled) {
      const owner = objects[exiled]!.owner;
      const e = { ...objects[exiled]!, id: 'gl-ex', zone: 'exile' as const };
      delete objects[exiled];
      objects[e.id] = e;
      zones[owner]!.battlefield = bf(owner).filter((x) => x !== exiled);
      zones[owner]!.exile.push(e.id);
    }
  }
  if (step >= 3) {
    for (const id of bf(me)) if (objects[id]) objects[id] = { ...objects[id]!, tapped: false };
    const back = first(me, 'creature');
    if (back) {
      const h = { ...objects[back]!, id: 'gl-hand', zone: 'hand' as const, tapped: false };
      delete objects[back];
      objects[h.id] = h;
      zones[me]!.battlefield = bf(me).filter((x) => x !== back);
      zones[me]!.hand.push(h.id);
      players = players.map((p) => (p.id === me ? { ...p, handCount: p.handCount + 1 } : p));
    }
  }
  return { ...view, objects, zones, players, stack, version: view.version + step + 1 };
}

export function withBigHand(view: GameView, n: number, theirs = false): GameView {
  const me = theirs ? view.players.find((p) => p.id !== view.you)?.id : view.you;
  if (!me || !view.you) return view;
  const objects = { ...view.objects };
  const base = { ...objects[view.zones[view.you]!.hand[0]!]!, owner: me, controller: me };
  const hand = SAMPLE_CARDS.slice(0, n).map((c, i) => {
    const id = `bh${i}`;
    objects[id] = { ...base, id, cardId: c.id, name: c.name, types: c.types, typeLine: c.faces[0]!.typeLine, manaCost: c.faces[0]!.manaCost };
    return id;
  });
  const players = view.players.map((p) => (p.id === me ? { ...p, handCount: n } : p));
  const pd = view.pending;
  const pending = n > 7 && pd?.mine && pd.decision.kind === 'chooseCards' ? { ...pd, decision: { ...pd.decision, player: me, prompt: `Discard ${n - 7} cards down to your maximum hand size`, from: hand, min: n - 7, max: n - 7 } } : pd;
  return { ...view, objects, players, pending, zones: { ...view.zones, [me]: { ...view.zones[me]!, hand } } };
}

/** Duress and the like, for two cards */
function withPickFromTheirs(view: GameView): GameView {
  const opp = view.players.find((p) => p.id !== view.you);
  const pd = view.pending;
  if (!opp || !pd?.mine || !view.you) return view;
  const objects = { ...view.objects };
  const from = view.zones[view.you]!.hand.slice(0, 5).map((h) => {
    objects[`op-${h}`] = { ...objects[h]!, id: `op-${h}`, owner: opp.id, controller: opp.id };
    return `op-${h}`;
  });
  const decision = { ...pd.decision, prompt: `Choose 2 cards for ${opp.name} to discard`, from, min: 2, max: 2 } as never;
  return { ...view, objects, zones: { ...view.zones, [opp.id]: { ...view.zones[opp.id]!, hand: from } }, pending: { ...pd, decision } };
}

export function withChosenTypes(view: GameView, said: boolean): GameView {
  const opp = view.players.find((p) => p.id !== view.you);
  if (!opp || !view.you) return view;
  const objects = { ...view.objects };
  const TYPES = [['Goblin'], ['Elf'], ['Shapeshifter'], ['Soldier', 'Wizard', 'Zombie']];
  for (const p of view.players) {
    const own = Object.values(objects).filter((o) => o.controller === p.id && o.zone === 'battlefield' && !o.faceDown);
    const lands = own.filter((o) => o.types?.includes('land')).slice(0, 3);
    const rest = own.filter((o) => !o.types?.includes('land')).slice(0, 4);
    lands.forEach((o, i) => { objects[o.id] = { ...o, tapped: i === 1, chosenTypes: TYPES[i % 2]! }; });
    rest.forEach((o, i) => { objects[o.id] = { ...objects[o.id]!, chosenTypes: TYPES[(i + 1) % 4]! }; });
  }
  // Traveler's Cloak
  const mine = Object.values(objects).filter((o) => o.controller === view.you && o.zone === 'battlefield');
  const [host, aura] = [mine.find((o) => o.types?.includes('creature')), mine.find((o) => o.types?.includes('enchantment'))];
  if (host && aura) { objects[aura.id] = { ...aura, attachedTo: host.id, chosenTypes: ['Merfolk'] }; objects[host.id] = { ...objects[host.id]!, attachments: [aura.id] }; }
  const seq = view.log.at(-1)?.seq ?? 0;
  const pick = (i: number, player: string, type: string): GameView['log'][number] => ({ seq: seq + i, turn: view.turn, kind: 'game', text: `[[p:${player}]] chooses ${type}.`, choice: { player, type, source: "Patriarch's Bidding" } });
  return { ...view, objects, log: said ? [...view.log, pick(1, view.you, 'Elf'), pick(2, opp.id, 'Goblin')] : view.log };
}

/** Space Beleren */
export function withSectors(view: GameView): GameView {
  const objects = { ...view.objects };
  Object.values(objects).filter((o) => o.zone === 'battlefield' && o.types?.includes('creature')).forEach((o, i) => { objects[o.id] = { ...o, sector: ['alpha', 'beta', 'gamma'][i % 3] }; });
  return { ...view, objects };
}

/** Ghostly Prison */
export function withPrison(view: GameView, which: string, mana = 10): GameView {
  const pd = view.pending;
  const me = view.you;
  if (!pd?.mine || !me) return view;
  const opp = view.players.find((p) => p.id !== me)!;
  const objects = { ...view.objects };
  const base = Object.values(objects)[0]!;
  const pick = which === 'pick';
  const at = which === 'all' ? -1 : Number(which) - 1;
  const names: [string, number, string?][] = [['Grizzly Bears', 2], ['Hill Giant', 3], ['Llanowar Elves', 1, 'llanowar-elves'], ['Goblin', 1], ['Goblin', 1]];
  const creatures = names.map(([name, n, cardId], i) => {
    const id = `pr${i}`;
    objects[id] = { ...base, id, cardId: cardId ?? `demo-${name}`, name, typeLine: 'Creature', types: ['creature'], owner: me, controller: me, zone: 'battlefield', tapped: false, summoningSick: false, counters: {}, attachments: [], power: n, toughness: n };
    return { id, state: pick ? ('waiting' as const) : at < 0 || i === at ? ('now' as const) : i > at ? ('waiting' as const) : i === 1 ? ('unpaid' as const) : ('paid' as const) };
  });
  objects.prison = { ...base, id: 'prison', cardId: 'demo-prison', name: 'Ghostly Prison', typeLine: 'Enchantment', types: ['enchantment'], owner: opp.id, controller: opp.id, zone: 'battlefield', tapped: false, counters: {}, attachments: [] };
  const zones = { ...view.zones, [me]: { ...view.zones[me]!, battlefield: [...view.zones[me]!.battlefield, ...creatures.map((c) => c.id)] }, [opp.id]: { ...view.zones[opp.id]!, battlefield: [...view.zones[opp.id]!.battlefield, 'prison'] } };
  if (pick) {
    const from = creatures.map((c) => c.id);
    const decision = { id: pd.decision.id, player: me, kind: 'chooseCards', purpose: 'other', prompt: 'Which attackers do you pay for?', sourceId: 'prison', from, min: 0, max: 5, cancellable: false,
      ...(mana >= 10 ? { suggested: from } : {}), rule: { text: '', total: { what: 'mana', max: mana, value: Object.fromEntries(from.map((id) => [id, 2])) } }, combatCost: { doing: 'attack', creatures, by: ['Ghostly Prison'] } } as never;
    return { ...view, objects, zones, pending: { ...pd, decision } };
  }
  const cost = at < 0 ? '{10}' : '{2}';
  const what = at < 0 ? 'all 5 creatures to attack' : `${names[at]![0]} to attack ${opp.name}`;
  const paying = pd.decision.kind === 'payMana';
  const extra = pd.decision.kind === 'payMana'
    ? { cost, sources: [...pd.decision.sources, { id: 'pr2', ability: 0, options: [['G']] }], autoPlan: [{ id: 'pr2', ability: 0, option: 0 }], canAutoPay: true }
    : { purpose: 'optional', min: 1, max: 1, cancellable: false, options: [{ id: 'yes', label: `Pay ${cost}` }, { id: 'no', label: "Don't pay", hint: at < 0 ? 'choose one by one' : "it won't attack" }] };
  const decision = { ...pd.decision, ...extra, prompt: `Pay ${cost} for ${what}${paying ? '' : '?'}`, sourceId: 'prison', combatCost: { doing: 'attack', creatures, by: ['Ghostly Prison'] } } as never;
  return { ...view, objects, zones, pending: { ...pd, decision } };
}

/** Outpost Siege, Future Sight */
export function withMayPlay(view: GameView, state: string): GameView {
  const me = view.you;
  const pd = view.pending;
  const like = Object.values(view.objects).find((o) => o.zone === 'hand' && o.cardId);
  if (!me || !like || !pd?.mine || pd.decision.kind !== 'priority') return view;
  const objects = { ...view.objects };
  const z = view.zones[me]!;
  const add = (id: string, zone: ZoneName, name: string, cost: string, play: CardView['play']) => {
    objects[id] = { ...like, id, zone, name, cardId: name.toLowerCase().replace(/\W+/g, '-'), manaCost: cost, types: ['creature'], typeLine: 'Creature', owner: me, controller: me, play };
  };
  const ready = state === 'ready';
  add('mp-ex', 'exile', 'Pawn of Ulamog', '{1}{B}{B}', { cost: '{1}{B}{B}', ...(ready ? {} : { wait: 'mana', short: '{B}' }) });
  add('mp-gy', 'graveyard', 'Gravecrawler', '{B}', { cost: '{B}', wait: 'stopped' });
  add('mp-gy2', 'graveyard', 'Bloodghast', '{B}{B}', undefined);
  add('mp-top', 'library', 'Grizzly Bears', '{1}{G}', { cost: '{1}{G}', ...(ready ? {} : { wait: 'timing' }) });
  const first = z.hand.find((id) => objects[id]?.types?.includes('creature')) ?? z.hand[0]!;
  objects[first] = { ...objects[first]!, play: { cost: '{4}{R}{R}', wait: 'mana', short: '{2}{R}' } };
  const cast = (card: string) => ({ id: `cast-${card}`, type: 'cast' as const, card, alt: 'mayplay', label: `Cast ${objects[card]!.name}`, costText: objects[card]!.manaCost! });
  const actions = [...pd.decision.actions.filter((a) => !('card' in a && a.card === first)), ...(ready ? [cast('mp-ex'), cast('mp-top')] : [])];
  return { ...view, objects, zones: { ...view.zones, [me]: { ...z, exile: [...z.exile, 'mp-ex'], graveyard: [...z.graveyard, 'mp-gy2', 'mp-gy'], libraryTopKnown: 'mp-top' } }, pending: { ...pd, decision: { ...pd.decision, actions } } };
}

/** Ashnod's Altar, Mulldrifter, Blood Artist, Deflecting Swat */
export function withTableNote(view: GameView, note: string): GameView {
  const me = view.you;
  const pd = view.pending;
  if (!me || !pd?.mine) return view;
  const objects = { ...view.objects };
  const z = view.zones[me]!;
  const base = Object.values(objects).find((o) => o.controller === me && o.zone === 'battlefield') ?? Object.values(objects)[0]!;
  const add = (id: string, name: string, type: string) => {
    objects[id] = { ...base, id, cardId: `demo-${id}`, name, typeLine: type, types: [type.toLowerCase()], owner: me, controller: me, zone: 'battlefield', tapped: false, summoningSick: false, counters: {}, attachments: [], ...(type === 'Creature' ? { power: 2, toughness: 2 } : { power: undefined, toughness: undefined }) } as CardView;
  };
  if (pd.decision.kind === 'chooseTargets') {
    const more = note === 'repeat' ? { prompt: 'Choose targets for Blood Artist (1 of 5)', cancellable: false, repeat: { index: 1, of: 5 } } : note === 'copy' ? { prompt: 'Choose new targets for the copy of Grapeshot (1 of 3, now AGR)', cancellable: true, decline: 'Keep the current target', repeat: { index: 1, of: 3 } } : { prompt: 'Choose new targets for Lightning Bolt (now AGR)', cancellable: true, decline: 'Keep the current target' };
    return { ...view, pending: { ...pd, decision: { ...pd.decision, ...more } } };
  }
  // Smaug the Impenetrable and Pestilence
  const each = note === 'smaug' ? 'You: -1 life, Bo: -1 life, Cy: -1 life, Di: -1 life' : '+2 {C}';
  if (pd.decision.kind === 'chooseNumber' && (note === 'smaug' || note === 'combo')) {
    const stops = note === 'smaug' ? [{ label: 'Until everyone else is at 1 life', value: 39 }, { label: 'Until everyone else is out', value: 40 }] : [];
    return { ...view, pending: { ...pd, decision: { ...pd.decision, purpose: 'repeat', prompt: `Repeat how many times? Each time: ${each}`, min: 1, max: 1_000_000, cancellable: true, stops } } };
  }
  if (pd.decision.kind !== 'priority') return view;
  if (note === 'smaug' || note === 'combo') {
    const players = view.players.map((p) => (p.id === me && note === 'combo' ? { ...p, manaPool: { ...p.manaPool, C: 2_000_000 } } : p));
    return { ...view, players, pending: { ...pd, decision: { ...pd.decision, actions: [...pd.decision.actions, { id: 'again', type: 'special' as const, special: 'repeat' as const, card: '', label: 'Repeat this combo', costText: each }] } } };
  }
  add('note-forest', 'Forest', 'Land');
  add('note-altar', "Ashnod's Altar", 'Artifact');
  add('note-drifter', 'Mulldrifter', 'Creature');
  const mana = (card: string, label: string, costText: string) => ({ id: `act-${card}`, type: 'activate' as const, card, ability: 0, label, costText, isManaAbility: true });
  const actions = [...pd.decision.actions, mana('note-forest', 'Forest: Add {G}.', '{T}'), mana('note-altar', "Ashnod's Altar: Add {C}{C}.", 'Sacrifice a creature')];
  const stack = note === 'trigger' ? [{ id: 'note-t', kind: 'triggered', name: 'Mulldrifter', sourceId: 'note-drifter', controller: me, text: 'When Mulldrifter enters, draw two cards.', targets: [] } as unknown as GameView['stack'][number]] : view.stack;
  return { ...view, objects, stack, zones: { ...view.zones, [me]: { ...z, battlefield: [...z.battlefield, 'note-forest', 'note-altar', 'note-drifter'] } }, pending: { ...pd, decision: { ...pd.decision, actions } } };
}

export function DevFixturesPage() {
  const fixtures = useMemo(loadFixtures, []);
  const want = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('f') : null;
  const [name, setName] = useState(fixtures.find((f) => f.name === (want ?? 'priority'))?.name ?? fixtures[0]?.name ?? '');
  const [out, setOut] = useState<GameInput[]>([]);
  const textOnly = useSettings((s) => s.textOnly);
  const setSettings = useSettings((s) => s.set);
  const [useSample, setUseSample] = useState(false);
  const demoCombat = typeof location !== 'undefined' && new URLSearchParams(location.search).get('combat') === '1';
  const found = fixtures.find((f) => f.name === name);
  const demoStack = typeof location !== 'undefined' && new URLSearchParams(location.search).get('stack') === '1';
  const going = typeof location !== 'undefined' && new URLSearchParams(location.search).get('going') === '1';
  const chosen = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('chosen') : null;
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (chosen !== '2') return;
    const t = setTimeout(() => setPicked(true), 1500);
    return () => clearTimeout(t);
  }, [chosen]);
  const found1 = found && going ? { ...found, view: withLingering(found.view) } : found;
  const fx0 = found1 && demoCombat ? { ...found1, view: withDemoCombat(found1.view) } : found1;
  const bigStack = typeof location !== 'undefined' && new URLSearchParams(location.search).get('bigstack') === '1';
  const fx1 = fx0 && bigStack ? { ...fx0, view: withBigStack(fx0.view) } : fx0 && demoStack ? { ...fx0, view: withDemoStack(fx0.view) } : fx0;
  const demoWait = typeof location !== 'undefined' && new URLSearchParams(location.search).get('wait') === '1';
  const fx2 = fx1 && demoWait ? { ...fx1, view: withWaitOnOpponent(fx1.view) } : fx1;
  const demoReveal = typeof location !== 'undefined' && new URLSearchParams(location.search).get('reveal') === '1';
  const fx3 = fx2 && demoReveal ? { ...fx2, view: withDemoReveal(fx2.view) } : fx2;
  const demoMotion = typeof location !== 'undefined' && new URLSearchParams(location.search).get('motion') === '1';
  const [motionStep, setMotionStep] = useState(0);
  useEffect(() => {
    if (!demoMotion) return;
    const t = setTimeout(() => setMotionStep(1), 2500);
    return () => clearTimeout(t);
  }, [demoMotion]);
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const demoPlay = params.get('play') === '1';
  useEffect(() => {
    if (!demoPlay) return;
    const t = setTimeout(() => setMotionStep(1), 2500);
    return () => clearTimeout(t);
  }, [demoPlay]);
  let fx4 = fx3 && demoMotion && motionStep === 1 ? { ...fx3, view: withDemoAftermath(fx3.view) } : fx3;
  const demoCome = params.get('come') === '1';
  const [come, setCome] = useState(0);
  const [talk, setTalk] = useState(0);
  useEffect(() => {
    const on = new URLSearchParams(location.search);
    const ts = on.get('come') === '1' ? [2000, 4500].map((ms, i) => setTimeout(() => setCome(i + 1), ms)) : [];
    const say = () => setTalk((n) => n + 1);
    window.addEventListener('fixture-talk', say);
    return () => { ts.forEach(clearTimeout); window.removeEventListener('fixture-talk', say); };
  }, []);
  const demoStats = params.get('stats') === '1';
  const [statStep, setStatStep] = useState(0);
  useEffect(() => {
    if (!demoStats || statStep >= 8) return;
    const t = setTimeout(() => setStatStep((n) => n + 1), 250);
    return () => clearTimeout(t);
  }, [demoStats, statStep]);
  if (fx4 && demoStats) fx4 = { ...fx4, view: withDemoStats(fx4.view, statStep) };
  if (fx4 && params.get('over') === '1' && (!demoStats || statStep >= 8)) {
    const v = fx4.view;
    const ids = v.players.map((p) => p.id);
    fx4 = { ...fx4, view: { ...v, status: 'finished', pending: null, players: v.players.map((p, i) => (i === 2 ? { ...p, status: 'lost', lossReason: 'life', life: 0 } : p)), result: { winner: ids[0]!, placements: ids.map((id) => [id]), reason: 'last player standing', turns: v.turn } as never } };
  }
  if (fx4 && params.get('board') === '1') fx4 = { ...fx4, view: withDemoBoard(fx4.view) };
  if (fx4 && params.get('note')) fx4 = { ...fx4, view: withTableNote(fx4.view, params.get('note')!) };
  if (fx4 && params.get('mayplay')) fx4 = { ...fx4, view: withMayPlay(fx4.view, params.get('mayplay')!) };
  if (fx4 && params.get('variant')) fx4 = { ...fx4, view: withDemoVariant(fx4.view, params.get('variant')!) };
  if (fx4 && params.get('cmdr')) fx4 = { ...fx4, view: withCommander(fx4.view, params.get('cmdr')!, Number(params.get('tax') ?? 0), params.get('partner') === '1') };
  if (fx4 && Number(params.get('foes')) > 0) fx4 = { ...fx4, view: withFoes(fx4.view, Number(params.get('foes')), (params.get('at') ?? 'battlefield') as ZoneName, params.get('pair') === '1') };
  if (fx4 && params.get('marks') === '1') fx4 = { ...fx4, view: withDemoMarks(fx4.view) };
  if (fx4 && params.get('duel')) fx4 = { ...fx4, view: asDuel(fx4.view, params.get('locked') === '1') };
  if (fx4 && params.get('oath')) fx4 = { ...fx4, view: asOathbreaker(fx4.view, params.get('oath')!, params.get('partner') === '1') };
  if (fx4 && params.get('active')) {
    const who = fx4.view.players[Number(params.get('active'))];
    if (who) fx4 = { ...fx4, view: { ...fx4.view, activePlayer: who.id } };
  }
  if (fx4 && params.get('prison')) fx4 = { ...fx4, view: withPrison(fx4.view, params.get('prison')!, Number(params.get('mana') ?? 10)) };
  if (fx4 && params.get('symbols') === '1') fx4 = { ...fx4, view: withDemoSymbols(fx4.view) };
  if (fx4 && params.get('blocks') === '1') fx4 = { ...fx4, view: withDemoBlocks(fx4.view) };
  if (fx4 && Number(params.get('trample')) > 0) fx4 = { ...fx4, view: withDemoTrample(fx4.view, Number(params.get('trample')), { total: Number(params.get('total')) || undefined, walker: params.get('walker') === '1', plain: params.get('plain') === '1' }) };
  if (fx4 && Number(params.get('search')) > 0) fx4 = { ...fx4, view: withDemoSearch(fx4.view, Number(params.get('search')), params.get('rule') ?? undefined) };
  if (fx4 && params.get('why')) fx4 = { ...fx4, view: withDemoWhy(fx4.view, params.get('why')!) };
  if (fx4 && params.get('pick') && fx4.view.pending?.mine) {
    // Expressive Iteration, Divine Reckoning
    const pick = params.get('pick') === 'keep' ? { does: 'keep', rest: "What you don't pick is destroyed." } : { does: 'put on the bottom of your library', rest: 'The other card is exiled.' };
    const now = fx4.view.pending.decision;
    // Adarkar Valkyrie, Door of Destinies
    const several = { prompt: 'Rain of Thorns: choose 1 to 3', options: ['artifact', 'enchantment', 'land'].map((t) => ({ id: t, label: `Destroy target ${t}.` })), min: 1, max: Number(params.get('max') ?? 3) };
    const shown = params.get('pick') === 'several' ? { ...now, ...several } : params.get('pick') === 'says' && now.kind === 'chooseTargets' ? { ...now, prompt: 'Adarkar Valkyrie: choose a target', specs: now.specs.slice(0, 1).map((s) => ({ ...s, prompt: 'Choose target creature', does: undefined, says: 'When target creature other than Adarkar Valkyrie dies this turn, return that card to the battlefield under your control.' })) }
      : params.get('pick') === 'says' ? { ...now, pick: { rest: 'Creatures you control of the chosen type get +1/+1 for each charge counter on Door of Destinies.' } }
      : { ...now, prompt: 'Choose a card', pick };
    fx4 = { ...fx4, view: { ...fx4.view, pending: { ...fx4.view.pending, decision: shown as never } } };
  }
  if (fx4 && Number(params.get('hand')) > 0) fx4 = { ...fx4, view: withBigHand(fx4.view, Number(params.get('hand')), params.get('theirs') === '1') };
  if (fx4 && Number(params.get('hand')) > 0 && params.get('rule') === 'total' && fx4.view.pending?.mine && fx4.view.pending.decision.kind === 'chooseCards') {
    const d = fx4.view.pending.decision;
    const rule = { text: 'Total mana value 6 or less', total: { what: 'mana value', max: 6, value: Object.fromEntries(d.from.map((id) => [id, 2])) } };
    fx4 = { ...fx4, view: { ...fx4.view, pending: { ...fx4.view.pending, decision: { ...d, prompt: 'Choose cards to put onto the battlefield', min: 0, max: d.from.length, rule } } } };
  }
  if (fx4 && params.get('theirs') === 'pick') fx4 = { ...fx4, view: withPickFromTheirs(fx4.view) };
  if (fx4 && params.get('draw') === '1') fx4 = { ...fx4, view: withDrawPrompt(fx4.view) };
  if (fx4 && params.get('plan') === '1' && fx4.view.pending?.mine && fx4.view.pending.decision.kind === 'payMana' && 'sources' in fx4.view.pending.decision) {
    const d = fx4.view.pending.decision;
    fx4 = { ...fx4, view: { ...fx4.view, pending: { ...fx4.view.pending, decision: { ...d, autoPlan: d.sources.slice(0, 2).map((x) => ({ id: x.id, ability: x.ability, option: 0 })) } } } };
  }
  if (fx4 && demoCome && come !== 1) {
    const bob = fx4.view.players.find((p) => p.id !== fx4!.view.you)!;
    fx4 = { ...fx4, view: { ...fx4.view, pending: { player: bob.id, kind: 'priority', prompt: `${bob.name} has priority`, mine: false } as GameView['pending'] } };
  }
  const extraSources = Number(params.get('sources') ?? 0);
  if (fx4 && extraSources > 0 && fx4.view.pending?.mine && fx4.view.pending.decision.kind === 'payMana' && 'sources' in fx4.view.pending.decision) {
    const d = fx4.view.pending.decision;
    const base = fx4.view.objects[d.sources[0]!.id]!;
    const objects = { ...fx4.view.objects };
    const colors = ['W', 'U', 'B', 'R', 'G'] as const;
    const added = Array.from({ length: extraSources }, (_, i) => {
      const id = `xs${i}`;
      objects[id] = { ...base, id, name: `${base.name ?? 'Land'} ${i + 2}` };
      return { id, ability: 0, options: [[colors[i % 5]!], [colors[(i + 2) % 5]!]] };
    });
    fx4 = { ...fx4, view: { ...fx4.view, objects, pending: { ...fx4.view.pending, decision: { ...d, sources: [...d.sources, ...added] } } } };
  }
  if (fx4 && demoPlay) fx4 = { ...fx4, view: withDemoPlay(fx4.view, motionStep) };
  const demoHits = params.get('hits') === '1';
  const [hitStep, setHitStep] = useState(0);
  useEffect(() => {
    if (!demoHits || hitStep >= 2) return;
    const t = setTimeout(() => setHitStep((n) => n + 1), 2500);
    return () => clearTimeout(t);
  }, [demoHits, hitStep]);
  if (fx4 && demoHits) fx4 = { ...fx4, view: withDemoHits(fx4.view, hitStep) };
  const demoEffects = params.get('effects') === '1';
  const [fxStep, setFxStep] = useState(0);
  useEffect(() => {
    if (!demoEffects || fxStep >= 4) return;
    const t = setTimeout(() => setFxStep((n) => n + 1), 2200);
    return () => clearTimeout(t);
  }, [demoEffects, fxStep]);
  if (fx4 && demoEffects) fx4 = { ...fx4, view: withDemoEffects(fx4.view, fxStep) };
  const demoGlide = params.get('glide') === '1';
  const [glideStep, setGlideStep] = useState(0);
  useEffect(() => {
    if (!demoGlide || glideStep >= 3) return;
    const t = setTimeout(() => setGlideStep((n) => n + 1), 2500);
    return () => clearTimeout(t);
  }, [demoGlide, glideStep]);
  if (fx4 && demoGlide) fx4 = { ...fx4, view: withDemoGlide(fx4.view, glideStep) };
  const demoBattle = params.get('battle') === '1';
  const [battleStep, setBattleStep] = useState(0);
  useEffect(() => {
    if (!demoBattle || battleStep >= 5) return;
    const t = setTimeout(() => setBattleStep((n) => n + 1), 2500);
    return () => clearTimeout(t);
  }, [demoBattle, battleStep]);
  if (fx4 && demoBattle) fx4 = { ...fx4, view: withDemoBattle(fx4.view, battleStep) };
  const demoDice = params.get('dice') === '1';
  const [diceStep, setDiceStep] = useState(0);
  useEffect(() => {
    if (!demoDice || diceStep >= 5) return;
    const t = setTimeout(() => setDiceStep((n) => n + 1), 3200);
    return () => clearTimeout(t);
  }, [demoDice, diceStep]);
  if (fx4 && demoDice) fx4 = { ...fx4, view: withDemoDice(fx4.view, diceStep) };
  const demoMoments = params.get('moments') === '1';
  const [momentStep, setMomentStep] = useState(0);
  useEffect(() => {
    if (!demoMoments || momentStep >= 6) return;
    const t = setTimeout(() => setMomentStep((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [demoMoments, momentStep]);
  if (fx4 && demoMoments) fx4 = { ...fx4, view: withDemoMoments(fx4.view, momentStep) };
  const demoSpells = params.get('spells') === '1';
  const [spellStep, setSpellStep] = useState(0);
  useEffect(() => {
    if (!demoSpells || spellStep >= DEMO_SPELLS.length * 2) return;
    const t = setTimeout(() => setSpellStep((n) => n + 1), spellStep % 2 ? 2600 : 1800);
    return () => clearTimeout(t);
  }, [demoSpells, spellStep]);
  if (fx4 && demoSpells) fx4 = { ...fx4, view: withDemoSpells(fx4.view, spellStep) };
  const replayUrl = params.get('replay');
  const [replay, setReplay] = useState<{ views: GameView[]; i: number } | null>(null);
  useEffect(() => {
    if (!replayUrl) return;
    let live = true;
    void fetch(replayUrl).then((r) => r.json()).then((views: GameView[]) => live && setReplay({ views: withBlockBeats(views), i: 0 }));
    return () => {
      live = false;
    };
  }, [replayUrl]);
  useEffect(() => {
    if (!replay || replay.i >= Math.min(replay.views.length - 1, Number(params.get('stop') ?? Infinity))) return;
    const t = setTimeout(() => setReplay((r) => r && { ...r, i: r.i + 1 }), Number(params.get('every') ?? 1500));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay]);
  if (fx4 && replay) fx4 = { ...fx4, view: replay.views[replay.i]! };
  if (fx4 && chosen) fx4 = { ...fx4, view: withChosenTypes(fx4.view, picked) };
  if (fx4 && new URLSearchParams(location.search).get('sector') === '1') fx4 = { ...fx4, view: withSectors(fx4.view) };
  const demoSrc = typeof location !== 'undefined' && new URLSearchParams(location.search).get('src') === '1';
  const fx = fx4 && demoSrc && fx4.view.pending?.mine && fx4.view.you ? { ...fx4, view: { ...fx4.view, pending: { ...fx4.view.pending, decision: { ...fx4.view.pending.decision, sourceId: fx4.view.zones[fx4.view.you]?.hand.at(-1) } } } } : fx4;
  const ensure = useCardCache((s) => s.put);
  const loadSample = () => {
    setCardService(new LocalService(SAMPLE_CARDS, 'sample'));
    ensure(SAMPLE_CARDS);
    setUseSample(true);
  };
  return (
    <div className="dev-fixtures">
      <div className="dev-bar">
        <strong>Fixtures</strong>
        {fixtures.map((f) => (
          <button key={f.name} className={`btn btn-sm ${f.name === name ? 'btn-primary' : ''}`} onClick={() => { setName(f.name); setOut([]); }}>
            {f.name}
          </button>
        ))}
        <span className="grow" />
        <label className="row gap small">
          <input type="checkbox" checked={textOnly} onChange={(e) => setSettings({ textOnly: e.target.checked })} /> text-only
        </label>
        <button className="btn btn-sm" onClick={loadSample} disabled={useSample}>
          Use sample cards
        </button>
      </div>
      {fx ? (
        <GameTable
          key={fx.name}
          rated={new URLSearchParams(location.search).has('rated') ? new URLSearchParams(location.search).get('rated') === '1' : null}
          view={fx.view}
          log={fx.view.log}
          onInput={(i) => {
            // eslint-disable-next-line no-console
            console.log('[fixture input]', JSON.stringify(i));
            setOut((o) => [i, ...o].slice(0, 6));
          }}
          chatLines={[{ from: 'Alice', text: 'good luck', ts: 0 }, ...['hello from Bob', 'still there?'].slice(0, talk).map((text) => ({ from: 'Bob', text, ts: 0 }))]}
          onChat={(t) => console.log('[fixture chat]', t)}
          header={
            <div className="dev-out mono small" title="Last inputs (also in the console)">
              {out.length ? JSON.stringify(out[0]).slice(0, 160) : 'no input yet'}
            </div>
          }
        />
      ) : (
        <div className="empty">No fixtures found.</div>
      )}
    </div>
  );
}
