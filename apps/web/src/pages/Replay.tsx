import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { GameTable } from '../game/GameTable';
import { conn } from '../net/socket';
import { useReplays, useSession } from '../net/stores';

export function ReplayPage() {
  const { id = '' } = useParams();
  const connState = useSession((s) => s.conn);
  const rep = useReplays((s) => s.replays[id]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (connState !== 'open') return;
    conn.request({ t: 'getReplay', gameId: id }).catch((e) => setErr(String(e.message ?? e)));
  }, [id, connState]);
  const n = rep?.frames.length ?? 0;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI((x) => (x + 1 < n ? x + 1 : (setPlaying(false), x))), 700);
    return () => clearInterval(t);
  }, [playing, n]);
  if (err) return <div className="page"><div className="error-box">{err}</div><Link to="/">Back</Link></div>;
  if (!rep || !n) return <div className="page muted">{connState === 'open' ? 'Loading replay...' : 'Connecting...'}</div>;
  const frame = rep.frames[Math.min(i, n - 1)]!;
  const loading = rep.chunks < rep.total;
  return (
    <>
    <h1 className="sr-only">Game replay</h1>
    <GameTable
      view={frame}
      log={frame.log}
      readOnly
      replay
      onInput={() => undefined}
      result={rep.result ?? null}
      header={
        <div className="row gap replay-ctl">
          <button className="btn btn-sm" onClick={() => setI(0)} disabled={i === 0} aria-label="First frame">
            |&lt;
          </button>
          <button className="btn btn-sm" onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0} aria-label="Previous frame">
            &lt;
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => setPlaying(!playing)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button className="btn btn-sm" onClick={() => setI(Math.min(n - 1, i + 1))} disabled={i >= n - 1} aria-label="Next frame">
            &gt;
          </button>
          <input type="range" min={0} max={n - 1} value={Math.min(i, n - 1)} onChange={(e) => setI(Number(e.target.value))} aria-label="Replay position" />
          <span className="muted small">
            {Math.min(i, n - 1) + 1}/{n}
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
