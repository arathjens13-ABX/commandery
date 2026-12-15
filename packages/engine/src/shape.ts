// Structural validation of everything a client can send into the engine (respond / manual / setStops).
// Rules-level validation lives in validate.ts / manual.ts and assumes these shapes; without this guard a malformed
// payload (missing array, string where a number is expected, ...) throws inside the engine, and the server treats an
// engine exception as "abort the game, unrated" - i.e. any player could dodge a rated loss or grief a pod.
import type { DecisionResponse, ManualOp, StopSettings } from '@commandery/shared';

const MAX_ARR = 400;
const MAX_STR = 200;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STR;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isArr = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_ARR;
const strArr = (v: unknown): boolean => isArr(v) && v.every(isStr);
const isRef = (v: unknown): boolean => isObj(v) && (v.kind === 'player' || v.kind === 'object') && isStr(v.id);

const STEPS = new Set(['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup']);
const ZONES = new Set(['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command', 'stack']);
const MANA = ['W', 'U', 'B', 'R', 'G', 'C'];
const BAD = 'malformed response';
const manaArr = (v: unknown): boolean => isArr(v) && v.every((x) => typeof x === 'string' && MANA.includes(x));

/** Returns an error string, or null when `r` is structurally a DecisionResponse. */
export function checkResponseShape(r: unknown): string | null {
  if (!isObj(r) || typeof r.kind !== 'string') return BAD;
  switch (r.kind) {
    case 'cancel': case 'done': return null;
    case 'mulligan': return typeof r.keep === 'boolean' ? null : BAD;
    case 'action': return isStr(r.actionId) ? null : BAD;
    case 'attackers': return isArr(r.attacks) && r.attacks.every((a) => isObj(a) && isStr(a.attacker) && isRef(a.target)) ? null : BAD;
    case 'blockers': return isArr(r.blocks) && r.blocks.every((b) => isObj(b) && isStr(b.blocker) && isStr(b.attacker)) ? null : BAD;
    case 'targets': return isObj(r.targets) && Object.values(r.targets).every((t) => isArr(t) && t.every(isRef)) ? null : BAD;
    case 'cards': return strArr(r.cards) ? null : BAD;
    case 'arrange': return isObj(r.piles) && Object.values(r.piles).every(strArr) ? null : BAD;
    case 'options': return strArr(r.ids) ? null : BAD;
    case 'number': return isInt(r.value) ? null : BAD;
    case 'payMana': {
      if (r.auto === true) return null;
      if (r.auto !== false) return BAD;
      if (!isArr(r.tap) || !r.tap.every((t) => isObj(t) && isStr(t.id) && isInt(t.ability) && isInt(t.option) && (t.mana === undefined || manaArr(t.mana)))) return BAD;
      if (!isObj(r.usePool) || !Object.entries(r.usePool).every(([k, v]) => MANA.includes(k) && isInt(v))) return BAD;
      return isInt(r.phyrexianLife) ? null : BAD;
    }
    case 'mana': return manaArr(r.mana) ? null : BAD;
    case 'distribute': return isArr(r.amounts) && r.amounts.every((a) => isObj(a) && isRef(a.ref) && isInt(a.amount)) ? null : BAD;
    default: return 'unknown response kind';
  }
}

/** Returns an error string, or null when `op` is structurally a ManualOp (ids may still be unknown; the engine checks that). */
export function checkManualShape(op: unknown): string | null {
  const bad = 'malformed manual op';
  if (!isObj(op) || typeof op.op !== 'string') return bad;
  const count = (v: unknown) => isInt(v) && v >= -1000 && v <= 1000;
  switch (op.op) {
    case 'move':
      return isStr(op.card) && typeof op.to === 'string' && ZONES.has(op.to) && (op.position === undefined || op.position === 'top' || op.position === 'bottom')
        && (op.faceDown === undefined || typeof op.faceDown === 'boolean') && (op.tapped === undefined || typeof op.tapped === 'boolean') ? null : bad;
    case 'tap': return isStr(op.card) && typeof op.tapped === 'boolean' ? null : bad;
    case 'counter': return isRef(op.target) && isStr(op.counter) && count(op.delta) ? null : bad;
    case 'life': return isStr(op.player) && isInt(op.delta) && Math.abs(op.delta as number) <= 1_000_000 ? null : bad;
    case 'commanderDamage': return isStr(op.player) && isStr(op.commanderKey) && count(op.delta) ? null : bad;
    case 'createToken': return isStr(op.tokenScript) && count(op.count) && (op.tapped === undefined || typeof op.tapped === 'boolean') ? null : bad;
    case 'createCopyToken': return isStr(op.of) && count(op.count) ? null : bad;
    case 'draw': case 'mill': case 'lookAtTop': return count(op.count) ? null : bad;
    case 'shuffle': case 'searchLibrary': case 'untapAll': return null;
    case 'reveal': return strArr(op.cards) && (op.to === 'all' || strArr(op.to)) ? null : bad;
    case 'transform': case 'turnFaceUp': return isStr(op.card) ? null : bad;
    case 'attach': return isStr(op.card) && (op.to === null || isStr(op.to)) ? null : bad;
    case 'gainControl': return isStr(op.card) && isStr(op.controller) ? null : bad;
    case 'addMana': return isObj(op.mana) && Object.entries(op.mana).every(([k, v]) => MANA.includes(k) && isInt(v) && v >= 0 && v <= 100) ? null : bad;
    case 'roll': return isInt(op.sides) && (op.sides as number) >= 2 && (op.sides as number) <= 1000 ? null : bad;
    case 'randomPlayer': case 'revealTop': return null;
    case 'keyword': return isStr(op.card) && isStr(op.keyword) && (op.keyword as string).length <= 40 && (op.until === 'eot' || op.until === 'permanent') && (op.remove === undefined || typeof op.remove === 'boolean') ? null : bad;
    case 'note': return typeof op.text === 'string' && op.text.length <= 1000 ? null : bad;
    default: return 'unknown manual op';
  }
}

export function checkStopsShape(s: unknown): string | null {
  const bad = 'malformed stops';
  if (!isObj(s)) return bad;
  const ok = (v: unknown) => isArr(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && STEPS.has(x));
  if (s.autoPassNoActions !== undefined && typeof s.autoPassNoActions !== 'boolean') return bad;
  if (s.autoPick !== undefined && typeof s.autoPick !== 'boolean') return bad;
  if (s.manualDraw !== undefined && typeof s.manualDraw !== 'boolean') return bad;
  const names = (v: unknown) => v === undefined || (isArr(v) && v.length <= 50 && v.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 200));
  if (!names(s.autoYield) || !names(s.watchFor) || !names(s.autoStore)) return bad;
  if (s.storeNudge !== undefined && typeof s.storeNudge !== 'boolean') return bad;
  if (s.autoPay !== undefined && s.autoPay !== 'always' && s.autoPay !== 'whenUnambiguous' && s.autoPay !== 'never') return bad;
  return ok(s.myTurn) && ok(s.opponentsTurn) ? null : bad;
}

export type { DecisionResponse, ManualOp, StopSettings };
