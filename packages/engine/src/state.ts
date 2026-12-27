// Game state model (PLAN §4.1). Everything here is plain JSON-able data so the whole state can be
// structuredClone()d (casting rollback, cheap snapshots) and never contains functions or Maps.
import type {
  PlayerId, ObjectId, ZoneName, Step, ManaPool, TargetRef, CommanderKey, Color, StopSettings, LogEntry, RevealWindow, ManaSymbol,
  GameResult, FormatId, CardFace, ScriptAbility,
} from '@commandery/shared';
import type { RngState } from './rng.js';
import type { Chars } from './characteristics.js';

export interface TokenArt { cardId?: string; faceIndex?: number; script?: string }

export interface GameObject {
  id: ObjectId;
  /** CardDef id; null for tokens. */
  cardId: string | null;
  /** A plane or scheme card of a casual variant (lives in a command list; see variant.ts). */
  variant?: 'plane' | 'scheme';
  /** Token data (tokens, and token copies of permanents). */
  /** `art`: what a token copy looks like (the copied card, or the copied token's script). */
  token?: { script: string; face: CardFace; art?: TokenArt };
  /** Layer-1 copy: the copiable values this object currently has (set by Clone/CopyPermanent). */
  copyFace?: CardFace;
  /** Text-changing effects on this object ("Black" -> "Blue"), oldest first; `eot` ones end at cleanup. */
  textMods?: { from: string; to: string; eot?: boolean }[];
  /** Exchange of Words: this object has that face's text box while `source` is on the battlefield. */
  textBox?: { source: ObjectId; face: CardFace };
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  /** Whose zone list it sits in (library/hand/graveyard/exile/command); for battlefield/stack = controller. */
  zoneOwner: PlayerId;
  faceIndex: number;
  faceDown: boolean;
  tapped: boolean;
  phasedOut: boolean;
  /** Timestamp when it entered its current zone (rule 613.7). */
  ts: number;
  /** Timestamp at which it came under its current controller's control (summoning sickness). */
  ctrlTs: number;
  damage: number;
  /** Damage dealt this turn by a deathtouch source (704.5h). */
  deathtouched: boolean;
  counters: Record<string, number>;
  attachedTo?: ObjectId;
  /** what it was attached to when that object left the battlefield ("when enchanted creature dies" looks back, 603.10a) */
  lastAttachedTo?: ObjectId;
  isToken: boolean;
  /** Set when the card is one of its owner's commanders. */
  commanderKey?: CommanderKey;
  /** Set when the card is one of its owner's signature spells (Oathbreaker): a key like a commander's, but the card is not a commander. */
  signatureKey?: CommanderKey;
  /** Alchemy intensity once it has been raised; it stays with the card from zone to zone ("perpetually"). */
  intensity?: number;
  chosen: { color?: Color; /** two chosen colors (Seal of the Guildpact) */ colors?: Color[]; type?: string; player?: PlayerId; card?: ObjectId; type2?: string; /** the turn `type` was picked */ typeTurn?: number; /** modes already chosen (Charm ChoiceRestriction$ ThisGame) */ modes?: string[]; /** several chosen cards (Cataclysm) */ cards?: ObjectId[]; name?: string; number?: number; mode?: string; room?: string; /** creature types noted on this permanent (Volo's Journal, Favored Enemy) */ noted?: string[]; /** ChooseDirection: left = next in turn order */ direction?: 'left' | 'right' };
  remembered: string[]; // object ids or "p:<player>"
  imprinted: string[];
  /** Info captured when cast / put on the battlefield (kicker, X, from zone) for Count$Kicked etc. */
  cast?: { from: ZoneName; x: number; kicked: number; alt?: string; manaSpent: number; colorsSpent: Color[]; kinds?: Record<string, number>; byColor?: Partial<Record<Color, number>>; /** optional costs paid as it was cast: offspring, squad (times), promised (gift player), casualty... */ paid?: Record<string, number | string | boolean>; /** the object whose may-play permission it was cast with (MayPlaySource) */ via?: ObjectId };
  /** Adventure: card is in exile "on an adventure" (may be cast as creature later). */
  onAdventure?: boolean;
  /** Foretell (702.143): the turn this card was foretold (exiled face down); it may be cast for its foretell cost on a later turn. */
  foretoldTurn?: number;
  /** Suspend (702.62): exiled with time counters by its suspend ability. */
  suspended?: boolean;
  /** Madness (702.35): exiled instead of discarded; its owner may cast it for its madness cost. */
  madness?: boolean;
  /** Per-turn flags: 'attackedThisTurn', 'dealtDamage', ... */
  flags: Record<string, number | string | boolean>;
  /** One entry per regeneration shield made this turn, in order: what happens when it is used (RegenerationAbility$). */
  regenThen?: (RegenThen | null)[];
  /** Mulligan / draw bookkeeping: turn the card was drawn (DrawnThisTurn). */
  drawnTurn?: number;
  /** Foretold, plotted, suspended, etc. */
  special?: Record<string, number | string | boolean>;
  /** Exiled-with / linked reference. */
  linked?: ObjectId[];
  /** Manifested (701.40): may be turned face up for its mana cost if it's a creature card. */
  manifested?: boolean;
  /** cloaked (701.58): a manifested 2/2 that also has ward {2} while face down */
  cloaked?: boolean;
  /** Echo already handled for this permanent (702.30). */
  echoDone?: boolean;
  /** Returned with unearth: exiled at the next end step or if it would leave the battlefield (702.84). */
  unearthed?: boolean;
  /** Mutate (702.140): the other cards merged into this permanent (each leaves the battlefield with it). */
  mergedParts?: { cardId: string | null; faceIndex: number; isToken: boolean }[];
  /** Cards put into exile "face down" by effects etc. are identified by faceDown. */
}

/** Snapshot of an object at the moment it left a zone (last-known information, rule 113.7a / 400.7). */
export interface LKI {
  obj: GameObject;
  chars: Chars;
  /** zone it left */
  from: ZoneName;
}


export interface PlayerState {
  /** epic spells this player has resolved: they can't cast spells and copy these each upkeep */
  epic?: { card: GameObject; name: string }[];
  id: PlayerId;
  name: string;
  seat: number;
  life: number;
  poison: number;
  counters: Record<string, number>;
  mana: ManaPool;
  /** mana that doesn't empty as steps and phases end this turn (PersistentMana$: Savage Ventmaw, Grand Warlord Radha) */
  /** pool units by the kind of source that made them (Treasure, Snow...), see manaKinds.ts */
  manaKinds?: Record<string, Partial<Record<string, number>>>;
  persistentMana?: { turn: number; pool: Partial<Record<string, number>> };
  /** mana that lasts until end of combat (Firebending) */
  combatMana?: { turn: number; pool: Partial<Record<string, number>> };
  landsPlayed: number;
  status: 'playing' | 'lost' | 'won' | 'conceded' | 'draw';
  lossReason?: string;
  /** Commander keys this player owns. */
  commanderKeys: CommanderKey[];
  /** Combat damage taken from each commander (CR 903.10a). */
  cmdrDamage: Record<CommanderKey, number>;
  /** Times each commander was cast from the command zone (tax = 2 each). */
  cmdrCasts: Record<CommanderKey, number>;
  /** Oathbreaker: the signature spells, by key: whose they are, and how often each was cast from the command zone. */
  signatures?: Record<CommanderKey, { of: CommanderKey; casts: number }>;
  stops: StopSettings;
  yieldUntil?: { kind: 'stackResolves' | 'groupResolves' | 'endOfTurn' | 'myTurn'; /** stack items the player agreed to let resolve; anything else on top ends the yield */ items?: string[]; turn: number };
  mulligans: number;
  mulliganDone: boolean;
  triedDrawEmpty: boolean;
  maxHandSize: number;
  /** Mana in the pool with a "when that mana is spent" rider (Path of Ancestry, Pyromancer's Goggles): cast.ts fireSpentHooks */
  spentHooks?: { source: ObjectId; controller: PlayerId; svar: string; svars: Record<string, string>; syms: ManaSymbol[]; addsCounters?: string; noCounter?: string; /** AddsKeywords$: "if spent on a creature spell, it gains haste until end of turn" */ addsKeywords?: { kw: string; valid: string; eot: boolean } }[];
  // per-turn counters
  spellsCast: number;
  /** spells cast over the whole game (Count$YouCastThisGame) */
  spellsCastGame?: number;
  cardsDrawn: number;
  lifeGained: number;
  lifeLost: number;
  landsPlayableExtra: number;
  eliminatedTurn?: number;
  /** Names of dungeons completed (309.7). */
  dungeonsCompleted?: string[];
  /** 702.131: the city's blessing (permanent once gained). */
  cityBlessing?: boolean;
  /** Storied: an enduring story, for the rest of the game */
  enduringStory?: boolean;
  /** Bookkeeping NoteCards$: cards noted for a purpose ("each player who discarded a card this way") */
  notes?: Record<string, ObjectId[]>;
  /** The Ring (701.54): how many times the Ring has tempted this player, and their current Ring-bearer. */
  ringTempted?: number;
  /** extra turns this player has begun this game (H.M.S. Bounty) */
  extraTurnsTaken?: number;
  ringBearer?: ObjectId;
  /** Speed (702.179): 1-4 once a "Start your engines!" permanent has given it; max speed is 4. */
  speed?: number;
  /** SkipPhase: steps/phases this player skips (once = only the next one; turn = only during that turn; nextTurn = all of them in their next turn). */
  skipSteps?: { what: string; once: boolean; turn?: number; nextTurn?: boolean; since: number }[];
}

export interface ContEffect {
  /** the Forge effect's Name$ (an emblem's name): "Stackable$ False" effects aren't created twice */
  name?: string;
  /** ForgetCounter$: the effect applies to each object only while it has a counter of this kind (Aquitect's Will) */
  whileCounter?: string;
  id: number;
  ts: number;
  /** the name of the card that made it, kept for when that card is gone */
  from?: string;
  controller: PlayerId;
  source?: ObjectId;
  duration: 'eot' | 'forever' | 'yourNextTurn' | 'whileSource' | 'whileControl' | 'endOfCombat' | 'untilLeaves'
    /** through untilPlayer's next untap step or upkeep; until the next end step; until the end of the next turn */
    | 'yourNextUntap' | 'yourNextUpkeep' | 'nextEndStep' | 'nextTurnEnd';
  /** GainControl LoseControl$ lists: the effect also ends when the source's controller changes / when the (tapped) source untaps. Used with duration 'whileSource'. */
  ends?: { loseControl?: boolean; untap?: boolean; leaves?: boolean; faceDown?: boolean; unattach?: boolean;
    /** ... or once this is true: `value` read for the affected object, compared with a number or a value read for the source */
    check?: { value: string; compare: string; svars: Record<string, string> } };
  /** "You gain protection from everything" (The One Ring, Teferi's Protection): this player, for the effect's duration */
  protectsPlayer?: PlayerId;
  /** shroud / hexproof a player has for the effect's duration (Gilded Light, Blossoming Calm, Veil of Summer: "Hexproof:Blue") */
  playerKeywords?: { player: PlayerId; keywords: string[] };
  /** the colors that protection is from; unset = everything */
  protectsFrom?: string[];
  /** Not in force before this player's next turn, and over when that turn ends (Azor). */
  onlyTurnOf?: PlayerId;
  /** for 'yourNextTurn': expires when this player's next turn begins. */
  untilPlayer?: PlayerId;
  /** turn number in which created (for eot / yourNextTurn) */
  turn: number;
  /** Fixed affected objects (Pump etc.) */
  objs?: ObjectId[];
  /** Or a filter evaluated live. */
  filter?: string;
  mods: Mods;
  /** Player-level effects (e.g. "can't gain life", extra land drop) */
  playerFx?: { player: PlayerId; key: string; value: number | string | boolean }[];
  /** A non-Continuous static line created by a resolved `Effect` ("those creatures can't be blocked this turn", "target creature can't
   * block", goad-like "attacks each combat"): queried by statics.ts like a static of a permanent, with these remembered objects. */
  st?: { line: ScriptAbility; svars: Record<string, string>; remembered: string[]; sourceName: string };
  /** A replacement effect created by a resolved spell/ability (Fog, "exile it instead", Effect | ReplacementEffects$). */
  repl?: { line: ScriptAbility; svars: Record<string, string>; remembered: string[]; sourceName: string; imprinted?: string[]; /** damage a redirection shield can still move */ left?: number };
  /** Abilities the effect hands to a player (Effect | Abilities$): see effectAbilities.ts. */
  abilities?: { list: import('@commandery/shared').ScriptAbility[]; svars: Record<string, string>; remembered: string[]; sourceName: string; delayed?: number[]; forgetMoved?: 'exile' };
  /** Damage prevention shield (PreventDamage): prevents the next `remaining` damage to `target`. */
  shield?: { target: import('@commandery/shared').TargetRef; remaining: number; combatOnly?: boolean; sourceName: string; /** "...for each 1 damage prevented this way" (PreventionSubAbility$) */ then?: { sub: string; svars: Record<string, string>; on: import('@commandery/shared').TargetRef } };
}

export interface Mods {
  /** activated abilities borrowed from another card (Quicksilver Elemental), with the SVars they read */
  gainedAbilities?: { abilities: ScriptAbility[]; svars: Record<string, string> };
  addPower?: number;
  addToughness?: number;
  setPower?: number;
  setToughness?: number;
  addKeywords?: string[];
  removeKeywords?: string[];
  /** CantHaveKeyword$: removed after every other ability-layer effect, so later grants don't stick (Arcane Lighthouse) */
  cantHaveKeywords?: string[];
  removeAllAbilities?: boolean;
  /** Loses every ability that is not a mana ability (Blood Sun). */
  removeNonMana?: boolean;
  /** "becomes a ... named Vitu-Ghazi" (Animate Name$) */
  setName?: string;
  /** Raw lines of activated abilities it loses (Licids: "loses this ability") */
  removeAbilityRaw?: string[];
  /** Marks a Licid-style Animate: its revert ability ends every effect with this flag from the same source */
  licid?: boolean;
  addTypes?: string[];
  removeTypes?: string[];
  removeSupertypes?: string[];
  addSubtypes?: string[];
  removeSubtypes?: string[];
  removeCreatureTypes?: boolean;
  /** "is every creature type" (Amoeboid Changeling, Mirror Entity) */
  allCreatureTypes?: boolean;
  setColors?: Color[];
  addColors?: Color[];
  switchPT?: boolean;
  /** Extra script lines gained (Forge raw lines): triggers "T:...", abilities "A:...", statics "S:...". */
  addScripts?: { kind: 'SP' | 'AB' | 'T' | 'S' | 'R'; ab: ScriptAbility; svars: Record<string, string> }[];
  /** Layer 2 handled via obj.controller; this flags the mod for revert tracking */
  control?: PlayerId;
  /** Controller each object had before a GainControl effect (restored when the effect ends). */
  prevControl?: Record<ObjectId, PlayerId>;
  /** Copy effect (layer 1) */
  copyFace?: CardFace;
  cantAttack?: boolean;
  cantBlock?: boolean;
  mustAttack?: boolean;
  /** Goad (701.15): attacks each combat if able, and attacks a player other than the goading player if able */
  goadedBy?: PlayerId;
  /** Characteristic-defining set by evaluated value at apply time (e.g. "+X/+X where X=..."): keep as exprs. */
  landTypeSet?: boolean;
  addPowerExpr?: string;
  addToughnessExpr?: string;
}

export interface DelayedTrigger {
  id: number;
  controller: PlayerId;
  source?: ObjectId;
  sourceName: string;
  mode: string;
  params: Record<string, string>;
  execute: ScriptAbility;
  svars: Record<string, string>;
  remembered: string[];
  /** Expires at the end of the turn of creation if not fired (e.g. "this turn" triggers) */
  oneShot: boolean;
  turn: number;
  expireEndOfTurn?: boolean;
  lki?: LKI;
}

export interface PendingTrigger {
  id: number;
  /** Source object id (may be gone; then lki holds it). */
  source: ObjectId;
  lki?: LKI;
  controller: PlayerId;
  ability: ScriptAbility; // the Execute$ target ability (resolved from SVar) or the full trigger for mana etc.
  trigger: ScriptAbility;
  svars: Record<string, string>;
  event: GameEvent;
  /** The rest of the SVar chain is looked up from svars. */
  isDelayed?: boolean;
  remembered?: string[];
  /** from a keyword (cascade, annihilator ...) description */
  desc?: string;
  /** an additional trigger: the card that made it ("[[o7]]", or a bare name when that card is gone) */
  extraFrom?: string;
}

/** Normalised game event passed to trigger matchers and replacement handlers. */
export interface GameEvent {
  type: string; // 'ChangesZone' | 'SpellCast' | 'DamageDone' | 'Phase' | 'Attacks' | 'Drawn' | ...
  /** The primary object (new object after a zone change). */
  card?: ObjectId;
  /** Previous id of the object (before zone change). */
  oldId?: ObjectId;
  cardLki?: LKI;
  from?: ZoneName;
  to?: ZoneName;
  player?: PlayerId; // acting / affected player
  source?: ObjectId;
  sourceLki?: LKI;
  target?: TargetRef;
  amount?: number;
  isCombat?: boolean;
  phase?: string;
  attackers?: ObjectId[];
  defender?: TargetRef;
  blockers?: ObjectId[];
  extra?: Record<string, unknown>;
}

export interface CombatAttacker {
  id: ObjectId;
  target: TargetRef;
  /** the defending player (for planeswalker/battle targets: the controller/protector) */
  defender: PlayerId;
  blockedBy: ObjectId[];
  blocked: boolean;
  /** it had to attack this combat (goaded, "attacks if able") */
  forced?: boolean;
  /** the attacking band it is in (702.22), if any */
  band?: number;
  /** distribution chosen for damage: blockerId|'player' -> amount (per damage step) */
  firstStrikeDone?: boolean;
  dealtFirstStrike?: boolean;
}

export interface CombatState {
  attackers: CombatAttacker[];
  /** attackers declared yet? */
  attackersDeclared: boolean;
  blockersDeclared: boolean;
  /** blocker -> attackers it blocks */
  blocks: Record<ObjectId, ObjectId[]>;
  /** Objects that have dealt first-strike damage already this combat */
  dealtFirstStrike: ObjectId[];
}

export interface StackItem {
  id: ObjectId;
  kind: 'spell' | 'activated' | 'triggered';
  /** For spells: same as id (the card object lives in zone 'stack'). For abilities: the source permanent. */
  sourceId: ObjectId;
  sourceLki?: LKI;
  sourceName: string;
  controller: PlayerId;
  ability: ScriptAbility;
  /** SVars valid for this ability (copied from the face at creation). */
  svars: Record<string, string>;
  /** Targets chosen, keyed by ability key ('' for the root, otherwise the SVar name of the sub-ability). */
  targets: Record<string, TargetRef[]>;
  x: number;
  modes: string[]; // chosen SVar names for Charm
  alt?: string;
  kicked: number;
  castFrom?: ZoneName;
  /** cast by the active player in a main phase (Count$IfCastInOwnMainPhase: Return to Dust) */
  castInOwnMain?: boolean;
  isCopy: boolean;
  /** "If that spell would be put into your graveyard, exile it instead" (cast via a Play effect with ReplaceGraveyard$ Exile) */
  exileAfter?: boolean;
  text: string;
  /** Event data for triggered abilities */
  event?: GameEvent;
  /** The trigger itself (for TriggeredCard etc.) */
  trigger?: ScriptAbility;
  remembered?: string[];
  /** Unsupported -> manualResolve on resolution */
  manual?: boolean;
  /** Mana ability style (never on the stack, kept for completeness) */
  manaSpent?: { kinds?: Record<string, number>; total: number; colors: Color[]; byColor?: Partial<Record<Color, number>> };
  /** Triggers: the card that set it off, and for an additional trigger the card that made it (both as log refs). */
  by?: string;
  extraFrom?: string;
  /** Spell-specific: face index being cast. */
  faceIndex?: number;
  /** Alternate state for replacement ("additional cost paid") */
  paid?: Record<string, number | string | boolean>;
  /** Choices recorded during cast, e.g. chosen color for Ward etc. */
  chosen?: Record<string, string>;
  /** Number of times this ability has been activated this turn is tracked on the source. */
  abilityIndex?: number;
  /** Cost-payment bookkeeping (sacrificed/discarded objects) for Count$ values. */
  scratch?: Record<string, unknown>;
}

export interface TurnInfo {
  /** "blocks this turn if able" requirements: blocker id -> attacker id it must block ('' = any attacker) */
  mustBlock?: Record<ObjectId, ObjectId | ''>;
  /** "You gain protection from <player> until end of turn" (Guardian Archon): protected player -> players whose spells, abilities and damage are stopped */
  playerProt?: Record<PlayerId, PlayerId[]>;
  /** "Until end of turn, you may look at face-down creatures you don't control" (Lumbering Laundry) */
  lookFaceDown?: PlayerId[];
  /** Counters reset every turn used by Count$ values / conditions. */
  cast: Record<PlayerId, { id: ObjectId; cardId: string | null; types: string[]; cmc: number; colors: Color[] }[]>;
  diedCreatures: { id: ObjectId; owner: PlayerId; controller: PlayerId; cardId: string | null }[];
  entered: { id: ObjectId; oldId?: ObjectId; owner: PlayerId; controller: PlayerId; types: string[]; from: ZoneName; to: ZoneName; cardId: string | null; cause?: string }[];
  attacked: ObjectId[];
  landsPlayed: number;
  /** activations per (sourceCardId:ability index) per source object */
  activations: Record<string, number>;
  damageDealtToPlayers: Record<PlayerId, number>;
  /** who was the monarch as this turn began (Knights of the Black Rose) */
  monarchAtStart?: PlayerId;
  combatDamageDealtBy: ObjectId[];
  /** Damage-dealt tracking for filters (wasDealtDamageThisTurn, DamagedBy): target object -> source object ids (WS-C1). */
  damageTo?: Record<ObjectId, ObjectId[]>;
  /** every damage dealt to an object this turn, with its source (Blazing Effigy, Grothama, Tangled Colony) */
  damageRecv?: { to: ObjectId; src: ObjectId; amt: number }[];
  /** Per-turn event tallies used by Count$ values / filters (WS-C1): sacrificed permanents, exploring, etc. */
  tally?: Record<string, number>;
  /** activated abilities this turn: source object, its controller, and loyalty / equip flags (Count$ThisTurnActivated) */
  activatedLog?: { id: ObjectId; controller: PlayerId; loyalty: boolean; equip: boolean; exhaust?: boolean }[];
  /** Permanents sacrificed this turn (LKI ids) and who sacrificed them. */
  sacrificedIds?: { by: PlayerId; id: ObjectId }[];
}

/** What "last turn" counts read, kept as each turn ends. */
export interface LastTurn {
  lifeLost: Record<PlayerId, number>;
  drew: Record<PlayerId, number>;
  nonCombatDamaged: PlayerId[];
  entered: TurnInfo['entered'];
}

export interface GameState {
  /** the turn before this one (First Response, Ephara, Command the Stage) */
  lastTurn?: LastTurn;
  /** players dealt combat damage since the end of their own last turn (Invasion of Fiora) */
  cdmgSince?: Record<PlayerId, boolean>;
  gameId: string;
  format: FormatId;
  rated: boolean;
  status: 'mulligan' | 'playing' | 'finished';
  turn: number;
  /** Seat of the player whose turn it is. */
  activePlayer: PlayerId;
  step: Step;
  /** Player holding priority; null when none. */
  priority: PlayerId | null;
  startingPlayer: PlayerId;
  /** Turn-order seat list at game start (immutable). */
  seatOrder: PlayerId[];
  players: PlayerState[];
  objects: Record<ObjectId, GameObject>;
  lists: Record<PlayerId, { library: ObjectId[]; hand: ObjectId[]; graveyard: ObjectId[]; exile: ObjectId[]; command: ObjectId[] }>;
  battlefield: ObjectId[];
  stack: StackItem[];
  combat: CombatState | null;
  effects: ContEffect[];
  delayed: DelayedTrigger[];
  /** "The next <kind> spell you cast this turn has <keyword>": consumed when that spell is cast */
  nextSpellGrants?: { id: number; controller: PlayerId; filter: string; keywords: string[]; turn: number; source?: ObjectId; /** every matching spell gets them, not just the next one (Yidris) */ every?: boolean; /** an emblem: does not run out with the turn */ forever?: boolean; /** that spell may be cast without paying its mana cost, from these zones */ free?: string[] }[];
  /** "Until end of turn, you may play that card" (impulse draw): temporary permission to play specific cards from where they are. */
  playGrants?: PlayGrant[];
  pending: PendingTrigger[];
  lki: Record<ObjectId, LKI>;
  lkiOrder: ObjectId[];
  rng: RngState;
  nextObj: number;
  nextTs: number;
  nextDecision: number;
  nextSeq: number;
  nextMisc: number;
  log: LogEntry[];
  monarch?: PlayerId;
  initiative?: PlayerId;
  /** 726: day / night (undefined = neither yet). */
  dayNight?: 'day' | 'night';
  /** Planechase / Archenemy (variant.ts). */
  variant?: import('./variant.js').VariantState;
  /** The previous turn's active player (for the day/night check at the start of a turn). */
  prevActive?: PlayerId;
  /** Spells cast during the previous turn (werewolves: "if no spells were cast last turn"): total, and the most by one player. */
  lastTurnSpells?: { total: number; max: number };
  revealed: RevealWindow[];
  nextReveal: number;
  /** Commander objects that moved to graveyard/exile since the last SBA check (903.9a). */
  cmdrZoneCheck: ObjectId[];
  turnInfo: TurnInfo;
  /** timestamp at which each player's most recent turn began (summoning sickness check). */
  turnStartTs: Record<PlayerId, number>;
  /** when each player's latest turn ended (the moment the next one began) */
  turnEndTs?: Record<PlayerId, number>;
  lastActive?: PlayerId;
  /** Extra turns queue (LIFO) */
  extraTurns: PlayerId[];
  /** positions in extraTurns whose untap step is skipped, and the turn number that is happening to */
  extraTurnNoUntap?: number[];
  /** the turn number of the latest extra turn ("during extra turns") */
  extraTurnNow?: number;
  noUntapTurn?: number;
  /** delayed triggers that wait for one queued extra turn ("at the beginning of that turn's end step, you lose the game") */
  extraTurnHooks?: { at: number; dt: DelayedTrigger }[];
  /** "You control target player during that player's next turn" (723): waiting for that turn, latest one wins */
  /** who casts every vote this turn (Illusion of Choice) */
  voteControl?: { by: PlayerId; turn: number };
  controlNext?: { player: PlayerId; by: PlayerId; combat?: boolean }[];
  /** the same, for the turn now being taken: `by` makes all of `player`'s decisions */
  controlled?: { player: PlayerId; by: PlayerId; combat?: boolean };
  skipTurn: Record<PlayerId, number>;
  /** current spell/ability resolution context pointer for 'Remembered' etc. not stored */
  result?: GameResult;
  /** counters for the unique game-wide "activation" ids */
  turnsTaken: Record<PlayerId, number>;
  /** players each player attacked during their most recent turn */
  lastTurnAttacked?: Record<PlayerId, PlayerId[]>;
  firstTurnDone: boolean;
  /** Set when the active player left the game mid-turn */
  turnAborted: boolean;
  /** EndTurn (Time Stop, Sundial) / EndCombatPhase (Mandate of Peace): skip ahead to cleanup / past combat */
  endTurnNow?: boolean;
  endCombatNow?: boolean;
  /** turn order runs backwards (Aeon Engine) */
  reversed?: boolean;
  /** the last direction chosen by any ChooseDirection (Aminatou's "last chosen direction") */
  lastDirection?: 'left' | 'right';
  /** "You choose which creatures block this combat and how" (Odric, Master Tactician): until end of turn */
  blockDeciders?: { by: PlayerId; affected: string; turn: number }[];
  /** Master Warcraft: who declares attacks this turn */
  attackDeciders?: { by: PlayerId; turn: number }[];
  /** Bumped on every mutation; keys the characteristics cache. */
  ver: number;
  /** Public version counter for `Game.version()` */
  version: number;
  /** Extra phases / combat requests */
  extraCombats: number;
  /** Additional phases created this turn (AddPhase). */
  extraPhases?: { after: string; followedByMain: boolean; steps?: Step[]; delayed?: DelayedTrigger }[];
  /** Ability-use counters for ActivationLimit */
  abilityUses: Record<string, number>;
  /** Players who already got the "free" mulligan etc. kept in PlayerState */
  /** Tracks per-turn "Spells cast count" for storm. */
  stormCount: number;
  /** Mulligan phase pointer */
  mulliganPhase?: boolean;
  /** Elimination order: groups of players eliminated in the same SBA pass, earliest first. */
  elimGroups: PlayerId[][];
}

export const STEP_ORDER: Step[] = [
  'untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage',
  'combatDamage', 'endCombat', 'main2', 'end', 'cleanup',
];

export function newTurnInfo(monarch?: PlayerId): TurnInfo {
  return { cast: {}, diedCreatures: [], entered: [], attacked: [], landsPlayed: 0, activations: {}, damageDealtToPlayers: {}, combatDamageDealtBy: [], ...(monarch ? { monarchAtStart: monarch } : {}) };
}

export interface PlayGrant {
  /** "it has affinity for artifacts" (Chiss-Goria): what the spell has when cast through this permission */
  affinity?: string;
  /** "that spell has undaunted" (Durnan) */
  undaunted?: boolean;
  id: number;
  /** Condition$ PlayerTurn: only during that player's own turn (Hama) */
  ownTurn?: boolean;
  /** MayPlayAltManaCost$ (Xander's Pact: pay life instead) */
  altCost?: string;
  anyMana?: 'color' | 'type';
  /** CheckSVar$ on the static: the permission only holds while it's true (Gandalf: "if you control a Wizard") */
  check?: { svar: string; cmp?: string; svars: Record<string, string> };
  player: PlayerId;
  /** the cards (ids at grant time: a card that changes zones becomes a new object, so the permission ends with the move) */
  objs: ObjectId[];
  free: boolean;
  /** how many of `objs` may be played in total (MayPlayLimit$), undefined = all */
  limit?: number;
  until: 'eot' | 'yourNextTurn' | 'endOfYourNextTurn' | 'forever' | 'whileSource';
  turn: number;
  /** turnsTaken[timer ?? player] when granted */
  taken: number;
  /** whose turns time the permission, when that isn't the player who holds it */
  timer?: PlayerId;
  source?: ObjectId;
  sourceName: string;
}

export interface RegenThen { ability: ScriptAbility; svars: Record<string, string>; controller: PlayerId; source?: ObjectId; remembered: string[] }
