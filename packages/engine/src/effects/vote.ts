import type { DecisionResponse } from '@commandery/shared';
import type { DecisionReq } from '../util.js';
// `Vote` (701.38): Will of the council / Council's dilemma. Starting with the controller, each player votes, in turn order.
//  - Choices$ A,B: vote for a named choice (the SVar's SpellDescription is its label). With StoreVoteNum$ True (Council's dilemma)
//    each choice happens once with VoteNum = its votes; otherwise the choice with the most votes happens (a tie runs VoteTiedAbility,
//    or every tied choice when there is none).
//  - VoteCard$ filter: vote for a permanent; the permanents with the most votes (ties included) are Remembered for VoteSubAbility.
import type { PlayerId } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { EngineUnsupported, runChain } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { ensureUntargeted } from './util.js';
import { emit } from '../events.js';
import { playerStaticNum } from '../statics/continuous.js';

registerEffect('Vote', {
  handledParams: ['Defined', 'Choices', 'VoteTiedAbility', 'StoreVoteNum', 'VoteCard', 'VoteSubAbility', 'VoteMessage', 'AILogic', 'StackDescription', 'Secretly', 'VotePlayer', 'RememberVotedObjects', 'EachVote'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.VoteType) throw new EngineUnsupported('Vote variant');
    // Secret council (Secretly$): votes are made one by one but only revealed (logged) once everyone has voted, which is what happens below anyway
    const r = resolveDefined(ctx, p.Defined ?? 'Player');
    const alive = new Set(r.players.filter((x) => g.player(x).status === 'playing'));
    // starting with you, then in turn order
    // "While voting, you get an additional vote" (Brago's Representative): that player simply votes again
    const order = g.apnap(ctx.controller).filter((x) => alive.has(x)).flatMap((x) => Array<PlayerId>(1 + playerStaticNum(g, x, 'AdditionalVote')).fill(x));
    const votes = new Map<string, number>();
    // "You choose how each player votes this turn." (Illusion of Choice)
    const voter = (who: PlayerId): PlayerId => (g.s.voteControl?.turn === g.s.turn && g.player(g.s.voteControl.by).status === 'playing' ? g.s.voteControl.by : who);
    const say: string[] = [];
    // who voted for what, for "whenever players finish voting" triggers (Erestor of the Council, Model of Unity)
    const ballots: Record<string, string> = {};
    const done = () => emit(g, { type: 'Vote', player: ctx.controller, extra: { ballots } });
    // "each player secretly votes for another player" (VotePlayer$ Other / Player): the counts go to ctx.scratch.votes for RepeatEach AmountFromVotes
    if (p.VotePlayer) {
      const counts: Record<string, number> = {};
      const everyone = g.apnap(ctx.controller).filter((x) => g.player(x).status === 'playing');
      for (const who of order) {
        const cands = p.VotePlayer === 'Other' ? everyone.filter((x) => x !== who) : everyone;
        if (!cands.length) continue;
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: voter(who), sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: vote for ${p.VotePlayer === 'Other' ? 'another player' : 'a player'}`, options: cands.map((x) => ({ id: x, label: g.pn(x) })), min: 1, max: 1, cancellable: false };
        const pick = resp.kind === 'options' && cands.includes(resp.ids[0] as PlayerId) ? resp.ids[0] : cands[0];
        counts[pick] = (counts[pick] ?? 0) + 1;
        ballots[who] = pick;
        say.push(`${g.pn(who)} votes for ${g.pn(pick)}`);
      }
      g.log(say.join('; ') + '.');
      ctx.scratch.votes = counts;
      done();
      return;
    }
    if (p.VoteCard) {
      const fc = filterCtxOf(ctx);
      const cands = g.inZone('battlefield').filter((o) => !o.phasedOut && matchesFilter(fc, p.VoteCard!, o));
      if (!cands.length) { g.log(`${ctx.sourceName}: there is nothing to vote for.`); return; }
      for (const who of order) {
        const resp = yield {
          kind: 'chooseCards', purpose: 'other', player: voter(who), prompt: `${ctx.sourceName}: vote ${p.VoteMessage ?? 'for a permanent'}`, sourceId: ctx.source?.id,
          from: cands.map((o) => o.id), min: 1, max: 1, cancellable: false,
        };
        const id = resp.kind === 'cards' && resp.cards[0] && cands.some((o) => o.id === resp.cards[0]) ? resp.cards[0] : cands[0].id;
        votes.set(id, (votes.get(id) ?? 0) + 1);
        ballots[who] = id;
        say.push(`${g.pn(who)} votes for ${g.r(id)}`);
      }
      g.log(say.join('; ') + '.');
      ctx.scratch.votes = Object.fromEntries(votes);
      done();
      // "for each creature with one or more votes" (RememberVotedObjects$): every voted-for object, not just the winners
      if (p.RememberVotedObjects === 'True') { ctx.remembered.push(...votes.keys()); return; }
      const top = Math.max(...votes.values());
      const winners = [...votes.entries()].filter(([, n]) => n === top).map(([id]) => id);
      ctx.remembered.push(...winners);
      const sub = p.VoteSubAbility ? svarAbility(ctx.svars, p.VoteSubAbility) : undefined;
      if (sub) { ensureUntargeted(ctx, sub); yield* runChain(ctx, sub, p.VoteSubAbility!, ctx.targets); }
      return;
    }
    // "For each time vote, ... For each money vote, choose a permanent owned by the voter" (EachVote$): one outcome per vote, the voter remembered
    const each: { who: PlayerId; name: string }[] = [];
    const names = (p.Choices ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!names.length) throw new EngineUnsupported('Vote without Choices');
    const label = (n: string) => (svarAbility(ctx.svars, n)?.params.SpellDescription ?? n).replace(/CARDNAME/g, ctx.sourceName);
    for (const who of order) {
      const resp = yield {
        kind: 'chooseOption', purpose: 'mode', player: voter(who), sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: vote${voter(who) === who ? '' : ` for ${g.pn(who)}`}`,
        options: names.map((n) => ({ id: n, label: label(n) })), min: 1, max: 1, cancellable: false,
      };
      const pick = resp.kind === 'options' && names.includes(resp.ids[0]) ? resp.ids[0] : names[0];
      votes.set(pick, (votes.get(pick) ?? 0) + 1);
      each.push({ who, name: pick });
      ballots[who] = pick;
      say.push(`${g.pn(who)} votes for ${label(pick)}`);
      // "While voting, you may vote an additional time" (The Valeyard, Tivit, Seller of Secrets)
      for (let k = playerStaticNum(g, who, 'AdditionalOptionalVote'); k > 0; k--) {
        const r2 = yield {
          kind: 'chooseOption', purpose: 'mode', player: voter(who), sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: you may vote an additional time`,
          options: [...names.map((n) => ({ id: n, label: label(n) })), { id: '__skip', label: "Don't vote again" }], min: 1, max: 1, cancellable: false,
        };
        const p2 = r2.kind === 'options' ? r2.ids[0] : '__skip';
        if (!names.includes(p2)) break;
        votes.set(p2, (votes.get(p2) ?? 0) + 1);
        each.push({ who, name: p2 });
        say.push(`${g.pn(who)} votes again for ${label(p2)}`);
      }
    }
    g.log(say.join('; ') + '.');
    done();
    const run = function* (name: string, n?: number) {
      const sub = svarAbility(ctx.svars, name);
      if (!sub) return;
      ensureUntargeted(ctx, sub);
      const saved = ctx.svars;
      if (n !== undefined) ctx.svars = { ...saved, VoteNum: String(n) };
      try { yield* runChain(ctx, sub, name, ctx.targets); } finally { ctx.svars = saved; }
    };
    if (p.EachVote === 'True') {
      for (const v of each) {
        const mark = 'p:' + v.who;
        ctx.remembered.push(mark);
        try { yield* run(v.name); } finally { const i = ctx.remembered.lastIndexOf(mark); if (i >= 0) ctx.remembered.splice(i, 1); }
      }
      return;
    }
    if (p.StoreVoteNum === 'True') {
      for (const n of names) { const k = votes.get(n) ?? 0; if (k > 0) yield* run(n, k); }
      return;
    }
    const top = Math.max(...votes.values());
    const winners = names.filter((n) => votes.get(n) === top);
    if (winners.length > 1 && p.VoteTiedAbility) { g.log(`${ctx.sourceName}: the vote is tied.`); yield* run(p.VoteTiedAbility); return; }
    for (const w of winners) { g.log(`${label(w)} wins the vote.`); yield* run(w); }
  },
});
// "Each player may bid life ... In turn order, each player may top the high bid." (Pain's Reward, Illicit Auction)
registerEffect('BidLife', {
  handledParams: ['StartBidding', 'BidSubAbility', 'ValidTgts'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const playing = () => g.apnap(ctx.controller).filter((x) => g.player(x).status === 'playing');
    const bid = function* (who: PlayerId, min: number, max: number, prompt: string): Generator<DecisionReq, number, DecisionResponse> {
      const resp: DecisionResponse = yield { kind: 'chooseNumber', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt, min, max, cancellable: false };
      return resp.kind === 'number' ? Math.max(min, Math.min(max, resp.value)) : min;
    };
    let leader: PlayerId = ctx.controller;
    let high = 0;
    if (ab.params.StartBidding === 'Any') high = yield* bid(leader, 0, Math.max(0, g.player(leader).life), `${ctx.sourceName}: your opening bid (life)`);
    g.log(`${g.pn(leader)} opens the bidding at ${high}.`);
    const order = playing();
    let at = order.indexOf(leader);
    let passes = 0;
    while (passes < order.length - 1) {
      at = (at + 1) % order.length;
      const who = order[at];
      if (who === leader) { passes = order.length; break; }
      const max = Math.max(0, g.player(who).life);
      const v = max > high ? yield* bid(who, high, max, `${ctx.sourceName}: the high bid is ${high} (${g.pn(leader)}). Bid more, or keep ${high} to pass`) : high;
      if (v > high) { high = v; leader = who; passes = 0; g.log(`${g.pn(who)} bids ${v}.`); } else { passes++; g.log(`${g.pn(who)} passes.`); }
    }
    g.log(`${g.pn(leader)} wins the bidding at ${high}.`);
    if (ctx.source) ctx.source.chosen.number = high;
    const next = svarAbility(ctx.svars, ab.params.BidSubAbility);
    if (!next) return;
    ensureUntargeted(ctx, next);
    ctx.remembered.push('p:' + leader);
    yield* runChain(ctx, next, ab.params.BidSubAbility!, ctx.targets);
  },
});
export type { PlayerId };
