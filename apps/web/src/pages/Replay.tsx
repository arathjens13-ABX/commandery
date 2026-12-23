import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { GameView } from '@commandery/shared';
import { GameTable } from '../game/GameTable';
import { STEP_LABELS } from '../game/helpers';
import { conn } from '../net/socket';
import { useReplays, useSession } from '../net/stores';

const SPEEDS = [0.5, 1, 2, 4] as const;

/** Index of the first frame of each turn, in order: [{ turn, at }]. */
export function turnStarts(frames: readonly Pick<GameView, 'turn'>[]): { turn: number; at: number }[] {
  const out: { turn: number; at: number }[] = [];
  frames.forEach((f, i) => {
    if (i === 0 || f.turn !== frames[i - 1]!.turn) out.push({ turn: f.turn, at: i });
  });
  return out;
}

/** The turn-start frame before / after frame `i` (stays put at the ends). */
export function stepTurn(starts: readonly { at: number }[], i: number, dir: -1 | 1): number {
  if (dir > 0) return starts.find((s) => s.at > i)?.at ?? i;
  const cur = [...starts].reverse().find((s) => s.at <= i);
  if (!cur) return 0;
  // from the middle of a turn, "previous" first goes to the start of this turn
  if (cur.at < i) return cur.at;
  return [...starts].reverse().find((s) => s.at < cur.at)?.at ?? 0;
}

export function ReplayPage() {
  const { id = '' } = useParams();
  const connState = useSession((s) => s.conn);
  const rep = useReplays((s) => s.replays[id]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (connState !== 'open') return;
    conn.request({ t: 'getReplay', gameId: id }).catch((e) => setErr(String(e.message ?? e)));
  }, [id, connState]);
  const frames = rep?.frames ?? [];
  const n = frames.length;
  const starts = useMemo(() => turnStarts(frames), [frames]);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI((x) => (x + 1 < n ? x + 1 : (setPlaying(false), x))), 700 / speed);
    return () => clearInterval(t);
  }, [playing, n, speed]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') setI((x) => (e.shiftKey ? stepTurn(starts, x, 1) : Math.min(n - 1, x + 1)));
      else if (e.key === 'ArrowLeft') setI((x) => (e.shiftKey ? stepTurn(starts, x, -1) : Math.max(0, x - 1)));
      else if (e.key === ' ') setPlaying((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [starts, n]);
  if (err) return <div className="page"><div className="error-box">{err}</div><Link to="/">Back</Link></div>;
  if (!rep || !n) return <div className="page muted">{connState === 'open' ? 'Loading replay...' : 'Connecting...'}</div>;
  const at = Math.min(i, n - 1);
  const frame = frames[at]!;
  const loading = rep.chunks < rep.total;
  const active = frame.players.find((p) => p.id === frame.activePlayer)?.name;
  const curTurn = [...starts].reverse().find((s) => s.at <= at);
  return (
    <>
    <h1 className="sr-only">Game replay</h1>
    <GameTable
      view={frame}
      log={frame.log}
      readOnly
      replay
      reportable
      onInput={() => undefined}
      result={rep.result ?? null}
      header={
        <div className="row gap replay-ctl">
          <span className="replay-where" aria-live="polite">
            {frame.turn === 0 ? (
              'Mulligans'
            ) : (
              <>
                Turn {frame.turn}
                {active ? ` · ${active}` : ''}
                {frame.step ? ` · ${STEP_LABELS[frame.step] ?? frame.step}` : ''}
              </>
            )}
          </span>
          <button className="btn btn-sm" onClick={() => setI(stepTurn(starts, at, -1))} disabled={at === 0} title="Previous turn (Shift+Left)">
            ⏮ Turn
          </button>
          <button className="btn btn-sm" onClick={() => setI(Math.max(0, at - 1))} disabled={at === 0} aria-label="Previous step" title="Previous step (Left)">
            ◀
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => setPlaying(!playing)} title="Play / pause (Space)">
            {playing ? 'Pause' : 'Play'}
          </button>
          <button className="btn btn-sm" onClick={() => setI(Math.min(n - 1, at + 1))} disabled={at >= n - 1} aria-label="Next step" title="Next step (Right)">
            ▶
          </button>
          <button className="btn btn-sm" onClick={() => setI(stepTurn(starts, at, 1))} disabled={!starts.some((s) => s.at > at)} title="Next turn (Shift+Right)">
            Turn ⏭
          </button>
          <select className="input input-sm" value={curTurn?.at ?? 0} onChange={(e) => setI(Number(e.target.value))} aria-label="Jump to turn">
            {starts.map((s) => (
              <option key={s.at} value={s.at}>
                {s.turn === 0 ? 'Mulligans' : `Turn ${s.turn}`}
              </option>
            ))}
          </select>
          <select className="input input-sm" value={speed} onChange={(e) => setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])} aria-label="Playback speed">
            {SPEEDS.map((x) => (
              <option key={x} value={x}>
                {x}×
              </option>
            ))}
          </select>
          <input className="replay-range" type="range" min={0} max={n - 1} value={at} onChange={(e) => setI(Number(e.target.value))} aria-label="Replay position" style={{ ['--turns' as string]: starts.length }} list="replay-turns" />
          <datalist id="replay-turns">
            {starts.map((s) => (
              <option key={s.at} value={s.at} />
            ))}
          </datalist>
          <span className="muted small">
            {at + 1}/{n}
            {loading ? ' (loading...)' : ''}
          </span>
          <Link to="/" className="btn btn-sm">
            Exit
          </Link>
        </div>
      }
    />
    </>
  );
}
