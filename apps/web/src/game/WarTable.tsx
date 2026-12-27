// "War Table" pieces: phase bar, portrait, life orb, the fanned hand, the mana pool, side-panel buttons and table themes.
// The seats and the stack / feed lane are in LaneTable.tsx.
import { type CSSProperties, type ReactNode } from 'react';
import { FORMATS, type GameView, type ObjectId, type PlayerView } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { STOP_NOTE, stepTerm } from '../lib/glossary';
import { artFocus, faceBackground } from '../cards/artFocus';
import { useImageSet } from '../cards/images';
import { TABLE_THEMES, useSettings, type TableTheme } from '../lib/settings';
import { cx, plural } from '../lib/util';
import { CardTile } from './BFCard';
import { useGame } from './ctx';
import { STEP_LABELS, STEP_ORDER } from './helpers';
import { useDropZone } from './Zones';
import { stormCount } from './Trackers';
import { useLifeShown } from './HitFx';

const MANA_KEYS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

/** Phase steps shown on the bar (untap and cleanup never hold priority). */
const BAR_STEPS = STEP_ORDER.filter((s) => s !== 'cleanup' && s !== 'untap');
const SHORT: Record<string, string> = { beginCombat: 'Combat', declareAttackers: 'Attack', declareBlockers: 'Block', firstStrikeDamage: 'First strike', combatDamage: 'Damage', endCombat: 'End combat' };

// ------------------------------------------------------------------ phase bar ----
export function PhaseBar({ view }: { view: GameView }) {
  const stops = useSettings((st) => st.stops);
  const pv = view.players.find((p) => p.id === view.activePlayer);
  const pend = view.pending;
  const mulligan = view.status === 'mulligan' || view.turn === 0;
  const myTurn = view.you != null && view.activePlayer === view.you;
  const stopSet = new Set<string>(view.you ? (myTurn ? stops.myTurn : stops.opponentsTurn) : []);
  const waitOn = pend && !pend.mine ? view.players.find((p) => p.id === pend.player) : null;
  const curIdx = BAR_STEPS.indexOf(view.step as (typeof BAR_STEPS)[number]);
  return (
    <div className="wt-phase" aria-label="Turn tracker">
      <div className="wt-turn">
        <span className="wt-turn-n">{mulligan ? 'Mulligans' : `Turn ${view.turn}`}</span>
        {!mulligan && view.dayNight && <span className="wt-badge" data-mark={view.dayNight}><Explain id={view.dayNight}>{view.dayNight === 'day' ? 'Day' : 'Night'}</Explain></span>}
        <span className={cx('wt-turn-who', myTurn && !mulligan && 'wt-turn-mine')}>
          {mulligan ? 'Choose your opening hand' : myTurn ? `Your turn ${pv?.turnsTaken ?? ''}`.trim() : `${pv?.name ?? view.activePlayer}'s turn ${pv?.turnsTaken ?? ''}`.trim()}
        </span>
        {!mulligan && !myTurn && view.you && (
          <span className="wt-turn-count muted small" title="How many turns you have taken this game">
            You: {plural(view.players.find((p) => p.id === view.you)?.turnsTaken ?? 0, 'turn')}
          </span>
        )}
        {!mulligan && stormCount(view) > 0 && (
          <span className="wt-storm" title="Spells cast this turn by all players (storm count)">
            Storm {stormCount(view)}
          </span>
        )}
        {view.status !== 'finished' &&
          (pend?.mine && view.you ? (
            <span className="wt-move wt-move-mine">Your move</span>
          ) : waitOn ? (
            <span className="wt-move">
              <span className="wt-dots" aria-hidden />
              Waiting for {waitOn.name}
            </span>
          ) : null)}
      </div>
      {!mulligan && (
        <ol className="wt-steps">
          {BAR_STEPS.map((s, i) => (
            <li
              key={s}
              className={cx('wt-step', view.step === s && 'wt-step-on', curIdx >= 0 && i < curIdx && 'wt-step-past', stopSet.has(s) && 'wt-step-stop')}
              {...explains(stepTerm(s), { tap: true, note: stopSet.has(s) ? STOP_NOTE : undefined })}
              aria-current={view.step === s ? 'step' : undefined}
            >
              {SHORT[s] ?? STEP_LABELS[s]}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ portrait ----
const IDENTITY_TINT: Record<string, string> = { W: '#f3e6b8', U: '#5b8fd0', B: '#7a6890', R: '#de6a45', G: '#4fa064' };

export function Portrait({ p, size }: { p: PlayerView; size: number }) {
  const g = useGame();
  const v = g.view;
  const cmd = p.commanders[0];
  const o = cmd?.objectId ? v.objects[cmd.objectId] : undefined;
  const d = o ? g.cardOf(o) : null;
  const set = useImageSet(d && !d.hidden ? d.image : undefined);
  const url = set?.normal[0]?.replace('/normal/', '/art_crop/');
  const cols = p.commanders.flatMap((c) => (c.objectId ? (v.objects[c.objectId]?.colors ?? []) : []));
  const tints = [...new Set(cols)].map((c) => IDENTITY_TINT[c]).filter(Boolean) as string[];
  const plain =
    tints.length > 1
      ? `conic-gradient(from 200deg, ${[...tints, tints[0]].join(', ')})`
      : `radial-gradient(circle at 35% 30%, ${tints[0] ?? '#9aa3ad'}, #14191b 78%)`;
  const bg = url ? `${faceBackground(artFocus(d?.image))} no-repeat url("${url}"), ${plain}` : plain; // the plain one shows while the picture loads, or if it cannot
  const initial = (cmd?.name ?? p.name).slice(0, 1).toUpperCase();
  return (
    <span className="wt-portrait" style={{ width: size, height: size, background: bg }} aria-hidden>
      {!url && <span className="wt-portrait-i">{initial}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ life ----
export function LifeOrb({ p, big }: { p: PlayerView; big?: boolean }) {
  const g = useGame();
  const delta = g.lifeDelta[p.id];
  const life = useLifeShown(p);
  const frac = Math.max(0, Math.min(1, life / FORMATS[g.view.format].startingLife));
  const low = life <= FORMATS[g.view.format].startingLife / 4;
  return (
    <div className={cx('wt-life', big && 'wt-life-big', low && 'wt-life-low')} style={{ ['--frac' as string]: `${frac * 100}%` }} title="Life total (right-click the mat for tools)">
      <span className="wt-life-n">{life}</span>
      {delta ? (
        <span className={cx('life-delta', delta < 0 ? 'neg' : 'pos')} aria-hidden>
          {delta > 0 ? '+' : ''}
          {delta}
        </span>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ hand ----
/** The hand as a fan of overlapping cards; hover lifts a card, playable cards glow. */
export function HandFan({ ids }: { ids: ObjectId[] }) {
  const g = useGame();
  const drop = useDropZone('hand', !g.readOnly && !!g.you);
  const n = ids.length;
  if (!n) return <div className={cx('wt-hand wt-hand-empty muted small', drop.over && 'drop-over')} {...drop.props}>Your hand is empty</div>;
  const spread = Math.min(3.5, 24 / Math.max(n, 1));
  // the arc flattens as the hand grows: at 20 cards the outer ones used to hang off the bottom or over the panels below
  const arc = Math.min(1, 30 / Math.max(1, ((n - 1) / 2) ** 2));
  return (
    <div className={cx('wt-hand', drop.over && 'drop-over')} aria-label="Your hand" style={{ ['--n' as string]: n }} {...drop.props}>
      {ids.map((id, i) => {
        const off = i - (n - 1) / 2;
        return (
          <div key={id} className="wt-hand-slot" style={{ ['--rot' as string]: `${off * spread}deg`, ['--drop' as string]: `${off * off * arc}px`, zIndex: i + 1 }}>
            <CardTile id={id} size="md" extraClass="hand-card" />
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ mana pool ----
const POOL_NAMES: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
export function ManaOrbs({ p }: { p: PlayerView | undefined }) {
  if (!p) return null;
  const pool = MANA_KEYS.filter((k) => p.manaPool[k] > 0);
  return (
    <div className={cx('wt-pool', !pool.length && 'wt-pool-empty')} aria-label="Your mana pool">
      <span className="wt-label">Mana pool</span>
      <div className="wt-orbs">
        {pool.length === 0 && <span className="muted small">empty</span>}
        {pool.map((k) => (
          <span key={k} className={`wt-orb wt-orb-${k.toLowerCase()}`} title={`${p.manaPool[k]} ${POOL_NAMES[k]}`}>
            {p.manaPool[k]}
          </span>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ rail ----
export type DrawerTab = 'seen' | 'stats' | 'tools';

const ICONS: Record<DrawerTab, ReactNode> = {
  seen: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  stats: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  tools: <path d="M14.5 6.5l3-3 3 3-3 3M3.5 20.5l10-10M7 3v7M3.5 6.5h7" />,
};
const TAB_LABEL: Record<DrawerTab, string> = { seen: 'Cards you have seen', stats: 'Game stats', tools: 'Table tools' };

/** Buttons for the panels that open in place of the chat and event feed. Spectators only get the stats. */
export function SideRail({ open, onOpen, seenCount = 0, player }: { open: DrawerTab | null; onOpen(t: DrawerTab | null): void; seenCount?: number; player: boolean }) {
  const tabs: DrawerTab[] = player ? ['seen', 'stats', 'tools'] : ['stats'];
  return (
    <nav className="wt-rail" aria-label="Side panels">
      {tabs.map((t) => (
        <button key={t} type="button" className={cx('wt-rail-btn', open === t && 'wt-rail-on')} aria-pressed={open === t} aria-label={t === 'seen' && seenCount ? `${TAB_LABEL[t]} (${seenCount})` : TAB_LABEL[t]} title={TAB_LABEL[t]} onClick={() => onOpen(open === t ? null : t)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
            {ICONS[t]}
          </svg>
        </button>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------------ themes ----
const THEME_INFO: Record<TableTheme, { name: string; note: string }> = {
  clean: { name: 'Clean', note: 'Flat, and follows the rest of the site (default)' },
  starfall: { name: 'Starfall', note: 'Indigo night with violet glow' },
  felt: { name: 'War Table', note: 'Green felt and brass' },
  stone: { name: 'Stone Hall', note: 'Cool slate with silver trim' },
  ember: { name: 'Ember Forge', note: 'Dark forge with orange glow' },
  contrast: { name: 'High Contrast', note: 'Black, white and yellow; thicker outlines' },
  commander: { name: 'Commander Colors', note: "Tinted by your commander's colors" },
};
const IDENTITY_ACCENT: Record<string, string> = { W: '#e8d59a', U: '#6aa8f0', B: '#b38ad6', R: '#f07a50', G: '#6cc68a' };

/** Inline CSS variables for the Commander Colors theme: --wt-cmd (and --wt-cmd2 for two or more colors). */
export function commanderThemeVars(view: GameView): Record<string, string> {
  const me = view.players.find((p) => p.id === view.you);
  const cols: string[] = [];
  for (const c of me?.commanders ?? []) for (const col of (c.objectId ? view.objects[c.objectId]?.colors : undefined) ?? []) if (!cols.includes(col)) cols.push(col);
  const a = IDENTITY_ACCENT[cols[0] ?? ''] ?? '#c9c2b0';
  const b = IDENTITY_ACCENT[cols[1] ?? ''];
  return b ? { '--wt-cmd': a, '--wt-cmd2': b } : { '--wt-cmd': a };
}

export function ThemePicker() {
  const theme = useSettings((s) => s.tableTheme);
  const set = useSettings((s) => s.set);
  return (
    <div className="wt-themes" role="group" aria-label="Table theme">
      {TABLE_THEMES.map((t) => (
        <button key={t} type="button" className="wt-theme-opt" aria-pressed={theme === t} onClick={() => set({ tableTheme: t })}>
          <span className="wt-theme-swatch" data-wt-theme={t} style={t === 'commander' ? ({ '--wt-cmd': '#f07a50', '--wt-cmd2': '#6cc68a' } as CSSProperties) : undefined} aria-hidden />
          <span className="wt-theme-name">{THEME_INFO[t].name}</span>
          <span className="wt-theme-note">{THEME_INFO[t].note}</span>
        </button>
      ))}
    </div>
  );
}
