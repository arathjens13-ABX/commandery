import { getStatic } from './registry.js';
import { effectiveMaxHandSize } from './statics/continuous.js';
import { radiation } from './radiation.js';
import { setDayNight } from './daynight.js';
import { venture } from './dungeon.js';
// Game setup, mulligans (PLAN §0.3), and the turn structure (CR 500-514).
import type { PlayerId, Step, ManaSymbol } from '@commandery/shared';
import { prunePlayGrants } from './cast.js';
import { FORMATS, DEFAULT_STOPS, pairSignatures } from '@commandery/shared';
import { G } from './core.js';
import type { GameConfig } from './api.js';
import type { GameState, PlayerState } from './state.js';
import { newTurnInfo } from './state.js';
import { epicTriggers, paradigmTriggers } from './stack.js';
import type { Gen } from './util.js';
import { seedFromString } from './rng.js';
import { emptyPool, MANA_SYMBOLS } from './mana.js';
import { createCardObject, drawCards, moveObject, removeCounters, shuffleLibrary } from './ops.js';
import { chars, hasKeyword } from './characteristics.js';
import { checkpoint, priorityRound } from './priority.js';
import { emit, emitDiscardedAll } from './events.js';
import { declareAttackers, declareBlockers, combatDamage, needsFirstStrikeStep } from './combat.js';
import { queryStatic, activeStatics } from './statics.js';
import { removeEffects } from './effectsUtil.js';
import { applyReplacements } from './replace.js';
import { putCountersOn } from './effects/putCounter.js';
import { setupVariant, revealFirstPlane, variantTurnStart, setSchemeInMotion } from './variant.js';
import { keywordName, keywordArg } from './registry.js';
import { svarAbility } from './abilities.js';
import { cleanText } from './sanitize.js';
import { ctxFor, runChain } from './resolve.js';

export function buildGame(cfg: GameConfig): G {
  const g = new G(cfg);
  const fmt = FORMATS[cfg.format];
  const players: PlayerState[] = cfg.seats.map((seat, i) => ({
    id: seat.id, name: seat.name, seat: i, life: fmt.startingLife, poison: 0, counters: {}, mana: emptyPool(), landsPlayed: 0, status: 'playing',
    commanderKeys: [], cmdrDamage: {}, cmdrCasts: {}, stops: structuredClone(DEFAULT_STOPS), mulligans: 0, mulliganDone: false, triedDrawEmpty: false,
    maxHandSize: 7, spellsCast: 0, cardsDrawn: 0, lifeGained: 0, lifeLost: 0, landsPlayableExtra: 0,
  }));
  const lists: GameState['lists'] = {};
  for (const p of players) lists[p.id] = { library: [], hand: [], graveyard: [], exile: [], command: [] };
  const s: GameState = {
    gameId: cfg.gameId, format: cfg.format, rated: cfg.rated, status: 'mulligan', turn: 0, activePlayer: cfg.seats[0].id, step: 'untap', priority: null,
    startingPlayer: cfg.seats[0].id, seatOrder: cfg.seats.map((x) => x.id), players, objects: {}, lists, battlefield: [], stack: [], combat: null, effects: [],
    delayed: [], pending: [], lki: {}, lkiOrder: [], rng: seedFromString(cfg.seed), nextObj: 0, nextTs: 0, nextDecision: 0, nextSeq: 0, nextMisc: 0, log: [],
    revealed: [], nextReveal: 0, cmdrZoneCheck: [], turnInfo: newTurnInfo(), turnStartTs: {}, extraTurns: [], skipTurn: {}, turnsTaken: {}, firstTurnDone: false,
    turnAborted: false, ver: 1, version: 1, extraCombats: 0, abilityUses: {}, stormCount: 0, elimGroups: [],
  };
  g.s = s;
  for (const seat of cfg.seats) {
    const p = g.player(seat.id);
    const spells = cfg.format === 'oathbreaker' ? seat.commanders.filter((c) => !c.faces[0]!.types.cardTypes.includes('Planeswalker')) : [];
    const leaders = seat.commanders.filter((c) => !spells.includes(c));
    for (const c of leaders) {
      const o = createCardObject(g, c.id, seat.id, 'command');
      o.commanderKey = `${seat.id}:${c.id}`;
      p.commanderKeys.push(o.commanderKey);
    }
    const pairs = pairSignatures(leaders, spells);
    spells.forEach((c, i) => {
      const o = createCardObject(g, c.id, seat.id, 'command');
      const leader = pairs?.find((x) => x.spell === c)?.leader ?? leaders[i] ?? leaders[0];
      o.signatureKey = `${seat.id}:${c.id}`;
      (p.signatures ??= {})[o.signatureKey] = { of: leader ? `${seat.id}:${leader.id}` : '', casts: 0 };
    });
    for (const c of seat.library) createCardObject(g, c.id, seat.id, 'library');
    shuffleLibrary(g, seat.id);
  }
  if (cfg.randomizeFirst) s.startingPlayer = cfg.seats[g.int(cfg.seats.length)].id;
  if (cfg.variant && !cfg.rated) setupVariant(g, cfg.variant);
  s.activePlayer = s.startingPlayer;
  g.log(`Game start. ${g.pn(s.startingPlayer)} goes first.`, { kind: 'system' });
  if (s.variant?.kind === 'archenemy') g.log(`${g.pn(s.variant.archenemy!)} is the archenemy.`, { kind: 'game' });
  revealFirstPlane(g);
  return g;
}

// ------------------------------------------------------------------------------------------------ mulligans
function* mulliganPhase(g: G): Gen<void> {
  const s = g.s;
  const fmt = FORMATS[s.format];
  const order = g.apnap(s.startingPlayer);
  for (const pid of order) yield* drawCards(g, pid, 7);
  const free = fmt.freeMulligan === 'always' || (fmt.freeMulligan === 'multiplayer' && s.players.length > 2);
  for (const pid of order) {
    const p = g.player(pid);
    if (p.status !== 'playing') continue; // conceded during the mulligan phase
    for (;;) {
      if (p.status !== 'playing') break;
      const hand = [...s.lists[pid].hand];
      if (p.mulligans >= 7) break;
      const resp = yield {
        kind: 'mulligan', player: pid, prompt: p.mulligans === 0 ? 'Keep this hand or mulligan?' : `Keep this hand or mulligan again? (${p.mulligans} taken)`, mulligansTaken: p.mulligans,
        freeMulligan: free && p.mulligans === 0, hand,
      };
      if (resp.kind === 'mulligan' && !resp.keep) {
        p.mulligans++;
        g.log(`${g.pn(pid)} takes a mulligan.`, { kind: 'game' });
        // shuffle hand into library, redraw 7 (London mulligan, 103.5)
        for (const id of [...s.lists[pid].hand]) yield* moveObject(g, id, 'library', { raw: true });
        shuffleLibrary(g, pid);
        yield* drawCards(g, pid, 7);
        continue;
      }
      break;
    }
    p.mulliganDone = true;
    g.log(`${g.pn(pid)} keeps${p.mulligans ? ` after ${p.mulligans} mulligan${p.mulligans > 1 ? 's' : ''}` : ''}.`, { kind: 'game' });
  }
  // bottom cards in turn order
  for (const pid of order) {
    const p = g.player(pid);
    if (p.status !== 'playing') continue;
    const bottom = Math.max(0, p.mulligans - (free ? 1 : 0));
    const n = Math.min(bottom, s.lists[pid].hand.length);
    if (n <= 0) continue;
    const hand = [...s.lists[pid].hand];
    const resp = yield {
      kind: 'arrange', player: pid, prompt: `Put ${n} card${n > 1 ? 's' : ''} from your hand on the bottom of your library`, cards: hand,
      piles: [{ id: 'bottom', label: 'Bottom of library', min: n, max: n, ordered: true }],
    };
    const chosen = resp.kind === 'arrange' ? resp.piles['bottom'] ?? hand.slice(0, n) : hand.slice(0, n);
    for (const id of chosen) yield* moveObject(g, id, 'library', { position: 'bottom', raw: true });
    g.log(`${g.pn(pid)} puts ${n} card${n > 1 ? 's' : ''} on the bottom of their library.`, { kind: 'game' });
  }
  s.status = 'playing';
  yield* openingHandEffects(g, order);
}

/** "If this card is in your opening hand, you may ..." (K:MayEffectFromOpeningHand:<SVar>[:!PlayFirst]): Leylines, Chancellors,
 *  Gemstone Caverns. Offered in turn order once mulligans are done, before the first turn. */
function* openingHandEffects(g: G, order: PlayerId[]): Gen<void> {
  for (const pid of order) {
    if (g.player(pid).status !== 'playing') continue;
    for (const id of [...g.s.lists[pid].hand]) {
      const o = g.obj(id);
      if (!o || o.zone !== 'hand') continue;
      const face = g.face(o);
      for (const k of face.keywords) {
        if (keywordName(k) !== 'MayEffectFromOpeningHand') continue;
        const [svar, cond] = keywordArg(k).split(':');
        if (cond === '!PlayFirst' && g.s.startingPlayer === pid) continue;
        const ab = svar ? svarAbility(face.svars, svar) : undefined;
        if (!ab) continue;
        const cur = g.obj(id);
        if (!cur || cur.zone !== 'hand') break;
        const text = cleanText(ab.params.SpellDescription ?? `Use ${face.name} from your opening hand?`, { name: face.name });
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: pid, prompt: `${face.name}: ${text}`, sourceId: id, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
        if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) continue;
        const ctx = ctxFor(g, { controller: pid, source: cur, sourceName: face.name, svars: face.svars });
        g.log(`${g.pn(pid)} uses ${face.name} from their opening hand.`, { kind: 'game' });
        yield* runChain(ctx, ab, svar, []);
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------ turns
export function* gameLoop(g: G): Gen<void> {
  yield* mulliganPhase(g);
  for (let guard = 0; guard < 100000; guard++) {
    if (g.finished()) return;
    yield* takeTurn(g);
    if (g.finished()) return;
    nextTurnPlayer(g);
  }
}

function nextTurnPlayer(g: G): void {
  const s = g.s;
  let nxt: PlayerId | undefined;
  while (s.extraTurns.length) {
    const c = s.extraTurns.pop()!;
    const hooks = (s.extraTurnHooks ?? []).filter((h) => h.at === s.extraTurns.length);
    if (hooks.length) s.extraTurnHooks = s.extraTurnHooks!.filter((h) => !hooks.includes(h));
    const noUntap = !!s.extraTurnNoUntap?.includes(s.extraTurns.length);
    if (noUntap) s.extraTurnNoUntap = s.extraTurnNoUntap!.filter((i) => i !== s.extraTurns.length);
    // Stranglehold / Ugin's Nexus: "if a player would begin an extra turn, that player skips that turn instead"
    if (g.player(c).status === 'playing' && skipReplacement(g, 'BeginTurn', c, undefined)) { g.log(`${g.pn(c)} skips their extra turn.`, { kind: 'game' }); continue; }
    if (g.player(c).status === 'playing') {
      nxt = c;
      g.player(c).extraTurnsTaken = (g.player(c).extraTurnsTaken ?? 0) + 1;
      s.extraTurnNow = s.turn + 1;
      if (noUntap) s.noUntapTurn = s.turn + 1;
      for (const h of hooks) s.delayed.push({ ...h.dt, id: ++s.nextMisc, turn: s.turn + 1 });
      break;
    }
  }
  if (!nxt) {
    // after an aborted turn the "current" seat may be dead; nextPlayer handles it
    nxt = g.nextPlayer(s.activePlayer);
    // skipped turns
    for (let i = 0; i < 20 && (s.skipTurn[nxt] ?? 0) > 0; i++) {
      s.skipTurn[nxt]--;
      nxt = g.nextPlayer(nxt);
    }
  }
  s.activePlayer = nxt;
}

const STEPS: Step[] = ['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup'];

const COMBAT_STEPS: Step[] = ['beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat'];

const PHASE_NAME: Partial<Record<Step, string>> = {
  untap: 'Untap', upkeep: 'Upkeep', draw: 'Draw', main1: 'Main1', beginCombat: 'BeginCombat', declareAttackers: 'Declare Attackers', declareBlockers: 'Declare Blockers',
  combatDamage: 'Combat Damage', endCombat: 'EndCombat', main2: 'Main2', end: 'End of Turn', cleanup: 'Cleanup', firstStrikeDamage: 'First Strike Damage',
};

function unspentBecomes(g: G, player: PlayerId): ManaSymbol | null {
  for (const o of g.battlefieldOf(player)) {
    if (o.phasedOut) continue;
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== 'LoseMana') continue;
      const t = /ReplaceType\$\s*(\w+)/.exec(c.svars[r.params.ReplaceWith ?? ''] ?? '')?.[1];
      const to = ({ C: 'C', Black: 'B', Red: 'R', White: 'W', Blue: 'U', Green: 'G' } as Record<string, ManaSymbol>)[t ?? ''];
      if (to) return to;
    }
  }
  return null;
}

export function emptyPools(g: G): void {
  const burn = queryStatic(g, 'ManaBurn', null);
  for (const p of g.s.players) {
    const m = p.mana;
    const had = burn ? MANA_SYMBOLS.reduce((a, sy) => a + m[sy], 0) : 0;
    // "If you would lose unspent mana, that mana becomes colorless / black / red instead" (Kruphix, Omnath, Ozai): nothing drains
    const becomes = unspentBecomes(g, p.id);
    if (becomes) {
      const total = MANA_SYMBOLS.reduce((a, sy) => a + m[sy], 0);
      for (const sy of MANA_SYMBOLS) m[sy] = 0;
      m[becomes] = total;
      p.spentHooks = undefined;
      continue;
    }
    const keep = p.persistentMana && p.persistentMana.turn === g.s.turn ? p.persistentMana.pool : undefined;
    // Firebending mana lasts until end of combat: kept while a combat step other than end of combat is ending
    const inCombat = ['beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage'].includes(g.s.step);
    const keepC = p.combatMana && p.combatMana.turn === g.s.turn && inCombat ? p.combatMana.pool : undefined;
    for (const k of ['W', 'U', 'B', 'R', 'G', 'C'] as const) {
      const staticKeep = queryStatic(g, 'UnspentMana', p.id, { mana: { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colorless' }[k] });
      const kept = staticKeep ? m[k] : Math.min(m[k], (keep?.[k] ?? 0) + (keepC?.[k] ?? 0));
      if (keepC) keepC[k] = Math.min(keepC[k] ?? 0, kept);
      if (keep) keep[k] = Math.min(keep[k] ?? 0, kept - (keepC?.[k] ?? 0));
      m[k] = kept;
      for (const t of Object.values(p.manaKinds ?? {})) if (t[k] !== undefined) t[k] = Math.min(t[k]!, kept);
    }
    if (!keep) delete p.persistentMana;
    if (!keepC) delete p.combatMana;
    p.spentHooks = undefined;
    // Yurlok: unspent mana that drains takes that much life with it
    const lost = burn ? had - MANA_SYMBOLS.reduce((a, sy) => a + m[sy], 0) : 0;
    if (lost > 0 && !queryStatic(g, 'CantLoseLife', p.id) && !queryStatic(g, 'CantChangeLife', p.id)) {
      p.life -= lost; p.lifeLost += lost;
      g.log(`${g.pn(p.id)} loses ${lost} life (unspent mana).`);
      emit(g, { type: 'LifeLost', player: p.id, amount: lost });
    }
  }
  g.touch();
}

/** SkipPhase (500.11): does the active player skip this step (or, at beginCombat, the whole combat phase)? */
/** "Skip your draw step" (Damia, Necropotence), "players skip their untap steps" (Stasis), extra-turn skips (Stranglehold). */
function skipReplacement(g: G, kind: 'BeginPhase' | 'BeginTurn', pid: PlayerId, step: Step | undefined): boolean {
  for (const o of [...g.inZone('battlefield'), ...g.inZone('command')]) {
    for (const r of chars(g, o).replacements) {
      const p = r.params;
      if (r.api !== kind || p.Skip !== 'True' || p.ReplaceWith || p.Optional) continue;
      if ((p.ActiveZones ?? 'Battlefield').toLowerCase() !== o.zone) continue;
      if (kind === 'BeginPhase' && (p.Phase ?? '').toLowerCase() !== step) continue;
      if (kind === 'BeginTurn' && p.ExtraTurn !== 'True') continue;
      const vp = p.ValidPlayer;
      if (vp === 'You' && o.controller !== pid) continue;
      if (vp === 'Opponent' && o.controller === pid) continue;
      if (p.Hellbent === 'True' && g.s.lists[o.controller].hand.length > 0) continue;
      return true;
    }
  }
  return false;
}

function shouldSkip(g: G, step: Step): boolean {
  if ((step === 'untap' || step === 'upkeep' || step === 'draw') && skipReplacement(g, 'BeginPhase', g.s.activePlayer, step)) return true;
  const p = g.player(g.s.activePlayer);
  const list = p.skipSteps;
  if (!list?.length) return false;
  const what = step === 'beginCombat' ? 'combat' : step === 'main1' || step === 'main2' ? 'main' : step;
  const turn = g.s.turn;
  for (const e of list) if (e.nextTurn && e.since < turn) { e.nextTurn = false; e.turn = turn; e.once = false; }
  p.skipSteps = list.filter((e) => e.nextTurn || e.turn === undefined || e.turn >= turn);
  const i = p.skipSteps.findIndex((e) => !e.nextTurn && e.what === what && (e.turn === undefined || e.turn === turn));
  if (i < 0) return false;
  if (p.skipSteps[i].once) p.skipSteps.splice(i, 1);
  if (!p.skipSteps.length) delete p.skipSteps;
  g.touch();
  return true;
}

function beginTurn(g: G): void {
  const s = g.s;
  s.turn++;
  s.turnAborted = false;
  s.endTurnNow = false; s.endCombatNow = false;
  let pendingDayNight: 'day' | 'night' | undefined;
  // 726.2: day becomes night if last turn's active player cast no spells; night becomes day if they cast two or more
  if (s.dayNight && s.prevActive) {
    const n = (s.turnInfo.cast[s.prevActive] ?? []).length;
    if (s.dayNight === 'day' && n === 0) pendingDayNight = 'night';
    else if (s.dayNight === 'night' && n >= 2) pendingDayNight = 'day';
  }
  if (s.turn > 1) {
    const counts = Object.values(s.turnInfo.cast).map((l) => l.length);
    s.lastTurnSpells = { total: counts.reduce((a, b) => a + b, 0), max: Math.max(0, ...counts) };
  }
  // who each player attacked during their most recent turn ("players who attacked you during their last turn")
  if (s.turn > 0 && s.activePlayer) {
    const atk = Object.keys(s.turnInfo.tally ?? {}).filter((k) => k.startsWith(`attacked:${s.activePlayer}>`)).map((k) => k.split('>')[1]);
    (s.lastTurnAttacked ??= {})[s.activePlayer] = atk;
  }
  if (s.turn > 1) {
    s.lastTurn = {
      lifeLost: Object.fromEntries(s.players.map((p) => [p.id, p.lifeLost])),
      drew: Object.fromEntries(s.players.map((p) => [p.id, p.cardsDrawn])),
      nonCombatDamaged: s.players.filter((p) => s.turnInfo.tally?.[`ncdmg:${p.id}`]).map((p) => p.id),
      entered: s.turnInfo.entered,
    };
    // "since your last turn": what happened to a player before their own turn ended no longer counts
    if (s.cdmgSince && s.activePlayer) delete s.cdmgSince[s.activePlayer];
  }
  s.prevActive = s.activePlayer;
  s.turnInfo = newTurnInfo(s.monarch);
  { const t = (s.turnInfo.tally ??= {}); for (const p of s.players) t[`lifeStart:${p.id}`] = p.life; }
  // "the number of untapped lands they controlled at the beginning of this turn" (Power Surge)
  { const t = (s.turnInfo.tally ??= {}); t[`surge:${s.activePlayer}`] = g.battlefieldOf(s.activePlayer).filter((o) => !o.tapped && chars(g, o).types.includes('land')).length; }
  s.stormCount = 0;
  {
    const next = s.controlNext?.filter((c) => c.player === s.activePlayer).at(-1);
    s.controlNext = s.controlNext?.filter((c) => c.player !== s.activePlayer);
    if (next && g.player(next.by).status === 'playing') { s.controlled = next; g.log(`${g.pn(next.by)} controls ${g.pn(next.player)} ${next.combat ? "during that player's combat this turn" : 'this turn'}.`); }
    else delete s.controlled;
  }
  const ap = g.player(s.activePlayer);
  s.turnsTaken[ap.id] = (s.turnsTaken[ap.id] ?? 0) + 1;
  s.turnStartTs[ap.id] = g.ts();
  if (s.lastActive) (s.turnEndTs ??= {})[s.lastActive] = s.turnStartTs[ap.id];
  s.lastActive = ap.id;
  for (const p of s.players) {
    p.landsPlayed = 0; p.spellsCast = 0; p.cardsDrawn = 0; p.lifeGained = 0; p.lifeLost = 0; p.landsPlayableExtra = 0;
  }
  for (const k of Object.keys(s.abilityUses)) if (!k.endsWith(`@${s.turn}`)) delete s.abilityUses[k];
  for (const o of Object.values(s.objects)) { o.flags = {}; delete o.regenThen; o.deathtouched = o.deathtouched && o.damage > 0; }
  // "until your next turn" effects end
  removeEffects(g, (e) => e.duration === 'yourNextTurn' && e.untilPlayer === s.activePlayer && e.turn < s.turn);
  // an effect that waited for this turn now ends with it
  for (const e of s.effects) if (e.onlyTurnOf === s.activePlayer && e.turn < s.turn) e.duration = 'eot';
  s.combat = null;
  g.log(`Turn ${s.turn}: ${ap.name}`, { kind: 'game', player: ap.id });
  variantTurnStart(g);
  // "TurnBegin" (bookkeeping resets at the start of each turn: Cobra Trap, Bell Borca)
  emit(g, { type: 'TurnBegin', player: ap.id });
  if (pendingDayNight) setDayNight(g, pendingDayNight);
  g.touch();
}

export function* takeTurn(g: G): Gen<void> {
  beginTurn(g);
  const s = g.s;
  const queue: Step[] = [...STEPS];
  s.extraPhases = [];
  while (queue.length) {
    const step = queue.shift()!;
    if (g.finished() || s.turnAborted) break;
    s.step = step;
    s.revealed = []; // reveal windows last until the next step begins
    if (step === 'draw') removeEffects(g, (e) => e.duration === 'yourNextUpkeep' && e.untilPlayer === s.activePlayer && e.turn < s.turn);
    if (step === 'end') removeEffects(g, (e) => e.duration === 'nextEndStep');
    g.touch();
    if (shouldSkip(g, step)) {
      g.log(`${g.pn(s.activePlayer)} skips their ${step === 'beginCombat' ? 'combat phase' : step === 'main1' || step === 'main2' ? 'main phase' : `${step} step`}.`, { kind: 'game' });
      if (step === 'beginCombat') while (queue.length && COMBAT_STEPS.includes(queue[0]) && queue[0] !== 'beginCombat') queue.shift();
      continue;
    }
    if (step === 'firstStrikeDamage' && !needsFirstStrikeStep(g)) continue;
    if (['declareBlockers', 'firstStrikeDamage', 'combatDamage'].includes(step) && (!s.combat || s.combat.attackers.length === 0)) continue;
    // combat phases this turn (Attacks FirstCombat / NotFirstCombat: Finest Hour, Relentless Assault-style extra combats)
    if (step === 'beginCombat') { const t = (s.turnInfo.tally ??= {}); t.combats = (t.combats ?? 0) + 1; }
    switch (step) {
      case 'untap': yield* untapStep(g); break;
      case 'upkeep': break;
      case 'draw': {
        // only the very first draw step is skipped, not an additional one that turn
        const nth = ((s.turnInfo.tally ??= {}).drawsteps = (s.turnInfo.tally?.drawsteps ?? 0) + 1);
        const skip = nth === 1 && s.turnsTaken[s.activePlayer] === 1 && s.activePlayer === s.startingPlayer && s.players.length === 2 && s.turn === 1 && !FORMATS[s.format].everyoneDraws;
        if (!skip) {
          const ap = g.player(s.activePlayer);
          // manual draw: wait for the player to draw (the client lights up their library); the draw itself is the same
          if (ap.stops.manualDraw && s.lists[s.activePlayer].library.length > 0) {
            yield {
              kind: 'chooseOption', purpose: 'turnDraw', player: s.activePlayer, prompt: 'Draw your card for the turn',
              options: [{ id: 'draw', label: 'Draw a card' }], min: 1, max: 1, cancellable: false,
            };
          }
          yield* drawCards(g, s.activePlayer, 1);
        }
        break;
      }
      case 'main1': paradigmTriggers(g); yield* addLoreCounters(g); setSchemeInMotion(g, s.activePlayer); yield* radiation(g, s.activePlayer); break;
      case 'declareAttackers': yield* declareAttackers(g); break;
      case 'declareBlockers': yield* declareBlockers(g); break;
      case 'firstStrikeDamage': yield* combatDamage(g, 'first'); break;
      case 'combatDamage': yield* combatDamage(g, 'regular'); break;
      case 'endCombat': break;
      default: break;
    }
    if (step === 'cleanup') { yield* cleanupStep(g); break; }
    if (g.finished() || s.turnAborted) break;
    const pn = PHASE_NAME[step];
    // "first upkeep each turn" (Paradox Haze)
    if (step === 'upkeep') (s.turnInfo.tally ??= {}).upkeeps = (s.turnInfo.tally?.upkeeps ?? 0) + 1;
    if (step === 'upkeep') epicTriggers(g);
    if (step !== 'untap' && pn) emit(g, { type: 'Phase', phase: pn, player: s.activePlayer });
    // 725.2: at the beginning of the upkeep of the player with the initiative, they venture into Undercity
    if (step === 'upkeep' && s.initiative === s.activePlayer && g.player(s.activePlayer).status === 'playing') yield* venture(g, s.activePlayer, true);
    // 724.1: at the beginning of the monarch's end step, they draw a card
    if (step === 'end' && s.monarch === s.activePlayer && g.player(s.activePlayer).status === 'playing') {
      g.log(`${g.pn(s.activePlayer)} draws a card for being the monarch.`);
      yield* drawCards(g, s.activePlayer, 1);
    }
    if (step !== 'untap') yield* priorityRound(g);
    else yield* checkpoint(g);
    if (step === 'end') { const t = (s.turnInfo.tally ??= {}); t.endsteps = (t.endsteps ?? 0) + 1; }
    // EndTurn / EndCombatPhase resolved: leave combat, then go to cleanup (724.1) or past the combat phase
    if (s.endTurnNow || s.endCombatNow) {
      if (s.combat) { s.combat = null; removeEffects(g, (e) => e.duration === 'endOfCombat'); }
      if (s.endTurnNow) { queue.length = 0; queue.push('cleanup'); s.extraPhases = []; }
      else while (queue.length && COMBAT_STEPS.includes(queue[0]) && queue[0] !== 'beginCombat') queue.shift();
      s.endTurnNow = false; s.endCombatNow = false;
      emptyPools(g);
      g.touch();
      continue;
    }
    if (step === 'endCombat') {
      s.combat = null;
      removeEffects(g, (e) => e.duration === 'endOfCombat');
      g.touch();
    }
    emptyPools(g);
    // additional combat phases (AddPhase: "after this main phase / combat, there is an additional combat phase [followed by an
    // additional main phase]"), 505.1a / 500.8
    const extras: NonNullable<typeof s.extraPhases> = (s.extraPhases ?? []).filter((x) => x.after === step || (x.after === 'main' && (step === 'main1' || step === 'main2')));
    if (extras.length) {
      s.extraPhases = (s.extraPhases ?? []).filter((x: { after: string }) => !extras.some((y) => y === x));
      const add: Step[] = [];
      for (const x of extras) add.push(...(x.steps ?? COMBAT_STEPS), ...(x.followedByMain ? ['main2' as Step] : []));
      for (const x of extras) if (x.delayed) s.delayed.push({ ...x.delayed, id: ++s.nextMisc, turn: s.turn });
      queue.unshift(...add);
      const combats = extras.filter((x) => !x.steps).length;
      if (combats) g.log(`There ${combats > 1 ? `are ${combats} additional combat phases` : 'is an additional combat phase'}.`, { kind: 'game' });
    }
  }
  // end of turn bookkeeping when aborted
  if (s.turnAborted) { s.combat = null; emptyPools(g); }
}

/** 714.3b: at the beginning of the precombat main phase, the active player puts a lore counter on each Saga they control (a turn-based action). */
function* addLoreCounters(g: G): Gen<void> {
  for (const o of g.battlefieldOf(g.s.activePlayer)) {
    if (!chars(g, o).subtypes.includes('Saga')) continue;
    yield* putCountersOn({ g, controller: o.controller, source: o, sourceName: g.nameOf(o), svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 }, { kind: 'object', id: o.id }, 'LORE', 1);
  }
}

function* untapStep(g: G): Gen<void> {
  const s = g.s;
  // 502.1: phasing happens first; the active player's phased-out permanents phase in
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o?.phasedOut && o.controller === s.activePlayer && !o.special?.phaseLock && !queryStatic(g, 'CantPhaseIn', o)) { o.phasedOut = false; (o.special ??= {}).phasedInTurn = s.turn; g.touch(); g.log(`${g.r(o)} phases in.`); emit(g, { type: 'PhasedIn', card: o.id }); }
  }
  // Phasing (702.26): the active player's permanents with phasing that didn't just phase in phase out (with what's attached to them)
  for (const id of [...s.battlefield]) {
    const o = s.objects[id];
    if (!o || o.phasedOut || o.controller !== s.activePlayer || o.special?.phasedInTurn === s.turn) continue;
    if (!hasKeyword(chars(g, o), 'Phasing') || queryStatic(g, 'CantPhaseOut', o)) continue;
    emit(g, { type: 'PhasedOut', card: o.id });
    o.phasedOut = true;
    for (const a of g.inZone('battlefield')) if (a.attachedTo === o.id) a.phasedOut = true;
    g.touch(); g.log(`${g.r(o)} phases out.`);
  }
  // "if it started the turn untapped" (Rasputin Dreamweaver): noted before anything untaps
  for (const o of g.inZone('battlefield')) if (!o.tapped) (s.turnInfo.tally ??= {})[`untappedStart:${o.id}`] = 1;
  const untapped: string[] = [];
  for (const o of s.noUntapTurn === s.turn ? [] : g.battlefieldOf(s.activePlayer)) {
    // exerted creatures skip exactly one untap step (702.124)
    if (o.special?.['exerted'] !== undefined) { delete o.special['exerted']; continue; }
    if (o.special?.['skipNextUntap'] !== undefined) { delete o.special['skipNextUntap']; if (o.tapped) continue; }
    if (!o.tapped) continue;
    // stun counter (122.1g): instead of untapping, remove one stun counter
    if ((o.counters['STUN'] ?? 0) > 0) { removeCounters(g, { kind: 'object', id: o.id }, 'STUN', 1); g.log(`${g.r(o)} doesn't untap (stun counter removed).`); continue; }
    if (queryStatic(g, 'DoesntUntap', o) || o.flags['noUntap'] || o.special?.['skipUntap']) continue;
    const rep = yield* applyReplacements(g, { type: 'Untap', card: o.id, player: o.controller });
    if (rep.prevented) continue;
    if (chars(g, o).keywords.some((k) => /^You may choose not to untap/i.test(k))) {
      const resp = yield {
        kind: 'chooseOption', purpose: 'optional', player: o.controller, sourceId: o.id, prompt: `Untap ${g.nameOf(o)}?`,
        options: [{ id: 'yes', label: 'Untap' }, { id: 'no', label: 'Keep tapped' }], min: 1, max: 1, cancellable: false,
      };
      if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) continue;
    }
    o.tapped = false;
    untapped.push(o.id);
  }
  // "Untap CARDNAME during each other player's untap step" (Seedborn Muse, Unwinding Clock-likes: UntapOtherPlayer statics)
  if (activeStatics(g, 'UntapOtherPlayer').length) {
    for (const o of g.inZone('battlefield')) {
      if (!o.tapped || o.controller === s.activePlayer || o.phasedOut) continue;
      if (!queryStatic(g, 'UntapOtherPlayer', o) || queryStatic(g, 'DoesntUntap', o)) continue;
      o.tapped = false;
      untapped.push(o.id);
    }
  }
  g.touch();
  // "whenever a permanent becomes untapped" (Mesmeric Orb) sees the untap step too
  for (const id of untapped) emit(g, { type: 'Untaps', card: id, player: s.objects[id]?.controller ?? s.activePlayer });
  emit(g, { type: 'Phase', phase: 'Untap', player: s.activePlayer });
  // "doesn't untap during your next untap step": that step has now happened
  removeEffects(g, (e) => e.duration === 'yourNextUntap' && e.untilPlayer === s.activePlayer && e.turn < s.turn);
}

function* cleanupStep(g: G): Gen<void> {
  const s = g.s;
  prunePlayGrants(g);
  for (let round = 0; round < 50; round++) {
    // 514.1 discard to hand size
    const pid = s.activePlayer;
    const p = g.player(pid);
    if (p.status === 'playing') {
      const hand = s.lists[pid].hand;
      const excess = hand.length - (queryStatic(g, 'NoMaxHandSize', pid) ? 999 : effectiveMaxHandSize(g, pid, p.maxHandSize));
      if (excess > 0) {
        const resp = yield { kind: 'chooseCards', purpose: 'other', player: pid, prompt: `Discard ${excess} card${excess > 1 ? 's' : ''} down to your maximum hand size`, from: [...hand], min: excess, max: excess, cancellable: false };
        const chosen = resp.kind === 'cards' ? resp.cards : hand.slice(0, excess);
        const batch: string[] = [];
        for (const id of chosen) {
          const moved = yield* moveObject(g, id, 'graveyard', { cause: 'discard' });
          if (moved) { batch.push(moved.id); emit(g, { type: 'Discarded', card: moved.id, player: pid }); }
        }
        emitDiscardedAll(g, pid, batch);
        g.log(`${g.pn(pid)} discards ${excess} card${excess > 1 ? 's' : ''} to hand size.`, { kind: 'game' });
      }
    }
    // MayFlashSac: "the controller of the permanent it becomes sacrifices it at the beginning of the next cleanup step"
    for (const id of [...s.battlefield]) {
      const o = g.obj(id);
      if (o?.cast?.alt === 'flashsac') { o.cast = { ...o.cast, alt: 'flashsac-done' }; yield* moveObject(g, id, 'graveyard', { cause: 'sacrifice' }); g.log(`${g.r(o)} is sacrificed (cast at flash speed).`, { kind: 'game' }); }
    }
    // 514.2 damage wears off, "until end of turn" effects end
    const keeps = activeStatics(g, 'NoCleanupDamage');
    for (const o of Object.values(s.objects)) {
      if (keeps.some((sc) => getStatic('NoCleanupDamage')!.applies!(sc, o))) continue;
      o.damage = 0; o.deathtouched = false;
    }
    for (const o of Object.values(s.objects)) {
      const temp = o.special?.tempCounters ? String(o.special.tempCounters).split(',') : undefined;
      if (!temp) continue;
      delete o.special!.tempCounters;
      for (const type of temp) removeCounters(g, { kind: 'object', id: o.id }, type, 1);
    }
    removeEffects(g, (e) => e.duration === 'eot' || (e.duration === 'nextTurnEnd' && e.turn < s.turn));
    for (const o of Object.values(s.objects)) if (o.textMods?.some((m) => m.eot)) { o.textMods = o.textMods.filter((m) => !m.eot); if (!o.textMods.length) delete o.textMods; }
    s.delayed = s.delayed.filter((d) => !d.expireEndOfTurn);
    g.touch();
    // 514.3a: if SBA/triggers happen, players get priority and another cleanup step follows
    yield* checkpoint(g);
    if (g.finished()) return;
    if (s.stack.length === 0 && s.pending.length === 0) break;
    yield* priorityRound(g);
    if (g.finished() || s.turnAborted) return;
    s.endTurnNow = false; s.endCombatNow = false;
  }
  emptyPools(g);
  void chars;
}
