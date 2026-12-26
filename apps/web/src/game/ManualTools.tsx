// Cockatrice-style manual tools: context-menu builders, toolbar, token picker, zone viewer.
import { useMemo, useState } from 'react';
import { FORMATS, type CardView, type GameView, type ManualOp, type ObjectId, type PlayerId, type ZoneName } from '@commandery/shared';
import { askNumber, askText, type MenuItem } from '../components/Dialogs';
import { askKeyword } from './KeywordDialog';
import { counterName } from './readability';
import { Modal } from '../components/Modal';
import { CardFrame, displayFromToken } from '../components/CardFrame';
import { hoverProps, usePreview } from '../components/Preview';
import { useTokens } from '../lib/data';
import { CardTile } from './BFCard';
import { useGame } from './ctx';
import { CardPicker } from './DecisionPanel';
import { MANUAL_WHY, RATED_WHY } from './manualRules';

export interface ManualCtx {
  view: GameView;
  you: PlayerId | null;
  allowed: boolean;
  why: string;
  /** Per-tool availability (rated games allow only a few tools outside manual resolution). */
  can(op: ManualOp['op']): { ok: boolean; why?: string };
  op(op: ManualOp): void;
  startAttach(card: ObjectId): void;
}

export { MANUAL_WHY };

/** Which manual op a menu item performs, from its label. */
function opOfLabel(label: string): ManualOp['op'] | null {
  if (/^(Move to|Exile|Library|Battlefield|Command zone)/.test(label)) return 'move';
  if (/^(Tap|Untap)$/.test(label)) return 'tap';
  if (/^Poison|^Add player counter/.test(label)) return 'counter';
  if (/counter/i.test(label)) return 'counter';
  if (/^Life/.test(label)) return 'life';
  if (label === 'Transform') return 'transform';
  if (label === 'Turn face up') return 'turnFaceUp';
  if (/^(Attach|Unattach)/.test(label)) return 'attach';
  if (label === 'Create copy token') return 'createCopyToken';
  if (/: -?\d+( +\(\+1\))?$|: -1$/.test(label)) return 'commanderDamage';
  return null;
}

/** Disable (with the reason) the menu items whose tool is not allowed right now, so nothing is click-then-refuse. */
export function gateItems(c: ManualCtx, items: MenuItem[]): MenuItem[] {
  return items.map((it) => {
    if (it.header || it.separator || !it.label || it.disabled) return it;
    const op = opOfLabel(it.label);
    if (!op) return it;
    const r = c.can(op);
    return r.ok ? it : { ...it, disabled: true, title: r.why };
  });
}

export function objectMenu(c: ManualCtx, o: CardView): MenuItem[] {
  return gateItems(c, objectMenuRaw(c, o));
}

function objectMenuRaw(c: ManualCtx, o: CardView): MenuItem[] {
  const d = !c.allowed;
  const t = c.allowed ? undefined : c.why;
  const mv = (label: string, to: ZoneName, extra: Partial<Extract<ManualOp, { op: 'move' }>> = {}): MenuItem => ({
    label,
    disabled: d || o.zone === to && !extra.position && !extra.faceDown && !extra.tapped,
    title: t,
    onClick: () => c.op({ op: 'move', card: o.id, to, ...extra }),
  });
  const items: MenuItem[] = [{ header: true, label: o.name ?? 'Card' }];
  items.push(
    mv('Move to hand', 'hand'),
    mv('Move to graveyard', 'graveyard'),
    mv('Exile', 'exile'),
    mv('Exile face down', 'exile', { faceDown: true }),
    mv('Library (top)', 'library', { position: 'top' }),
    mv('Library (bottom)', 'library', { position: 'bottom' }),
    mv('Battlefield', 'battlefield'),
    mv('Battlefield (tapped)', 'battlefield', { tapped: true }),
    mv('Command zone', 'command'),
    { separator: true },
  );
  if (o.zone === 'battlefield') {
    items.push({ label: o.tapped ? 'Untap' : 'Tap', disabled: d, title: t, onClick: () => c.op({ op: 'tap', card: o.id, tapped: !o.tapped }) });
  }
  const tgt = { kind: 'object', id: o.id } as const;
  if (o.zone !== 'battlefield') {
    // counters / transform / attach only make sense for permanents
    if (o.faceDown) items.push({ label: 'Turn face up', disabled: d, title: t, onClick: () => c.op({ op: 'turnFaceUp', card: o.id }) });
    items.push({
      label: 'Create copy token',
      disabled: d || (!o.cardId && !o.isToken),
      title: t,
      onClick: async () => {
        const n = await askNumber('How many copies?', 1, 1, 20);
        if (n) c.op({ op: 'createCopyToken', of: o.id, count: n });
      },
    });
    return items;
  }
  items.push(
    { label: '+1 +1/+1 counter', disabled: d, title: t, onClick: () => c.op({ op: 'counter', target: tgt, counter: '+1/+1', delta: 1 }) },
    { label: '-1 +1/+1 counter', disabled: d || !(o.counters['+1/+1'] ?? o.counters['P1P1']), title: t, onClick: () => c.op({ op: 'counter', target: tgt, counter: o.counters['P1P1'] ? 'P1P1' : '+1/+1', delta: -1 }) },
  );
  for (const [k, n] of Object.entries(o.counters)) {
    if (k === '+1/+1' || k === 'P1P1' || !n) continue;
    items.push(
      { label: `+1 ${counterName(k).toLowerCase()} counter`, disabled: d, title: t, onClick: () => c.op({ op: 'counter', target: tgt, counter: k, delta: 1 }) },
      { label: `-1 ${counterName(k).toLowerCase()} counter`, disabled: d, title: t, onClick: () => c.op({ op: 'counter', target: tgt, counter: k, delta: -1 }) },
    );
  }
  items.push({
    label: 'Add counter...',
    disabled: d,
    title: t,
    onClick: async () => {
      const name = await askText('Counter name (e.g. loyalty, charge, -1/-1)', 'charge');
      if (!name) return;
      const n = await askNumber(`How many ${name} counters? (negative removes)`, 1, -99, 99);
      if (n) c.op({ op: 'counter', target: tgt, counter: name, delta: n });
    },
  });
  if (o.zone === 'battlefield') {
    items.push({
      label: 'Give or remove a keyword...',
      disabled: d,
      title: t,
      onClick: async () => {
        const r = await askKeyword(o.name ?? 'Permanent', o.keywords);
        if (r) c.op({ op: 'keyword', card: o.id, keyword: r.keyword, until: r.until, remove: r.remove || undefined });
      },
    });
  }
  items.push({ separator: true });
  items.push({ label: 'Transform', disabled: d, title: t, onClick: () => c.op({ op: 'transform', card: o.id }) });
  if (o.faceDown) items.push({ label: 'Turn face up', disabled: d, title: t, onClick: () => c.op({ op: 'turnFaceUp', card: o.id }) });
  if (o.zone === 'battlefield') {
    items.push({ label: 'Attach to... (click a permanent)', disabled: d, title: t, onClick: () => c.startAttach(o.id) });
    if (o.attachedTo) items.push({ label: 'Unattach', disabled: d, title: t, onClick: () => c.op({ op: 'attach', card: o.id, to: null }) });
  }
  items.push({
    label: 'Create copy token',
    disabled: d || !o.cardId && !o.isToken,
    title: t,
    onClick: async () => {
      const n = await askNumber('How many copies?', 1, 1, 20);
      if (n) c.op({ op: 'createCopyToken', of: o.id, count: n });
    },
  });
  return items;
}

export function playerMenu(c: ManualCtx, pid: PlayerId): MenuItem[] {
  return gateItems(c, playerMenuRaw(c, pid));
}

function playerMenuRaw(c: ManualCtx, pid: PlayerId): MenuItem[] {
  const d = !c.allowed;
  const t = c.allowed ? undefined : c.why;
  const p = c.view.players.find((x) => x.id === pid);
  const items: MenuItem[] = [{ header: true, label: p?.name ?? pid }];
  for (const n of [1, -1, 5, -5]) {
    items.push({ label: `Life ${n > 0 ? '+' : ''}${n}`, disabled: d, title: t, onClick: () => c.op({ op: 'life', player: pid, delta: n }) });
  }
  items.push({
    label: 'Life +/- ...',
    disabled: d,
    title: t,
    onClick: async () => {
      const n = await askNumber('Change life by (negative to lose)', -1, -999, 999);
      if (n) c.op({ op: 'life', player: pid, delta: n });
    },
  });
  items.push({ separator: true });
  const ptgt = { kind: 'player', id: pid } as const;
  items.push(
    { label: 'Poison +1', disabled: d, title: t, onClick: () => c.op({ op: 'counter', target: ptgt, counter: 'poison', delta: 1 }) },
    { label: 'Poison -1', disabled: d || !p?.poison, title: t, onClick: () => c.op({ op: 'counter', target: ptgt, counter: 'poison', delta: -1 }) },
    {
      label: 'Add player counter...',
      disabled: d,
      title: t,
      onClick: async () => {
        const name = await askText('Counter name (energy, experience, rad ...)', 'energy');
        if (!name) return;
        const n = await askNumber(`Change ${name} by`, 1, -99, 99);
        if (n) c.op({ op: 'counter', target: ptgt, counter: name, delta: n });
      },
    },
  );
  if (!FORMATS[c.view.format].commanderDamageLethal) return items;
  items.push({ separator: true }, { header: true, label: 'Commander damage' });
  for (const pl of c.view.players) {
    for (const cm of pl.commanders) {
      if (pl.id === pid && c.view.players.length > 1) continue;
      const cur = p?.commanderDamageTaken[cm.key] ?? 0;
      items.push(
        { label: `${cm.name}: ${cur}  (+1)`, disabled: d, title: t, onClick: () => c.op({ op: 'commanderDamage', player: pid, commanderKey: cm.key, delta: 1 }) },
        { label: `${cm.name}: -1`, disabled: d || cur <= 0, title: t, onClick: () => c.op({ op: 'commanderDamage', player: pid, commanderKey: cm.key, delta: -1 }) },
      );
    }
  }
  return items;
}

export function ManualToolbar() {
  const g = useGame();
  const [tokens, setTokens] = useState(false);
  const [open, setOpen] = useState(false);
  if (g.readOnly || !g.you) return null;
  const btn = (label: string, op: ManualOp['op'], onClick: () => void, tip?: string) => {
    const r = g.can(op);
    return (
      <button className="btn btn-sm" disabled={!r.ok} title={r.ok ? tip : r.why} onClick={onClick}>
        {label}
      </button>
    );
  };
  const rated = g.rated === true && !g.resolving;
  return (
    <div className="toolbar" role="toolbar" aria-label="Manual table tools">
      <button className="toolbar-title toolbar-toggle" onClick={() => setOpen(!open)} aria-expanded={open} title={g.manualAllowed ? (rated ? RATED_WHY : 'Manual tools enabled') : g.manualWhy}>
        Table tools {open ? '▾' : '▸'}
      </button>
      {open && rated && <div className="muted small toolbar-note">Rated game: only tap, attach, transform, reveal and notes work here; the rest are unlocked while a manual effect is resolving.</div>}
      {open && <>
      {btn('Draw', 'draw', async () => {
        const n = await askNumber('Draw how many cards?', 1, 1, 50);
        if (n) g.manual({ op: 'draw', count: n });
      })}
      {btn('Mill', 'mill', async () => {
        const n = await askNumber('Mill how many cards?', 1, 1, 100);
        if (n) g.manual({ op: 'mill', count: n });
      })}
      {btn('Shuffle', 'shuffle', () => g.manual({ op: 'shuffle' }))}
      {btn('Look at top...', 'lookAtTop', async () => {
        const n = await askNumber('Look at how many cards from the top?', 3, 1, 50);
        if (n) g.manual({ op: 'lookAtTop', count: n });
      })}
      {btn('Search library', 'searchLibrary', () => g.manual({ op: 'searchLibrary' }))}
      {btn('Token...', 'createToken', () => setTokens(true))}
      {btn('Untap all', 'untapAll', () => g.manual({ op: 'untapAll' }))}
      {btn('Note', 'note', async () => {
        const t = await askText('Add a note to the game log');
        if (t) g.manual({ op: 'note', text: t });
      })}
      </>}
      {tokens && <TokenPicker onClose={() => setTokens(false)} />}
    </div>
  );
}

export function TokenPicker({ onClose }: { onClose: () => void }) {
  const g = useGame();
  const { data, error } = useTokens();
  const [q, setQ] = useState('');
  const [count, setCount] = useState(1);
  const [tapped, setTapped] = useState(false);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const all = data ?? [];
    const f = k ? all.filter((t) => t.name.toLowerCase().includes(k) || t.typeLine.toLowerCase().includes(k) || `${t.power}/${t.toughness}`.includes(k)) : all;
    return f.slice(0, 80);
  }, [data, q]);
  return (
    <Modal title="Create token" onClose={onClose} wide>
      <div className="row gap" style={{ marginBottom: 8 }}>
        <input className="input grow" autoFocus placeholder="Search tokens (name, type, 1/1)..." value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="row gap small">
          Count
          <input className="input" type="number" min={1} max={50} value={count} style={{ width: 64 }} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
        </label>
        <label className="row gap small">
          <input type="checkbox" checked={tapped} onChange={(e) => setTapped(e.target.checked)} /> Tapped
        </label>
      </div>
      {error && <div className="error-box">Could not load tokens: {error}</div>}
      {!data && !error && <div className="muted">Loading tokens...</div>}
      <div className="token-grid">
        {list.map((t) => (
          <button
            key={t.id}
            className="token-row"
            {...hoverProps(displayFromToken(t))}
            onClick={() => {
              g.manual({ op: 'createToken', tokenScript: t.id, count, tapped });
              onClose();
            }}
          >
            <span className="token-name">{t.name}</span>
            <span className="muted small">
              {t.power != null ? `${t.power}/${t.toughness} ` : ''}
              {t.typeLine}
            </span>
            {t.oracle ? <span className="token-oracle small">{t.oracle}</span> : null}
          </button>
        ))}
        {data && !list.length && <div className="muted">No matching tokens.</div>}
      </div>
    </Modal>
  );
}

export function ZoneViewer({ pid, zone, onClose }: { pid: PlayerId; zone: 'graveyard' | 'exile' | 'library' | 'command'; onClose: () => void }) {
  const g = useGame();
  const z = g.view.zones[pid];
  const p = g.view.players.find((x) => x.id === pid);
  const ids = zone === 'library' ? (z?.libraryTopKnown ? [z.libraryTopKnown] : []) : ((z?.[zone] ?? []) as ObjectId[]);
  // a card you may play from here acts and gets out of the way; a card you may choose is marked; anything else opens large to read
  const pick = (id: ObjectId) => {
    const hl = g.hl[id];
    const o = g.view.objects[id];
    if (hl === 'playable' || hl === 'unaffordable') {
      onClose();
      g.onObjectClick(id);
    } else if (hl === 'legal' || hl === 'target' || hl === 'selected') g.onObjectClick(id);
    else if (o) usePreview.getState().pin(g.cardOf(o));
  };
  const shown = [...ids].reverse().filter((id) => g.view.objects[id]); // top first
  return (
    <Modal title={`${p?.name ?? pid}: ${zone === 'command' ? 'command zone' : zone} (${zone === 'library' ? p?.libraryCount : ids.length})`} onClose={onClose} wide>
      {zone === 'library' && <div className="muted small">Library order is hidden. {z?.libraryTopKnown ? 'The top card is known:' : ''}</div>}
      {!shown.length && <div className="muted">Nothing here.</div>}
      <CardPicker ids={shown} onPick={pick} />
    </Modal>
  );
}
