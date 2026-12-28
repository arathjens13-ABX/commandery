// DungeonCompleted / RoomEntered / TakeInitiative triggers (dungeon.ts)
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

// "Whenever you become the monarch" (Custodi Lich, Knights of the Black Rose)
registerTrigger('BecomeMonarch', {
  handledParams: ['ValidPlayer', 'BeginTurn'],
  events: ['BecomeMonarch'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
// "Whenever a player mills a nonland card" (Glowing One, Infesting Radroach): one event per milled card
registerTrigger('Milled', {
  handledParams: ['ValidPlayer', 'ValidCard'],
  events: ['Milled'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && (!tc.trig.params.ValidCard || validCard(tc, ev)); },
});
// "Whenever you investigate" (Lonis, Tamiyo), "Whenever you give a gift" (Bloomburrow), "Whenever a creature you control fights"
// "Whenever players finish voting" (Erestor of the Council, Model of Unity); List$ only names what the ballot data feeds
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
// "Whenever a creature you control explores" (Merfolk Cave-Diver, Nicanzil)
registerTrigger('Explores', {
  handledParams: ['ValidCard', 'ValidExplored'],
  events: ['Explored'],
  matches(tc, ev) {
    // "explores a land card" / "a nonland card" (Nicanzil): an empty library reveals neither
    const want = tc.trig.params.ValidExplored;
    if (want && (ev.extra as { land?: boolean } | undefined)?.land !== !/nonland/i.test(want)) return false;
    return validCard(tc, ev);
  },
});
// "Whenever you roll a 4 or higher" (Mr. House, Netherese Puzzle-Ward)
registerTrigger('RolledDie', {
  handledParams: ['ValidPlayer', 'ValidResult', 'ValidSides', 'Natural'],
  events: ['RolledDie'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    const vr = tc.trig.params.ValidResult;
    // the emitted amount is the natural roll (modifiers aren't applied to the event)
    if (vr === 'Highest') { if ((ev.amount ?? 0) !== Number((ev.extra as { sides?: number } | undefined)?.sides)) return false; }
    else if (vr && /^\d+$/.test(vr)) { if ((ev.amount ?? 0) !== +vr) return false; }
    else if (vr) { const m = /^(GE|LE|EQ)(\d+)$/.exec(vr); const n = ev.amount ?? 0; if (!m || !(m[1] === 'GE' ? n >= +m[2] : m[1] === 'LE' ? n <= +m[2] : n === +m[2])) return false; }
    const vs = tc.trig.params.ValidSides;
    if (vs && Number(vs) !== Number((ev.extra as { sides?: number } | undefined)?.sides)) return false;
    return true;
  },
});
// "Whenever you copy a spell" (Parnesse, The Twelfth Doctor)
registerTrigger('SpellCopy', {
  handledParams: ['ValidActivatingPlayer', 'ValidCard'],
  events: ['SpellCopied'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player) && (!tc.trig.params.ValidCard || validCard(tc, ev)); },
});
// "Whenever one or more nonland cards are milled" (Mirelurk Queen): once per mill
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
// "Whenever CARDNAME becomes crewed" (Ghost Ark)
registerTrigger('BecomesCrewed', {
  handledParams: ['ValidCard', 'ValidCrewAmount'],
  events: ['BecomesCrewed'],
  // "if it was crewed by exactly two creatures" (Mighty Servant of Leuk-o)
  matches(tc, ev) {
    const n = tc.trig.params.ValidCrewAmount;
    return (n === undefined || (ev.extra as { crew?: number } | undefined)?.crew === +n) && validCard(tc, ev);
  },
});

// "Whenever this creature crews a Vehicle / saddles a Mount": TriggeredCard is the Vehicle or Mount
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

// "Whenever you roll one or more dice" and "whenever you face a dilemma": only who did it matters
for (const api of ['RolledDieOnce', 'FacesDilemma']) registerTrigger(api, {
  handledParams: ['ValidPlayer'],
  events: [api],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

registerTrigger('SearchedLibrary', {
  handledParams: ['ValidPlayer', 'SearchOwnLibrary'],
  events: ['SearchedLibrary'],
  matches(tc, ev) {
    if (tc.trig.params.SearchOwnLibrary === 'True' && ev.extra?.owner !== ev.player) return false;
    return validPlayer(tc, ev, 'ValidPlayer', ev.player);
  },
});
