// "Whose move is it?" cues: the turn banner, what passing priority will do, what an opponent is busy with,
// the browser-tab title while you are away, and an optional chime.
import { useEffect, useRef, useState } from 'react';
import { useDiceBusy } from './DiceFx';
import type { Decision, GameView, PlayerId } from '@commandery/shared';
import { useSettings } from '../lib/settings';
import { STEP_ORDER } from './helpers';

/** Steps the game actually stops in (untap and cleanup never hold priority). */
const PRIORITY_STEPS = STEP_ORDER.filter((s) => s !== 'untap' && s !== 'cleanup');

const STEP_PHRASE: Record<string, string> = {
  upkeep: 'upkeep', draw: 'draw step', main1: 'Main 1', beginCombat: 'combat', declareAttackers: 'declare attackers', declareBlockers: 'declare blockers',
  firstStrikeDamage: 'first-strike damage', combatDamage: 'combat damage', endCombat: 'end of combat', main2: 'Main 2', end: 'end step',
};

/** The next living player after `pid` in seat order. */
export function nextPlayer(view: GameView, pid: PlayerId): PlayerId {
  const ps = view.players;
  const i = ps.findIndex((p) => p.id === pid);
  for (let k = 1; k <= ps.length; k++) {
    const p = ps[(i + k) % ps.length]!;
    if (p.status === 'playing') return p.id;
  }
  return pid;
}

function nameOf(view: GameView, pid: PlayerId): string {
  if (pid === view.you) return 'your';
  return `${view.players.find((p) => p.id === pid)?.name ?? pid}'s`;
}

/** What happens if every player passes in a row now. Shown on the Pass button. */
export function passOutcome(view: GameView): string {
  const top = view.stack[view.stack.length - 1];
  if (top) return `${top.name} resolves`;
  const step = view.step;
  if (step === 'end' || step === 'cleanup') {
    const n = nextPlayer(view, view.activePlayer);
    return n === view.you ? 'your turn starts' : `${nameOf(view, n)} turn starts`;
  }
  // without attackers the game skips blocks and damage, but still stops at the end of combat
  if (['declareAttackers', 'declareBlockers', 'firstStrikeDamage'].includes(step) && !view.combat?.attackers.length) return 'go to end of combat (no attackers)';
  if (step === 'beginCombat') return view.activePlayer === view.you ? 'declare attackers' : 'attackers are declared';
  const i = PRIORITY_STEPS.indexOf(step as (typeof PRIORITY_STEPS)[number]);
  let next = PRIORITY_STEPS[i + 1];
  // first-strike damage only happens when a creature in combat has first or double strike
  if (next === 'firstStrikeDamage') {
    const fs = (view.combat?.attackers ?? []).some((a) => [a.id, ...a.blockedBy].some((id) => (view.objects[id]?.keywords ?? []).some((k) => /^(first|double) strike$/i.test(k))));
    if (!fs) next = 'combatDamage';
  }
  return next ? `go to ${STEP_PHRASE[next] ?? next}` : 'the step ends';
}

const VERB: Record<Decision['kind'], string> = {
  mulligan: 'deciding on a mulligan',
  priority: 'thinking',
  declareAttackers: 'declaring attackers',
  declareBlockers: 'declaring blockers',
  chooseTargets: 'choosing targets',
  chooseCards: 'choosing cards',
  arrange: 'ordering cards',
  chooseOption: 'making a choice',
  chooseNumber: 'choosing a number',
  chooseMana: 'choosing mana colors',
  payMana: 'paying mana',
  manualResolve: 'resolving an effect by hand',
  distribute: 'dividing damage',
};

/** Short "what is this player doing" text for the mat of the player the game is waiting on. */
export function pendingVerb(kind: Decision['kind']): string {
  return VERB[kind] ?? 'thinking';
}

// ------------------------------------------------------------------ banner ----
interface Herald {
  key: string;
  mine: boolean;
  title: string;
  sub: string;
}

/** Big "Your turn" / small "Bot 2's turn" banner whenever the turn changes hands. */
export function TurnHerald({ view, readOnly }: { view: GameView; readOnly: boolean }) {
  const mode = useSettings((s) => s.turnBanner);
  const key = view.status === 'playing' && view.turn > 0 ? `${view.turn}:${view.activePlayer}` : '';
  const last = useRef(key);
  const [h, setH] = useState<Herald | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diceBusy = useDiceBusy((s) => s.busy);
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    if (!key || mode === 'off') return;
    const mine = !readOnly && view.activePlayer === view.you;
    if (!mine && mode === 'mine') return;
    const who = view.players.find((p) => p.id === view.activePlayer)?.name ?? view.activePlayer;
    setH({ key, mine, title: mine ? 'Your turn' : `${who}'s turn`, sub: `Turn ${view.turn}` });
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, [key, mode, readOnly, view.activePlayer, view.you, view.players, view.turn]);
  // a dice roll on screen goes first (it happened before the turn passed); the banner shows once it's done.
  // The timer lives outside the effect above: later views (same turn) must not cancel it.
  useEffect(() => {
    if (!h || diceBusy || timer.current) return;
    const k = h.key;
    timer.current = setTimeout(() => setH((x) => (x?.key === k ? null : x)), h.mine ? 1900 : 1300);
  }, [h, diceBusy]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!h || diceBusy) return null;
  return (
    <div className={`wt-herald ${h.mine ? 'wt-herald-mine' : 'wt-herald-opp'}`} key={h.key} role="status" aria-live="polite">
      <div className="wt-herald-band">
        <span className="wt-herald-title">{h.title}</span>
        <span className="wt-herald-sub">{h.sub}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- tab + chime ----
let audio: AudioContext | null = null;

/** A soft two-note chime made with WebAudio (no sound files to ship). */
export function chime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio = audio ?? new Ctx();
    const a = audio;
    if (a.state === 'suspended') void a.resume();
    const t0 = a.currentTime;
    [659.25, 987.77].forEach((f, i) => {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const s = t0 + i * 0.12;
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.12, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.6);
      o.connect(g).connect(a.destination);
      o.start(s);
      o.stop(s + 0.65);
    });
  } catch {
    /* audio blocked: ignore */
  }
}

const TITLE_MARK = '● ';

/**
 * While the game waits on you and the tab is in the background, the tab title says so.
 * With sound on, a chime plays when your turn starts and when a decision arrives while the tab is hidden.
 */
export function useTurnAlerts(view: GameView, mineDecisionId: number | null, readOnly: boolean): void {
  const sound = useSettings((s) => s.sound);
  const myTurnKey = !readOnly && view.status === 'playing' && view.turn > 0 && view.activePlayer === view.you ? `${view.turn}` : null;
  const lastTurn = useRef(myTurnKey);
  const lastDecision = useRef(mineDecisionId);

  useEffect(() => {
    const startedMyTurn = myTurnKey !== null && myTurnKey !== lastTurn.current;
    lastTurn.current = myTurnKey;
    const newDecision = mineDecisionId !== null && lastDecision.current === null;
    lastDecision.current = mineDecisionId;
    if (!sound || readOnly) return;
    if (startedMyTurn || (newDecision && typeof document !== 'undefined' && document.hidden)) chime();
  }, [myTurnKey, mineDecisionId, sound, readOnly]);

  useEffect(() => {
    if (typeof document === 'undefined' || readOnly) return;
    const base = document.title.startsWith(TITLE_MARK) ? document.title.slice(TITLE_MARK.length).replace(/^Your (move|turn) · /, '') : document.title;
    const apply = () => {
      document.title = mineDecisionId !== null && document.hidden ? `${TITLE_MARK}${myTurnKey ? 'Your turn' : 'Your move'} · ${base}` : base;
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => {
      document.removeEventListener('visibilitychange', apply);
      document.title = base;
    };
  }, [mineDecisionId, myTurnKey, readOnly]);
}
