// DungeonCompleted / RoomEntered / TakeInitiative triggers (dungeon.ts)
import { registerTrigger } from '../registry.js';
import { validPlayer, validCard } from './common.js';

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
