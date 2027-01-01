import { chars } from './characteristics.js';
import type { PlayerId, TargetRef } from '@commandery/shared';
import type { GameObject } from './state.js';
import type { Ctx } from './registry.js';
import { matchesFilter, filterCtxOf } from './filters.js';
import { getFilterProp } from './registry.js';

export interface DefinedResult {
  objects: GameObject[];
  players: PlayerId[];
}

export function votedOpponents(ctx: Ctx, same: boolean): PlayerId[] {
  const ballots = (ctx.event?.extra?.ballots ?? {}) as Record<string, string>;
  const mine = ballots[ctx.controller];
  return ctx.g.opponents(ctx.controller).filter((p) => ballots[p] !== undefined && (mine !== undefined && (ballots[p] === mine) === same));
}

export function objOrLki(ctx: Ctx, id: string): GameObject | undefined {
  return ctx.g.s.objects[id] ?? ctx.g.s.lki[id]?.obj;
}

function leftCard(ctx: Ctx): GameObject | undefined {
  const ev = ctx.event;
  const id = ev?.card ?? ev?.oldId;
  return id ? objOrLki(ctx, id) : undefined;
}

function refToResult(ctx: Ctx, refs: TargetRef[], out: DefinedResult, follow = false): void {
  for (const t of refs) {
    if (t.kind === 'player') out.players.push(t.id);
    else {
      const now = follow ? (ctx.scratch.became as Record<string, string> | undefined)?.[t.id] : undefined;
      const moved = now ? ctx.g.obj(now) : undefined;
      const o = moved?.zone === 'battlefield' ? moved : objOrLki(ctx, t.id);
      if (o) out.objects.push(o);
    }
  }
}

function remToResult(ctx: Ctx, list: string[], out: DefinedResult, lki = false): void {
  for (const r of list) {
    if (r.startsWith('p:')) out.players.push(r.slice(2));
    else {
      let o: GameObject | undefined = ctx.g.s.objects[r] ?? (lki ? ctx.g.s.lki[r]?.obj : undefined);
      // CR 400.7
      if (!o && !lki) {
        let id: string | undefined = r;
        for (let hop = 0; hop < 6 && id && !o; hop++) {
          const e = ctx.g.s.turnInfo.entered.find((x) => x.oldId === id);
          id = e?.id;
          o = id ? ctx.g.s.objects[id] : undefined;
        }
      }
      if (o) out.objects.push(o);
      if (typeof o?.special?.scattered === 'string') for (const id of o.special.scattered.split(',')) { const x = ctx.g.s.objects[id]; if (x) out.objects.push(x); }
    }
  }
}

/** Wanderwine Prophets, Minsc & Boo, Timeless Heroes */
export function sacrificedTokens(ctx: Ctx): GameObject[] {
  const { objects, lki, turnInfo } = ctx.g.s;
  return ctx.remembered.map((id) => (objects[id] ? undefined : lki[id]?.obj)).filter((o): o is GameObject => !!o?.isToken && !!turnInfo.sacrificedIds?.some((x) => x.id === o.id));
}

export function originalHost(ctx: Ctx): GameObject | undefined {
  const id = ctx.item?.ability.params.OriginalHostId;
  return id ? objOrLki(ctx, id) : undefined;
}

function refToSpawned(ctx: Ctx, saved: string, out: { players: PlayerId[]; objects: GameObject[] }): void {
  for (const id of saved.split(',').filter(Boolean)) {
    if (id.startsWith('p:')) out.players.push(id.slice(2) as PlayerId);
    else { const o = ctx.g.obj(id) ?? ctx.g.s.lki[id]?.obj; if (o) out.objects.push(o); }
  }
}

export function resolveDefined(ctx: Ctx, def: string | undefined, ownTargets?: TargetRef[]): DefinedResult {
  const out: DefinedResult = { objects: [], players: [] };
  if (!def) return out;
  const g = ctx.g;
  const ev = ctx.event;
  if (def.startsWith('PlayerUIDs:')) { out.players.push(...def.slice(11).split(';').filter(Boolean)); return out; }
  if (/^Player\.controls\w+,controls/.test(def)) {
    const fc = filterCtxOf(ctx);
    for (const p of g.alivePlayers()) if (def.slice(7).split(',').some((alt) => matchesFilter(fc, `Player.${alt}`, p.id))) out.players.push(p.id);
    return out;
  }
  for (const raw of (/^AttachedTo /.test(def) ? [def] : def.split(/\s*&\s*|,(?![^<]*>)/))) {
    const d = raw.trim();
    const targets = ownTargets ?? ctx.targets;
    switch (d) {
      case 'Self': case 'Parent': case 'CorrectedSelf': {
        let o = ctx.source ?? (ctx.sourceLki?.obj);
        // Estrid's Invocation
        if (o && d === 'CorrectedSelf') for (let e; (e = g.s.turnInfo.entered.find((x) => x.oldId === o!.id)) && g.obj(e.id);) o = g.obj(e.id)!;
        if (o) out.objects.push(o);
        break;
      }
      case 'TriggeredSpellAbility': case 'TriggeredSA': {
        const id = ev?.card;
        const o = id ? g.obj(id) : undefined;
        if (o && o.zone === 'stack') out.objects.push(o);
        break;
      }
      // Vodalian War Machine
      case 'TriggeredSpellAbility>TappedCards': {
        const it = g.s.stack.find((i) => i.id === ev?.extra?.stackId);
        out.objects.push(...((it?.scratch?.tapped ?? []) as GameObject[]).map((o) => g.obj(o.id) ?? o));
        break;
      }
      case 'ExiledWith': case 'ExiledWithSource': {
        for (const id of (ctx.source ?? ctx.sourceLki?.obj)?.linked ?? []) { const o = g.obj(id); if (o && o.zone === 'exile') out.objects.push(o); }
        break;
      }
      case 'You': out.players.push(ctx.controller); break;
      case 'Opponent': case 'Opponents': out.players.push(...g.opponents(ctx.controller)); break;
      case 'Player': case 'Players': out.players.push(...g.alivePlayers().map((p) => p.id)); break;
      case 'Player.Other': out.players.push(...g.opponents(ctx.controller)); break;
      case 'Targeted': refToResult(ctx, targets, out, true); break;
      // Close Encounter
      case 'RevealedCards': for (const c of (ctx.scratch.revealedCost ?? ctx.item?.scratch?.revealedCost ?? []) as GameObject[]) { const o = g.obj(c.id) ?? objOrLki(ctx, c.id); if (o) out.objects.push(o); } break;
      case 'BottomOfLibrary': { const id = g.s.lists[ctx.controller].library[0]; const o = id ? g.obj(id) : undefined; if (o) out.objects.push(o); break; }
      case 'RememberedFirst': remToResult(ctx, ctx.remembered.slice(0, 1), out); break;
      case 'NonOpponent': out.players.push(...g.alivePlayers().map((p) => p.id).filter((id) => !g.opponents(ctx.controller).includes(id))); break;
      // Krasis Incubation
      case 'AttachedBy Returned': for (const c of (ctx.scratch.exiled ?? ctx.item?.scratch?.exiled ?? []) as GameObject[]) { const o = c.attachedTo ? g.obj(c.attachedTo) : undefined; if (o) out.objects.push(o); } break;
      case 'TargetedAndYou': refToResult(ctx, targets, out); if (!out.players.includes(ctx.controller)) out.players.unshift(ctx.controller); break;
      case 'ParentTarget': refToResult(ctx, ctx.parentTargets ?? targets, out, true); break;
      case 'TargetedPlayer': case 'ThisTargetedPlayer': for (const t of targets) if (t.kind === 'player') out.players.push(t.id); break;
      // Death by Dragons
      case 'NonTargeted': { const tp = new Set(targets.filter((t) => t.kind === 'player').map((t) => t.id)); for (const p of g.alivePlayers()) if (!tp.has(p.id)) out.players.push(p.id); break; }
      case 'Caster': out.players.push(ctx.controller); break;
      case 'CardController': { const o = ctx.source ?? ctx.sourceLki?.obj; out.players.push(o?.controller ?? ctx.controller); break; }
      case 'ImprintedLKI': remToResult(ctx, ctx.imprinted, out, true); break;
      case 'Convoked': { const raw = ctx.source?.cast?.paid?.convoked ?? ctx.sourceLki?.obj.cast?.paid?.convoked; const ids = typeof raw === 'string' && raw ? raw.split(',') : []; for (const id of ids) { const o = g.obj(id); if (o) out.objects.push(o); } break; }
      case 'ParentTargetedController': {
        for (const t of ctx.parentTargets ?? targets) {
          if (t.kind === 'player') out.players.push(t.id);
          else { const o = objOrLki(ctx, t.id); if (o) out.players.push(o.controller); }
        }
        break;
      }
      case 'TriggeredOpponentVotedSame': case 'TriggeredOpponentVotedDiff': out.players.push(...votedOpponents(ctx, d === 'TriggeredOpponentVotedSame')); break;
      case 'TargetedCard': case 'ThisTargetedCard': for (const t of targets) if (t.kind === 'object') refToResult(ctx, [t], out); break;
      case 'TargetedController': case 'TargetedOwner': case 'TargetedOrController': case 'ThisTargetedController': case 'ThisTargetedOwner': {
        for (const t of targets) {
          if (t.kind === 'player') out.players.push(t.id);
          else {
            const o = objOrLki(ctx, t.id);
            if (o) out.players.push(d.endsWith('TargetedOwner') ? o.owner : o.controller);
          }
        }
        break;
      }
      // Fractured Identity
      case 'NonTargetedController': {
        const ctrls = new Set<string>();
        for (const t of targets) if (t.kind === 'object') { const o = objOrLki(ctx, t.id); if (o) ctrls.add(o.controller); }
        for (const p of g.alivePlayers()) if (!ctrls.has(p.id)) out.players.push(p.id);
        break;
      }
      case 'Remembered': case 'RememberedCard': remToResult(ctx, ctx.remembered, out); break;
      case 'DirectRemembered': remToResult(ctx, ctx.remembered, out, true); break;
      case 'RememberedPlayer': for (const r of ctx.remembered) if (r.startsWith('p:')) out.players.push(r.slice(2)); break;
      case 'RememberedController': case 'RememberedOwner': case 'RememberedCardController': {
        // Guff Rewrites History, Chaotic Transformation
        const onlyPlayers = ctx.remembered.length > 0 && ctx.remembered.every((r) => r.startsWith('p:'));
        for (const r of ctx.remembered) {
          if (r.startsWith('p:')) { if (onlyPlayers) out.players.push(r.slice(2)); continue; }
          const o = objOrLki(ctx, r);
          if (o) out.players.push(d === 'RememberedOwner' ? o.owner : o.controller);
          // Whirlwind Denial
          else { const it = g.s.stack.find((i) => i.id === r); if (it) out.players.push(it.controller); }
        }
        break;
      }
      case 'ImprintedController': case 'ImprintedOwner': {
        for (const r of ctx.imprinted) {
          if (r.startsWith('p:')) continue;
          const o = objOrLki(ctx, r);
          if (o) out.players.push(d === 'ImprintedOwner' ? o.owner : o.controller);
        }
        break;
      }
      case 'OppNonRememberedController': case 'OppNonRememberedOwner': {
        const ctrl = new Set(ctx.remembered.filter((r) => !r.startsWith('p:')).map((r) => { const o = objOrLki(ctx, r); return d === 'OppNonRememberedOwner' ? o?.owner : o?.controller; }).filter(Boolean));
        out.players.push(...g.opponents(ctx.controller).filter((p) => !ctrl.has(p)));
        break;
      }
      case 'ChosenCardController': case 'ChosenCardOwner': {
        const id = ctx.source?.chosen.card;
        const o = id ? objOrLki(ctx, id) : undefined;
        if (o) out.players.push(d === 'ChosenCardOwner' ? o.owner : o.controller);
        break;
      }
      case 'NextPlayerToYourLeft': out.players.push(g.nextPlayer(ctx.controller)); break;
      case 'NextPlayerToYourRight': { const ord = g.apnap(ctx.controller); if (ord.length > 1) out.players.push(ord[ord.length - 1]); break; }
      case 'Top_2_OfLibrary': case 'Top_3_OfLibrary': case 'Top_4_OfLibrary': case 'Top_5_OfLibrary': case 'Top_10_OfLibrary': { for (const id of g.s.lists[ctx.controller].library.slice(-Number(d.split('_')[1])).reverse()) { const o = g.obj(id); if (o) out.objects.push(o); } break; }
      case 'TopOfLibrary': { const id = g.s.lists[ctx.controller].library.at(-1); const o = id ? g.obj(id) : undefined; if (o) out.objects.push(o); break; }
      // Zur's Weirding
      case 'NonReplacedPlayer': { const pl = ctx.scratch.replacedPlayer as string | undefined; if (pl) out.players.push(...g.apnap(ctx.controller).filter((p) => p !== pl && g.player(p).status === 'playing')); break; }
      case 'ReplacedPlayer': { const pl = ctx.scratch.replacedPlayer as string | undefined; if (pl) out.players.push(pl as never); break; }
      case 'ReplacedCardController': case 'ReplacedCardLKIController': { const o = (ctx.scratch.replacedOld ?? ctx.scratch.replacedCard) as GameObject | undefined; if (o) out.players.push(o.controller); break; }
      case 'ReplacedCard': case 'ReplacedTarget': { if (d === 'ReplacedTarget' && ctx.event?.type === 'DamageDone' && ctx.event.target) { const t = ctx.event.target; if (t.kind === 'player') out.players.push(t.id); else { const o = g.obj(t.id); if (o) out.objects.push(o); } break; } const o = (ctx.scratch.replacedCard as GameObject | undefined) ?? (ctx.event?.type === 'Immediate' && ctx.event.card ? g.obj(ctx.event.card) : undefined); if (o) out.objects.push(o); break; }
      case 'RememberedLKI':
        remToResult(ctx, ctx.remembered, out);
        // Saw in Half on a token
        for (const r of ctx.remembered) { const t = !ctx.g.s.objects[r] ? ctx.g.s.lki[r]?.obj : undefined; if (t?.isToken && !out.objects.some((o) => o.id === t.id)) out.objects.push(t); }
        break;
      case 'DelayTriggerRememberedLKI': case 'DelayTriggerRemembered': remToResult(ctx, ctx.remembered, out); break;
      case 'Imprinted': remToResult(ctx, ctx.imprinted, out); break;
      // cards encoded on this creature (Cipher)
      case 'Encoded': { const src = ctx.source; if (src) for (const o of g.inZone('exile')) if (o.special?.encodedOn === src.id) out.objects.push(o); break; }
      // Parallax Dementia
      case 'AttachedBy TriggeredCardLKICopy': { const id = ev?.cardLki?.obj?.attachedTo ?? (ev?.oldId ? g.s.lki[ev.oldId]?.obj?.attachedTo : undefined); const o = id ? g.obj(id) : undefined; if (o?.zone === 'battlefield') out.objects.push(o); break; }
      case 'AttachedBy Sacrificed': {
        for (const s of (ctx.scratch.sacrificed as GameObject[] | undefined) ?? (ctx.item?.scratch?.sacrificed as GameObject[] | undefined) ?? []) { const o = s.attachedTo ? g.obj(s.attachedTo) : undefined; if (o) out.objects.push(o); }
        break;
      }
      case 'TriggeredAttackerOwner': for (const a of (ev?.type === 'Attacks' && ev.card ? [ev.card] : ev?.attackers ?? [])) { const o = objOrLki(ctx, a); if (o && !out.players.includes(o.zoneOwner)) out.players.push(o.zoneOwner); } break;
      case 'OppNonTriggeredTarget': { const hit = ev?.target?.kind === 'player' ? ev.target.id : ev?.target ? objOrLki(ctx, ev.target.id)?.controller : undefined; out.players.push(...g.opponents(ctx.controller).filter((p) => p !== hit)); break; }
      case 'OppNonTriggeredDefender': { const hit = ev?.defender?.kind === 'player' ? ev.defender.id : ev?.defender ? objOrLki(ctx, ev.defender.id)?.controller : undefined; out.players.push(...g.opponents(ctx.controller).filter((p) => p !== hit)); break; }
      case 'TargetedSource': for (const t of targets) if (t.kind === 'object') { const it = g.s.stack.find((i) => i.id === t.id); const o = it && it.kind !== 'spell' ? objOrLki(ctx, it.sourceId) : g.obj(t.id); if (o) out.objects.push(o); } break;
      case 'TriggeredFighterLKICopy': case 'TriggeredFighter': { const id = (ctx.event as { card?: string } | undefined)?.card; const o = id ? objOrLki(ctx, id) : undefined; if (o) out.objects.push(o); break; }
      // Plaguecrafter
      case 'NonRememberedController': case 'NonRememberedOwner': {
        const did = new Set(ctx.remembered.map((id) => { const o = objOrLki(ctx, id); return d === 'NonRememberedOwner' ? o?.owner : o?.controller; }).filter(Boolean));
        for (const pl of g.alivePlayers()) if (!did.has(pl.id)) out.players.push(pl.id);
        break;
      }
      case 'Enchanted': case 'Equipped': case 'AttachedTo': case 'EnchantedBy': {
        const src = ctx.source ?? ctx.sourceLki?.obj;
        if (src?.attachedTo) {
          const o = g.obj(src.attachedTo);
          if (o) out.objects.push(o);
        }
        break;
      }
      case 'EnchantedController': case 'EquippedController': case 'EnchantedPlayer': {
        const src = ctx.source ?? ctx.sourceLki?.obj;
        if (src?.attachedTo && g.s.players.some((p) => p.id === src.attachedTo)) out.players.push(src.attachedTo);
        else if (src?.attachedTo) {
          const o = g.obj(src.attachedTo);
          if (o) out.players.push(o.controller);
        }
        break;
      }
      case 'ChosenCard': {
        const ids = new Set([...(ctx.source?.chosen.card ? [ctx.source.chosen.card] : []), ...(ctx.source?.chosen.cards ?? [])]);
        for (const id of ids) { const o = g.obj(id); if (o) out.objects.push(o); }
        break;
      }
      case 'ChosenPlayer': case 'Player.Chosen': case '.Chosen': if (ctx.source?.chosen.player) out.players.push(ctx.source.chosen.player); break;
      case 'You.Controller': break;
      // Blazing Torch, Hold for Ransom
      case 'OriginalHost': case 'OriginalHostController': {
        const host = originalHost(ctx);
        if (host) { if (d === 'OriginalHost') out.objects.push(host); else out.players.push(host.controller); }
        break;
      }
      // Souls of the Faultless
      case 'AttackingPlayer': out.players.push(g.s.activePlayer); break;
      // Barroom Brawl
      case 'NextOpponentToYourLeft': { let p = g.nextPlayer(ctx.controller); for (let i = 0; i < g.s.players.length && p === ctx.controller; i++) p = g.nextPlayer(p); if (p !== ctx.controller) out.players.push(p); break; }
      // Stensian Sanguinist, Glorious End
      case 'EffectSource': { const o = ctx.source ?? ctx.sourceLki?.obj; if (o) out.objects.push(o); break; }
      case 'SourceController': { const o = ctx.source ?? ctx.sourceLki?.obj; out.players.push(o?.controller ?? ctx.controller); break; }
      case 'DefendingPlayer': {
        const id = ctx.source?.id ?? ctx.sourceLki?.obj.id;
        const at = g.s.combat?.attackers.find((a) => a.id === id);
        if (at) out.players.push(at.defender);
        else if (ev?.defender?.kind === 'player') out.players.push(ev.defender.id);
        break;
      }
      case 'TriggeredObjectLKICopy': case 'TriggeredObject': { const id = ev?.card; const o = id ? objOrLki(ctx, id) : undefined; if (o) out.objects.push(o); break; }
      case 'TriggeredTargetController': {
        if (ev?.target?.kind === 'player') out.players.push(ev.target.id);
        else if (ev?.target) { const o = objOrLki(ctx, ev.target.id); if (o) out.players.push(o.controller); }
        break;
      }
      case 'TriggeredBlockerController': for (const a of ev?.blockers ?? []) { const o = objOrLki(ctx, a); if (o && !out.players.includes(o.controller)) out.players.push(o.controller); } break;
      case 'TriggeredSourcesController': {
        const ids = (ev?.extra?.sources as string[] | undefined) ?? (ev?.source ? [ev.source] : []);
        for (const id of ids) { const o = objOrLki(ctx, id); if (o && !out.players.includes(o.controller)) out.players.push(o.controller); }
        break;
      }
      case 'TriggeredSpellAbilityController': { const it = g.s.stack.find((i) => i.id === ev?.extra?.stackId); if (it) out.players.push(it.controller); break; }
      case 'TriggeredSourceSAController': if (ev?.player) out.players.push(ev.player); break;
      case 'TriggeredSourceSA': { const id = ev?.extra?.itemId as string | undefined; const o = id ? g.obj(id) : undefined; if (o && o.zone === 'stack') out.objects.push(o); break; }
      case 'TriggeredSpellAbilityTargets': {
        const it = g.s.stack.find((i) => i.id === ev?.card);
        if (it) refToResult(ctx, Object.values(it.targets).flat(), out);
        break;
      }
      case 'FlippedTails': out.players.push(...((ctx.scratch.flippedTails as string[] | undefined) ?? [])); break;
      case 'TriggeredCardOpponent': { const o = leftCard(ctx); if (o) out.players.push(...g.opponents(o.controller)); break; }
      case 'NonTriggeredCardController': case 'NonTriggeredCardOwner': {
        const o = leftCard(ctx);
        const not = o ? (d === 'NonTriggeredCardOwner' ? o.owner : o.controller) : ev?.player;
        for (const p of g.alivePlayers()) if (p.id !== not) out.players.push(p.id);
        break;
      }
      case 'CounterPutCards': for (const c of (ctx.scratch.counterPut as GameObject[] | undefined) ?? []) { const o = g.obj(c.id); if (o) out.objects.push(o); } break;
      case 'Tapped': for (const c of (ctx.scratch.tapped as GameObject[] | undefined) ?? []) { const o = objOrLki(ctx, c.id); if (o) out.objects.push(o); } break;
      case 'TriggeredCards': { const ids = (ev?.extra?.cards as string[] | undefined) ?? (ev?.card ? [ev.card] : []); for (const id of ids) { const o = objOrLki(ctx, id); if (o) out.objects.push(o); } break; }
      case 'TriggeredCard': case 'TriggeredNewCard': case 'TriggeredNewCardLKICopy': if (ev?.card) { const o = objOrLki(ctx, ev.card); if (o) out.objects.push(o); } break;
      // Frontier Siege
      case 'TriggeredCardLKICopy': case 'TriggeredCardLKI': if (ev?.to === 'battlefield' && ev.card && g.obj(ev.card)) out.objects.push(g.obj(ev.card)!); else if (ev?.oldId || ev?.card) { const o = (ev.oldId ? objOrLki(ctx, ev.oldId) : undefined) ?? (ev.card ? objOrLki(ctx, ev.card) : undefined); if (o) out.objects.push(o); } break;
      case 'TriggeredCardLKIController': if (ev?.oldId || ev?.card) { const o = objOrLki(ctx, (ev.oldId ?? ev.card)!); if (o) out.players.push(o.controller); } break;
      case 'TriggeredCardController': { const o = leftCard(ctx); if (o) out.players.push(o.controller); break; }
      case 'TriggeredCardOwner': { const o = leftCard(ctx); if (o) out.players.push(o.owner); break; }
      // Psychic Purge
      case 'TriggeredCauseController': { const c = ev?.extra?.byCtrl ?? ev?.extra?.causer; if (typeof c === 'string') out.players.push(c); break; }
      // Enslave
      case 'EnchantedOwner': { const host = ctx.source?.attachedTo ?? ctx.sourceLki?.obj.attachedTo; const o = host ? objOrLki(ctx, host) : undefined; if (o) out.players.push(o.owner); break; }
      case 'DelayTriggerRememberedController': for (const r of ctx.remembered) if (!r.startsWith('p:')) { const o = objOrLki(ctx, r); if (o) out.players.push(o.controller); } break;
      // Kogla and Yidaro
      case 'DiscardedCards': remToResult(ctx, ((ctx.scratch.discarded ?? ctx.item?.scratch?.discarded ?? []) as GameObject[]).map((c) => c.id), out); break;
      case 'Card': { const o = ctx.source ?? ctx.sourceLki?.obj; if (o) out.objects.push(o); break; }
      // Lightning Storm
      case 'SourceFirstSpell': { const o = ctx.source ? g.obj(ctx.source.id) : undefined; if (o && o.zone === 'stack') out.objects.push(o); break; }
      case 'TriggeredCauser': { const c = ev?.extra?.causer; if (typeof c === 'string') out.players.push(c); break; }
      case 'TriggeredPlayer': case 'TriggeredActivator': case 'TriggeredCardController.': if (ev?.player) out.players.push(ev.player); break;
      case 'TriggeredSourceCard': case 'TriggeredSource': case 'TriggeredSourceLKICopy': if (ev?.source) { const o = objOrLki(ctx, ev.source); if (o) out.objects.push(o); } break;
      case 'TriggeredSources': for (const id of new Set((ev?.extra?.sources as string[] | undefined) ?? (ev?.source ? [ev.source] : []))) { const o = objOrLki(ctx, id); if (o) out.objects.push(o); } break;
      case 'TriggeredSourceController': if (ev?.source) { const o = objOrLki(ctx, ev.source); if (o) out.players.push(o.controller); } break;
      case 'TriggeredTarget': case 'TriggeredTargets': case 'TriggeredTargetLKICopy': if (ev?.target) refToResult(ctx, [ev.target], out); break;
      case 'ReplacedSource': { const id = (ctx.event as { source?: string } | undefined)?.source; const o = id ? objOrLki(ctx, id) : undefined; if (o) out.objects.push(o); break; }
      case 'ChoosingPlayer': { const id = ctx.scratch.choosingPlayer as string | undefined; if (id) out.players.push(id as never); break; }
      case 'ReplacedSourceController': { const id = (ctx.event as { source?: string } | undefined)?.source; const o = id ? objOrLki(ctx, id) : undefined; if (o) out.players.push(o.controller); break; }
      case 'ShieldEffectTarget': { const t = ctx.scratch.shieldTarget as { kind: string; id: string } | undefined; if (t?.kind === 'player') out.players.push(t.id as never); else if (t) { const o = g.obj(t.id); if (o) out.objects.push(o); } break; }
      case 'TriggeredAttackedTarget':
      case 'TriggeredDefender': case 'TriggeredDefendingPlayer': {
        if (!ev?.defender && ev?.isCombat && ev.target?.kind === 'player') out.players.push(ev.target.id);
        if (ev?.defender) {
          if (ev.defender.kind === 'player') out.players.push(ev.defender.id);
          else { const o = objOrLki(ctx, ev.defender.id); if (o) { if (d !== 'TriggeredDefendingPlayer') out.objects.push(o); else out.players.push(o.controller); } }
        }
        break;
      }
      case 'TriggeredAttacker': case 'TriggeredAttackers': case 'TriggeredAttackerLKICopy': {
        const va = d === 'TriggeredAttackers' && ev?.type !== 'Attacks' ? ctx.trigger?.params.ValidAttackers : undefined;
        const fc = va ? filterCtxOf(ctx) : undefined;
        for (const a of (ev?.type === 'Attacks' && ev.card && d !== 'TriggeredAttackers' ? [ev.card] : ev?.attackers ?? [])) {
          const o = objOrLki(ctx, a);
          if (o && (!va || matchesFilter(fc!, va, o))) out.objects.push(o);
        }
        break;
      }
      case 'TriggeredBlocker': case 'TriggeredBlockers': case 'TriggeredBlockerLKICopy': for (const a of ev?.blockers ?? []) { const o = objOrLki(ctx, a); if (o) out.objects.push(o); } break;
      case 'TriggeredAttackerController': {
        const a = ev?.type === 'Attacks' && ev.card ? ev.card : ev?.attackers?.[0];
        const o = a ? objOrLki(ctx, a) : undefined;
        if (o) out.players.push(o.controller); else if (ev?.player) out.players.push(ev.player);
        break;
      }
      case 'TriggeredAttackingPlayer': {
        if (ev?.player) out.players.push(ev.player);
        else for (const a of ev?.attackers ?? []) { const o = objOrLki(ctx, a); if (o) { out.players.push(o.controller); break; } }
        break;
      }
      case 'Controller': { const src = ctx.source ?? ctx.sourceLki?.obj; out.players.push(src ? src.controller : ctx.controller); break; }
      case 'Owner': case 'CardOwner': { const src = ctx.source ?? ctx.sourceLki?.obj; out.players.push(src ? src.owner : ctx.controller); break; }
      case 'ActivePlayer': out.players.push(g.s.activePlayer); break;
      // CR 702.174
      case 'Promised': {
        const src = ctx.source ?? ctx.sourceLki?.obj;
        const pr = ctx.item?.paid?.promised ?? src?.cast?.paid?.promised ?? (src ? g.s.lki[src.id]?.obj.cast?.paid?.promised : undefined);
        if (typeof pr === 'string') out.players.push(pr);
        break;
      }
      // Crimestopper Sprite
      case 'CastSA>Collected': { const o = ctx.source ?? ctx.sourceLki?.obj; if (o?.cast?.paid?.optionalCost) out.objects.push(o); break; }
      case 'Sacrificed': case 'SacrificedCards': case 'Discarded': case 'Exiled': case 'ExiledCards': case 'Returned': case 'Cost': case 'Collected': case 'Beheld': {
        const key = d.startsWith('Sacrificed') ? 'sacrificed' : d === 'Discarded' ? 'discarded' : d === 'Collected' ? 'collected' : d === 'Beheld' ? 'beheld' : d === 'Returned' ? 'returned' : 'exiled';
        const ids = (ctx.scratch[key] as GameObject[] | undefined) ?? [];
        // Jhoira of the Ghitu
        if (d === 'ExiledCards') remToResult(ctx, ids.map((o) => o.id), out);
        else out.objects.push(...ids);
        break;
      }
      default: {
        // Fumble
        const at = /^AttachedTo (\w+)\.([\w,]+)$/.exec(d);
        if (at) {
          const hosts = new Set(resolveDefined(ctx, at[1]).objects.map((o) => o.id));
          const kinds = at[2].split(',').map((x) => x.toLowerCase());
          for (const o of g.inZone('battlefield')) if (hosts.has(o.attachedTo ?? o.lastAttachedTo ?? '') && chars(g, o).subtypes.some((s) => kinds.includes(s.toLowerCase()))) out.objects.push(o);
          break;
        }
        if (/^(Creature|Permanent|Artifact|Enchantment|Land|Planeswalker|Aura|Equipment)(\.|$)/.test(d)) {
          const fc = filterCtxOf(ctx);
          for (const o of g.inZone('battlefield')) if (matchesFilter(fc, d, o)) out.objects.push(o);
        } else if (/^ValidAll /.test(d)) {
          const fc = filterCtxOf(ctx);
          // You're in Command
          for (const zone of ['battlefield', 'graveyard', 'hand', 'exile', 'library', ...(/IsCommander/.test(d) ? ['command' as const] : [])] as const)
            for (const o of zone === 'battlefield' ? g.inZone(zone) : g.s.seatOrder.flatMap((pid) => g.inZone(zone, pid))) if (matchesFilter(fc, d.slice(9), o)) out.objects.push(o);
        } else if (d.startsWith('Spawner>')) {
          const saved = ctx.svars[`__spawner:${d.slice(8)}`];
          if (saved !== undefined) refToSpawned(ctx, saved, out);
          else { const r = resolveDefined(ctx, d.slice(8), ownTargets); out.objects.push(...r.objects); out.players.push(...r.players); }
        } else if (d.startsWith('ValidStack ')) {
          const spec = d.slice(11);
          if (/Activated|Triggered|Ability/.test(spec)) throw new UnsupportedDefined(d);
          const fc = filterCtxOf(ctx);
          for (const it of g.s.stack) if (it.kind === 'spell') { const o = g.obj(it.id); if (o && matchesFilter(fc, spec, o)) out.objects.push(o); }
        } else if (/^Valid(Graveyard|Hand|Exile|Library) /.test(d)) {
          // Revivify, Thrilling Encore
          const zone = d.slice(5, d.indexOf(' ')).toLowerCase() as 'graveyard';
          const fc = filterCtxOf(ctx);
          for (const o of g.s.seatOrder.flatMap((pid) => g.inZone(zone, pid))) if (matchesFilter(fc, d.slice(d.indexOf(' ') + 1), o)) out.objects.push(o);
        } else if (d.startsWith('Valid ')) {
          const spec = d.slice(6);
          const fc = filterCtxOf(ctx);
          for (const o of g.inZone('battlefield')) if (matchesFilter(fc, spec, o)) out.objects.push(o);
        } else if (/^(Player|Opponent)\.OpponentOf \w+$/.test(d)) {
          // Bounty Board
          const of = resolveDefined(ctx, d.slice(d.indexOf(' ') + 1), ownTargets);
          const them = of.players.length ? of.players : of.objects.map((o) => o.controller);
          for (const p of g.alivePlayers()) if (them.some((x) => g.opponents(x).includes(p.id))) out.players.push(p.id);
        } else if (d.startsWith('Player.') || d.startsWith('Opponent.')) {
          const fc = filterCtxOf(ctx);
          for (const p of g.alivePlayers()) if (matchesFilter(fc, d, p.id)) out.players.push(p.id);
        } else if (/^[A-Za-z]+\.[A-Za-z!]/.test(d) && !d.startsWith('Valid')) {
          const dot = d.indexOf('.');
          const base = resolveDefined(ctx, d.slice(0, dot), ownTargets);
          const rest = d.slice(dot + 1);
          const spec = /^[A-Z]/.test(rest) && !getFilterProp(rest.split(/[.+]/)[0]) ? rest : 'Card.' + rest;
          const fc = filterCtxOf(ctx);
          for (const o of base.objects) if (matchesFilter(fc, spec, o)) out.objects.push(o);
          out.players.push(...base.players);
        } else {
          throw new UnsupportedDefined(d);
        }
      }
    }
  }
  return out;
}

export class UnsupportedDefined extends Error {
  constructor(public what: string) {
    super(`unsupported Defined$ ${what}`);
  }
}

export function definedPlayers(ctx: Ctx, def: string | undefined): PlayerId[] {
  const r = resolveDefined(ctx, def);
  const players = [...r.players];
  return [...new Set(players)].filter((p) => ctx.g.s.players.some((x) => x.id === p));
}
