// Table kit: the hands-on tools in one panel (library actions, dice and coin, quick tokens, board tools),
// plus the menu behind your library pile. Every action goes through the engine's manual ops, so it is logged
// for everyone and follows the same rules as the context menus (priority, rated-game limits).
import { useState } from 'react';
import type { ManualOp } from '@commandery/shared';
import { askNumber, askText, type MenuItem } from '../components/Dialogs';
import { displayFromToken } from '../components/CardFrame';
import { hoverProps } from '../components/Preview';
import { useTokens } from '../lib/data';
import { loadJSON, saveJSON } from '../lib/storage';
import { cx } from '../lib/util';
import type { GameCtxValue } from './ctx';
import { useGame } from './ctx';
import { TokenPicker } from './ManualTools';
import { RATED_WHY } from './manualRules';

/** Tokens most decks make, in the order players reach for them. Ids are token scripts from tokens.client.json. */
export const QUICK_TOKENS: { id: string; label: string }[] = [
  { id: 'c_a_treasure_sac', label: 'Treasure' },
  { id: 'c_a_clue_draw', label: 'Clue' },
  { id: 'c_a_food_sac', label: 'Food' },
  { id: 'c_a_blood_draw', label: 'Blood' },
  { id: 'c_a_map_sac_explore', label: 'Map' },
  { id: 'w_1_1_soldier', label: 'Soldier 1/1' },
  { id: 'w_1_1_human', label: 'Human 1/1' },
  { id: 'w_1_1_spirit_flying', label: 'Spirit 1/1 fly' },
  { id: 'u_1_1_bird_flying', label: 'Bird 1/1 fly' },
  { id: 'b_2_2_zombie', label: 'Zombie 2/2' },
  { id: 'r_1_1_goblin', label: 'Goblin 1/1' },
  { id: 'g_1_1_saproling', label: 'Saproling 1/1' },
  { id: 'g_1_1_squirrel', label: 'Squirrel 1/1' },
  { id: 'g_1_1_elf_warrior', label: 'Elf Warrior 1/1' },
  { id: 'g_2_2_wolf', label: 'Wolf 2/2' },
  { id: 'g_3_3_beast', label: 'Beast 3/3' },
  { id: 'c_1_1_a_thopter_flying', label: 'Thopter 1/1 fly' },
  { id: 'c_1_1_a_servo', label: 'Servo 1/1' },
  { id: 'w_4_4_angel_flying', label: 'Angel 4/4 fly' },
  { id: 'r_4_4_dragon_flying', label: 'Dragon 4/4 fly' },
];

export const DICE = [4, 6, 8, 10, 12, 20] as const;

const RECENT_KEY = 'commandery.recentTokens.v1';
export function rememberToken(id: string): string[] {
  const cur = loadJSON<string[]>(RECENT_KEY, []).filter((x) => x !== id);
  const next = [id, ...cur].slice(0, 6);
  saveJSON(RECENT_KEY, next);
  return next;
}

/** Library actions, for the library pile's menu and the kit. */
export function libraryItems(g: Pick<GameCtxValue, 'can' | 'manual'>): MenuItem[] {
  const it = (label: string, op: ManualOp['op'], run: () => void | Promise<void>, title?: string): MenuItem => {
    const r = g.can(op);
    return { label, disabled: !r.ok, title: r.ok ? title : r.why, onClick: () => void run() };
  };
  return [
    { header: true, label: 'Your library' },
    it('Draw a card', 'draw', () => g.manual({ op: 'draw', count: 1 })),
    it('Draw cards...', 'draw', async () => {
      const n = await askNumber('Draw how many cards?', 2, 1, 50);
      if (n) g.manual({ op: 'draw', count: n });
    }),
    it('Mill cards...', 'mill', async () => {
      const n = await askNumber('Mill how many cards?', 1, 1, 100);
      if (n) g.manual({ op: 'mill', count: n });
    }),
    it('Look at the top cards...', 'lookAtTop', async () => {
      const n = await askNumber('Look at how many cards from the top? (then put each on top, on the bottom or in the graveyard)', 3, 1, 50);
      if (n) g.manual({ op: 'lookAtTop', count: n });
    }, 'Scry, surveil or just look: arrange them afterwards'),
    it('Reveal the top card', 'revealTop', () => g.manual({ op: 'revealTop' })),
    it('Search your library', 'searchLibrary', () => g.manual({ op: 'searchLibrary' })),
    it('Shuffle', 'shuffle', () => g.manual({ op: 'shuffle' })),
  ];
}

export function TableKit() {
  const g = useGame();
  const [count, setCount] = useState(1);
  const [tapped, setTapped] = useState(false);
  const [more, setMore] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => loadJSON<string[]>(RECENT_KEY, []));
  const { data } = useTokens();
  if (g.readOnly || !g.you) return null;
  const rated = g.rated === true && !g.resolving;
  const btn = (label: string, op: ManualOp['op'], run: () => void | Promise<void>, title?: string, cls?: string) => {
    const r = g.can(op);
    return (
      <button key={label} type="button" className={cx('btn btn-sm', cls)} disabled={!r.ok} title={r.ok ? title : r.why} onClick={() => void run()}>
        {label}
      </button>
    );
  };
  const makeToken = (id: string) => {
    g.manual({ op: 'createToken', tokenScript: id, count, tapped });
    setRecent(rememberToken(id));
  };
  const tokenName = (id: string) => QUICK_TOKENS.find((t) => t.id === id)?.label ?? data?.find((t) => t.id === id)?.name.replace(/ Token$/, '') ?? id;
  const tokenHover = (id: string) => {
    const t = data?.find((x) => x.id === id);
    return t ? hoverProps(displayFromToken(t)) : {};
  };
  const tokCan = g.can('createToken');
  return (
    <div className="kit" aria-label="Table kit">
      {!g.manualAllowed && <p className="muted small kit-note">{g.manualWhy}</p>}
      {g.manualAllowed && rated && <p className="muted small kit-note">{RATED_WHY}</p>}

      <section className="kit-sec">
        <h4 className="kit-h">Library</h4>
        <div className="kit-row">
          {libraryItems(g)
            .filter((m) => !m.header)
            .map((m) => (
              <button key={m.label} type="button" className="btn btn-sm" disabled={m.disabled} title={m.title} onClick={m.onClick}>
                {m.label}
              </button>
            ))}
        </div>
      </section>

      <section className="kit-sec">
        <h4 className="kit-h">Dice and chance</h4>
        <div className="kit-row">
          {btn('Flip a coin', 'roll', () => g.manual({ op: 'roll', sides: 2 }), undefined, 'kit-coin')}
          {DICE.map((n) => btn(`d${n}`, 'roll', () => g.manual({ op: 'roll', sides: n }), `Roll a ${n}-sided die`, 'kit-die'))}
          {btn('d?', 'roll', async () => {
            const n = await askNumber('How many sides?', 100, 2, 1000);
            if (n) g.manual({ op: 'roll', sides: n });
          }, 'Roll a die with any number of sides', 'kit-die')}
          {btn('Random player', 'randomPlayer', () => g.manual({ op: 'randomPlayer' }))}
        </div>
        <p className="muted small">Results go to the game log for everyone.</p>
      </section>

      <section className="kit-sec">
        <h4 className="kit-h">Tokens</h4>
        <div className="kit-row kit-tokopts">
          <label className="row gap small">
            Make
            <input className="input input-sm" type="number" min={1} max={50} value={count} style={{ width: 56 }} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} aria-label="How many tokens" />
          </label>
          <label className="row gap small">
            <input type="checkbox" checked={tapped} onChange={(e) => setTapped(e.target.checked)} /> tapped
          </label>
        </div>
        {recent.length > 0 && (
          <div className="kit-row">
            <span className="muted small">Recent:</span>
            {recent.map((id) => (
              <button key={id} type="button" className="btn btn-sm kit-tok" disabled={!tokCan.ok} title={tokCan.ok ? undefined : tokCan.why} onClick={() => makeToken(id)} {...tokenHover(id)}>
                {tokenName(id)}
              </button>
            ))}
          </div>
        )}
        <div className="kit-row kit-tokgrid">
          {QUICK_TOKENS.map((t) => (
            <button key={t.id} type="button" className="btn btn-sm kit-tok" disabled={!tokCan.ok} title={tokCan.ok ? undefined : tokCan.why} onClick={() => makeToken(t.id)} {...tokenHover(t.id)}>
              {t.label}
            </button>
          ))}
          <button type="button" className="btn btn-sm" disabled={!tokCan.ok} onClick={() => setMore(true)}>
            All tokens...
          </button>
        </div>
      </section>

      <section className="kit-sec">
        <h4 className="kit-h">Board</h4>
        <div className="kit-row">
          {btn('Untap all', 'untapAll', () => g.manual({ op: 'untapAll' }))}
          {btn('Note to the log', 'note', async () => {
            const t = await askText('Add a note to the game log');
            if (t) g.manual({ op: 'note', text: t });
          })}
        </div>
        <p className="muted small">Right-click any card or player for more: move, tap, counters, attach, copy, life and commander damage. Drag cards from your hand or board onto a zone or pile to move them.</p>
      </section>
      {more && <TokenPicker onClose={() => setMore(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ hotkeys ----
/** Table hotkeys, pure so they can be tested: which action a key means. Letters only, no modifiers, not while typing. */
export type TableKey = 'draw' | 'tap' | 'untapAll' | 'graveyard' | 'exile' | 'report';
export function mapTableKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, typing: boolean): TableKey | null {
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key.toLowerCase()) {
    case 'd': return 'draw';
    case 't': return 'tap';
    case 'u': return 'untapAll';
    case 'g': return 'graveyard';
    case 'x': return 'exile';
    case 'r': return 'report';
    default: return null;
  }
}


let hovered: string | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerover', (e) => {
    const el = (e.target as HTMLElement | null)?.closest?.('[data-id]') as HTMLElement | null;
    hovered = el?.dataset.id ?? null;
  });
}

export function runTableKey(k: TableKey, g: GameCtxValue): boolean {
  if (k === 'report') {
    if (!g.report) return false;
    const o = hovered ? g.view.objects[hovered] : undefined;
    g.report(o ? { name: o.name ?? 'Face-down card', cardId: o.cardId, objectId: o.id } : null);
    return true;
  }
  const me = g.you;
  if (!me || g.readOnly) return false;
  switch (k) {
    case 'draw':
      if (g.drawPending) g.drawNow();
      else if (g.can('draw').ok) g.manual({ op: 'draw', count: 1 });
      else return false;
      return true;
    case 'tap': {
      const o = hovered ? g.view.objects[hovered] : undefined;
      if (!o || o.zone !== 'battlefield' || !g.can('tap').ok) return false;
      g.manual({ op: 'tap', card: o.id, tapped: !o.tapped });
      return true;
    }
    case 'untapAll':
      if (!g.can('untapAll').ok) return false;
      g.manual({ op: 'untapAll' });
      return true;
    case 'graveyard':
      g.openZone(me, 'graveyard');
      return true;
    case 'exile':
      g.openZone(me, 'exile');
      return true;
  }
}
