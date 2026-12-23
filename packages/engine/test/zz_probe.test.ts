import { it } from 'vitest';
import { resolveDefined } from '../src/defined.js';
import { evalValue } from '../src/values.js';
import { setup } from './boardSetup.js';
it('probe', () => {
  const { game, me } = setup(['Grizzly Bears'], []);
  const src = game.g.s.objects[game.g.s.battlefield[0]];
  const ctx: any = { g: game.g, controller: me, source: src, targets: [], remembered: [], imprinted: [], svars: {}, scratch: {}, x: 0, sourceName: 'x' };
  const out: string[] = [];
  for (const d of ['Left', 'Right', 'OppNonTriggeredDefender', 'Equipment', 'TargetedSource', 'ThisTargetedCard', 'TriggeredObjectLKICopy', 'TriggeredTarget', 'TriggeredTargetController', 'EffectSource', 'TriggeredSpellAbilityTargets', 'AttachedBy TriggeredCardLKICopy', 'NonTriggeredCardController', 'TriggeredAttackerOwner', 'DefendingPlayer', 'SourceController', 'TriggeredTargetLKICopy'])
    try { resolveDefined(ctx, d); } catch (e) { out.push('D ' + d); }
  for (const v of ['Count$FinishedEndOfTurnsThisTurn', 'Wins', 'Count$CardNumColors', 'TriggerCount$ScryNum', 'Count$NumPiledGuessedSA', 'PlayerCountRegisteredOpponents$HasPropertywasDealtCombatDamageThisTurnBy Card.Self', 'Count$AbilityYouCtrl Flying,Haste', 'Count$Valid Card.YouCtrl$CardTypesPermanent', 'Targeted$CardNumNotedTypes', 'Votes', 'Count$BloodthirstAmount', 'Count$TriggeredPayingMana.B.R', 'Count$TotalManaSpent Treasure', 'TriggeredCard$Converge', 'Imprinted$GreatestCardManaCost', 'PlayerCountRemembered$SVarAmount', 'TriggeredPlayer$DamageToOppsThisTurn', 'PlayerCountPropertyYou$DamageThisTurn', 'Count$Presence_Dragon.3.0', 'TargetedByTarget$Valid Card.IsCommander+YouCtrl', 'Count$YouDescendedThisTurn', 'Count$ManaPool:All'])
    try { evalValue(ctx, v); } catch (e) { out.push('V ' + v + ' :: ' + String(e).slice(0, 80)); }
  console.log(out.join('\n'));
});
