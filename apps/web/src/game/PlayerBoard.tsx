import { useState } from 'react';
import type { LegalAction, PlayerView } from '@commandery/shared';
import { contextTrigger } from '../components/Dialogs';
import { Modal } from '../components/Modal';
import { cx, fmtClock } from '../lib/util';
import { useImageSet } from '../cards/images';
import { ManaCost } from '../components/ManaCost';
import { CardTile, Battlefield } from './BFCard';
import { useGame } from './ctx';
import { groupBattlefield, playerName } from './helpers';
import { attackedByText } from './combat';
import { KnownHand, LibraryTop } from './Reveals';
import { counterName } from './readability';

const MANA_KEYS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

export function CommanderDamage({ p, onClose }: { p: PlayerView; onClose: () => void }) {
  const g = useGame();
  const nameOf = (key: string) => {
    for (const pl of g.view.players) {
      const c = pl.commanders.find((x) => x.key === key);
      if (c) return `${c.name} (${pl.name})`;
    }
    return key;
  };
  const rows = Object.entries(p.commanderDamageTaken).filter(([, n]) => n > 0);
  const all = g.view.players.flatMap((pl) => pl.commanders.filter((c) => c.key !== undefined && pl.id !== p.id).map((c) => ({ key: c.key, name: `${c.name} (${pl.name})` })));
  return (
    <Modal title={`Commander damage to ${p.name}`} onClose={onClose}>
      <table className="tbl">
        <thead>
          <tr>
            <th>Commander</th>
            <th>Damage</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {all.map((c) => {
            const n = p.commanderDamageTaken[c.key] ?? 0;
            return (
              <tr key={c.key}>
                <td>{c.name}</td>
                <td className={cx('num', n >= 21 && 'bad')}>{n} / 21</td>
                <td>
                  <button className="btn btn-sm" disabled={!g.can('commanderDamage').ok} title={g.can('commanderDamage').why ?? ''} onClick={() => g.manual({ op: 'commanderDamage', player: p.id, commanderKey: c.key, delta: 1 })}>
                    +1
                  </button>{' '}
                  <button className="btn btn-sm" disabled={!g.can('commanderDamage').ok || n <= 0} title={g.can('commanderDamage').why ?? ''} onClick={() => g.manual({ op: 'commanderDamage', player: p.id, commanderKey: c.key, delta: -1 })}>
                    -1
                  </button>
                </td>
              </tr>
            );
          })}
          {rows.filter(([k]) => !all.some((a) => a.key === k)).map(([k, n]) => (
            <tr key={k}>
              <td>{nameOf(k)}</td>
              <td className="num">{n} / 21</td>
              <td />
            </tr>
          ))}
          {!all.length && (
            <tr>
              <td colSpan={3} className="muted">
                No opposing commanders.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Modal>
  );
}

export function CmdSlot({ id, tax }: { id: string; tax: number }) {
  const g = useGame();
  const o = g.view.objects[id];
  const d = o ? g.cardOf(o) : null;
  const set = useImageSet(d && !d.hidden ? d.image : undefined);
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
      <CardTile id={id} size="sm" variant={set ? 'card' : 'chip'} extraClass="cmd-tile" extra={set ? undefined : hint} />
      {set && hint}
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
  const maxCmd = Math.max(0, ...Object.values(p.commanderDamageTaken));
  const trig = contextTrigger(
    () => g.playerMenu(p.id),
    () => p.name,
  );
  const pendingPlayer = v.pending?.player === p.id;
  const counters = Object.entries(p.counters).filter(([, n]) => n);
  const pool = MANA_KEYS.filter((k) => p.manaPool[k] > 0);
  const cmdObjs = (z?.command ?? []).filter((id) => v.objects[id]);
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
          {p.isMonarch && <span className="badge badge-gold" title="Monarch">Monarch</span>}
          {p.hasInitiative && <span className="badge badge-gold" title="Initiative">Initiative</span>}
          {out && <span className="badge badge-bad">{statusText}</span>}
          {clk.connected === false && <span className="badge badge-bad" title="Disconnected">offline</span>}
          {atkCount > 0 && <span className="badge badge-bad">{atkCount} attacking</span>}
          {atkd && <span className="badge badge-bad" title="Creatures attacking this player or their permanents">{attackedByText(atkd, (id) => playerName(v, id))}</span>}
          <span className="grow" />
          <div className="life" title="Life total (right-click for tools)">
            {p.life}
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
            GY {z?.graveyard.length ?? 0}
          </button>
          <button className="zone-chip btn-link" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'exile'); }}>
            Exile {z?.exile.length ?? 0}
          </button>
          <button className={cx('zone-chip btn-link', maxCmd >= 15 && 'zone-warn')} onClick={(e) => { e.stopPropagation(); setCmdOpen(true); }} title="Commander damage taken (click for details)">
            Cmdr dmg {maxCmd}
          </button>
          {p.poison > 0 && (
            <span className={cx('badge', p.poison >= 8 ? 'badge-bad' : 'badge-warn')} title="Poison counters">
              Poison {p.poison}
            </span>
          )}
          {counters.map(([k, n]) => (
            <span key={k} className="badge" title={`${n} ${counterName(k).toLowerCase()} counter${n === 1 ? "" : "s"}`}>
              {counterName(k)} {n}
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
            {p.commanders.map((c) => {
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
        const maxCmd = Math.max(0, ...Object.values(p.commanderDamageTaken));
        const nCreat = groupBattlefield(g.view, p.id).creatures.length;
        return (
          <button key={p.id} className={cx('opp-chip', hl && 'hl-' + hl, p.status !== 'playing' && 'seat-out', g.view.activePlayer === p.id && 'opp-active')} onClick={() => g.onPlayerClick(p.id)} data-player={p.id}>
            <span className="opp-name">{p.name}</span>
            <span className="opp-life">{p.life}</span>
            <span className="opp-meta">
              {nCreat} cr · H{p.handCount}
              {maxCmd ? ` · cmd ${maxCmd}` : ''}
              {g.attackedBy[p.id] ? ` · atk by ${g.attackedBy[p.id]!.count}` : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
