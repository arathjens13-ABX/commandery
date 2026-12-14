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
  handledParams: ['Defined', 'Choices', 'VoteTiedAbility', 'StoreVoteNum', 'VoteCard', 'VoteSubAbility', 'VoteMessage', 'AILogic', 'StackDescription', 'Secretly', 'VotePlayer', 'RememberVotedObjects'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.VoteType || p.EachVote) throw new EngineUnsupported('Vote variant');
    // Secret council (Secretly$): votes are made one by one but only revealed (logged) once everyone has voted, which is what happens below anyway
    const r = resolveDefined(ctx, p.Defined ?? 'Player');
    const alive = new Set(r.players.filter((x) => g.player(x).status === 'playing'));
    // starting with you, then in turn order
    const order = g.apnap(ctx.controller).filter((x) => alive.has(x));
    const votes = new Map<string, number>();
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
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: vote for ${p.VotePlayer === 'Other' ? 'another player' : 'a player'}`, options: cands.map((x) => ({ id: x, label: g.pn(x) })), min: 1, max: 1, cancellable: false };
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
          kind: 'chooseCards', purpose: 'other', player: who, prompt: `${ctx.sourceName}: vote ${p.VoteMessage ?? 'for a permanent'}`, sourceId: ctx.source?.id,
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
    const names = (p.Choices ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!names.length) throw new EngineUnsupported('Vote without Choices');
    const label = (n: string) => (svarAbility(ctx.svars, n)?.params.SpellDescription ?? n).replace(/CARDNAME/g, ctx.sourceName);
    for (const who of order) {
      const resp = yield {
        kind: 'chooseOption', purpose: 'mode', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: vote`,
        options: names.map((n) => ({ id: n, label: label(n) })), min: 1, max: 1, cancellable: false,
      };
      const pick = resp.kind === 'options' && names.includes(resp.ids[0]) ? resp.ids[0] : names[0];
      votes.set(pick, (votes.get(pick) ?? 0) + 1);
      ballots[who] = pick;
      say.push(`${g.pn(who)} votes for ${label(pick)}`);
      // "While voting, you may vote an additional time" (The Valeyard, Tivit, Seller of Secrets)
      for (let k = playerStaticNum(g, who, 'AdditionalOptionalVote'); k > 0; k--) {
        const r2 = yield {
          kind: 'chooseOption', purpose: 'mode', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: you may vote an additional time`,
          options: [...names.map((n) => ({ id: n, label: label(n) })), { id: '__skip', label: "Don't vote again" }], min: 1, max: 1, cancellable: false,
        };
        const p2 = r2.kind === 'options' ? r2.ids[0] : '__skip';
        if (!names.includes(p2)) break;
        votes.set(p2, (votes.get(p2) ?? 0) + 1);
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
export type { PlayerId };
