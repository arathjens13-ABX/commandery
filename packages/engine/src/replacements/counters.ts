// CreateToken / AddCounter doublers (Parallel Lives, Doubling Season, Hardened Scales, Chatterfang, Academy Manufactor ...)
import type { CardFace, PlayerId } from '@commandery/shared';
import { registerReplacement, registerValue, registerEffect } from '../registry.js';
import type { ReplacementCtx } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';
import { evalNum, ctxForSource, counterKey } from '../values.js';
import type { G } from '../core.js';
import { EngineUnsupported } from '../resolve.js';
import { cleanText } from '../sanitize.js';

registerValue('ReplaceCount$CounterNum', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$TokenNum', (ctx) => ctx.event?.amount ?? 0);

/** The replacement-only sub abilities. They are applied by the handlers below, never resolved on their own. */
export const REPLACE_TOKEN_TYPES = ['Amount', 'AddToken', 'ReplaceToken', 'ReplaceController'];
registerEffect('ReplaceCounter', {
  handledParams: ['ValidCounterType', 'ChooseCounter', 'Amount', 'ValidSource'],
  *resolve() { throw new EngineUnsupported('ReplaceCounter outside a replacement'); },
});
registerEffect('ReplaceToken', {
  handledParams: ['NewController', 'Type', 'Amount', 'TokenScript'],
  *resolve() { throw new EngineUnsupported('ReplaceToken outside a replacement'); },
});

/** "Card.YouCtrl", "Treasure", "Clue,Food,Treasure", "Creature.YouCtrl": checked against the token's face and its controller. */
function tokenMatches(g: G, spec: string, face: CardFace | undefined, owner: PlayerId, you: PlayerId): boolean {
  if (!spec) return true;
  return spec.split(',').some((alt) => {
    const [type, ...props] = alt.trim().split(/[.+]/);
    const t = type.toLowerCase();
    if (face && !['card', 'permanent'].includes(t) && !face.types.cardTypes.some((x) => x.toLowerCase() === t) && !face.types.subtypes.some((x) => x.toLowerCase() === t)) return false;
    if (!face && !['card', 'permanent'].includes(t)) return false;
    for (const pr of props) {
      if (pr === 'YouCtrl' && owner !== you) return false;
      if (pr === 'OppCtrl' && (owner === you || !g.opponents(you).includes(owner))) return false;
    }
    return true;
  });
}

function copyChoices(rc: ReplacementCtx, spec: string | undefined) {
  const fc = filterCtxFor(rc.g, rc.controller, rc.source, rc.svars);
  return rc.g.inZone('battlefield').filter((o) => !o.phasedOut && matchesFilter(fc, spec ?? 'Creature', o));
}

/** The ReplaceToken abilities a replacement leads to: several when it is a choice ("that many Cats or that many Dogs instead", Jinnie Fay). */
function tokenSwaps(rc: ReplacementCtx) {
  const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith);
  const subs = sub?.api === 'GenericChoice' ? (sub.params.Choices ?? '').split(',').map((n) => svarAbility(rc.svars, n.trim())) : [sub];
  return subs.flatMap((x) => (x?.api === 'ReplaceToken' ? [x] : []));
}

registerReplacement('CreateToken', {
  handledParams: ['ActiveZones', 'ValidToken', 'ValidPlayer', 'ReplaceWith', 'EffectOnly', 'Description', 'Layer', 'Optional', 'CheckSVar', 'SVarCompare', 'PlayerTurn', 'IsPresent'],
  applies(rc, ev) {
    const p = rc.repl.params;
    const sub = tokenSwaps(rc)[0];
    if (!sub) return false;
    if (!REPLACE_TOKEN_TYPES.includes(sub.params.Type ?? 'Amount')) return false;
    // "tokens that are copies of ..." (Esix, Mirrormind Crown): needs something to copy, and is offered once
    if (sub.params.TokenScript === 'Chosen') { if (ev.extra?.copyOf || !copyChoices(rc, sub.params.ValidChoices).length) return false; }
    else if (sub.params.Type === 'ReplaceToken' && !(sub.params.TokenScript ?? '').split(',').every((s) => rc.g.db.tokens.get(s.trim()))) return false;
    const owner = ev.player as PlayerId;
    if (p.ValidPlayer === 'You' && owner !== rc.controller) return false;
    if (p.ValidPlayer === 'Opponent' && !rc.g.opponents(rc.controller).includes(owner)) return false;
    const face = (ev.extra?.face as CardFace | undefined);
    if (p.ValidToken && !tokenMatches(rc.g, p.ValidToken, face, owner, rc.controller)) {
      // a Food that Peregrin Took adds to some Soldiers is still a Food for Academy Manufactor
      const added = (ev.extra?.addScripts as { script: string }[] | undefined) ?? [];
      if (sub.params.Type !== 'ReplaceToken' || sub.params.TokenScript === 'Chosen' || !added.some((x) => tokenMatches(rc.g, p.ValidToken, rc.g.db.tokens.get(x.script)?.face, owner, rc.controller))) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    const swaps = tokenSwaps(rc);
    let sub = swaps[0];
    const n = ev.amount ?? 1;
    if (swaps.length > 1) {
      if (n <= 0) return { ev };
      const options = swaps.map((x, i) => ({ id: String(i), label: cleanText(x.params.SpellDescription, { name: rc.g.nameOf(rc.source) }) || (rc.g.db.tokens.get(x.params.TokenScript ?? '')?.face.name ?? 'Replace') }));
      if (rc.repl.params.Optional === 'True') options.push({ id: 'no', label: 'Create the original tokens' });
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: rc.controller, sourceId: rc.source.id, prompt: `${rc.g.nameOf(rc.source)}: create other tokens instead?`, options, min: 1, max: 1, cancellable: false };
      const pick = resp.kind === 'options' ? swaps[Number(resp.ids[0])] : swaps[0];
      if (!pick) return { ev };
      sub = pick;
    }
    const type = sub.params.Type ?? 'Amount';
    if (type === 'Amount') {
      const a = sub.params.Amount ?? 'Twice';
      const k = a === 'Thrice' ? n * 3 : a === 'HalfDown' ? Math.floor(n / 2) : n * 2;
      // tokens another effect already added are doubled with the rest (Chatterfang, then Parallel Lives)
      const extra = ev.extra?.addScripts as { script: string; n: number }[] | undefined;
      const same = (sc: string) => tokenMatches(rc.g, rc.repl.params.ValidToken ?? '', rc.g.db.tokens.get(sc)?.face, ev.player as PlayerId, rc.controller);
      const times = (x: number) => (a === 'Thrice' ? x * 3 : a === 'HalfDown' ? Math.floor(x / 2) : x * 2);
      return { ev: { ...ev, amount: k, ...(extra ? { extra: { ...ev.extra, addScripts: extra.map((x) => (same(x.script) ? { ...x, n: times(x.n) } : x)) } } : {}) } };
    }
    // "Each token that would be created under an opponent's control this turn is created under your control instead" (Crafty Cutpurse)
    if (type === 'ReplaceController') return { ev: { ...ev, extra: { ...ev.extra, newController: rc.controller } } };
    if (sub.params.TokenScript === 'Chosen') {
      if (n <= 0) return { ev };
      const cands = copyChoices(rc, sub.params.ValidChoices);
      const resp = yield { kind: 'chooseCards', purpose: 'other', player: rc.controller, sourceId: rc.source.id, prompt: `${rc.g.nameOf(rc.source)}: create ${n > 1 ? `${n} tokens that are copies` : 'a token that is a copy'} of which creature instead? (choose none to make the usual tokens)`, from: cands.map((o) => o.id), min: rc.repl.params.Optional === 'True' ? 0 : 1, max: 1, cancellable: false };
      const pick = resp.kind === 'cards' ? resp.cards[0] : undefined;
      return pick ? { ev: { ...ev, extra: { ...ev.extra, copyOf: pick } } } : { ev };
    }
    const scripts = (sub.params.TokenScript ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (type === 'AddToken') {
      // Chatterfang / Academy Manufactor-likes: "create that many <token>s in addition"
      const had = (ev.extra?.addScripts as { script: string; n: number }[] | undefined) ?? [];
      // "those tokens plus that many": every token this would make counts, also the ones another replacement put there
      const all = n * ((ev.extra?.replaceScripts as string[] | undefined)?.length ?? 1) + had.reduce((t, x) => t + x.n, 0);
      const add = [...had, ...scripts.map((s) => ({ script: s, n: (sub.params.Amount ? 1 : all) * (parseInt(sub.params.Amount ?? '1', 10) || 1) }))];
      return { ev: { ...ev, extra: { ...ev.extra, addScripts: add } } };
    }
    // ReplaceToken: "create that many <other token>s instead" (Academy Manufactor: one of each)
    // a second replacer (two Academy Manufactors) applies to each token the first one made: three of each, not one of each
    const valid = rc.repl.params.ValidToken ?? '';
    const hit = (face: CardFace | undefined) => tokenMatches(rc.g, valid, face, ev.player as PlayerId, rc.controller);
    const swap = (sc: string) => (hit(rc.g.db.tokens.get(sc)?.face) ? scripts : [sc]);
    const prior = ev.extra?.replaceScripts as string[] | undefined;
    const main = prior ? prior.flatMap(swap) : hit(ev.extra?.face as CardFace | undefined) ? scripts : undefined;
    const added = (ev.extra?.addScripts as { script: string; n: number }[] | undefined)?.flatMap((x) => swap(x.script).map((script) => ({ script, n: x.n })));
    return { ev: { ...ev, extra: { ...ev.extra, ...(main ? { replaceScripts: main } : {}), ...(added ? { addScripts: added } : {}) } } };
  },
});

registerReplacement('AddCounter', {
  handledParams: ['ActiveZones', 'ValidCard', 'ValidObject', 'ValidCounterType', 'ReplaceWith', 'EffectOnly', 'Description', 'ValidPlayer', 'ValidSource', 'ValidCause'],
  applies(rc, ev) {
    const p = rc.repl.params;
    const sub = svarAbility(rc.svars, p.ReplaceWith);
    if (sub?.api !== 'ReplaceCounter') return false;
    // "if a modular triggered ability would put ..." (Zabaz)
    if (p.ValidCause && p.ValidCause !== `Triggered.${rc.g.resolvingKeyword}`) return false;
    const counter = ev.extra?.counter as string | undefined;
    for (const vt of [p.ValidCounterType, sub.params.ValidCounterType]) if (vt && counter !== counterKey(vt)) return false;
    const placer = ev.extra?.placer as PlayerId | undefined;
    for (const vs of [p.ValidSource, sub.params.ValidSource]) {
      if (vs === 'You' && placer !== rc.controller) return false;
      if (vs === 'Opponent' && (!placer || !rc.g.opponents(rc.controller).includes(placer))) return false;
    }
    if (ev.target?.kind === 'player') {
      const spec = p.ValidObject ?? p.ValidPlayer;
      if (!spec) return false;
      const ok = spec.split(',').some((a) => a === 'Player' || (a === 'You' && ev.target!.id === rc.controller) || (a === 'Opponent' && rc.g.opponents(rc.controller).includes(ev.target!.id as PlayerId)));
      return ok;
    }
    if (ev.target?.kind !== 'object') return false;
    const t = rc.g.obj(ev.target.id);
    if (!t) return false;
    const spec = p.ValidCard ?? p.ValidObject;
    if (p.ValidPlayer && !spec) return false;
    if (spec) {
      const objAlts = spec.split(',').filter((a) => !['Player', 'You', 'Opponent'].includes(a));
      if (!objAlts.length) return false;
      const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
      // an object entering with counters isn't a permanent yet (it is on the stack or in a graveyard)
      let f = objAlts.join(',').replace(/\+inZoneBattlefield/g, '').replace(/\.inZoneBattlefield(?=,|$)/g, '');
      if (ev.extra?.entering) f = f.replace(/\bPermanent\b/g, 'Card');
      if (!matchesFilter(fc, f, t)) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxForSource(rc.g, rc.source, rc.svars);
    ctx.event = ev;
    const n = evalNum(ctx, sub.params.Amount ?? 'X');
    return { ev: { ...ev, amount: n } };
  },
});
