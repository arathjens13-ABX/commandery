// Hand-maintained Forge-script fixtures (same text format as Forge's card files) parsed with parseScript.
// Used so the engine tests do not depend on the generated database.
import type { CardDef } from '@commandery/shared';
import { parseScript } from '../../src/load/parseScript.js';
import { buildDatabase } from '../../src/load/database.js';

const SCRIPTS: [string, string][] = [
  ["Sol Ring", `Name:Sol Ring
ManaCost:1
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ C | Amount$ 2 | SpellDescription$ Add {C}{C}.`],
  ["Arcane Signet", `Name:Arcane Signet
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ Combo ColorIdentity | SpellDescription$ Add one mana of any color in your commander's color identity.`],
  ["Command Tower", `Name:Command Tower
ManaCost:no cost
Types:Land
A:AB$ Mana | Cost$ T | Produced$ Combo ColorIdentity | SpellDescription$ Add one mana of any color in your commander's color identity.`],
  ["Llanowar Elves", `Name:Llanowar Elves
ManaCost:G
Types:Creature Elf Druid
PT:1/1
A:AB$ Mana | Cost$ T | Produced$ G | SpellDescription$ Add {G}.`],
  ["Grizzly Bears", `Name:Grizzly Bears
ManaCost:1 G
Types:Creature Bear
PT:2/2`],
  ["Serra Angel", `Name:Serra Angel
ManaCost:3 W W
Types:Creature Angel
PT:4/4
K:Flying
K:Vigilance`],
  ["Lightning Bolt", `Name:Lightning Bolt
ManaCost:R
Types:Instant
A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3 | SpellDescription$ CARDNAME deals 3 damage to any target.`],
  ["Counterspell", `Name:Counterspell
ManaCost:U U
Types:Instant
A:SP$ Counter | TargetType$ Spell | ValidTgts$ Card | SpellDescription$ Counter target spell.`],
  ["Swords to Plowshares", `Name:Swords to Plowshares
ManaCost:W
Types:Instant
A:SP$ ChangeZone | ValidTgts$ Creature | Origin$ Battlefield | Destination$ Exile | SubAbility$ DBGainLife | SpellDescription$ Exile target creature.
SVar:DBGainLife:DB$ GainLife | Defined$ TargetedController | LifeAmount$ X | SpellDescription$ Its controller gains life equal to its power.
SVar:X:Targeted$CardPower`],
  ["Cultivate", `Name:Cultivate
ManaCost:2 G
Types:Sorcery
A:SP$ ChangeZone | Origin$ Library | Destination$ Library | ChangeType$ Land.Basic | ChangeTypeDesc$ basic land | ChangeNum$ 2 | RememberChanged$ True | Reveal$ True | Shuffle$ False | StackDescription$ SpellDescription | SubAbility$ DBChangeZone1 | SpellDescription$ Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.
SVar:DBChangeZone1:DB$ ChangeZone | Origin$ Library | Destination$ Battlefield | ChangeType$ Land.IsRemembered | ChangeNum$ 1 | Mandatory$ True | NoLooking$ True | SelectPrompt$ Select a card to put onto the battlefield | Tapped$ True | Shuffle$ False | SubAbility$ DBChangeZone2 | StackDescription$ None
SVar:DBChangeZone2:DB$ ChangeZone | Origin$ Library | Destination$ Hand | ChangeType$ Land.IsRemembered | Mandatory$ True | NoLooking$ True | SelectPrompt$ Select a card to put into your hand | StackDescription$ None | SubAbility$ DBCleanup
SVar:DBCleanup:DB$ Cleanup | ClearRemembered$ True`],
  ["Divination", `Name:Divination
ManaCost:2 U
Types:Sorcery
A:SP$ Draw | NumCards$ 2 | SpellDescription$ Draw two cards.`],
  ["Wrath of God", `Name:Wrath of God
ManaCost:2 W W
Types:Sorcery
A:SP$ DestroyAll | ValidCards$ Creature | NoRegen$ True | SpellDescription$ Destroy all creatures. They can't be regenerated.`],
  ["Giant Growth", `Name:Giant Growth
ManaCost:G
Types:Instant
A:SP$ Pump | ValidTgts$ Creature | NumAtt$ +3 | NumDef$ +3 | SpellDescription$ Target creature gets +3/+3 until end of turn.`],
  ["Atraxa, Praetors' Voice", `Name:Atraxa, Praetors' Voice
ManaCost:G W U B
Types:Legendary Creature Phyrexian Angel Horror
PT:4/4
K:Flying
K:Vigilance
K:Deathtouch
K:Lifelink
T:Mode$ Phase | Phase$ End of Turn | ValidPlayer$ You | TriggerZones$ Battlefield | Execute$ TrigProliferate | TriggerDescription$ At the beginning of your end step, proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)
SVar:TrigProliferate:DB$ Proliferate`],
  ["Krenko, Mob Boss", `Name:Krenko, Mob Boss
ManaCost:2 R R
Types:Legendary Creature Goblin Warrior
PT:3/3
A:AB$ Token | Cost$ T | TokenAmount$ X | TokenScript$ r_1_1_goblin | TokenOwner$ You | SpellDescription$ Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.
SVar:X:Count$Valid Goblin.YouCtrl`],
  ["Talrand, Sky Summoner", `Name:Talrand, Sky Summoner
ManaCost:2 U U
Types:Legendary Creature Merfolk Wizard
PT:2/2
T:Mode$ SpellCast | ValidCard$ Instant,Sorcery | ValidActivatingPlayer$ You | TriggerZones$ Battlefield | Execute$ TrigToken | TriggerDescription$ Whenever you cast an instant or sorcery spell, create a 2/2 blue Drake creature token with flying.
SVar:TrigToken:DB$ Token | TokenScript$ u_2_2_drake_flying | TokenOwner$ You`],
  ["Rampant Growth", `Name:Rampant Growth
ManaCost:1 G
Types:Sorcery
A:SP$ ChangeZone | Origin$ Library | Destination$ Battlefield | ChangeType$ Land.Basic | ChangeTypeDesc$ basic land | Tapped$ True | ChangeNum$ 1 | StackDescription$ Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle. | SpellDescription$ Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.`],
  ["Murder", `Name:Murder
ManaCost:1 B B
Types:Instant
A:SP$ Destroy | ValidTgts$ Creature | SpellDescription$ Destroy target creature.`],
  ["Pacifism", `Name:Pacifism
ManaCost:1 W
Types:Enchantment Aura
K:Enchant:Creature
S:Mode$ CantAttack,CantBlock | ValidCard$ Creature.EnchantedBy | Description$ Enchanted creature can't attack or block.
SVar:AttachAILogic:Curse`],
  ["Bonesplitter", `Name:Bonesplitter
ManaCost:1
Types:Artifact Equipment
K:Equip:1
S:Mode$ Continuous | AffectedDefined$ Equipped | Affected$ Creature | AddPower$ 2 | Description$ Equipped creature gets +2/+0.`],
  ["Mind Stone", `Name:Mind Stone
ManaCost:2
Types:Artifact
A:AB$ Mana | Cost$ T | Produced$ C | SpellDescription$ Add {C}.
A:AB$ Draw | Cost$ 1 T Sac<1/CARDNAME> | NumCards$ 1 | SpellDescription$ Draw a card.`],
  ["Soul Warden", `Name:Soul Warden
ManaCost:W
Types:Creature Human Cleric
PT:1/1
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Creature.Other | TriggerZones$ Battlefield | Execute$ TrigGainLife | TriggerDescription$ Whenever another creature enters, you gain 1 life.
SVar:TrigGainLife:DB$ GainLife | Defined$ You | LifeAmount$ 1`],
  ["Elvish Visionary", `Name:Elvish Visionary
ManaCost:1 G
Types:Creature Elf Shaman
PT:1/1
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When CARDNAME enters, draw a card.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1`],
  ["Blood Artist", `Name:Blood Artist
ManaCost:1 B
Types:Creature Vampire
PT:0/1
T:Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self,Creature.Other | TriggerZones$ Battlefield | Execute$ TrigLoseLife | TriggerDescription$ Whenever CARDNAME or another creature dies, target player loses 1 life and you gain 1 life.
SVar:TrigLoseLife:DB$ LoseLife | ValidTgts$ Player | LifeAmount$ 1 | SubAbility$ DBGainLife
SVar:DBGainLife:DB$ GainLife | Defined$ You | LifeAmount$ 1`],
  ["Plains", `Name:Plains
ManaCost:no cost
Types:Basic Land Plains`],
  ["Island", `Name:Island
ManaCost:no cost
Types:Basic Land Island`],
  ["Swamp", `Name:Swamp
ManaCost:no cost
Types:Basic Land Swamp`],
  ["Mountain", `Name:Mountain
ManaCost:no cost
Types:Basic Land Mountain`],
  ["Forest", `Name:Forest
ManaCost:no cost
Types:Basic Land Forest`],
  ["Boros Charm", `Name:Boros Charm
ManaCost:R W
Types:Instant
A:SP$ Charm | Choices$ DealDmg,PumpAll,PumpDouble
SVar:DealDmg:DB$ DealDamage | ValidTgts$ Player,Planeswalker | TgtPrompt$ Select target player or planeswalker | NumDmg$ 4 | SpellDescription$ CARDNAME deals 4 damage to target player or planeswalker.
SVar:PumpAll:DB$ PumpAll | ValidCards$ Permanent.YouCtrl | KW$ Indestructible | SpellDescription$ Permanents you control gain indestructible until end of turn.
SVar:PumpDouble:DB$ Pump | ValidTgts$ Creature | KW$ Double Strike | SpellDescription$ Target creature gains double strike until end of turn.`],
  ["Birds of Paradise", `Name:Birds of Paradise
ManaCost:G
Types:Creature Bird
PT:0/1
K:Flying
A:AB$ Mana | Cost$ T | Produced$ Any | SpellDescription$ Add one mana of any color.`],
  ["Kor Skyfisher", `Name:Kor Skyfisher
ManaCost:1 W
Types:Creature Kor Soldier
PT:2/3
K:Flying
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigChange | TriggerDescription$ When CARDNAME enters, return a permanent you control to its owner's hand.
SVar:TrigChange:DB$ ChangeZone | Origin$ Battlefield | Destination$ Hand | Hidden$ True | Mandatory$ True | ChangeType$ Permanent.YouCtrl | AILogic$ NeverBounceItself
SVar:NeedsToPlay:Creature.YouCtrl+cmcLE2,Permanent.nonLand+YouCtrl+cmcLE1`],
  ["Tormod's Crypt", `Name:Tormod's Crypt
ManaCost:0
Types:Artifact
A:AB$ ChangeZoneAll | Cost$ T Sac<1/CARDNAME> | Origin$ Graveyard | Destination$ Exile | ValidTgts$ Player | ChangeType$ Card | SpellDescription$ Exile all cards from target player's graveyard.`],
  ["Vampire Nighthawk", `Name:Vampire Nighthawk
ManaCost:1 B B
Types:Creature Vampire Shaman
PT:2/3
K:Flying
K:Deathtouch
K:Lifelink`],
  ["Hill Giant", `Name:Hill Giant
ManaCost:3 R
Types:Creature Giant
PT:3/3`],
  ["Phyrexian Arena", `Name:Phyrexian Arena
ManaCost:1 B B
Types:Enchantment
T:Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Battlefield | Execute$ TrigDraw | TriggerDescription$ At the beginning of your upkeep, you draw a card and you lose 1 life.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1 | SubAbility$ DBLoseLife
SVar:DBLoseLife:DB$ LoseLife | Defined$ You | LifeAmount$ 1`],
  ["Gitaxian Probe", `Name:Gitaxian Probe
ManaCost:UP
Types:Sorcery
A:SP$ RevealHand | ValidTgts$ Player | Look$ True | SubAbility$ DBDraw | AIPhyrexianPayment$ Never | SpellDescription$ Look at target player's hand.
SVar:DBDraw:DB$ Draw | SpellDescription$ Draw a card.`],
  ["Lava Spike", `Name:Lava Spike
ManaCost:R
Types:Sorcery Arcane
A:SP$ DealDamage | ValidTgts$ Player,Planeswalker | TgtPrompt$ Select target player or planeswalker | NumDmg$ 3 | SpellDescription$ CARDNAME deals 3 damage to target player or planeswalker.`],
  ["Mutagenic Growth", `Name:Mutagenic Growth
ManaCost:GP
Types:Instant
A:SP$ Pump | ValidTgts$ Creature | NumAtt$ +2 | NumDef$ +2 | SpellDescription$ Target creature gets +2/+2 until end of turn.`],
  ["Thrun, the Last Troll", `Name:Thrun, the Last Troll
ManaCost:2 G G
Types:Legendary Creature Troll Shaman
PT:4/4
K:Hexproof
A:AB$ Regenerate | Cost$ 1 G | SpellDescription$ Regenerate CARDNAME.
R:Event$ Counter | ValidCard$ Card.Self | ValidSA$ Spell | Layer$ CantHappen | Description$ This spell can't be countered.`],
  ["Isamaru, Hound of Konda", `Name:Isamaru, Hound of Konda
ManaCost:W
Types:Legendary Creature Dog
PT:2/2`],
  ["Mulldrifter", `Name:Mulldrifter
ManaCost:4 U
Types:Creature Elemental
PT:2/2
K:Flying
K:Evoke:2 U
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When CARDNAME enters, draw two cards.
SVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 2`],
  ["Cloudthresher", `Name:Cloudthresher
ManaCost:2 G G G G
Types:Creature Elemental
PT:7/7
K:Flash
K:Reach
K:Evoke:2 G G
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigDamageAllFlyersAndPlayers | TriggerDescription$ When CARDNAME enters, it deals 2 damage to each creature with flying and each player.
SVar:TrigDamageAllFlyersAndPlayers:DB$ DamageAll | ValidCards$ Creature.withFlying | ValidPlayers$ Player | NumDmg$ 2 | ValidDescription$ each creature with flying and each player.`],
  ["Sakura-Tribe Elder", `Name:Sakura-Tribe Elder
ManaCost:1 G
Types:Creature Snake Shaman
PT:1/1
A:AB$ ChangeZone | Cost$ Sac<1/CARDNAME> | Origin$ Library | Destination$ Battlefield | Tapped$ True | ChangeType$ Land.Basic | ChangeTypeDesc$ basic land | SpellDescription$ Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.
SVar:SacMeAfterBlock:TRUE`],
  ["Brainstorm", `Name:Brainstorm
ManaCost:U
Types:Instant
A:SP$ Draw | NumCards$ 3 | StackDescription$ {p:You} draws three cards, | SpellDescription$ Draw three cards, then put two cards from your hand on top of your library in any order. | SubAbility$ ChangeZoneDB
SVar:ChangeZoneDB:DB$ ChangeZone | Origin$ Hand | Destination$ Library | ChangeNum$ 2 | Mandatory$ True | Reorder$ True | StackDescription$ then puts two cards from their hand on top of their library in any order.`],
  ["Serra Avenger", `Name:Serra Avenger
ManaCost:W W
Types:Creature Angel
PT:3/3
K:Flying
K:Vigilance
S:Mode$ CantBeCast | ValidCard$ Card.Self | EffectZone$ All | Caster$ Player.Active | CheckSVar$ X | SVarCompare$ LE3 | Description$ You can't cast this spell during your first, second, or third turns of the game.
SVar:X:Count$YourTurns`],
  ["Glorybringer", `Name:Glorybringer
ManaCost:3 R R
Types:Creature Dragon
PT:4/4
K:Flying
K:Haste
S:Mode$ OptionalAttackCost | ValidCard$ Card.Self | Trigger$ TrigDealDamage | Cost$ Exert<1/CARDNAME> | Description$ You may exert CARDNAME as it attacks. When you do, it deals 4 damage to target non-Dragon creature an opponent controls.
SVar:TrigDealDamage:DB$ DealDamage | ValidTgts$ Creature.nonDragon+OppCtrl | TgtPrompt$ Select target non-Dragon creature an opponent controls | NumDmg$ 4 | SpellDescription$ When you exert CARDNAME, it deals 4 damage to target non-Dragon creature an opponent controls.`],
  ["Pestilence", `Name:Pestilence
ManaCost:2 B B
Types:Enchantment
A:AB$ DamageAll | Cost$ B | NumDmg$ 1 | ValidCards$ Creature | ValidPlayers$ Player | ValidDescription$ each creature and each player. | AILogic$ DmgAllCreaturesAndPlayers | SpellDescription$ CARDNAME deals 1 damage to each creature and each player.
T:Mode$ Phase | Phase$ End of Turn | TriggerZones$ Battlefield | IsPresent$ Creature | PresentCompare$ EQ0 | Execute$ TrigSac | TriggerDescription$ At the beginning of the end step, if no creatures are on the battlefield, sacrifice CARDNAME.
SVar:TrigSac:DB$ Sacrifice
SVar:NeedsToPlay:Creature
SVar:NonStackingEffect:True`],
  ["Kalonian Hydra", `Name:Kalonian Hydra
ManaCost:3 G G
Types:Creature Hydra
PT:0/0
K:Trample
K:etbCounter:P1P1:4
T:Mode$ Attacks | ValidCard$ Card.Self | Execute$ TrigDoubleCounters | TriggerDescription$ Whenever CARDNAME attacks, double the number of +1/+1 counters on each creature you control.
SVar:TrigDoubleCounters:DB$ MultiplyCounter | Defined$ Valid Creature.YouCtrl | CounterType$ P1P1
SVar:HasAttackEffect:TRUE`],
  ["Kaalia of the Vast", `Name:Kaalia of the Vast
ManaCost:1 R W B
Types:Legendary Creature Human Cleric
PT:2/2
K:Flying
T:Mode$ Attacks | ValidCard$ Card.Self | Attacked$ Opponent | Execute$ TrigChange | TriggerZones$ Battlefield | TriggerDescription$ Whenever CARDNAME attacks an opponent, you may put an Angel, Demon, or Dragon creature card from your hand onto the battlefield tapped and attacking that opponent.
SVar:TrigChange:DB$ ChangeZone | Origin$ Hand | Destination$ Battlefield | ChangeType$ Creature.Angel+YouCtrl,Creature.Demon+YouCtrl,Creature.Dragon+YouCtrl | Tapped$ True | Attacking$ TriggeredDefender`],
];

const COMMANDERS = new Set(['Atraxa, Praetors\' Voice', 'Krenko, Mob Boss', 'Talrand, Sky Summoner', 'Thrun, the Last Troll', 'Kaalia of the Vast', 'Isamaru, Hound of Konda']);

export const FIXTURE_CARDS: CardDef[] = SCRIPTS.map(([name, text]) => parseScript(text, { commander: COMMANDERS.has(name) }));
export const FIXTURE_DB = buildDatabase(FIXTURE_CARDS, []);
export function card(name: string): CardDef {
  const c = FIXTURE_DB.byName.get(name.toLowerCase());
  if (!c) throw new Error('fixture card missing: ' + name);
  return c;
}

/** Register an extra test card from Forge script text (visible to every later `card()` / `put()` call). */
export function defineCard(text: string, opts: { commander?: boolean } = {}): CardDef {
  const c = parseScript(text, opts);
  FIXTURE_DB.byId.set(c.id, c);
  FIXTURE_DB.byName.set(c.name.toLowerCase(), c);
  return c;
}

defineCard('Name:Test First Striker\nManaCost:1 W\nTypes:Creature Soldier\nPT:2/2\nK:First Strike');
defineCard('Name:Test Double Striker\nManaCost:1 W\nTypes:Creature Soldier\nPT:2/2\nK:Double Strike');
defineCard('Name:Test Deathtouch Trampler\nManaCost:2 G\nTypes:Creature Beast\nPT:3/3\nK:Trample\nK:Deathtouch');
defineCard('Name:Test Lifelinker\nManaCost:2 W\nTypes:Creature Cleric\nPT:2/2\nK:Lifelink');
defineCard('Name:Test Menace\nManaCost:2 R\nTypes:Creature Goblin\nPT:2/2\nK:Menace');
defineCard('Name:Test Wall\nManaCost:1 W\nTypes:Creature Wall\nPT:0/4\nK:Defender');
defineCard('Name:Test Big\nManaCost:4 G\nTypes:Creature Beast\nPT:5/5');
defineCard('Name:Test Trampler\nManaCost:4 G\nTypes:Creature Beast\nPT:6/6\nK:Trample');
defineCard('Name:Test Guard\nManaCost:2 W\nTypes:Creature Human Soldier\nPT:1/4\nS:Mode$ Continuous | AffectedDefined$ Self | CanBlockAny$ True | Description$ CARDNAME can block any number of creatures.');
defineCard('Name:Test Small\nManaCost:G\nTypes:Creature Squirrel\nPT:1/1');
defineCard('Name:Test Legend\nManaCost:1 U\nTypes:Legendary Creature Wizard\nPT:1/1');
defineCard('Name:Test Dies Draw\nManaCost:1 B\nTypes:Creature Zombie\nPT:1/1\nT:Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When CARDNAME dies, draw a card.\nSVar:TrigDraw:DB$ Draw | Defined$ You | NumCards$ 1');
defineCard('Name:Test Hybrid Bear\nManaCost:W/U W/U\nTypes:Creature Bear\nPT:2/2');
defineCard('Name:Test Fighter\nManaCost:2 G\nTypes:Creature Warrior\nPT:3/3\nA:AB$ Fight | Cost$ T | Defined$ Self | ValidTgts$ Creature.Other | TgtPrompt$ Select another target creature | SpellDescription$ CARDNAME fights another target creature.');
