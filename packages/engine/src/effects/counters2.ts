// MoveCounter (701.? "move a counter"), Incubate (701.53), Manifest (701.40) and Manifest dread (701.62).
import { emit } from '../events.js';
import { topSlice } from '../util.js';
import type { PlayerId } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { GameObject } from '../state.js';
import { resolveDefined } from '../defined.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { addCounters, removeCounters, createToken, moveObject } from '../ops.js';
import { counterKey } from '../values.js';
import { EngineUnsupported } from '../resolve.js';
import { chooseCards, num, playersOf, rememberNumber } from './util.js';

const objsOf = (ctx: Parameters<NonNullable<ReturnType<typeof import('../registry.js').getEffect>>['resolve']>[0], def: string) =>
  resolveDefined(ctx, def).objects.map((o) => ctx.g.obj(o.id)).filter((o): o is GameObject => !!o && o.zone === 'battlefield');

registerEffect('MoveCounter', {
  handledParams: ['Source', 'ValidSource', 'Defined', 'ValidTgts', 'CounterType', 'CounterNum', 'TgtPrompt', 'TargetMin', 'TargetMax', 'AILogic', 'StackDescription', 'RememberAmount', 'RememberPut', 'NonZero', 'ValidDefined'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const tgts = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o && o.zone === 'battlefield');
    let sources: GameObject[];
    let dests: GameObject[];
    if (p.Source) { sources = objsOf(ctx, p.Source); dests = p.ValidDefined ? g.inZone('battlefield').filter((o) => matchesFilter(filterCtxOf(ctx), p.ValidDefined!, o)) : p.Defined ? objsOf(ctx, p.Defined) : tgts; }
    else if (p.ValidSource) {
      const fc = filterCtxOf(ctx);
      sources = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.ValidSource!, o));
      dests = p.Defined ? objsOf(ctx, p.Defined) : tgts;
    } else if (p.Defined) { sources = tgts; dests = objsOf(ctx, p.Defined); }
    else { sources = tgts.slice(0, 1); dests = tgts.slice(1, 2); } // "from target creature onto a second target creature"
    // "move any number of +1/+1 counters onto other creatures" (Forgotten Ancient): pick which creatures, then how many each gets
    if (p.ValidDefined && dests.length > 1) dests = yield* chooseCards(ctx, ctx.controller, dests, 0, dests.length, `${ctx.sourceName}: choose the creatures to move counters onto`);
    else if (!p.ValidDefined) dests = dests.slice(0, 1);
    // CounterType$ Any / All / EachNotOn are not counter names: they pick from the kinds the source has
    const raw = p.CounterType ?? 'Any';
    for (const dest of dests) for (const src of sources) {
      if (src.id === dest.id) continue;
      const have = Object.entries(src.counters).filter(([, n]) => n > 0).map(([k]) => k);
      let kinds: string[];
      // "move all counters" / "a counter of each kind not on CARDNAME" / "any number of counters": every kind in turn
      if (raw === 'All') kinds = have;
      else if (raw === 'EachNotOn') kinds = have.filter((k) => !((dest.counters[k] ?? 0) > 0));
      else if (raw === 'Any' && (p.CounterNum === 'Any' || p.CounterNum === 'All')) kinds = have;
      else if (raw === 'Any') {
        if (!have.length) continue;
        if (have.length === 1) kinds = have;
        else {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, prompt: `Choose a kind of counter to move from ${g.nameOf(src)}`, sourceId: ctx.source?.id, options: have.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable: false };
          kinds = [resp.kind === 'options' && have.includes(resp.ids[0]) ? resp.ids[0] : have[0]];
        }
      } else kinds = [counterKey(raw)];
      let total = 0;
      for (const [i, type] of kinds.entries()) {
        const avail = src.counters[type] ?? 0;
        if (avail <= 0) continue;
        let n: number;
        if (p.CounterNum === 'All' || (raw === 'All' && !p.CounterNum)) n = avail;
        else if (p.CounterNum === 'Any') {
          // "Move one or more counters" (NonZero$): zero is not offered on the last kind if nothing was moved yet
          const least = p.NonZero === 'True' && total === 0 && i === kinds.length - 1 ? 1 : 0;
          const opts = Array.from({ length: avail + 1 - least }, (_, k) => ({ id: String(k + least), label: String(k + least) }));
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, prompt: `Move how many ${type} counters from ${g.nameOf(src)} to ${g.nameOf(dest)}?`, sourceId: ctx.source?.id, options: opts, min: 1, max: 1, cancellable: false };
          n = resp.kind === 'options' ? parseInt(resp.ids[0], 10) || 0 : avail;
        } else n = Math.min(avail, num(ctx, ab, 'CounterNum', 1));
        if (n <= 0) continue;
        const removed = removeCounters(g, { kind: 'object', id: src.id }, type, n);
        const added = addCounters(g, { kind: 'object', id: dest.id }, type, removed);
        total += removed;
        rememberNumber(ctx, ab, added);
        if (added) g.log(`${g.pn(ctx.controller)} moves ${added} ${type} counter${added > 1 ? 's' : ''} from ${g.r(src)} to ${g.r(dest)}.`);
      }
    }
  },
});

registerEffect('Incubate', {
  handledParams: ['Amount', 'Times', 'Defined'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const td = g.db.tokens.get('incubator_c_0_0_a_phyrexian');
    if (!td) throw new EngineUnsupported('Incubator token not loaded');
    const n = num(ctx, ab, 'Amount', 1);
    const times = num(ctx, ab, 'Times', 1);
    for (const who of playersOf(ctx, ab, 'You')) {
      for (let i = 0; i < times; i++) {
        const tok = yield* createToken(g, td.face, td.id, who, { counters: n > 0 ? { P1P1: n } : {} });
        if (tok) g.log(`${g.pn(who)} incubates ${n}.`);
      }
    }
  },
});

function* manifestOne(ctx: Parameters<NonNullable<ReturnType<typeof import('../registry.js').getEffect>>['resolve']>[0], who: PlayerId, card: GameObject, remember: boolean, cloak = false, tapped = false) {
  const g = ctx.g;
  const m = yield* moveObject(g, card.id, 'battlefield', { faceDown: true, controller: who, cause: 'manifest', ...(tapped ? { tapped: true } : {}) });
  if (m) {
    m.manifested = true;
    if (cloak) m.cloaked = true;
    if (tapped) m.tapped = true;
    g.log(`${g.pn(who)} ${cloak ? 'cloaks' : 'manifests'} a card.`);
    if (remember) ctx.remembered.push(m.id);
  }
  return m;
}

registerEffect('Manifest', {
  handledParams: ['Amount', 'Defined', 'DefinedPlayer', 'RememberManifested', 'Choices', 'ChoiceZone', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'Shuffle'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // "Manifest a card from your hand" (Scroll of Fate); "up to two target players each manifest two cards from their hands" (Kozilek)
    if (p.Choices || p.ChoiceZone) {
      const zone = (p.ChoiceZone ?? 'Hand').toLowerCase() as GameObject['zone'];
      const players = p.ValidTgts ? ctx.targets.filter((t) => t.kind === 'player').map((t) => t.id) : [p.DefinedPlayer ? resolveDefined(ctx, p.DefinedPlayer).players[0] ?? ctx.controller : ctx.controller];
      const n = num(ctx, ab, 'Amount', 1);
      for (const who of players) {
        const fc = filterCtxOf(ctx);
        // the cards come from that player's own zone, so ownership words in Choices$ are already satisfied
        const spec = (p.Choices ?? 'Card').replace(/[.+](TargetedPlayerOwn|YouCtrl|YouOwn)\b/g, '');
        const pool = g.inZone(zone, who).filter((o) => spec === 'Card' || matchesFilter(fc, spec, o));
        if (!pool.length) continue;
        const pick = yield* chooseCards(ctx, who, pool, Math.min(n, pool.length), Math.min(n, pool.length), `${ctx.sourceName}: choose ${n > 1 ? n + ' cards' : 'a card'} to manifest`);
        for (const c of pick) yield* manifestOne(ctx, who, c, p.RememberManifested === 'True');
      }
      return;
    }
    if (p.ValidTgts) throw new EngineUnsupported('Manifest variant');
    const who: PlayerId = p.DefinedPlayer ? resolveDefined(ctx, p.DefinedPlayer).players[0] ?? ctx.controller : ctx.controller;
    let cards: GameObject[];
    if (p.Defined) {
      cards = resolveDefined(ctx, p.Defined).objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
      // "shuffle those cards, then manifest them" (Ghastly Conscription): nobody knows which face-down card is which
      if (p.Shuffle === 'True') cards = g.shuffleArr([...cards]);
    }
    else {
      const n = num(ctx, ab, 'Amount', 1);
      cards = topSlice(g.s.lists[who].library, n).reverse().map((id) => g.mustObj(id));
    }
    for (const c of cards) yield* manifestOne(ctx, who, c, p.RememberManifested === 'True');
  },
});

// Cloak (701.58): manifest, and the face-down 2/2 has ward {2}
registerEffect('Cloak', {
  handledParams: ['Amount', 'Defined', 'DefinedPlayer', 'RememberCloaked', 'Choices', 'ChoiceZone', 'Shuffle', 'Tapped'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const remember = p.RememberCloaked === 'True';
    const tapped = p.Tapped === 'True';
    if (p.Choices || p.ChoiceZone) {
      const zone = (p.ChoiceZone ?? 'Hand').toLowerCase() as GameObject['zone'];
      const who = ctx.controller;
      const spec = (p.Choices ?? 'Card').replace(/[.+](YouCtrl|YouOwn)\b/g, '');
      const pool = g.inZone(zone, who).filter((o) => spec === 'Card' || matchesFilter(filterCtxOf(ctx), spec, o));
      if (!pool.length) return;
      const pick = yield* chooseCards(ctx, who, pool, 1, 1, `${ctx.sourceName}: choose a card to cloak`);
      for (const c of pick) yield* manifestOne(ctx, who, c, remember, true, tapped);
      return;
    }
    const n = num(ctx, ab, 'Amount', 1);
    // "its controller cloaks the top card of their library": DefinedPlayer names whose library
    if (p.DefinedPlayer && (!p.Defined || p.Defined === 'TopOfLibrary')) {
      for (const who of resolveDefined(ctx, p.DefinedPlayer).players) {
        for (const id of topSlice(g.s.lists[who].library, n).reverse()) yield* manifestOne(ctx, who, g.mustObj(id), remember, true, tapped);
      }
      return;
    }
    let cards: GameObject[];
    if (p.Defined === 'TopOfLibrary' || !p.Defined) cards = topSlice(g.s.lists[ctx.controller].library, n).reverse().map((id) => g.mustObj(id));
    else cards = resolveDefined(ctx, p.Defined).objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o && o.zone !== 'battlefield');
    if (p.Shuffle === 'True') cards = g.shuffleArr([...cards]);
    for (const c of cards) yield* manifestOne(ctx, ctx.controller, c, remember, true, tapped);
  },
});

registerEffect('ManifestDread', {
  handledParams: ['Amount', 'DefinedPlayer', 'RememberManifested'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const who: PlayerId = p.DefinedPlayer ? resolveDefined(ctx, p.DefinedPlayer).players[0] ?? ctx.controller : ctx.controller;
    const times = num(ctx, ab, 'Amount', 1);
    for (let t = 0; t < times; t++) {
      const top = g.s.lists[who].library.slice(-2).reverse().map((id) => g.mustObj(id));
      if (!top.length) return;
      g.log(`${g.pn(who)} looks at the top ${top.length} card${top.length > 1 ? 's' : ''} of their library (manifest dread).`);
      const pick = top.length === 1 ? top : yield* chooseCards(ctx, who, top, 1, 1, 'Manifest dread: choose a card to manifest (the other goes to your graveyard)');
      const keep = pick[0] ?? top[0];
      yield* manifestOne(ctx, who, keep, p.RememberManifested === 'True');
      const dumped: string[] = [];
      for (const o of top) if (o.id !== keep.id && g.obj(o.id)) { const m = yield* moveObject(g, o.id, 'graveyard', {}); if (m) dumped.push(m.id); }
      emit(g, { type: 'ManifestedDread', player: who, card: dumped[0], extra: { cards: dumped } });
    }
  },
});
