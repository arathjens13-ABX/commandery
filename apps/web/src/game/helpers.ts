// Pure helpers shared by decision panels (selection validation, mana summaries, titles).
import type { CardView, Decision, GameView, LegalAction, ManaPool, ManaSymbol, ObjectId, TargetRef, TargetSpec } from '@commandery/shared';

export type DecisionOf<K extends Decision['kind']> = Extract<Decision, { kind: K }>;

export const sameRef = (a: TargetRef, b: TargetRef) => a.kind === b.kind && a.id === b.id;
export const hasRef = (list: TargetRef[], r: TargetRef) => list.some((x) => sameRef(x, r));

export function toggleRef(list: TargetRef[], r: TargetRef, max: number): TargetRef[] {
  if (hasRef(list, r)) return list.filter((x) => !sameRef(x, r));
  if (max === 1) return [r];
  if (list.length >= max) return list;
  return [...list, r];
}

export function specsSatisfied(specs: TargetSpec[], sel: Record<string, TargetRef[]>): boolean {
  return specs.every((s) => {
    const n = sel[s.id]?.length ?? 0;
    return n >= s.min && n <= s.max;
  });
}

/** First spec that still wants targets (for the "current spec" highlight). */
export function activeSpec(specs: TargetSpec[], sel: Record<string, TargetRef[]>): TargetSpec | undefined {
  return specs.find((s) => (sel[s.id]?.length ?? 0) < s.max && (sel[s.id]?.length ?? 0) < s.min) ?? specs.find((s) => (sel[s.id]?.length ?? 0) < s.max);
}

export function cardsSelectionOk(min: number, max: number, n: number): boolean {
  return n >= min && n <= max;
}

// ---- blockers -------------------------------------------------------------
export type BlockerDecision = DecisionOf<'declareBlockers'>;

/** blocks: blocker -> attackers it blocks. Returns a message per problem. */
export function validateBlocks(d: BlockerDecision, blocks: Record<ObjectId, ObjectId[]>): string[] {
  const errs: string[] = [];
  const perAttacker: Record<ObjectId, number> = {};
  for (const [b, atks] of Object.entries(blocks)) {
    const info = d.blockers.find((x) => x.id === b);
    if (!info) continue;
    if (atks.length > info.maxBlocks) errs.push(`A blocker can block at most ${info.maxBlocks} attacker(s)`);
    for (const a of atks) perAttacker[a] = (perAttacker[a] ?? 0) + 1;
  }
  for (const [a, min] of Object.entries(d.minBlockers ?? {})) {
    const n = perAttacker[a] ?? 0;
    if (n > 0 && n < min) errs.push(`An attacker needs at least ${min} blockers (has ${n})`);
  }
  return errs;
}

export function blocksToResponse(blocks: Record<ObjectId, ObjectId[]>): { blocker: ObjectId; attacker: ObjectId }[] {
  const out: { blocker: ObjectId; attacker: ObjectId }[] = [];
  for (const [blocker, atks] of Object.entries(blocks)) for (const attacker of atks) out.push({ blocker, attacker });
  return out;
}

export function toggleBlock(d: BlockerDecision, blocks: Record<ObjectId, ObjectId[]>, blocker: ObjectId, attacker: ObjectId): Record<ObjectId, ObjectId[]> {
  const info = d.blockers.find((b) => b.id === blocker);
  if (!info || !info.canBlock.includes(attacker)) return blocks;
  const cur = blocks[blocker] ?? [];
  let next: ObjectId[];
  if (cur.includes(attacker)) next = cur.filter((a) => a !== attacker);
  else if (cur.length >= info.maxBlocks) next = info.maxBlocks === 1 ? [attacker] : cur;
  else next = [...cur, attacker];
  const out = { ...blocks };
  if (next.length) out[blocker] = next;
  else delete out[blocker];
  return out;
}

// ---- mana -------------------------------------------------------------------
export const MANA_ORDER: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G', 'C'];

export interface TapChoice {
  id: ObjectId;
  ability: number;
  option: number;
  /** colour split for a source with `pick` ("two mana in any combination of colors"); `option` is then ignored */
  mana?: ManaSymbol[];
}

export function tapKey(t: { id: ObjectId; ability: number }): string {
  return `${t.id}#${t.ability}`;
}

/** Mana produced by the chosen taps (sum of selected option outputs). */
export function producedMana(d: DecisionOf<'payMana'>, taps: TapChoice[]): ManaPool {
  const out: ManaPool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  for (const t of taps) {
    const src = d.sources.find((s) => s.id === t.id && s.ability === t.ability);
    const opt = t.mana && src?.pick ? t.mana : src?.options[t.option];
    if (opt) for (const m of opt) out[m]++;
  }
  return out;
}

export function manaTotal(p: Partial<ManaPool>): number {
  return Object.values(p).reduce((n, v) => n + (v ?? 0), 0);
}

export function poolHasMana(p: ManaPool): boolean {
  return manaTotal(p) > 0;
}

// ---- titles -----------------------------------------------------------------
export const PURPOSE_TITLES: Record<string, string> = {
  mode: 'Choose a mode',
  x: 'Choose X',
  kicker: 'Kicker',
  altCost: 'Choose a cost',
  additionalCost: 'Additional cost',
  optional: 'Do you want to?',
  optionalTrigger: 'Optional trigger',
  replacement: 'Choose replacement',
  commanderZone: 'Commander zone',
  color: 'Choose a color',
  type: 'Choose a type',
  name: 'Choose a name',
  player: 'Choose a player',
  manualRequest: 'Consent requested',
  turnDraw: 'Draw step',
  other: 'Choose',
};

export function purposeTitle(purpose: string | undefined): string {
  return (purpose && PURPOSE_TITLES[purpose]) || 'Choose';
}

// ---- view helpers ------------------------------------------------------------
export function objName(v: GameView, id: ObjectId): string {
  return v.objects[id]?.name ?? 'a card';
}

export function playerName(v: GameView, id: string): string {
  return v.players.find((p) => p.id === id)?.name ?? id;
}

export function isCreature(o: CardView | undefined): boolean {
  return !!o?.types?.includes('creature');
}

export function isLand(o: CardView | undefined): boolean {
  return !!o?.types?.includes('land');
}

/** battlefield rows: lands / creatures / other, attachments excluded when their host is on the battlefield. */
export function groupBattlefield(v: GameView, pid: string): { lands: ObjectId[]; creatures: ObjectId[]; other: ObjectId[] } {
  const ids = v.zones[pid]?.battlefield ?? [];
  const out = { lands: [] as ObjectId[], creatures: [] as ObjectId[], other: [] as ObjectId[] };
  for (const id of ids) {
    const o = v.objects[id];
    if (!o) continue;
    if (o.attachedTo && v.objects[o.attachedTo]?.zone === 'battlefield') continue;
    if (isCreature(o)) out.creatures.push(id);
    else if (isLand(o)) out.lands.push(id);
    else out.other.push(id);
  }
  return out;
}

export type BoardZone = 'creatures' | 'artifacts' | 'enchantments' | 'planeswalkers' | 'lands';
export const BOARD_ZONES: BoardZone[] = ['creatures', 'artifacts', 'enchantments', 'planeswalkers', 'lands'];

/** Which labeled zone of a play area a permanent sits in: creature > land > planeswalker/battle/other > artifact > enchantment. */
export function zoneOfPermanent(o: Pick<CardView, 'types'>): BoardZone {
  const t = o.types ?? [];
  if (t.includes('creature')) return 'creatures';
  if (t.includes('land')) return 'lands';
  if (t.includes('planeswalker') || t.includes('battle')) return 'planeswalkers';
  if (t.includes('artifact')) return 'artifacts';
  if (t.includes('enchantment')) return 'enchantments';
  return 'planeswalkers';
}

/** A player's permanents sorted into labeled zones; attachments stay with their host. */
export function zonedBattlefield(v: GameView, pid: string): Record<BoardZone, ObjectId[]> {
  const out: Record<BoardZone, ObjectId[]> = { creatures: [], artifacts: [], enchantments: [], planeswalkers: [], lands: [] };
  for (const id of v.zones[pid]?.battlefield ?? []) {
    const o = v.objects[id];
    if (!o) continue;
    if (o.attachedTo && v.objects[o.attachedTo]?.zone === 'battlefield') continue;
    out[zoneOfPermanent(o)].push(id);
  }
  return out;
}

export const STEP_LABELS: Record<string, string> = {
  untap: 'Untap',
  upkeep: 'Upkeep',
  draw: 'Draw',
  main1: 'Main 1',
  beginCombat: 'Begin combat',
  declareAttackers: 'Attackers',
  declareBlockers: 'Blockers',
  firstStrikeDamage: 'First strike',
  combatDamage: 'Damage',
  endCombat: 'End combat',
  main2: 'Main 2',
  end: 'End',
  cleanup: 'Cleanup',
};

export const STEP_ORDER = ['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup'] as const;

// ---- one-click actions ------------------------------------------------------
/**
 * The single obvious action for a clicked card, or null when the player has to choose.
 * Only when the card has exactly one action, it is not a mana ability and it is affordable.
 */
export function soleAction(actions: LegalAction[], card: ObjectId): LegalAction | null {
  const mine = actions.filter((a) => 'card' in a && a.card === card);
  if (mine.length !== 1) return null;
  const a = mine[0]!;
  if (a.type === 'activate' && a.isManaAbility) return null;
  if ('affordable' in a && a.affordable === false) return null;
  return a;
}

/** Next defender in `canAttack` after `cur`, or null after the last one (then the attacker leaves combat). */
export function nextDefender(canAttack: TargetRef[], cur: TargetRef): TargetRef | null {
  const i = canAttack.findIndex((r) => sameRef(r, cur));
  if (i < 0 || canAttack.length < 2) return null;
  return canAttack[i + 1] ?? null;
}

/** Everything attackable by `defender` (falls back to the first legal target) for the "Attack all -> X" buttons. */
export function attackAllTo(attackers: { id: ObjectId; canAttack: TargetRef[] }[], defender: string): Record<ObjectId, TargetRef> {
  const out: Record<ObjectId, TargetRef> = {};
  for (const a of attackers) {
    const t = a.canAttack.find((r) => r.kind === 'player' && r.id === defender);
    if (t) out[a.id] = t;
  }
  return out;
}

/** Pass-style free actions (the quick-pass buttons / F-keys). */
export function passActions(actions: LegalAction[]): { plain?: LegalAction; stack?: LegalAction; group?: LegalAction; end?: LegalAction; turn?: LegalAction } {
  const out: { plain?: LegalAction; stack?: LegalAction; group?: LegalAction; end?: LegalAction; turn?: LegalAction } = {};
  for (const a of actions) {
    if (a.type !== 'pass') continue;
    if (!a.until) out.plain = out.plain ?? a;
    else if (a.until === 'stackResolves') out.stack = a;
    else if (a.until === 'groupResolves') out.group = a;
    else if (a.until === 'endOfTurn') out.end = a;
    else if (a.until === 'myTurn') out.turn = a;
  }
  return out;
}

/**
 * Names of the cards a pass would give up the chance to play now: lands and spells you can pay for, not abilities.
 * Empty while your own spell or ability is next to resolve, because you get priority again right after it.
 */
export function cardsStillPlayable(view: GameView, actions: LegalAction[]): string[] {
  const top = view.stack[view.stack.length - 1];
  if (top && top.controller === view.you) return [];
  const names = new Set<string>();
  // (the spell of a prepared creature is offered on the creature)
  for (const a of actions) if (a.type === 'playLand' || (a.type === 'cast' && a.affordable !== false)) names.add((a.type === 'cast' && a.alt === 'prepared' && view.objects[a.card]?.prepared?.name) || objName(view, a.card));
  return [...names];
}
