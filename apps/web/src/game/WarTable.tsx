// "War Table" desktop layout pieces: phase bar, player mats, the stack in the middle of the table,
// the fanned hand, the floating mana pool and the side rail with its drawer (log / chat / tools).
// Phones keep the tabbed layout in GameTable; these components are desktop-only.
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { GameView, ObjectId, PlayerView } from '@commandery/shared';
import { contextTrigger } from '../components/Dialogs';
import { Modal } from '../components/Modal';
import { useImageSet } from '../cards/images';
import { TABLE_THEMES, useSettings, type TableTheme } from '../lib/settings';
import { cx, fmtClock } from '../lib/util';
import { Battlefield, CardTile } from './BFCard';
import { attackedByText } from './combat';
import { useGame } from './ctx';
import { STEP_LABELS, STEP_ORDER, playerName } from './helpers';
import { CmdSlot, CommanderDamage, commanderThreats } from './PlayerBoard';
import { pendingVerb } from './turnCues';
import { KnownHand, LibraryTop } from './Reveals';
import { Piles, ZonedBattlefield, useDropZone } from './Zones';
import { GraveyardBadges, stormCount, turnLine } from './Trackers';
import { counterName } from './readability';
import { useLifeShown } from './HitFx';

const MANA_KEYS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;
const STARTING_LIFE = 40;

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
        <span className="wt-turn-n">{mulligan ? 'MULLIGANS' : `TURN ${view.turn}`}</span>
        <span className={cx('wt-turn-who', myTurn && !mulligan && 'wt-turn-mine')}>
          {mulligan ? 'Choose your opening hand' : myTurn ? `Your turn ${pv?.turnsTaken ?? ''}`.trim() : `${pv?.name ?? view.activePlayer}'s turn ${pv?.turnsTaken ?? ''}`.trim()}
        </span>
        {!mulligan && !myTurn && view.you && (
          <span className="wt-turn-count muted small" title="How many turns you have taken this game">
            You: {view.players.find((p) => p.id === view.you)?.turnsTaken ?? 0} turns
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
              title={`${STEP_LABELS[s]}${stopSet.has(s) ? ' (you stop here)' : ''}`}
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
  const bg = url
    ? `center / cover no-repeat url("${url}")`
    : tints.length > 1
      ? `conic-gradient(from 200deg, ${[...tints, tints[0]].join(', ')})`
      : `radial-gradient(circle at 35% 30%, ${tints[0] ?? '#9aa3ad'}, #14191b 78%)`;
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
  const frac = Math.max(0, Math.min(1, life / STARTING_LIFE));
  const low = life <= 10;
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

// ------------------------------------------------------------------ mat ----
/** One player's area of the table. `me` = the long mat along the bottom; otherwise an opponent mat across the top. */
export function Mat({ p, me = false }: { p: PlayerView; me?: boolean }) {
  const g = useGame();
  const v = g.view;
  const [cmdOpen, setCmdOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const zoned = useSettings((s) => s.boardLayout) === 'zones';
  const z = v.zones[p.id];
  const isYou = g.you === p.id;
  const isActive = v.activePlayer === p.id;
  const hasPriority = v.priorityPlayer === p.id;
  const thinking = !isYou && v.status !== 'finished' && v.pending && !v.pending.mine && v.pending.player === p.id ? (v.pending.kind === 'priority' && hasPriority && !isActive ? 'has priority' : pendingVerb(v.pending.kind)) : null;
  const hl = g.playerHl[p.id];
  const clk = g.clockFor(p.id);
  const maxCmd = Math.max(0, ...Object.values(p.commanderDamageTaken));
  const trig = contextTrigger(
    () => g.playerMenu(p.id),
    () => p.name,
  );
  const counters = Object.entries(p.counters).filter(([, n]) => n);
  const pool = MANA_KEYS.filter((k) => p.manaPool[k] > 0);
  const cmdObjs = (z?.command ?? []).filter((id) => v.objects[id]);
  const out = p.status !== 'playing';
  const statusText = p.status === 'conceded' ? 'conceded' : p.lossReason && p.lossReason !== p.status ? `${p.status}: ${p.lossReason}` : p.status;
  const atkd = g.attackedBy[p.id];
  const atkCount = (z?.battlefield ?? []).filter((id) => v.objects[id]?.attacking).length;
  const commanderName = p.commanders.map((c) => c.name).join(' & ');

  const chips = (
    <div className="wt-chips">
      <span className="wt-chip" title="Cards in hand">Hand {p.handCount}</span>
      {zoned && !me && <Piles p={p} />}
      {!zoned && (
        <>
          <span className="wt-chip" title="Cards in library">Lib {p.libraryCount}</span>
          <LibraryTop pid={p.id} />
          <button className="wt-chip wt-chip-btn" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'graveyard'); }}>
            GY {z?.graveyard.length ?? 0}
          </button>
          <button className="wt-chip wt-chip-btn" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'exile'); }}>
            Exile {z?.exile.length ?? 0}
          </button>
        </>
      )}
      <button className={cx('wt-chip wt-chip-btn', maxCmd >= 15 && 'wt-chip-warn')} onClick={(e) => { e.stopPropagation(); setCmdOpen(true); }} title="Commander damage taken (click for details)">
        Cmdr dmg {maxCmd}
      </button>
      {commanderThreats(v, p)
        .filter((c) => c.dealt > 0)
        .map((c) => (
          <button key={c.key} className={cx('wt-chip wt-chip-btn wt-chip-cmdr', c.dealt >= 15 && 'wt-chip-warn', c.dealt >= 21 && 'wt-chip-bad')} onClick={(e) => { e.stopPropagation(); setCmdOpen(true); }} title={`${c.name} (${c.owner}) has dealt ${c.dealt} commander damage to ${p.name}`}>
            {c.name.split(',')[0]} {c.dealt}/21
          </button>
        ))}
      {p.poison > 0 && <span className={cx('wt-chip', p.poison >= 8 ? 'wt-chip-bad' : 'wt-chip-warn')} title="Poison counters">Poison {p.poison}</span>}
      {counters.map(([k, n]) => (
        <span key={k} className="wt-chip" title={`${n} ${counterName(k).toLowerCase()} counter${n === 1 ? "" : "s"}`}>
          {counterName(k)} {n}
        </span>
      ))}
      {!me && pool.length > 0 && (
        <span className="pool" title="Mana pool">
          {pool.map((k) => (
            <span key={k} className={`pip pip-md pip-${k === 'C' ? 'c' : k.toLowerCase()}`} title={`${p.manaPool[k]} ${k}`}>
              {p.manaPool[k]}
            </span>
          ))}
        </span>
      )}
      {!isYou && (
        <button className="wt-chip wt-chip-btn" onClick={(e) => { e.stopPropagation(); setZoom(true); }} title="Open this board at full size">
          Zoom
        </button>
      )}
    </div>
  );

  const badges = (
    <>
      {isActive && <span className="wt-badge wt-badge-turn">Turn</span>}
      {thinking ? (
        <span className="wt-badge wt-badge-think" title={v.pending && !v.pending.mine ? v.pending.prompt : undefined}>
          <span className="wt-dots" aria-hidden />
          {thinking}
        </span>
      ) : (
        hasPriority && !isActive && <span className="wt-badge wt-badge-prio">Priority</span>
      )}
      {v.variant?.archenemy === p.id && <span className="wt-badge wt-badge-arch" title="The archenemy sets a scheme in motion each turn. If they lose, everyone else wins together.">Archenemy</span>}
      {v.variant?.kind === 'planechase' && isActive && <span className="wt-badge wt-badge-plane" title="The active player controls the plane and may roll the planar die.">Planar controller</span>}
      {p.isMonarch && <span className="wt-badge wt-badge-gold" title="The monarch draws a card at the end of their turn. Deal combat damage to them to take it.">Monarch</span>}
      {p.hasInitiative && <span className="wt-badge wt-badge-gold" title="Ventures into the Undercity at upkeep. Deal combat damage to them to take it.">Initiative</span>}
      <GraveyardBadges v={v} pid={p.id} />
      {turnLine(p) && <span className="wt-badge wt-badge-turnline" title="This turn so far">{turnLine(p)}</span>}
      {out && <span className="wt-badge wt-badge-bad">{statusText}</span>}
      {clk.connected === false && <span className="wt-badge wt-badge-bad" title="Disconnected">offline</span>}
      {atkCount > 0 && <span className="wt-badge wt-badge-bad">{atkCount} attacking</span>}
      {atkd && <span className="wt-badge wt-badge-bad" title="Creatures attacking this player or their permanents">{attackedByText(atkd, (id) => playerName(v, id))}</span>}
    </>
  );

  const clock = clk.bankMs != null && (
    <span className={cx('wt-clock', clk.running && 'wt-clock-run', (clk.remainingMs ?? Infinity) < 15_000 && clk.running && 'clock-low')} title="Time bank / current decision">
      {clk.running && clk.remainingMs != null ? fmtClock(clk.remainingMs) : fmtClock(clk.bankMs)}
    </span>
  );

  const lifeBtns = isYou && !g.readOnly && (
    <span className="wt-life-btns">
      <button className="btn btn-xs" disabled={!g.can('life').ok} title={g.can('life').ok ? 'Life +1' : g.can('life').why} aria-label="Life +1" onClick={(e) => { e.stopPropagation(); g.manual({ op: 'life', player: p.id, delta: 1 }); }}>
        +
      </button>
      <button className="btn btn-xs" disabled={!g.can('life').ok} title={g.can('life').ok ? 'Life -1' : g.can('life').why} aria-label="Life -1" onClick={(e) => { e.stopPropagation(); g.manual({ op: 'life', player: p.id, delta: -1 }); }}>
        -
      </button>
    </span>
  );

  const command = (p.commanders.length > 0 || cmdObjs.length > 0) && (
    <div className="wt-cmd">
      {p.commanders.map((c) => {
        const obj = c.objectId && v.objects[c.objectId];
        return obj && obj.zone === 'command' ? (
          <CmdSlot key={c.key} id={obj.id} tax={c.tax} />
        ) : (
          <span key={c.key} className="wt-chip" title={`${c.name} is in ${c.zone}${c.tax ? `, tax +${c.tax}` : ''}`}>
            {c.name} ({c.zone}){c.tax ? ` +${c.tax}` : ''}
          </span>
        );
      })}
      {cmdObjs.filter((id) => !p.commanders.some((c) => c.objectId === id)).map((id) => (
        <CmdSlot key={id} id={id} tax={0} />
      ))}
    </div>
  );

  return (
    <section
      className={cx('wt-mat', me ? 'wt-mat-me' : 'wt-mat-opp', 'seat', me ? 'pos-me' : 'pos-opp', isYou && 'seat-you', isActive && 'wt-mat-active', hasPriority && 'wt-mat-prio', thinking && 'wt-mat-thinking', out && 'seat-out', hl && 'hl-' + hl, atkd && 'wt-mat-attacked')}
      data-player={p.id}
      {...trig}
    >
      <header className="wt-id" onClick={() => g.onPlayerClick(p.id)} title={hl ? 'Click to select this player' : undefined}>
        <div className="wt-id-top">
          <Portrait p={p} size={me ? 64 : 46} />
          <div className="wt-id-text">
            <strong className="wt-name">
              {p.name}
              {isYou && <span className="wt-you">you</span>}
            </strong>
            {commanderName && <span className="wt-cmdr-name" title={commanderName}>{commanderName}</span>}
          </div>
          <LifeOrb p={p} big={me} />
          {lifeBtns}
        </div>
        <div className="wt-badges">
          {badges}
          {clock}
        </div>
        {chips}
        {me && command}
      </header>
      <div className={cx('wt-field', zoned && 'wt-field-zoned')}>
        {!me && command}
        {!me && <KnownHand pid={p.id} />}
        {zoned ? (
          <div className="wt-zoned">
            <ZonedBattlefield pid={p.id} />
            {me && <Piles p={p} />}
          </div>
        ) : (
          <Battlefield pid={p.id} />
        )}
      </div>
      {cmdOpen && <CommanderDamage p={p} onClose={() => setCmdOpen(false)} />}
      {zoom && (
        <Modal title={`${p.name}: battlefield`} onClose={() => setZoom(false)} wide>
          <div className="seat seat-zoom" style={{ ['--sw' as string]: '104px', ['--sh' as string]: '146px' }}>
            {zoned ? <ZonedBattlefield pid={p.id} /> : <Battlefield pid={p.id} />}
          </div>
        </Modal>
      )}
    </section>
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
  return (
    <div className={cx('wt-hand', drop.over && 'drop-over')} aria-label="Your hand" style={{ ['--n' as string]: n }} {...drop.props}>
      {ids.map((id, i) => {
        const off = i - (n - 1) / 2;
        return (
          <div key={id} className="wt-hand-slot" style={{ ['--rot' as string]: `${off * spread}deg`, ['--drop' as string]: `${Math.abs(off) * Math.abs(off) * 1}px`, zIndex: i + 1 }}>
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

// ------------------------------------------------------------------ rail + drawer ----
export type DrawerTab = 'log' | 'chat' | 'seen' | 'stats' | 'tools';

const ICONS: Record<DrawerTab, ReactNode> = {
  log: <path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  seen: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  stats: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  tools: <path d="M14.5 6.5l3-3 3 3-3 3M3.5 20.5l10-10M7 3v7M3.5 6.5h7" />,
};
const TAB_LABEL: Record<DrawerTab, string> = { log: 'Game log', chat: 'Chat', seen: 'Cards you have seen', stats: 'Game stats', tools: 'Table tools' };

export function SideRail({ open, onOpen, chatCount, seenCount = 0, showTools, only }: { only?: DrawerTab[]; open: DrawerTab | null; onOpen(t: DrawerTab | null): void; chatCount: number; seenCount?: number; showTools: boolean }) {
  const tabs: DrawerTab[] = only ?? (showTools ? ['log', 'chat', 'seen', 'stats', 'tools'] : ['log', 'chat', 'stats']);
  return (
    <nav className="wt-rail" aria-label="Side panels">
      {tabs.map((t) => (
        <button key={t} className={cx('wt-rail-btn', open === t && 'wt-rail-on')} aria-pressed={open === t} aria-label={t === 'chat' && chatCount ? `${TAB_LABEL[t]} (${chatCount})` : TAB_LABEL[t]} title={TAB_LABEL[t]} onClick={() => onOpen(open === t ? null : t)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
            {ICONS[t]}
          </svg>
          {t === 'chat' && chatCount > 0 && <span className="wt-rail-n">{chatCount > 99 ? '99+' : chatCount}</span>}
          {t === 'seen' && seenCount > 0 && <span className="wt-rail-n wt-rail-n-soft">{seenCount > 99 ? '99+' : seenCount}</span>}
        </button>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------------ themes ----
const THEME_INFO: Record<TableTheme, { name: string; note: string }> = {
  starfall: { name: 'Starfall', note: 'Indigo night with violet glow (default)' },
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
