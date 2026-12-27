import { cleanText } from './sanitize.js';
// Per-viewer redaction (PLAN §0.1): never leaks library order, other hands, face-down identity, the seed, or another
// player's pending decision details.
import type { PlayerId, ObjectId, GameView, CardView, PlayerView, StackItemView, LogEntry, PendingView, Decision, ZoneName, CommanderState, TargetRef } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import { chars } from './characteristics.js';
import { activeStatics } from './statics.js';
import { matchesFilter, withRemembered, filterCtxFor } from './filters.js';
import { isSummoningSick } from './costs.js';
import { cardSupport } from './support.js';
import { actorFor } from './ops.js';
import { keywordName } from './registry.js';
import { chosenTypes } from './chosenType.js';
import { lingeringView } from './lingering.js';
import { preparedFace } from './prepared.js';
import { commanderCast, commanderLocked } from './cast.js';

const supportCache = new Map<string, 'full' | 'partial' | 'manual'>();
function supportOf(g: G, o: GameObject): 'full' | 'partial' | 'manual' | undefined {
  if (!o.cardId) return undefined;
  const hit = supportCache.get(o.cardId);
  if (hit) return hit;
  const d = g.db.byId.get(o.cardId);
  if (!d) return undefined;
  const level = cardSupport(d).level;
  supportCache.set(o.cardId, level);
  return level;
}

/** Is `id` in a reveal window shown to `viewer` (or revealed by them)? */
function revealedTo(g: G, viewer: PlayerId | null, id: ObjectId): boolean {
  return g.s.revealed.some((r) => r.cards.includes(id) && (r.to === 'all' || (viewer !== null && (r.to.includes(viewer) || r.by === viewer))));
}

/** Can `viewer` see the identity of object `o`? */
export function canSee(g: G, viewer: PlayerId | null, o: GameObject, extra?: Set<ObjectId>): boolean {
  if (extra?.has(o.id)) return true;
  const s = g.s;
  switch (o.zone) {
    // a library card is only known while it is in a reveal window shown to the viewer ("reveal the top three", explore ...)
    case 'library': return revealedTo(g, viewer, o.id);
    case 'hand': {
      if (viewer && o.owner === viewer) return true;
      return revealedTo(g, viewer, o.id);
    }
    case 'battlefield': return !o.faceDown || (viewer !== null && (o.controller === viewer || !!g.s.turnInfo.lookFaceDown?.includes(viewer)));
    // face-down exile: its owner may look, unless the exiling effect said who may ("you may look at those cards": WithMayLook)
    case 'exile': return !o.faceDown || (viewer !== null && (o.special?.lookBy !== undefined ? o.special.lookBy === viewer : o.owner === viewer));
    case 'stack': return !o.faceDown || (viewer !== null && o.controller === viewer);
    default: return true;
  }
}

function visibleObjectIds(g: G, viewer: PlayerId | null, extra: Set<ObjectId>): ObjectId[] {
  const s = g.s;
  const out: ObjectId[] = [];
  for (const id of s.battlefield) out.push(id);
  for (const it of s.stack) if (it.kind === 'spell') out.push(it.id);
  for (const p of s.seatOrder) {
    const l = s.lists[p];
    out.push(...l.graveyard, ...l.exile, ...l.command);
    for (const id of l.hand) { const o = s.objects[id]; if (o && canSee(g, viewer, o)) out.push(id); }
  }
  for (const r of s.revealed) for (const id of r.cards) { const o = s.objects[id]; if (o && o.zone === 'library' && canSee(g, viewer, o)) out.push(id); }
  for (const id of extra) out.push(id);
  return [...new Set(out)];
}

function cardView(g: G, viewer: PlayerId | null, o: GameObject, known: boolean): CardView {
  const base: CardView = {
    id: o.id, owner: o.owner, controller: o.controller, zone: o.zone, faceIndex: o.faceIndex, faceDown: o.faceDown, tapped: o.tapped,
    summoningSick: false, isToken: o.isToken, isCommander: known && !!o.commanderKey, damage: o.damage, counters: { ...o.counters }, keywords: [], attachments: [],
  };
  if (o.phasedOut) base.phasedOut = true;
  if (o.attachedTo) base.attachedTo = o.attachedTo;
  for (const x of Object.values(g.s.objects)) if (x.attachedTo === o.id && x.zone === 'battlefield') base.attachments.push(x.id);
  if (!known) return base;
  const c = chars(g, o);
  base.cardId = o.cardId ?? undefined;
  base.name = c.name || undefined;
  if (o.token) {
    base.tokenScript = o.token.art?.script ?? o.token.script;
    if (o.token.art?.cardId) { base.artCardId = o.token.art.cardId; if (o.token.art.faceIndex) base.artFace = o.token.art.faceIndex; }
  }
  base.typeLine = [c.supertypes.join(' '), c.types.map((t) => t[0].toUpperCase() + t.slice(1)).join(' ')].filter(Boolean).join(' ') + (c.subtypes.length ? ' — ' + c.subtypes.join(' ') : '');
  base.types = [...c.types];
  base.subtypes = [...c.subtypes];
  base.colors = [...c.colors];
  base.manaCost = c.manaCost;
  if (c.power !== null) base.power = c.power;
  if (c.toughness !== null) base.toughness = c.toughness;
  if (c.loyalty !== null) base.loyalty = c.loyalty;
  if (c.defense !== null) base.defense = c.defense;
  base.keywords = c.keywords.map((k) => keywordName(k) === k ? k : k);
  base.text = c.text;
  // a face-down permanent you control (manifest, morph, disguise, cloak): you may look at it (708.5). Show it as the 2/2 it is,
  // named after the real card, so the table draws the real card marked "face down" instead of a nameless blank.
  if (o.faceDown && o.cardId) {
    const real = g.def(o)?.faces[0]?.name;
    if (real) {
      base.name = real;
      const how = o.cloaked ? 'cloaked' : o.manifested ? 'manifested' : 'face down';
      base.text = `Face-down ${c.power ?? 2}/${c.toughness ?? 2} creature with no name, abilities or mana cost (${how}). Only you can see it's ${real}.`;
    }
  }
  base.summoningSick = o.zone === 'battlefield' && isSummoningSick(g, o);
  const combat = g.s.combat;
  if (combat) {
    const a = combat.attackers.find((x) => x.id === o.id);
    if (a) { base.attacking = a.target; base.blockedBy = [...a.blockedBy]; }
    const bl = combat.blocks[o.id];
    if (bl) base.blocking = [...bl];
  }
  if (o.special?.suspected && o.zone === 'battlefield' && c.types.includes('creature')) base.suspected = true;
  const spell = preparedFace(g, o);
  if (spell) base.prepared = { name: spell.name, manaCost: spell.manaCost ?? '', typeLine: [spell.types.supertypes, spell.types.cardTypes].flat().join(' ') + (spell.types.subtypes.length ? ` — ${spell.types.subtypes.join(' ')}` : ''), text: spell.oracle };
  const sup = supportOf(g, o);
  if (sup) base.support = sup;
  const picked = chosenTypes(g, o, viewer);
  if (picked.length) base.chosenTypes = picked;
  if (viewer !== null && o.zone === 'hand' && o.owner !== viewer) base.revealed = true;
  return base;
}

/** A card's name as everybody at the table may know it. */
function publicName(g: G, id: string): string {
  const o = g.obj(id), lki = g.s.lki[id];
  if ((o ?? lki?.obj)?.faceDown) return 'a face-down card';
  return o ? g.nameOf(o) : lki?.chars.name ?? 'a card';
}

function stackItemView(g: G, it: StackItem): StackItemView {
  const targets: TargetRef[] = [];
  for (const ts of Object.values(it.targets)) targets.push(...ts);
  const v: StackItemView = {
    id: it.id, sourceId: it.sourceId, controller: it.controller, kind: it.kind, name: it.sourceName, text: it.text, targets,
  };
  if (it.kind === 'spell') { const o = g.obj(it.id); if (o?.cardId && !o.faceDown) v.cardId = o.cardId; }
  else { const o = g.obj(it.sourceId); if (o?.cardId && !o.faceDown) v.cardId = o.cardId; }
  if (it.x) v.x = it.x;
  if (it.modes.length) v.modes = it.modes.map((m) => cleanText(it.svars[m]?.match(/SpellDescription\$ ([^|]*)/)?.[1]?.trim() ?? m, { name: it.sourceName }));
  if (it.alt) v.alt = it.alt;
  if (it.kicked) v.kicked = it.kicked;
  if (it.castFrom) v.castFrom = it.castFrom;
  if (it.isCopy) v.isCopy = true;
  if (it.manual) v.manual = true;
  const by = it.by?.slice(2, -2);
  if (by) v.by = { id: by, name: publicName(g, by) };
  if (it.extraFrom) v.extraFrom = it.extraFrom.startsWith('[[') ? publicName(g, it.extraFrom.slice(2, -2)) : it.extraFrom;
  return v;
}

function pendingView(g: G, viewer: PlayerId | null, pend: { player: PlayerId; decision: Decision } | null): PendingView | null {
  if (!pend) return null;
  if (viewer !== null && pend.player === viewer) return { player: pend.player, mine: true, decision: pend.decision };
  const name = g.s.players.find((p) => p.id === pend.player)?.name ?? pend.player;
  const k = pend.decision.kind;
  const prompts: Record<Decision['kind'], string> = {
    mulligan: `${name} is deciding whether to mulligan`,
    priority: `${name} has priority`,
    declareAttackers: `${name} is declaring attackers`,
    declareBlockers: `${name} is declaring blockers`,
    chooseTargets: `${name} is choosing targets`,
    chooseCards: `${name} is choosing cards`,
    arrange: `${name} is arranging cards`,
    chooseOption: `${name} is making a choice`,
    chooseNumber: `${name} is choosing a number`,
    chooseMana: `${name} is choosing mana colors`,
    payMana: `${name} is paying a cost`,
    manualResolve: `${name} is resolving an effect manually`,
    distribute: `${name} is assigning damage`,
  };
  return { player: pend.player, mine: false, kind: k, prompt: prompts[k] };
}

export function visibleLog(g: G, viewer: PlayerId | null): LogEntry[] {
  return g.s.log.filter((e) => !e.visibleTo || (viewer !== null && e.visibleTo.includes(viewer)));
}

export function buildView(g: G, viewer: PlayerId | null, pend: { player: PlayerId; decision: Decision } | null): GameView {
  const s = g.s;
  const extra = new Set<ObjectId>();
  // hidden candidates / arranged cards are shown to the chooser while the decision is pending
  if (pend && viewer !== null && pend.player === viewer) {
    const d = pend.decision;
    if (d.kind === 'chooseCards') for (const id of d.from) extra.add(id);
    if (d.kind === 'arrange') for (const id of d.cards) extra.add(id);
    if (d.kind === 'mulligan') for (const id of d.hand) extra.add(id);
  }
  // whoever controls a player sees everything that player could see (723.4)
  if (viewer !== null && s.controlled?.by === viewer && actorFor(g, s.controlled.player) === viewer) for (const id of s.lists[s.controlled.player].hand) extra.add(id);
  if (viewer !== null) for (const id of lookGrants(g, viewer)) extra.add(id);
  const objects: Record<ObjectId, CardView> = {};
  for (const id of visibleObjectIds(g, viewer, extra)) {
    const o = s.objects[id];
    if (!o) continue;
    objects[id] = cardView(g, viewer, o, canSee(g, viewer, o, extra));
  }
  const players: PlayerView[] = s.players.map((p) => {
    const commanders: CommanderState[] = [...p.commanderKeys, ...Object.keys(p.signatures ?? {})].map((key) => {
      const signature = p.signatures?.[key];
      const o = Object.values(s.objects).find((x) => (signature ? x.signatureKey : x.commanderKey) === key);
      const cid = key.slice(key.indexOf(':') + 1);
      const times = signature ? signature.casts : p.cmdrCasts[key] ?? 0;
      const def = g.db.byId.get(cid);
      return {
        key, cardId: cid, name: def?.name ?? cid, objectId: o && objects[o.id] && canSee(g, viewer, o, extra) ? o.id : undefined, zone: (o?.zone ?? 'command') as ZoneName,
        timesCastFromCommandZone: times, tax: 2 * times, ...(signature ? { signatureOf: signature.of } : {}),
        ...(o?.zone === 'command' ? (commanderLocked(g, p.id, o) ? { locked: true } : commanderCast(g, p.id, o, viewer === p.id)) : {}),
      };
    });
    const pv: PlayerView = {
      id: p.id, name: p.name, seat: p.seat, life: p.life, poison: p.poison, commanderDamageTaken: { ...p.cmdrDamage }, counters: { ...p.counters },
      handCount: s.lists[p.id].hand.length, libraryCount: s.lists[p.id].library.length, manaPool: { ...p.mana }, commanders, landsPlayedThisTurn: p.landsPlayed,
      turnStats: { spellsCast: p.spellsCast, cardsDrawn: p.cardsDrawn, lifeGained: p.lifeGained, lifeLost: p.lifeLost },
      turnsTaken: g.s.turnsTaken[p.id] ?? 0,
      status: p.status,
    };
    if (viewer === p.id) pv.deckList = deckListOf(g, p.id);
    if (p.lossReason) pv.lossReason = p.lossReason;
    if (s.monarch === p.id) pv.isMonarch = true;
    if (s.initiative === p.id) pv.hasInitiative = true;
    if (p.dungeonsCompleted?.length) pv.dungeonsCompleted = [...p.dungeonsCompleted];
    if (p.cityBlessing) pv.hasCityBlessing = true;
    if (p.ringTempted) pv.ringLevel = Math.min(4, p.ringTempted);
    if (p.speed) pv.speed = p.speed;
    return pv;
  });
  const zones: GameView['zones'] = {};
  for (const p of s.seatOrder) {
    const l = s.lists[p];
    zones[p] = {
      hand: l.hand.filter((id) => objects[id] !== undefined),
      libraryCount: l.library.length,
      ...(l.library.length && objects[l.library.at(-1)!] ? { libraryTopKnown: l.library.at(-1)! } : {}),
      graveyard: [...l.graveyard], exile: [...l.exile], command: l.command.filter((id) => !s.objects[id]?.variant),
      battlefield: s.battlefield.filter((id) => s.objects[id]?.controller === p),
    };
  }
  const combat = s.combat ? { attackers: s.combat.attackers.map((a) => ({ id: a.id, target: a.target, blockedBy: [...a.blockedBy] })) } : null;
  const log = visibleLog(g, viewer);
  const view: GameView = {
    gameId: s.gameId, format: s.format, you: viewer, status: s.status, ...(s.dayNight ? { dayNight: s.dayNight } : {}), turn: s.turn, activePlayer: s.activePlayer, step: s.step, priorityPlayer: s.priority,
    players, objects, zones, stack: s.stack.map((it) => stackItemView(g, it)), combat,
    lingering: s.status === 'playing' ? lingeringView(g, (id) => !!objects[id] && canSee(g, viewer, s.objects[id], extra)) : [],
    revealed: s.revealed.filter((r) => r.to === 'all' || (viewer !== null && (r.to.includes(viewer) || r.by === viewer))).map((r) => ({ ...r, cards: [...r.cards] })),
    pending: pendingView(g, viewer, pend), log: log.slice(-200), version: s.version,
  };
  if (s.variant) {
    const v = s.variant;
    view.variant = {
      kind: v.kind, deckCount: v.deck.length, schemes: v.schemes.filter((id) => objects[id] !== undefined),
      ...(v.plane && objects[v.plane] ? { plane: v.plane } : {}),
      ...(v.kind === 'planechase' ? { dieCost: v.rollsTurn === s.turn ? v.rolls : 0, rollsThisTurn: v.rollsTurn === s.turn ? v.rolls : 0 } : {}),
      ...(v.lastRoll ? { lastRoll: v.lastRoll } : {}),
      ...(v.archenemy ? { archenemy: v.archenemy } : {}),
      ...(v.lastScheme && g.db.byId.get(v.lastScheme) ? { lastScheme: { cardId: v.lastScheme, name: g.db.byId.get(v.lastScheme)!.name, text: g.db.byId.get(v.lastScheme)!.faces[0]?.oracle ?? '' } } : {}),
    };
  }
  if (s.result) view.result = s.result;
  return view;
}

/** The cards a player's deck started with: every non-token, non-commander card they own, by name. */
function deckListOf(g: G, pid: PlayerId): NonNullable<PlayerView['deckList']> {
  const by = new Map<string, { name: string; count: number; types: string[]; cmc: number }>();
  for (const o of Object.values(g.s.objects)) {
    if (o.owner !== pid || o.isToken || o.commanderKey || o.signatureKey || !o.cardId || o.variant) continue;
    const f = g.db.byId.get(o.cardId)?.faces[0];
    if (!f) continue;
    const e = by.get(f.name);
    if (e) e.count++;
    else by.set(f.name, { name: f.name, count: 1, types: f.types.cardTypes.map((t) => t.toLowerCase()), cmc: f.cmc });
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Cards a static lets `viewer` look at: "You may look at the top card of your library any time" (MayLookAt$ You),
 *  "Play with the top card of your library revealed" (MayLookAt$ Player), "You may look at cards exiled with ~". */
export function lookGrants(g: G, viewer: PlayerId): ObjectId[] {
  const out: ObjectId[] = [];
  let statics;
  try { statics = activeStatics(g, 'Continuous'); } catch { return out; }
  for (const sc of statics) {
    const p = sc.st.params;
    if (!p.MayLookAt || !p.Affected) continue;
    const who = p.MayLookAt;
    if (!(who === 'Player' || who === 'True' || (who === 'You' && sc.controller === viewer) || (who === 'Opponent' && sc.controller !== viewer))) continue;
    const fc = withRemembered(filterCtxFor(g, sc.controller, sc.source, sc.svars), sc.remembered);
    for (const z of (p.AffectedZone ?? 'Battlefield').toLowerCase().split(',').map((x) => x.trim())) {
      for (const pid of g.s.seatOrder) {
        const l = g.s.lists[pid];
        // libraries: only the top card can be affected in practice ("TopLibrary"); don't filter a whole library per view
        const ids = z === 'library' ? l.library.slice(-1) : z === 'hand' ? l.hand : z === 'exile' ? l.exile : z === 'battlefield' && pid === g.s.seatOrder[0] ? g.s.battlefield : [];
        for (const id of ids) {
          const o = g.s.objects[id];
          try { if (o && matchesFilter(fc, p.Affected, o)) out.push(id); } catch { /* unsupported filter: show nothing */ }
        }
      }
    }
  }
  return out;
}
