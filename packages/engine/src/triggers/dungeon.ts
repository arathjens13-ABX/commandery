import { registerTrigger } from '../registry.js';
import { validPlayer, validCard, trigFc } from './common.js';
import { matchesFilter } from '../filters.js';

registerTrigger('ElementalBend', { handledParams: ['ValidPlayer'], events: ['ElementalBend'], matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
registerTrigger('DungeonCompleted', {
  handledParams: ['ValidPlayer'],
  events: ['DungeonCompleted'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
registerTrigger('RoomEntered', {
  handledParams: ['ValidPlayer', 'ValidCard', 'ValidRoom'],
  events: ['RoomEntered'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && validCard(tc, ev); },
});
registerTrigger('TakesInitiative', {
  handledParams: ['ValidPlayer'],
  events: ['TakeInitiative'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

// Custodi Lich, Knights of the Black Rose
registerTrigger('BecomeMonarch', {
  handledParams: ['ValidPlayer', 'BeginTurn'],
  events: ['BecomeMonarch'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
// Glowing One, Infesting Radroach
registerTrigger('Milled', {
  handledParams: ['ValidPlayer', 'ValidCard'],
  events: ['Milled'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && (!tc.trig.params.ValidCard || validCard(tc, ev)); },
});
// Erestor of the Council, Model of Unity
registerTrigger('Vote', { handledParams: ['List'], events: ['Vote'], matches() { return true; } });
registerTrigger('Investigated', { handledParams: ['ValidPlayer', 'FirstTime'], events: ['Investigated'], matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
registerTrigger('GiveGift', { handledParams: ['ValidPlayer'], events: ['GiveGift'], matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
registerTrigger('Fight', { handledParams: ['ValidCard'], events: ['Fought'], matches(tc, ev) { return !tc.trig.params.ValidCard || validCard(tc, ev); } });
registerTrigger('FightOnce', {
  handledParams: ['ValidCard'],
  events: ['FoughtOnce'],
  matches(tc, ev) {
    const ids = (ev.extra?.cards as string[]) ?? [];
    const v = tc.trig.params.ValidCard;
    return !v || ids.some((id) => { const o = tc.g.obj(id); return !!o && matchesFilter(trigFc(tc), v, o); });
  },
});
registerTrigger('Destroyed', {
  handledParams: ['ValidCard', 'ValidCauser'],
  events: ['Destroyed'],
  matches(tc, ev) {
    if (tc.trig.params.ValidCard && !validCard(tc, ev)) return false;
    const vc = tc.trig.params.ValidCauser;
    const causer = (ev.extra as { causer?: string } | undefined)?.causer;
    return !vc || (!!causer && matchesFilter(trigFc(tc, ev), vc, causer));
  },
});
registerTrigger('TurnBegin', { handledParams: ['ValidPlayer'], events: ['TurnBegin'], matches(tc, ev) { return !tc.trig.params.ValidPlayer || validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
registerTrigger('ChangesController', {
  handledParams: ['ValidCard', 'ValidOriginalController'],
  events: ['ChangesController'],
  matches(tc, ev) {
    if (tc.trig.params.ValidCard && !validCard(tc, ev)) return false;
    const from = (ev.extra as { from?: string } | undefined)?.from;
    const vo = tc.trig.params.ValidOriginalController;
    return !vo || (!!from && matchesFilter(trigFc(tc, ev), vo, from));
  },
});
// Merfolk Cave-Diver, Nicanzil, Current Conductor
registerTrigger('Explores', {
  handledParams: ['ValidCard', 'ValidExplored'],
  events: ['Explored'],
  matches(tc, ev) {
    // Nicanzil, Current Conductor
    const want = tc.trig.params.ValidExplored;
    if (want && (ev.extra as { land?: boolean } | undefined)?.land !== !/nonland/i.test(want)) return false;
    return validCard(tc, ev);
  },
});
// Netherese Puzzle-Ward
registerTrigger('RolledDie', {
  handledParams: ['ValidPlayer', 'ValidResult', 'ValidSides', 'Natural'],
  events: ['RolledDie'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    const vr = tc.trig.params.ValidResult;
    if (vr === 'Highest') { if ((ev.amount ?? 0) !== Number((ev.extra as { sides?: number } | undefined)?.sides)) return false; }
    else if (vr && /^\d+$/.test(vr)) { if ((ev.amount ?? 0) !== +vr) return false; }
    else if (vr) { const m = /^(GE|LE|EQ)(\d+)$/.exec(vr); const n = ev.amount ?? 0; if (!m || !(m[1] === 'GE' ? n >= +m[2] : m[1] === 'LE' ? n <= +m[2] : n === +m[2])) return false; }
    const vs = tc.trig.params.ValidSides;
    if (vs && Number(vs) !== Number((ev.extra as { sides?: number } | undefined)?.sides)) return false;
    return true;
  },
});
// Grip of Chaos
registerTrigger('SpellAbilityCopy', {
  handledParams: ['IsSingleTarget'],
  events: ['SpellCopied'],
  matches(tc, ev) {
    if (tc.trig.params.IsSingleTarget !== 'True') return true;
    const item = tc.g.s.stack.find((i) => i.sourceId === ev.card);
    return !!item && Object.values(item.targets ?? {}).flat().length === 1;
  },
});
// Parnesse, the Subtle Brush, The Twelfth Doctor
registerTrigger('SpellCopy', {
  handledParams: ['ValidActivatingPlayer', 'ValidCard'],
  events: ['SpellCopied'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player) && (!tc.trig.params.ValidCard || validCard(tc, ev)); },
});
// Mirelurk Queen
for (const mode of ['MilledAll', 'MilledOnce']) registerTrigger(mode, {
  handledParams: ['ValidPlayer', 'ValidCard'],
  events: ['MilledAll'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    const vc = tc.trig.params.ValidCard;
    if (!vc) return true;
    const ids = ((ev.extra as { cards?: string[] } | undefined)?.cards ?? []);
    const hit = ids.filter((id) => { const o = tc.g.obj(id); return !!o && matchesFilter(trigFc(tc, ev), vc, o); });
    if (!hit.length) return false;
    tc.event = { ...ev, amount: hit.length, card: hit[0] as typeof ev.card, extra: { ...ev.extra, cards: hit } };
    return true;
  },
});
// Ghost Ark
registerTrigger('BecomesCrewed', {
  handledParams: ['ValidCard', 'ValidCrewAmount'],
  events: ['BecomesCrewed'],
  // Mighty Servant of Leuk-o
  matches(tc, ev) {
    const n = tc.trig.params.ValidCrewAmount;
    return (n === undefined || (ev.extra as { crew?: number } | undefined)?.crew === +n) && validCard(tc, ev);
  },
});

for (const api of ['Crewed', 'Saddled']) registerTrigger(api, {
  handledParams: ['ValidCrew', 'ValidVehicle', 'Phase'],
  events: [api],
  matches(tc, ev) {
    const who = tc.g.obj(ev.extra?.crewer as string);
    if (!who || !matchesFilter(trigFc(tc, ev), tc.trig.params.ValidCrew ?? 'Card.Self', who)) return false;
    const v = tc.g.obj(ev.card!);
    return !tc.trig.params.ValidVehicle || (!!v && matchesFilter(trigFc(tc, ev), tc.trig.params.ValidVehicle, v));
  },
});

for (const api of ['RolledDieOnce', 'FacesDilemma']) registerTrigger(api, {
  handledParams: ['ValidPlayer', 'Random'],
  events: [api],
  matches(tc, ev) { return (tc.trig.params.Random === 'True') === !!ev.extra?.random && validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

registerTrigger('SearchedLibrary', {
  handledParams: ['ValidPlayer', 'SearchOwnLibrary'],
  events: ['SearchedLibrary'],
  matches(tc, ev) {
    if (tc.trig.params.SearchOwnLibrary === 'True' && ev.extra?.owner !== ev.player) return false;
    return validPlayer(tc, ev, 'ValidPlayer', ev.player);
  },
});
