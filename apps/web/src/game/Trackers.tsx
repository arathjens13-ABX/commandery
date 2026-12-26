// Game trackers: storm count, what each player did this turn, graveyard thresholds (threshold, delirium),
// and a life history per player with a small chart. All from public information in the view.
import { Explain } from '../components/Explain';
import { useRef } from 'react';
import { DeckStats } from './DeckStats';
import { worstCommanderDamage } from './PlayerBoard';
import { FORMATS, type GameView, type PlayerId, type PlayerView } from '@commandery/shared';
import { cx } from '../lib/util';

/** Spells cast this turn by everyone (the storm count). */
export function stormCount(v: GameView): number {
  return v.players.reduce((n, p) => n + (p.turnStats?.spellsCast ?? 0), 0);
}

const CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'land', 'planeswalker', 'sorcery'] as const;

/** Card types among the cards in a player's graveyard (for delirium), and how many cards are there (threshold). */
export function graveyardInfo(v: GameView, pid: PlayerId): { count: number; types: string[] } {
  const ids = v.zones[pid]?.graveyard ?? [];
  const types = new Set<string>();
  for (const id of ids) for (const t of v.objects[id]?.types ?? []) if ((CARD_TYPES as readonly string[]).includes(t)) types.add(t);
  return { count: ids.length, types: CARD_TYPES.filter((t) => types.has(t)) };
}

/** A short "this turn" line for a player, or null when they have done nothing counted yet. */
export function turnLine(p: PlayerView): string | null {
  const t = p.turnStats;
  const parts: string[] = [];
  if (t?.spellsCast) parts.push(`${t.spellsCast} spell${t.spellsCast === 1 ? '' : 's'}`);
  if (p.landsPlayedThisTurn) parts.push(`${p.landsPlayedThisTurn} land${p.landsPlayedThisTurn === 1 ? '' : 's'}`);
  if (t?.cardsDrawn) parts.push(`drew ${t.cardsDrawn}`);
  if (t?.lifeGained) parts.push(`+${t.lifeGained} life`);
  if (t?.lifeLost) parts.push(`-${t.lifeLost} life`);
  return parts.length ? parts.join(' · ') : null;
}

export type LifeHistory = Record<PlayerId, { turn: number; life: number }[]>;

/** Record each player's life at every change, tagged with the turn, so it can be charted. */
export function nextLifeHistory(h: LifeHistory, v: GameView): LifeHistory {
  let out = h;
  for (const p of v.players) {
    const pts = out[p.id] ?? [];
    const last = pts.at(-1);
    if (last && last.life === p.life) continue;
    if (out === h) out = { ...h };
    out[p.id] = [...pts, { turn: v.turn, life: p.life }].slice(-400);
  }
  return out;
}

export function useLifeHistory(v: GameView): LifeHistory {
  const r = useRef<{ gameId: string; h: LifeHistory }>({ gameId: v.gameId, h: {} });
  if (r.current.gameId !== v.gameId) r.current = { gameId: v.gameId, h: {} };
  r.current.h = nextLifeHistory(r.current.h, v);
  return r.current.h;
}

const LINE_COLORS = ['#b8a8ff', '#6ec9c0', '#f0a35e', '#f07a9a', '#9fd36a', '#e8d59a'];

/** Evenly spaced "nice" tick values from lo to hi (inclusive), about `count` of them. */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = Math.max(1, hi - lo);
  const raw = span / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Math.round(t) || 0);
  return out;
}

function LifeChart({ v, h }: { v: GameView; h: LifeHistory }) {
  const W = 320;
  const H = 170;
  const L = 30; // left margin: life ticks + "Life" label
  const R = 26; // right margin: end-of-line life values
  const T = 8;
  const B = 28; // bottom margin: turn ticks + "Turn" label
  const all = v.players.flatMap((p) => h[p.id] ?? []);
  if (all.length < 2) return <p className="muted small">The chart fills in as life totals change.</p>;
  const maxT = Math.max(1, v.turn, ...all.map((x) => x.turn));
  const minT = Math.min(...all.map((x) => x.turn));
  const maxL = Math.max(FORMATS[v.format].startingLife, ...all.map((x) => x.life));
  const minL = Math.min(0, ...all.map((x) => x.life));
  const X = (t: number) => L + ((t - minT) / Math.max(1, maxT + 0.9 - minT)) * (W - L - R);
  const Y = (l: number) => H - B - ((l - minL) / Math.max(1, maxL - minL)) * (H - T - B);
  const lifeTicks = niceTicks(minL, maxL, 5);
  const turnTicks = niceTicks(minT, maxT, Math.min(8, maxT - minT + 1)).filter((t) => t >= minT && t <= maxT);
  // end labels: nudge apart so equal totals don't overprint
  const ends = v.players
    .map((p, i) => ({ p, i, y: Y(p.life) }))
    .filter((e) => (h[e.p.id] ?? []).length)
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k]!.y - ends[k - 1]!.y < 10) ends[k]!.y = ends[k - 1]!.y + 10;
  return (
    <figure className="life-fig">
      <svg className="life-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Life totals by turn for each player">
        {lifeTicks.map((l) => (
          <g key={'l' + l}>
            <line x1={L} x2={W - R} y1={Y(l)} y2={Y(l)} className={l === 0 ? 'life-chart-zero' : 'life-chart-grid'} />
            <text x={L - 4} y={Y(l) + 3} className="life-chart-tick" textAnchor="end">
              {l}
            </text>
          </g>
        ))}
        {turnTicks.map((t) => (
          <text key={'t' + t} x={X(t + 0.45)} y={H - B + 12} className="life-chart-tick" textAnchor="middle">
            {t}
          </text>
        ))}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="life-chart-axis" />
        <line x1={L} x2={L} y1={T} y2={H - B} className="life-chart-axis" />
        <text x={(L + W - R) / 2} y={H - 3} className="life-chart-label" textAnchor="middle">
          Turn
        </text>
        <text x={9} y={(T + H - B) / 2} className="life-chart-label" textAnchor="middle" transform={`rotate(-90 9 ${(T + H - B) / 2})`}>
          Life
        </text>
        {v.players.map((p, i) => {
          const pts = h[p.id] ?? [];
          if (!pts.length) return null;
          // step line: life holds until the next change; spread changes within a turn across the turn
          const byTurn = new Map<number, number>();
          const d = pts
            .map((pt) => {
              const k = byTurn.get(pt.turn) ?? 0;
              byTurn.set(pt.turn, k + 1);
              return `${X(pt.turn + Math.min(0.9, k * 0.15)).toFixed(1)},${Y(pt.life).toFixed(1)}`;
            })
            .join(' L');
          const lastX = X(maxT + 0.9);
          return <path key={p.id} d={`M${d} L${lastX.toFixed(1)},${Y(p.life).toFixed(1)}`} fill="none" stroke={LINE_COLORS[i % LINE_COLORS.length]} strokeWidth={p.id === v.you ? 2.4 : 1.5} opacity={p.status === 'playing' ? 1 : 0.4} />;
        })}
        {ends.map((e) => (
          <text key={'e' + e.p.id} x={W - R + 4} y={e.y + 3} className="life-chart-end" fill={LINE_COLORS[e.i % LINE_COLORS.length]}>
            {e.p.life}
          </text>
        ))}
      </svg>
      <figcaption className="life-legend">
        {v.players.map((p, i) => (
          <span key={p.id} className={cx('life-legend-item', p.status !== 'playing' && 'stats-out')}>
            <span className="stats-swatch" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
            {p.name}
            {p.id === v.you ? ' (you)' : ''}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** The Stats drawer: storm count, per-player this-turn stats, graveyard thresholds and the life chart. */
export function StatsPanel({ v, history }: { v: GameView; history: LifeHistory }) {
  const storm = stormCount(v);
  return (
    <div className="stats-panel">
      <div className="stats-storm">
        <span className="kit-h">Turn {v.turn}</span>
        <span className="stats-storm-n" title="Spells cast this turn by all players">Storm {storm}</span>
      </div>
      <table className="stats-table">
        <thead>
          <tr>
            <th>Player</th>
            <th title="Life total">Life</th>
            <th title="Spells cast this turn">Spells</th>
            <th title="Lands played this turn">Lands</th>
            <th title="Cards drawn this turn">Drew</th>
            <th title="Cards in graveyard / card types there">GY</th>
          </tr>
        </thead>
        <tbody>
          {v.players.map((p, i) => {
            const gy = graveyardInfo(v, p.id);
            const t = p.turnStats;
            return (
              <tr key={p.id} className={cx(p.id === v.activePlayer && 'stats-active', p.status !== 'playing' && 'stats-out')}>
                <td>
                  <span className="stats-dot" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
                  {p.name}
                </td>
                <td>
                  {p.life}
                  {t?.lifeGained ? <span className="stats-gain"> +{t.lifeGained}</span> : null}
                  {t?.lifeLost ? <span className="stats-loss"> -{t.lifeLost}</span> : null}
                </td>
                <td>{t?.spellsCast ?? 0}</td>
                <td>{p.landsPlayedThisTurn}</td>
                <td>{t?.cardsDrawn ?? 0}</td>
                <td title={gy.types.join(', ') || 'empty'}>
                  {gy.count} / {gy.types.length}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">GY shows cards and card types: threshold needs 7 cards, delirium 4 types.</p>
      <h4 className="kit-h">Life over the game</h4>
      <LifeChart v={v} h={history} />
      <DeckStats v={v} />
    </div>
  );
}

/** Badges for a mat: threshold and delirium when reached. */
export function GraveyardBadges({ v, pid }: { v: GameView; pid: PlayerId }) {
  const gy = graveyardInfo(v, pid);
  return (
    <>
      {gy.count >= 7 && (
        <span className="wt-badge wt-badge-gy">
          <Explain id="threshold">Threshold</Explain>
        </span>
      )}
      {gy.types.length >= 4 && (
        <span className="wt-badge wt-badge-gy">
          <Explain id="delirium" note={`In the graveyard: ${gy.types.join(', ')}.`}>Delirium</Explain>
        </span>
      )}
    </>
  );
}

// ------------------------------------------------------------------ end of game ----
export interface PlayerSummary {
  pid: PlayerId;
  spells: number;
  lands: number;
  attacks: number;
  /** Most life lost in a single turn. */
  worstTurn: number;
}

/** Per-player totals for the whole game, from the public log and the life history. */
export function gameSummary(v: GameView, log: readonly { kind: string; player?: PlayerId; text: string }[], h: LifeHistory): PlayerSummary[] {
  return v.players.map((p) => {
    let spells = 0;
    let lands = 0;
    let attacks = 0;
    for (const l of log) {
      if (l.kind !== 'action' || l.player !== p.id) continue;
      if (/ casts /.test(l.text)) spells++;
      else if (/ plays /.test(l.text)) lands++;
      else if (/ attacks /.test(l.text)) attacks++;
    }
    const pts = h[p.id] ?? [];
    const lostByTurn = new Map<number, number>();
    for (let i = 1; i < pts.length; i++) {
      const d = pts[i - 1]!.life - pts[i]!.life;
      if (d > 0) lostByTurn.set(pts[i]!.turn, (lostByTurn.get(pts[i]!.turn) ?? 0) + d);
    }
    return { pid: p.id, spells, lands, attacks, worstTurn: Math.max(0, ...lostByTurn.values()) };
  });
}

export function GameSummary({ v, log, history }: { v: GameView; log: readonly { kind: string; player?: PlayerId; text: string }[]; history: LifeHistory }) {
  const rows = gameSummary(v, log, history);
  return (
    <div className="game-summary">
      <h4 className="kit-h">How the game went</h4>
      <table className="stats-table">
        <thead>
          <tr>
            <th>Player</th>
            <th>Life</th>
            <th title="Spells cast over the game">Spells</th>
            <th title="Lands played">Lands</th>
            <th title="Attacks declared">Attacks</th>
            <th title="Most life lost in one turn">Worst turn</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const p = v.players.find((x) => x.id === r.pid)!;
            const cmd = worstCommanderDamage(v, p);
            return (
              <tr key={r.pid} className={cx(p.status !== 'playing' && p.status !== 'won' && 'stats-out')}>
                <td>
                  <span className="stats-dot" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
                  {p.name}
                  {p.lossReason ? <span className="muted small"> ({p.lossReason})</span> : null}
                </td>
                <td>
                  {p.life}
                  {p.poison ? <span className="stats-loss"> · {p.poison} poison</span> : null}
                  {cmd ? <span className="stats-loss"> · {cmd} cmdr</span> : null}
                </td>
                <td>{r.spells}</td>
                <td>{r.lands}</td>
                <td>{r.attacks}</td>
                <td>{r.worstTurn ? `-${r.worstTurn}` : '-'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <LifeChart v={v} h={history} />
    </div>
  );
}
