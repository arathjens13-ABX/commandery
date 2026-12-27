import { useState } from 'react';
import { FORMATS, type GameView, type LegalAction, type PlayerView } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { contextTrigger } from '../components/Dialogs';
import { Modal } from '../components/Modal';
import { cx, fmtClock } from '../lib/util';
import { useSettings } from '../lib/settings';
import { ManaCost } from '../components/ManaCost';
import { CardTile, Battlefield } from './BFCard';
import { CommanderPortrait } from '../lobby/visuals';
import { useGame } from './ctx';
import { groupBattlefield, playerName } from './helpers';
import { attackedByText } from './combat';
import { KnownHand, LibraryTop } from './Reveals';
import { ShownLife } from './HitFx';
import { playerMarks } from './playerMarks';
import { CommandSpot, OppCommanders } from './CommandSpot';

const MANA_KEYS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

/** The most damage a player took from one commander; null in formats where it does not matter. */
export const worstCommanderDamage = (v: GameView, p: PlayerView): number | null => (FORMATS[v.format].commanderDamageLethal ? Math.max(0, ...Object.values(p.commanderDamageTaken)) : null);

/** Opposing commanders that can deal commander damage to `p`, with their damage so far and current power. */
export function commanderThreats(v: GameView, p: PlayerView): { key: string; name: string; owner: string; dealt: number; power: number | null }[] {
  return v.players.flatMap((pl) =>
    pl.id === p.id
      ? []
      : pl.commanders.map((c) => {
          const o = c.objectId ? v.objects[c.objectId] : undefined;
          return { key: c.key, name: c.name, owner: pl.name, dealt: p.commanderDamageTaken[c.key] ?? 0, power: o && o.zone === 'battlefield' && o.power != null ? o.power : null };
        }),
  );
}

export function CommanderDamage({ p, onClose }: { p: PlayerView; onClose: () => void }) {
  const g = useGame();
  const threats = commanderThreats(g.view, p);
  const extra = Object.entries(p.commanderDamageTaken).filter(([k, n]) => n > 0 && !threats.some((t) => t.key === k));
  const can = g.can('commanderDamage');
  const canLife = g.can('life');
  const add = (key: string, n: number, alsoLife: boolean) => {
    g.manual({ op: 'commanderDamage', player: p.id, commanderKey: key, delta: n });
    if (alsoLife) g.manual({ op: 'life', player: p.id, delta: -n });
  };
  return (
    <Modal title={`Commander damage to ${p.name}`} onClose={onClose} wide>
      <p className="muted small">21 from the same commander and the player loses. Combat damage from commanders is counted automatically. Use these when you play it out by hand. "Hit" adds the commander's power as commander damage and takes the same life.</p>
      <div className="cmdd">
        {threats.map((c) => {
          const pct = Math.min(100, (c.dealt / 21) * 100);
          return (
            <div key={c.key} className={cx('cmdd-row', c.dealt >= 21 && 'cmdd-dead', c.dealt >= 15 && c.dealt < 21 && 'cmdd-warn')}>
              <div className="cmdd-name">
                <strong>{c.name}</strong>
                <span className="muted small">{c.owner}</span>
              </div>
              <div className="cmdd-bar" role="meter" aria-valuemin={0} aria-valuemax={21} aria-valuenow={c.dealt} aria-label={`${c.name}: ${c.dealt} of 21`}>
                <span style={{ width: pct + '%' }} />
                <b>{c.dealt} / 21</b>
              </div>
              <div className="cmdd-btns">
                <button className="btn btn-sm" disabled={!can.ok || c.dealt <= 0} title={can.why ?? 'Remove 1 commander damage'} onClick={() => add(c.key, -1, false)}>
                  −1
                </button>
                <button className="btn btn-sm" disabled={!can.ok} title={can.why ?? 'Add 1 commander damage'} onClick={() => add(c.key, 1, false)}>
                  +1
                </button>
                {c.power != null && c.power > 0 && (
                  <button className="btn btn-sm btn-primary" disabled={!can.ok || !canLife.ok} title={can.why ?? canLife.why ?? `Add ${c.power} commander damage and lose ${c.power} life`} onClick={() => add(c.key, c.power!, true)}>
                    Hit for {c.power}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {extra.map(([k, n]) => (
          <div key={k} className="cmdd-row">
            <div className="cmdd-name">
              <strong>{k}</strong>
            </div>
            <div className="cmdd-bar">
              <span style={{ width: Math.min(100, (n / 21) * 100) + '%' }} />
              <b>{n} / 21</b>
            </div>
          </div>
        ))}
        {!threats.length && !extra.length && <p className="muted">No opposing commanders.</p>}
      </div>
    </Modal>
  );
}

export function CmdSlot({ id, tax }: { id: string; tax: number }) {
  const g = useGame();
  const o = g.view.objects[id];
  const art = !useSettings((s) => s.textOnly);
  if (!o) return null;
  const pending = g.view.pending;
  const act = pending?.mine && pending.decision.kind === 'priority' ? pending.decision.actions.find((a): a is Extract<LegalAction, { type: 'cast' }> => a.type === 'cast' && a.card === id) : undefined;
  const hint = act ? (
    <span className={cx('cmd-cast', act.affordable === false && 'cmd-cast-no')} title={act.affordable === false ? 'You cannot pay for this right now' : 'Click to cast'}>
      {act.affordable === false ? "Can't cast yet: " : 'Cast '}
      <ManaCost cost={act.costText.replace(/\s*\(.*?\)\s*/g, '')} size="sm" />
      {tax > 0 ? ` (includes +${tax} tax)` : ''}
    </span>
  ) : tax > 0 ? (
    <span className="cmd-cast muted">+{tax} tax</span>
  ) : null;
  return (
    <div className="cmd-slot">
      <CardTile id={id} size="sm" variant={art ? 'card' : 'chip'} extraClass="cmd-tile" extra={art ? undefined : hint} />
      {art && hint}
    </div>
  );
}

export function PlayerBoard({ p, pos, summary = false }: { p: PlayerView; pos: string; summary?: boolean }) {
  const g = useGame();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [open, setOpen] = useState(!summary);
  const v = g.view;
  const z = v.zones[p.id];
  const isYou = g.you === p.id;
  const isActive = v.activePlayer === p.id;
  const hasPriority = v.priorityPlayer === p.id;
  const hl = g.playerHl[p.id];
  const clk = g.clockFor(p.id);
  const maxCmd = worstCommanderDamage(v, p);
  const trig = contextTrigger(
    () => g.playerMenu(p.id),
    () => p.name,
  );
  const pendingPlayer = v.pending?.player === p.id;
  const pool = MANA_KEYS.filter((k) => p.manaPool[k] > 0);
  const cmdObjs = (z?.command ?? []).filter((id) => v.objects[id]);
  const inCommand = p.commanders.some((c) => c.objectId && v.objects[c.objectId]?.zone === 'command');
  const bf = groupBattlefield(v, p.id);
  const out = p.status !== 'playing';
  const statusText = p.status === 'conceded' ? 'conceded' : p.lossReason && p.lossReason !== p.status ? `${p.status}: ${p.lossReason}` : p.status;
  const atkd = g.attackedBy[p.id];
  const delta = g.lifeDelta[p.id];
  const atkCount = bf.creatures.filter((id) => v.objects[id]?.attacking).length;
  return (
    <section
      className={cx('seat', 'pos-' + pos, isYou && 'seat-you', isActive && 'seat-active', out && 'seat-out', hl && 'hl-' + hl, summary && 'seat-summary')}
      data-player={p.id}
      {...trig}
    >
      <header className="seat-head" onClick={() => g.onPlayerClick(p.id)} title={hl ? 'Click to select this player' : undefined}>
        <div className="seat-row1">
          <span className={cx('dot', hasPriority && 'dot-prio')} title={hasPriority ? 'Has priority' : pendingPlayer ? 'Decision pending' : ''} />
          <strong className="seat-nm">{p.name}</strong>
          {isYou && <span className="badge">you</span>}
          {isActive && <span className="badge badge-active">turn</span>}
          {out && <span className="badge badge-bad">{statusText}</span>}
          {clk.connected === false && <span className="badge badge-bad" title="Disconnected">offline</span>}
          {atkCount > 0 && <span className="badge badge-bad">{atkCount} attacking</span>}
          {atkd && <span className="badge badge-bad" title="Creatures attacking this player or their permanents">{attackedByText(atkd, (id) => playerName(v, id))}</span>}
          <span className="grow" />
          <div className="life" title="Life total (right-click for tools)">
            <ShownLife p={p} />
            {delta ? <span className={cx('life-delta', delta < 0 ? 'neg' : 'pos')} aria-hidden>{delta > 0 ? '+' : ''}{delta}</span> : null}
          </div>
          {isYou && !g.readOnly && (
            <span className="life-btns">
              <button className="btn btn-xs" disabled={!g.can('life').ok} title={g.can('life').ok ? 'Life +1' : g.can('life').why} onClick={(e) => { e.stopPropagation(); g.manual({ op: 'life', player: p.id, delta: 1 }); }}>
                +
              </button>
              <button className="btn btn-xs" disabled={!g.can('life').ok} title={g.can('life').ok ? 'Life -1' : g.can('life').why} onClick={(e) => { e.stopPropagation(); g.manual({ op: 'life', player: p.id, delta: -1 }); }}>
                -
              </button>
            </span>
          )}
        </div>
        <div className="seat-row2">
          <span className="zone-chip" title="Cards in hand">Hand {p.handCount}</span>
          <span className="zone-chip" title="Cards in library">Lib {p.libraryCount}</span>
          <LibraryTop pid={p.id} />
          <button className="zone-chip btn-link" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'graveyard'); }}>
            Graveyard {z?.graveyard.length ?? 0}
          </button>
          <button className="zone-chip btn-link" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'exile'); }}>
            Exile {z?.exile.length ?? 0}
          </button>
          {maxCmd !== null && <button className={cx('zone-chip btn-link', maxCmd >= 15 && 'zone-warn')} onClick={(e) => { e.stopPropagation(); setCmdOpen(true); }} {...explains('commanderDamage', { note: 'This is the most taken from one commander. Click for details.' })}>
            Cmdr dmg {maxCmd}
          </button>}
          {playerMarks(p).map((m) => (
            <span key={m.say} className={cx('badge', m.tone && `badge-${m.tone}`)} data-mark={m.id}>
              {m.id ? <Explain id={m.id} note={m.note}>{m.say}</Explain> : m.say}
            </span>
          ))}
          {clk.bankMs != null && (
            <span className={cx('clock', clk.running && 'clock-run', (clk.remainingMs ?? Infinity) < 15_000 && clk.running && 'clock-low')} title="Time bank / current decision">
              {clk.running && clk.remainingMs != null ? fmtClock(clk.remainingMs) : fmtClock(clk.bankMs)}
            </span>
          )}
          {pool.length > 0 && (
            <span className="pool" title="Mana pool">
              {pool.map((k) => (
                <span key={k} className={`pip pip-md pip-${k === 'C' ? 'c' : k.toLowerCase()}`} title={`${p.manaPool[k]} ${k}`}>
                  {p.manaPool[k]}
                </span>
              ))}
            </span>
          )}
          {!isYou && (
            <button className="zone-chip btn-link" onClick={(e) => { e.stopPropagation(); setZoom(true); }} title="Open this board at full size">
              Zoom board
            </button>
          )}
          {summary && (
            <button className="btn btn-sm seat-toggle" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} aria-expanded={open}>
              {open ? 'Hide board' : `Board (${bf.creatures.length} cr, ${bf.lands.length} ld, ${bf.other.length} other)`}
            </button>
          )}
        </div>
        {p.commanders.length > 0 && (
          <div className="seat-cmd">
            {pos === 'me' && inCommand && <CommandSpot p={p} row />}
            {pos !== 'me' && <OppCommanders p={p} row />}
            {pos === 'me' && !inCommand && p.commanders.map((c) => {
              const obj = c.objectId && v.objects[c.objectId];
              return obj && obj.zone === 'command' ? (
                <CmdSlot key={c.key} id={obj.id} tax={c.tax} />
              ) : (
                <span key={c.key} className="badge" title={`${c.name} is in ${c.zone}${c.tax ? `, tax +${c.tax}` : ''}`}>
                  {c.name} ({c.zone}){c.tax ? ` +${c.tax}` : ''}
                </span>
              );
            })}
            {cmdObjs.filter((id) => !p.commanders.some((c) => c.objectId === id)).map((id) => (
              <CmdSlot key={id} id={id} tax={0} />
            ))}
          </div>
        )}
      </header>
      {open && p.id !== g.you && <KnownHand pid={p.id} />}
      {open && <Battlefield pid={p.id} />}
      {cmdOpen && <CommanderDamage p={p} onClose={() => setCmdOpen(false)} />}
      {zoom && (
        <Modal title={`${p.name}: battlefield`} onClose={() => setZoom(false)} wide>
          <div className="seat seat-zoom" style={{ ['--sw' as string]: '104px', ['--sh' as string]: '146px' }}>
            <Battlefield pid={p.id} />
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Phone: one compact, tappable chip per opponent so defenders / player targets are always one tap away. */
export function OppStrip({ opps }: { opps: PlayerView[] }) {
  const g = useGame();
  return (
    <div className="opp-strip" aria-label="Opponents">
      {opps.map((p) => {
        const hl = g.playerHl[p.id];
        const maxCmd = worstCommanderDamage(g.view, p);
        const nCreat = groupBattlefield(g.view, p.id).creatures.length;
        return (
          <button key={p.id} className={cx('opp-chip', hl && 'hl-' + hl, p.status !== 'playing' && 'seat-out', g.view.activePlayer === p.id && 'opp-active')} onClick={() => g.onPlayerClick(p.id)} data-player={p.id}>
            <span className="opp-name">{p.name}</span>
            <span className="opp-life"><ShownLife p={p} /></span>
            {p.commanders.length > 0 && <CommanderPortrait names={p.commanders.filter((c) => !c.signatureOf).map((c) => c.name)} size="xs" className="opp-art" />}
            {p.commanders.length > 0 && <span className="opp-cmdr">{p.commanders.filter((c) => !c.signatureOf).map((c) => c.name.split(',')[0]).join(' & ')}</span>}
            <span className="opp-meta">
              <span>Hand {p.handCount}</span>
              <span>Creatures {nCreat}</span>
              {maxCmd ? <span>Cmdr dmg {maxCmd}</span> : null}
              {g.attackedBy[p.id] ? <span>Attacked by {g.attackedBy[p.id]!.count}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
