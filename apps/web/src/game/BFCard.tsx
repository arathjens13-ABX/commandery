// Battlefield / hand / zone card tile with highlight, badges, context menu and hover preview.
// Battlefield permanents are grouped (x5 lands, x7 tokens) and drawn as image tiles or, in text mode, compact chips.
import { useRef, type ReactNode } from 'react';
import type { CardView, GameView, ObjectId } from '@commandery/shared';
import { useSettings } from '../lib/settings';
import { CardFrame, type CardSize } from '../components/CardFrame';
import { contextTrigger } from '../components/Dialogs';
import { hoverProps } from '../components/Preview';
import { cx } from '../lib/util';
import { symbolWords } from '../lib/mana';
import { castFromCommand } from './dropRules';
import { useGame } from './ctx';
import { useFlash } from './flash';
import { groupBattlefield, playerName } from './helpers';
import { groupPermanents } from './stack';
import { blocksAreIn } from './combatBeat';
import { nameList } from './stackGroups';
import { useCardCache } from '../cards/store';
import { counterInfo, counterName, keywordTags, ptShift, sortedCounters } from './readability';
import { explains } from '../components/Explain';
import { counterTerm, keywordTerm, term, type TermId } from '../lib/glossary';
import { readableKeyword } from './forgeText';
import { combatTraits } from './combatRead';
import { TraitPills } from './BlockRead';

/** The short tags on a card, each with its explainer; the note is what the card says beyond the bare keyword ("Ward {2}"). */
function cardTags(o: CardView): { tag: string; id: TermId; name: string; note?: string }[] {
  const out = keywordTags(o.keywords).map((k) => {
    const id = keywordTerm(k.full)!;
    const name = term(id)!.title;
    const says = symbolWords(readableKeyword(k.full) ?? name);
    return { tag: k.tag, id, name, ...(id !== 'ring' && says.toLowerCase() !== name.toLowerCase() ? { note: `Here: ${says}.` } : {}) };
  });
  if (o.suspected) out.unshift({ tag: 'SUS', id: 'suspected', name: 'Suspected' });
  if (o.prepared) out.unshift({ tag: 'PREP', id: 'prepared', name: 'Prepared', note: `Its spell: ${o.prepared.name}, ${symbolWords(o.prepared.manaCost)}.` });
  return out;
}

export function CounterBadges({ counters }: { counters: Record<string, number> }) {
  const entries = sortedCounters(counters).map(([k, n]) => ({ ...counterInfo(k, n), key: k }));
  const big = entries.filter((c) => c.kind === 'loyalty' || c.kind === 'defense');
  const rest = entries.filter((c) => c.kind !== 'loyalty' && c.kind !== 'defense');
  if (!entries.length) return null;
  return (
    <>
      {rest.length > 0 && (
        <div className="bf-counters" aria-label={rest.map((c) => c.full).join(', ')}>
          {rest.map((c) => (
            <span key={c.full} className={`ctr ctr-${c.kind}`} {...explains(counterTerm(c.key), { note: `${c.full}.` })}>
              <b>{c.value}</b>
              {c.times && <small className="ctr-times">×{c.times}</small>}
              {c.label && <small>{c.label}</small>}
            </span>
          ))}
        </div>
      )}
      {big.map((c) => (
        <span key={c.full} className={`ctr-shield ctr-${c.kind}`} {...explains(counterTerm(c.key), { note: `${c.full}.` })} aria-label={c.full}>
          {c.value}
        </span>
      ))}
    </>
  );
}

/** Short counter text for compact chips, e.g. "+1/+1 ×2", "Charge 3". */
export function counterText(k: string, n: number): string {
  const c = counterInfo(k, n);
  if (c.label) return `${counterName(k)} ${c.value}`;
  return c.times ? `${c.value} ×${c.times}` : c.value;
}

/** The type someone picked for this card, on the card itself. With many (Long List of the Ents) the newest and how many more. */
function ChosenType({ types, chip = false, above }: { types: string[]; chip?: boolean; above?: 'pt' | 'shield' | false }) {
  const full = `Chosen type: ${types.join(', ')}`;
  return (
    <span className={chip ? 'chip-chosen' : cx('chosen-type', above && 'chosen-over', above === 'shield' && 'chosen-over-shield')} title={full}>
      <b>{types.at(-1)}</b>
      {types.length > 1 && <small>+{types.length - 1}</small>}
    </span>
  );
}

const COLOR_CLASS: Record<string, string> = { W: 'w', U: 'u', B: 'b', R: 'r', G: 'g' };
function chipColor(o: CardView): string {
  const cs = o.colors ?? [];
  if (cs.length > 1) return 'cc-gold';
  if (cs.length === 1) return 'cc-' + (COLOR_CLASS[cs[0]!] ?? 'n');
  return o.types?.includes('land') ? 'cc-land' : 'cc-n';
}

export interface CardTileProps {
  id: string;
  size?: CardSize;
  onClickOverride?: () => void;
  extraClass?: string;
  showBadges?: boolean;
  /** 'chip' = compact text tile for the battlefield (text mode). */
  variant?: 'card' | 'chip';
  /** Number of identical permanents this tile stands for. */
  count?: number;
  /** All members of the group (for flash highlighting). */
  members?: ObjectId[];
  extra?: ReactNode;
}

/** The label on a creature once blocks are in; the lines on the board and the tooltip say by or for whom. */
export function blockRole(v: GameView, o: CardView): { say: string; full: string; free?: boolean } | null {
  const names = (ids: string[]) => nameList(ids.map((x) => v.objects[x]?.name ?? 'a creature'));
  if (o.blocking?.length) return { say: o.blocking.length > 1 ? `Blocks ×${o.blocking.length}` : 'Blocks', full: `Blocks ${names(o.blocking)}` };
  if (!o.attacking || !blocksAreIn(v)) return null;
  const by = o.blockedBy ?? [];
  if (by.length) return { say: by.length > 1 ? `Blocked ×${by.length}` : 'Blocked', full: `Blocked by ${names(by)}` };
  // when nothing was blocked at all, the bar in the middle says so once
  return v.combat!.attackers.some((a) => a.blockedBy.length) ? { say: 'Unblocked', full: 'Nothing blocks it', free: true } : null;
}

export function CardTile({ id, size = 'md', onClickOverride, extraClass, showBadges = true, variant = 'card', count = 1, members, extra }: CardTileProps) {
  const g = useGame();
  const flashed = useFlash((s) => s.ids.length > 0 && (members ?? [id]).some((m) => s.ids.includes(m)));
  const changedNow = (members ?? [id]).some((m) => g.changed.has(m));
  const dmg = (members ?? [id]).reduce((n, m) => n + (g.dmgDelta?.[m] ?? 0), 0);
  const entered = g.entered?.get(id);
  const byMouse = useRef(false);
  const printedCard = useCardCache((s) => (g.view.objects[id]?.cardId ? s.byId[g.view.objects[id]!.cardId!] : undefined));
  const o = g.view.objects[id];
  if (!o) return null;
  const d = g.cardOf(o);
  const hl = g.hl[id];
  const trig = contextTrigger(() => g.objectMenu(o));
  const atkTarget = o.attacking ? (o.attacking.kind === 'player' ? playerName(g.view, o.attacking.id) : (g.view.objects[o.attacking.id]?.name ?? 'permanent')) : null;
  const isPerm = o.zone === 'battlefield' || o.isToken;
  const pt = o.power != null && o.toughness != null && isPerm ? `${o.power}/${o.toughness}` : null;
  const face = printedCard?.faces[o.faceIndex] ?? printedCard?.faces[0];
  const shift = pt && !o.faceDown ? ptShift(o, face) : null;
  const kws = o.zone === 'battlefield' ? cardTags(o) : [];
  // attacking: spell out what it does in combat (deathtouch, first strike, gained this turn...) instead of 3-letter tags
  const atkTraits = o.attacking && o.zone === 'battlefield' ? combatTraits(o, face).filter((t) => t.key !== 'pump') : [];
  const ptTitle = shift && face ? `Printed ${face.power}/${face.toughness}, now ${o.power}/${o.toughness}${o.damage ? ` with ${o.damage} damage` : ''}` : o.damage ? `${o.damage} damage marked` : undefined;
  const tag = g.tags[id];
  const role = o.zone === 'battlefield' ? blockRole(g.view, o) : null;
  const chosen = o.zone === 'battlefield' && o.chosenTypes?.length ? o.chosenTypes : null;
  const chip = variant === 'chip';
  // choosing cards or targets: say which ones are picked, to the eye and to screen readers
  const choosing = g.view.pending?.mine && (g.view.pending.decision.kind === 'chooseCards' || g.view.pending.decision.kind === 'chooseTargets');
  const picked = choosing && (hl === 'selected' || hl === 'legal' || hl === 'target' || hl === 'nofit') ? hl === 'selected' : undefined;
  const activate = onClickOverride ?? (() => g.onObjectClick(id));
  const canDrag = !g.readOnly && !g.phone && !!g.you && (o.zone === 'hand' ? o.owner === g.you : o.zone === 'battlefield' ? o.controller === g.you : castFromCommand(o) && o.owner === g.you);
  return (
    <div
      className={cx(
        'tile',
        chip ? 'tile-chip' : 'tile-' + size,
        chip && chipColor(o),
        chip && o.types?.includes('land') && 'chip-land',
        o.tapped && 'tapped',
        o.summoningSick && 'sick',
        o.phasedOut && 'phased',
        hl && 'hl-' + hl,
        g.paying?.[id] && 'pay-' + g.paying[id],
        o.attacking && 'is-attacking',
        !!o.blocking?.length && 'is-blocking',
        !!o.blockedBy?.length && 'is-blocked',
        count > 1 && 'stacked',
        flashed && 'flash',
        changedNow && 'just-changed',
        entered && 'enter-' + entered,
        extraClass,
      )}
      data-id={id}
      data-land={o.types?.includes('land') || undefined}
      draggable={canDrag || undefined}
      onDragStart={
        canDrag
          ? (e) => {
              e.dataTransfer.setData('application/x-commandery-card', id);
              e.dataTransfer.effectAllowed = 'move';
            }
          : undefined
      }
      data-count={count > 1 ? count : undefined}
      data-members={members && members.length > 1 ? members.join(' ') : undefined}
      onPointerDown={() => (byMouse.current = true)}
      onBlur={() => (byMouse.current = false)}
      onClick={(e) => {
        e.stopPropagation();
        activate();
      }}
      {...hoverProps(d, extraClass?.includes('hand-card') ? { above: true } : undefined)}
      {...trig}
      role="button"
      tabIndex={0}
      aria-label={`${d.name}${count > 1 ? ` x${count}` : ''}${chosen ? `, chosen type ${chosen.join(', ')}` : ''}`}
      aria-pressed={picked}
      aria-disabled={hl === 'nofit' || undefined}
      onKeyDown={(e) => {
        // Enter picks the card you tabbed to; right after a mouse click it is left to the panel, where it means confirm
        if (e.key !== 'Enter' || byMouse.current) return;
        e.stopPropagation();
        activate();
      }}
    >
      {chip ? (
        <div className="chip-body">
          <div className="chip-line">
            {count > 1 && <span className="chip-n">×{count}</span>}
            <span className="chip-name">{d.name}</span>
            {pt && (
              <span className={cx('chip-pt', o.damage > 0 && 'hurt', shift && 'pt-' + shift)} title={ptTitle}>
                {pt}
              </span>
            )}
            {o.tapped && <span className="chip-tap" title="Tapped">⟳</span>}
            {o.isCommander && <span className="chip-star" title="Commander">★</span>}
            {o.summoningSick && !o.tapped && o.types?.includes('creature') && <span className="chip-sick" {...explains('sick')}>z</span>}
          </div>
          {chosen && <div className="chip-line chip-sub"><ChosenType types={chosen} chip /></div>}
          {showBadges && (o.attacking || o.blocking?.length || tag || o.damage > 0 || Object.values(o.counters).some(Boolean) || o.faceDown || kws.length > 0) && (
            <div className="chip-line chip-sub">
              {o.attacking && <span className="chip-atk" title={`Attacking ${atkTarget}`}>ATK → {atkTarget}</span>}
              {role && <span className={role.free ? 'chip-atk' : 'chip-blk'} title={role.full}>{role.say}</span>}
              {tag && <span className="chip-tag">{tag}</span>}
              {o.damage > 0 && <span className="chip-dmg">-{o.damage}</span>}
              {sortedCounters(o.counters).map(([k, n]) => (
                <span key={k} className={`chip-ctr ctr-${counterInfo(k, n).kind}`} {...explains(counterTerm(k), { note: `${counterInfo(k, n).full}.` })}>
                  {counterText(k, n)}
                </span>
              ))}
              {o.faceDown && o.name && <span className="chip-ctr">face down</span>}
              {atkTraits.length > 0 ? (
                <TraitPills traits={atkTraits} max={3} compact />
              ) : (
                kws.map((k) => (
                  <span key={k.tag} className="chip-kw" {...explains(k.id, { note: k.note })}>
                    {k.tag}
                  </span>
                ))
              )}
            </div>
          )}
          {extra}
        </div>
      ) : (
        <>
          <CardFrame d={d} size={size} />
          {count > 1 && <span className="grp-count">×{count}</span>}
          {chosen && <ChosenType types={chosen} above={showBadges && (o.counters.loyalty || o.counters.defense || o.loyalty || o.defense ? 'shield' : pt ? 'pt' : false)} />}
          {showBadges && (
            <>
              {pt && (
                <span className={cx('pt-badge', o.damage > 0 && 'hurt', shift && 'pt-' + shift)} title={ptTitle}>
                  {pt}
                </span>
              )}
              {atkTraits.length > 0 && (
                <span className="atk-traits-tile" data-testid="atk-traits-tile">
                  <TraitPills traits={atkTraits} max={size === 'xs' || size === 'sm' ? 2 : 3} compact />
                </span>
              )}
              {kws.length > 0 && !atkTraits.length && (
                <span className="kw-row">
                  {kws.slice(0, 4).map((k) => (
                    <span key={k.tag} className="kw-tag" {...explains(k.id, { note: k.note })}>
                      {k.tag}
                    </span>
                  ))}
                  {kws.length > 4 && <span className="kw-tag" title={kws.slice(4).map((k) => k.name).join(', ')}>+{kws.length - 4}</span>}
                </span>
              )}
              {o.summoningSick && !o.tapped && o.types?.includes('creature') && o.zone === 'battlefield' && (
                <span className="sick-mark" {...explains('sick')}>
                  zz
                </span>
              )}
              {o.damage > 0 && <span className="dmg-badge">-{o.damage}</span>}
              <CounterBadges counters={o.counters} />
              {o.isCommander && <span className="cmdr-mark" title="Commander">★</span>}
              {o.faceDown && o.name && <span className="fd-mark" title="Face down">FD</span>}
              {o.attacking && <span className="atk-badge" title={`Attacking ${atkTarget}`}>ATK→{atkTarget}</span>}
              {role && <span className={cx('blk-badge', role.free && 'blk-free')} title={role.full}>{role.say}</span>}
              {tag && <span className="tag-badge">{tag}</span>}
              {o.support && o.support !== 'full' && o.zone === 'battlefield' && <span className={`sup-dot sup-${o.support}`} title={`Automation: ${o.support}`} />}
            </>
          )}
          {o.tapped && <span className="tap-glyph" title="Tapped">⟳</span>}
          {extra}
        </>
      )}
      {picked && (
        <span className="pick-mark" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 13l5 5 9-11" />
          </svg>
        </span>
      )}
      {dmg > 0 && (
        <span className="dmg-float" key={g.view.version} aria-hidden>
          -{dmg}
        </span>
      )}
    </div>
  );
}

/** One battlefield tile standing for 1..n identical permanents, with its attachments beneath. */
export function PermGroup({ ids }: { ids: ObjectId[] }) {
  const g = useGame();
  const rep = ids[0]!;
  const o = g.view.objects[rep] as CardView | undefined;
  // chips are only for "Text-only cards": with art on, a permanent is always a whole card, also while its picture loads
  const image = !useSettings((s) => s.textOnly);
  if (!o) return null;
  const atts = o.attachments.filter((a) => g.view.objects[a]?.zone === 'battlefield');
  if (image) {
    const labels = [rep, ...atts].flatMap((id) => (g.view.objects[id]?.chosenTypes?.length ? [g.view.objects[id]!.chosenTypes!] : []));
    return (
      <div className={cx('perm', 'perm-img', o.tapped && 'perm-tapped', labels.length > 0 && 'perm-labelled')} style={{ ['--na' as string]: atts.length }}>
        {/* keeps the neighbours clear of a label that is wider than a small card */}
        {labels.map((t, i) => <span key={i} className="chosen-room" aria-hidden>{t.at(-1)}{t.length > 1 && <small>+{t.length - 1}</small>}</span>)}
        <div className="perm-host">
          <CardTile id={rep} size="sm" count={ids.length} members={ids} />
        </div>
        {atts.map((a, i) => (
          <div key={a} className="perm-att" style={{ ['--i' as string]: i + 1 }}>
            <CardTile id={a} size="sm" showBadges={false} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="perm perm-chip">
      <CardTile id={rep} size="sm" variant="chip" count={ids.length} members={ids} />
      {atts.map((a) => (
        <CardTile key={a} id={a} size="sm" variant="chip" showBadges={false} extraClass="att-chip" />
      ))}
    </div>
  );
}

/** Back-compat: a single permanent. */
export function Permanent({ id }: { id: string }) {
  return <PermGroup ids={[id]} />;
}

/** All of a player's permanents as grouped tiles: creatures, other permanents, lands. */
export function Battlefield({ pid }: { pid: string }) {
  const g = useGame();
  const bf = groupBattlefield(g.view, pid);
  const objs = g.view.objects;
  const extra = (id: ObjectId) => `${g.hl[id] ?? ''}~${g.tags[id] ?? ''}`;
  const live = (o: CardView) => o.attachments.filter((a) => objs[a]?.zone === 'battlefield').length;
  const rows: [string, ObjectId[]][] = [
    ['creatures', bf.creatures],
    ['other', bf.other],
    ['lands', bf.lands],
  ];
  return (
    <div className="bf">
      {rows.map(([k, ids]) =>
        ids.length ? (
          <div key={k} className={`bf-row bf-${k}`}>
            {groupPermanents(ids, objs, extra, live).map((grp) => (
              <PermGroup key={grp.key} ids={grp.ids} />
            ))}
          </div>
        ) : null,
      )}
      {!bf.creatures.length && !bf.other.length && !bf.lands.length && <div className="bf-empty muted">Empty battlefield</div>}
    </div>
  );
}
