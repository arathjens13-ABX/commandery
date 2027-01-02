# Changelog

All notable changes to Commandery. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow SemVer (pre-1.0: minor = feature round).
What comes next is in [ROADMAP.md](ROADMAP.md).

## [Unreleased]

### Bot speed and step by step
- **Pick how fast bots play:** Fast, Normal (as before), Relaxed or Step by step. It is next to the bot difficulty everywhere you start a bot game, in Settings, and in the table menu during a game.
- **Step by step** stops after each bot play, shows the card and what happened, and waits for Next or Space. "Play out turn" skips to the end of that turn. You are still asked whenever you can act.
- **With several people at the table** the slowest choice counts, and Step by step becomes Relaxed, so nobody waits for someone else's button.
- **Main buttons on the table** keep their color under the mouse.

### Commander playmats
- **Every board shows its commander's painting** as a playmat, yours and your opponents', on computers and phones. Two commanders share the mat.
- **Menu > Commander playmats** (also in Settings) picks everyone's, only yours or off. Text-only cards and the High Contrast table theme have none.

### Keep or mulligan
- **Your opening hand gets a verdict**: Keep, Close call or Mulligan, with the reason in a sentence, such as "Two lands plus Sol Ring: a quick start." Below it are your lands, ramp, plays by turn 3 and the colors your hand can make.
- **"Why?"** lists the cards behind it and your chance of the next land, worked out from your own deck.
- **After a mulligan** it judges the hand you would have left and names the card to put on the bottom. It is stricter while a mulligan is still free.
- **Test hand** on the deck page gives the same verdict.
- **Turn it off** in the table menu or in Settings. The guided first game leaves it to the coach.

### Fixed from game reports
- **Bestow cards**, such as Celestial Archon, say in your hand and on the table that they boost a creature only when cast for the bestow cost. The log says when one was cast as a creature.
- **Noxious Gearhulk** gains life equal to the toughness the creature had on the table, with Auras, counters and other bonuses. It used the printed number. The same goes for 30 or so cards that destroy, exile or sacrifice something and then use its power, toughness or counters, such as Disciple of Bolas, Saw in Half, Kalitas, Bloodchief of Ghet, Devour Flesh and Parting Thoughts.
- **Fall from Favor** lets the creature untap while its controller is the monarch. It never did.
- **Cemetery Protector, Cemetery Illuminator, Thought Prison, Godsend, Ashiok's Erasure and Circle of Confinement** compare spells with the card they exiled. They never matched.
- **Prahv** stops your attacks once you have cast a spell that turn.

### Clearer log for free copies and X spells
From a report about Arcane Bombardment, which did what the card says but didn't show it.
- **Cards exiled with a permanent** are listed when you look at it, for everyone: "Exiled with it: Expressive Iteration, Windfall".
- **Spells with X** say their X in the log, and a choice to cast one for free says "X is 0" before you pick.
- **Copies cast for free** are called copies, and a random exile says "at random".
- **Spells that add mana and do something else**, such as Rousing Refrain, say how much mana they made.

### Bots waste less
- **No more useless repeats.** Bots use an ability again only if it adds something. Mothdust Changeling gets flying once, before its own attack, instead of six times a turn. The same goes for other keywords, creature lands, crew, regeneration, and moving Equipment back and forth. Pumps such as Shivan Dragon still repeat, and hard bots now do that too.
- **No more wiping their own board.** Bots pick an X for Mirror Entity that they can pay and that helps their team, or leave it alone. They look at Crypt Rats, Pestilence, Toxic Deluge and similar cards the same way.

### Repeat this combo
- **Do a combo once by hand and "Repeat this combo" appears**, with what each round brings. Pick a number, or a stop such as "Until everyone else is at 1 life". It works for combos of several steps that make and spend their own mana or tokens, such as Smaug the Impenetrable with Pestilence.
- **Anyone who could respond is asked once** and can say no. Then it goes one round at a time.
- **Combos that fill the table** stop at 200 rounds. Mana, life, damage and counters go up to a million.
- **Mana you hold** is shown short when it is a lot, such as 2M.

### Alternate art for cards
- **Pick the art of any card in your deck** with its "Art" button: every official printing, by set, artist, year or look (borderless, old frame, showcase). Everyone at the table sees it, from your next game on.
- **Pick art just for you.** "Always, for me" keeps one art for a card on your own screen, whoever plays it. Pick it in the deck builder, on a card's page, or at the table: right-click or hold a card and choose "Change its art for me". Tokens work too. Your picks follow your account.
- **Your own pick comes first** on your screen, then the art its owner chose, then the usual art.
- **The usual art is Magic's own.** About 550 cards, such as Sol Ring and the basic lands, no longer show a crossover picture (Star Trek, Marvel) unless someone picks it. Cards that only exist as a crossover keep theirs.
- **Imported lists that name printings** can bring their art along: pasted lists, CSV files, Moxfield, Archidekt and share links.
- **Hard-to-read art**, such as Japanese cards or cards with no rules text, shows the usual card when you point at it. Settings > Card art can turn off the art other players chose.
- **Holding a card on a phone** opens the card's menu. The player's menu covered it.

### Combos that didn't work
Found by playing the most popular Commander combos through the game.
- **Approach of the Second Sun** now wins when you cast it the second time. It never did.
- **Second, third or seventh from the top:** Teferi, Hero of Dominaria, the God-Eternals, Oust, Approach of the Second Sun, Temporal Cleansing and about 25 more put the card at the right depth. It went on top.
- **Drannith Magistrate** only stops spells from outside the hand. It stopped every spell.
- **Grindstone, Sphinx's Tutelage, The Tale of Tamiyo and Demonic Covenant** repeat when the milled cards match, so Painter's Servant with Grindstone works.
- **Bloom Tender, Faeburrow Elder, Tarnation Vista, Sunbird Standard, Charmed Pendant, Doubling Cube, Jeweled Amulet and Ice Cauldron** make their mana.
- **Magecraft** (Storm-Kiln Artist, Archmage Emeritus, Witherbloom Apprentice and 30 more) counts copies too.
- **Infect, wither and toxic** count as putting counters, so Vorinclex doubles them and Nest of Scarabs sees them. Vraska, Betrayal's Sting with Vorinclex wins at once.
- **Rooftop Storm, Fist of Suns and similar cards** also work for spells you cast from the graveyard, exile or library, such as Gravecrawler. Dream Halls works for every player.
- **Whenever you sacrifice a Food, artifact or creature** looks at the permanent as it was, so Ygra, Eater of All works with Experimental Confectioner.
- **Gatta and Luzzu, and Sokrates** do what they say after preventing the damage.
- **Quicksilver Elemental** can gain a once-a-turn ability again and use it again (Vivi Ornitier).
- **Stuffy Doll with Pariah** is a draw. It ran on and on.
- **Tovolar, Dire Overlord, Squall, Gunblade Duelist, Dalkovan Outrider, Thorna and Twigtooth, Vigorous Farming, Shape of the Wiitigo and Animal Friend** find the right cards.
- **Suspended cards** given suspend by another card are cast when the last counter comes off (The Tenth Doctor, Jhoira of the Ghitu, Delay, Taigam and about 14 more). They stayed in exile.
- **Abdel Adrian, First Responder, Arid Archway, Stitcher Geralf and Yannik** remember what they moved, so Abdel makes his Soldiers.
- **Deepglow Skate, Vorel of the Hull Clade, Aetheric Amplifier, Gilder Bairn and Zimone** double every kind of counter.
- **Moving counters** counts as putting them, so doublers apply, and you type how many.
- **Primal Amulet** transforms, and **Estrid's Invocation** comes back after its exile.
- **Tombstone Stairwell, Faerie Artisans and Tetravus** keep track of the tokens they made.
- **K'rrik, Son of Yawgmoth** lets you pay life for black mana in spells and abilities, also for two-color symbols with black in them.
- **The Chain Veil** gives one more loyalty ability each time you use it.
- **Combat waits for you** when a creature that just arrived, a copy ability or an extra-combat ability can be used: Najeela, Helm of the Host with Kiki-Jiki, Delina, Combat Celebrant.
- **Sacrifice any number** lets you pick how many: Scapeshift, God-Eternal Bontu, Ravenous Rotbelly and about 22 more. It was all or nothing.
- **Once each game** limits last the whole game, and effects that look at a sacrificed token find it (Minsc & Boo, Fireblade Artist).
- **Yedora, Missy and Cybership** bring cards back as lands right away, so landfall sees them.
- **Creatures that enter attacking** are attacking when other cards look, so Arni Metalbrow, Thousand-Faced Shadow and Echoing Assault work.
- **Copies of a spell** were never cast and no mana was spent on them: a copied Zacama untaps no lands, and Errant, Street Artist can copy a copy.
- **Counting what happened this turn** uses the card's own conditions: Veil of Summer, Thrasta, Storm Entity, Rootha, Fresh Meat, Bontu, Galadriel, Voracious Dragon and about 50 more.
- **Cards that compare names, colors or players** find the right ones: Tibalt's Trickery, Light-Paws, Marvin, Bazaar of Wonders, Tsabo's Assassin, the Crown of Fury cycle, Satoru, Ordruun Mentor and about 30 more.
- **Guile** exiles the spell you counter and lets you play it. **Garth One-Eye** casts his copies, each name once. **Dino DNA** copies what it exiled.
- **Cards you can only use in combat, in your upkeep or in another step** make the game stop there for you: Savage Beating, Augur of Skulls, Desert and about 100 more.
- **Face-down piles** stay hidden for Atris, Fortune's Favor and Sauron's Ransom.
- **Land Grant and Sasaya** let you reveal your hand, and **Sarevok** takes life only when nothing left the battlefield that turn.
- **Terra, Jill, Clive** and the others that turn into Sagas get their first chapter. Two chapters at once happen in order.
- **Spark Double** and other extra counters come on top of a planeswalker's own loyalty. **Saw in Half** works on tokens.
- **Cards that discard at random as a cost** can be used: Stormbind, Mage il-Vec, Meteor Storm, Sonic Burst, Devastating Dreams, Balduvian Horde and about 20 more. Nobody could pay for them.
- **Grandeur** works: Baru, Korlash, Linessa, Oriss, Page and Skoa discard another copy of themselves.
- **Spells and abilities with a second target that depends on the first** can be used: Goblin Welder, Searing Blaze, Mutiny, Fiery Annihilation, The Fall of Kroog, Breaking of the Fellowship, Yosei, Cloak and Dagger.
- **Targets limited by X** (Tameshi, Ruthless Technomancer, Killing Glare, Gang Up, March of Burgeoning Life) no longer hide the card.
- **Nivmagus Elemental, Synthesis Pod, Weight of Conscience, Illuminated Folio, Benthic Explorers, Jandor's Ring, Skeleton Scavengers and Heir to Dragonfire** can pay their costs.
- **Copying a spell or ability that was countered** or has left the stack still works: Double Vision, Swarm Intelligence, Kalamax, storm, Rings of Brighthearth and about 150 more.
- **Eye of the Storm** copies every spell it holds and leaves its own copies alone.
- **Convoke and delve** pay for two-color symbols, as for Hogaak and Merrow Skyswimmer.
- **Mystic Reflection, Infinite Reflection, Essence of the Wild, Thunderbond Vanguard and Storyweave** change the creatures that enter.
- **Kaervek's Spite, Soulblast and Tomb of Urami** sacrifice everything as their cost.
- **Barren Glory and The Cheese Stands Alone** can win the game.
- **Living Plane with Humility** takes away the lands' mana, **Pariah on Cho-Manno** protects you, and **Barbara Wright** gives your Sagas read ahead.
- **Touch the Spirit Realm** that exiles itself returns at once.
- **Frenetic Efreet** can't be sacrificed while it is phased out.
- **Bronze Bombshell or Phylactery Lich with Assault Suit**, and Transcendence with Lich's Mastery, are draws.
- **Echoing Deeps and Body Double** can copy a card that comes back from the graveyard with them.
- **Nykthos, Metalworker, Nyx Lotus, Selvala** and the like add their mana at once, as mana abilities do. Nobody can respond and Rings of Brighthearth stays quiet.
- **Your main phase waits** while Lion's Eye Diamond, Ashnod's Altar or a similar card could still be used.
- **Automatic payment** uses as many colors as it can for cards that count them, such as Pentad Prism, Engineered Explosives, Prismatic Ending and Bring to Light. Etched Oracle could die at once.
- **Costs in questions** are written in words: "remove X +1/+1 counters" instead of "SubCounter<X/P1P1>".
- **The game log** says "from graveyard" or "without paying its mana cost" instead of "(mayplay)" and "(free)".
- **Cards that hand a bonus on to something else** now do so: the five Runes on an Equipment, Dan Lewis, Gemcutter Buccaneer, Bram, Arterial Alchemy, Armed with Proof, Bludgeon Brawl, Sedge Sliver, Inspiring Leader, Criminal Past and Dancer's Chakrams.
- **March of the Machines, Karn, Titania's Song and similar cards** give the artifact its power and toughness.
- **Craft with one or more cards** can be used: Altar of the Wretched, Saheeli's Lattice, Sunbird Standard, Paleontologist's Pick-Axe, The Enigma Jewel and Ore-Rich Stalactite.
- **Auras like "enchant creature you control"** fall off when the creature changes hands (about 120 cards).
- **"Until your next turn" and "until your next end step"** end at the right time, as on Jace, Architect of Thought and Season of the Bold.
- **Angel's Grace, Angel of Grace and the emblem of Serra the Benevolent** keep you at 1 life.
- **Tresserhorn's Lord, The Legend of Yangchen and Shakedown Heavy** let the right player draw.
- **Lightning Storm** can be charged by any player while it waits. **Spy Kit** gives its creature every creature name. **Mages' Contest** is a bidding war between two players.
- **Fabrication Foundry, Baron Helmut Zemo, The Capitoline Triad, Ooze Flux, Jetfire, Rasputin, Bösium Strip, Volrath's Shapeshifter, Spellweaver Volute, Goldberry, Chira and Kitsune** do what they say.

### Endless loops
- **A loop nobody can stop is now a draw**, as the rules say: Worldgorger Dragon with Animate Dead, three Oblivion Rings, Polyraptor with Marauding Raptor. They used to run on and on and hold up every other game on the server.
- **If someone could still stop it**, they are told first: "This keeps repeating. If nobody stops it, the game is a draw." Players with only lands get that chance too, so Worldgorger Dragon can still make its mana.
- **Loops that do end** (Sanguine Bond with Exquisite Blood) are played to the end, also against a million life.
- **Long loops no longer hold up other games.** They are worked out in short parts.
- **X can go up to 1,000** when you have the mana (100 for cards that make tokens). Spells used to stop at 30 and abilities at 20.
- **"Repeat this process"** no longer stops at 200, so Torment of Hailfire does all of a big X.
- **Bots** stop using the same card after 25 times in one turn.

### Costs match what the button says
- **Commanders that make themselves cheaper** (Ghalta, Primal Hunger, Emrakul, the Promised End, Karador, The Pride of Hull Clade and others) now cost what the button says when cast from the command zone. The payment used to ask the full price.
- **Torgaar, Gorex, Dargo, Rottenmouth Viper, Hierophant Bio-Titan, Awaken the Blood Avatar and Bite Down on Crime** get cheaper for what you give up. They used to take it and still charge the full price. They can also be cast when only the discount makes them affordable, and you can't choose more than you have.
- **Cards that work out their own X** (Urgent Necropsy, Firestorm, Phyrexian Purge, Tectonic Split) no longer ask you to pick it. **Liesa, Shroud of Dusk** pays 2 life instead of {2} for each earlier cast.
- **Adventures and back faces:** discounts look at the half you cast, so Goblin Electromancer makes Stomp cheaper.
- **When combat goes by without asking you to attack**, the game says why: which creatures are tapped and which came in this turn.
- **A blocked attacker that hits nothing** now says why, also for the second strike of double strike: blocked, no blocker left, no trample.
### See why you're asked to pick
- **Every choice a card asks for names that card** and shows its picture and what it says: "Clone is entering the battlefield", "You're casting Rite of Replication", "Bo's Diabolic Edict is resolving". Pictures and names open the whole card. This also holds in the search, scry and hand windows, and on phones without opening "More".
- **A copy that asks something as it enters** says what made it: "because of Rite of Replication".
- **The stack keeps showing a spell or ability while it resolves**, marked "Resolving now". It used to vanish before its questions were asked, so nothing on the table explained them. Opponents see it too while they wait.

### See what happens to the card you pick
- **Picked options stand out:** when you can pick several things (Rain of Thorns), each option has a box to tick, and picked ones turn bright blue with a check mark, the same as picked cards. Picked targets, lands you pay with, attackers and blockers stand out in their lists too.
- **Every pick says what it does** in its title and on its button: "Choose a card to put into your hand", "on the bottom of your library", "to exile", "to sacrifice", "to keep". Targets too: "Select target creature to destroy".
- **It also says what happens to the other cards**, such as "The other 3 cards go on the bottom of your library" or "What you don't pick is sacrificed".
- **Yes or no questions** that only said "do you want to do this?" say what yes does (Path to Exile).
- **Expressive Iteration** exiled the card you chose for the bottom of your library. That card now goes to the bottom, also with Jace, the Mind Sculptor, Petals of Insight, Lantern of Revealing and about 19 more.
- **Unusual cards too:** about 130 cards whose pick is only explained in their text (Sylvan Library, Killing Wave, Forcefield) are worded one by one. Other targets show the sentence from the card.
- **Colors, creature types, players, numbers, card names, votes and piles** say what they are for ("Exile each permanent with the most votes").
- **Cryptek, Rushed Rebirth, Hazduhr the Abbot** and a few more no longer ask you to "choose a card" again after you picked the target.

### Small table annoyances
- **Buttons for abilities say what they cost:** "Cost: Sacrifice a creature" on Ashnod's Altar, life, counters, cards to discard, and +1 or -3 on planeswalkers. The pay window uses the same words.
- **One click on a land** (or anything that only has to tap) makes its mana. Anything with another cost still asks first.
- **Auto pay** uses Sol Ring and similar cards when nothing goes to waste, and keeps them when a land would do. It never picks Mana Vault over lands.
- **Chromatic Lantern:** each land is listed once when paying.
- **Pass** says "Mulldrifter trigger resolves" when it is the trigger, not the creature.
- **Several triggers of one card** (Blood Artist after a board wipe) show how many there are, and "Same for all" uses one target for the rest.
- **Deflecting Swat, Redirect and similar cards** go straight to the new target, with a "Keep the current target" button.
- **Copied spells and abilities** (Reverberate, storm, Strionic Resonator) ask one question instead of two: pick a new target or keep the current one. Several copies are counted, and "Same for all" works for them too.
- **Phone:** tapping a card with one ability that needs a choice shows its button without opening "More".

### Game sounds
- **The game can be heard:** drawing, lands, spells (each colour has its own), attacks, blocks, hits, deaths, board wipes, life, counters, dice, your turn, and winning or losing. Hits and deaths sound when they land on screen, in every action style.
- **Three sets to pick from:** Tabletop (cards, wood and dice), Spellbook (drums, harp and bells) and Arcade (an old game console).
- A speaker button beside the Menu turns it all off or on. The set and the volume are in the Menu and in Settings, and are kept per device.
- Your clock ticks through your last ten seconds.
- The sounds are drawn by the game itself, so nothing extra is downloaded and no network can block them.

### See why a card can't be played
- **Cards you may play from exile, the graveyard or the top of the library** (Outpost Siege, flashback, Future Sight) are marked on the pile: "Play 1" when you can, "Needs {B}" when you're short of mana. Opening the pile lists them with their cost and the reason, and a Play button.
- **Clicking a card in your hand that can't be played** now says why: which mana is missing, the wrong time, a land already played, no legal target, or another card that stops it.
- The top card of your library can be played from the library's own menu.
- **Fixed:** Future Sight, Magus of the Future, One with the Multiverse, Radha, Heart of Keld, Colfenor's Plans and similar cards never let you play the cards they allow.

### A guided first game
- **Learn while you play:** a real game against one bot, with a coach beside the buttons that says what to do and why, and lights up what to click.
- The draws are prepared, so the first turns bring up every basic: opening hand, lands, spells, your commander, attacking, ending the turn and blocking. After that you can keep playing or stop.
- There is no clock. The coach can be hidden, and brought back from the table menu.
- Start it from the lobby (new players see it first), the ready-made decks, the Practice options or the Formats page.
- **Phone held sideways:** the You, Opps and Stack/Log tabs are readable again in every game, no longer hidden under the line that says what is happening.
- **New tokens** pop onto the table once. They used to get two or three animations at the same time, which could crash the page in one version of Safari's engine (Linux).

### Importing a deck says which cards are not fully automatic
- The import review lists the cards the game can't fully play for you, each with the printed text of the part to watch. You can still import and play the deck.
- The deck page keeps the same list, so ready-made and copied decks have it too.

### Standing battlefield, reworked
- The table tips back into a landscape made from both sides' colours, and the cards stand up on it.
- The camera follows the fight, and creatures leap or shoot in their own way.
- **New scenes:** a big hit nobody blocked is a siege on the player's wall, spells strike from the sky, and up to six fights share one field.

### Creatures fight like what they are, in more styles
- My mix, Cards that fight, Middle lane, Film camera, Arcade fighter and Comic book now use the 14 ways of fighting from Living art.
- Creatures that fight from afar (dragons, archers, wizards) stay back and let fly in My mix.
- Arcade fighter names the special move, and Comic book has a sound for each way of fighting.
- Wizards' spells fly as separate orbs, and frost breath no longer hides the card it hits.

### Living art, reworked
- **Two paintings fight for the table:** the art of both sides fills it and meets at a moving line. Damage pushes the line back, and whoever dies is painted over.
- The paintings pour out of their cards, breathe, and lunge when they strike.
- **Creatures fight like what they are:** 14 ways of fighting by creature type, in the card's own colour. Dragons breathe, cats claw, archers shoot, wizards cast, giants shake the ground, sea monsters bring a wave, goblins throw torches.
- **New scenes:** a big hit nobody blocked, removal, crowds of blockers and several fights side by side.

### Comic book, reworked
- **A fight is drawn as a page** and the view reads along panel by panel: who attacks, who stands in the way, and every blow with its own sound and damage, in both directions.
- **Deaths and exile:** a creature that dies is torn out of the page, an exiled one is rubbed out with an eraser.
- **New scenes:** a big hit nobody blocked, removal, and several fights on one page.

### Action styles when you are the one attacked
- Every style is now tested from both sides of the table, on a computer and a phone: choosing blocks, watching them, and taking a hit nobody blocked.
- **Wording:** what the styles say about you reads right ("You take 7", "You go from 40 to 33").

### Arcade fighter, reworked
- **The cards really fight now:** after the versus screen they stand in an arena made of the defender's art, dash at each other and trade quick blows, with a counter for the damage.
- **Health bars** show one block for each point of toughness and drain with every blow. Creatures that die are knocked through the air and blink out.
- **New scenes:** a big hit nobody blocked is a fight against the boss, with the player's life as the health bar; removal is a special move; several fights are a row of arcade machines.

### Match broadcast, reworked
- **Fights are played on a floodlit pitch** in 3D, with a crowd in the colours of both sides and a scoreboard that counts the damage dealt and taken.
- **The replay** shows the best hit in slow motion from another camera, down on the grass.
- **New scenes:** creatures that die get a red card; a big hit nobody blocked is a shot on goal, with the life total on the scoreboard; removal goes to the video review; several fights are shown side by side, each with its own score.
- The captions no longer cover your own board.

### Film camera, reworked
- **The camera moves:** it pushes in on the attacker, whips round to the blockers and shows both sides across a slanted cut. For each blow the attacker charges straight at the lens, and on the cut it lands.
- **Creatures that die burn away** like film stuck in a projector, and what is exiled is swallowed by light.
- **New scenes:** a big hit nobody blocked, with the life total on screen; a large block in one wide shot; several fights at once in a split screen.
- A player who is knocked out no longer has their whole board repainted through a filter, which was heavy for Safari.
- Sparks and rings no longer freeze on the table now and then: the first frame of an effect could break the drawing, in every style.

### A board wipe says what survived, and why
- When something can't be destroyed because it is indestructible, the line in the middle of the table now says so and names the card that protected it: "6 cards survived: indestructible from Call the Spirit Dragons". The log lists which ones. This also covers a spell that destroys just one permanent.

### Dragon game check: Sefris and clearer log lines
- **Sefris of the Hidden Ways no longer sees her own death.** "Put into a graveyard from anywhere" abilities don't look back, so she no longer ventures when she dies, or for what dies with her. About 25 cards with that wording had the same mistake.
- **Payments are in the log:** "pays {2} for Smothering Tithe", ward and Rhystic Study likewise. It used to repeat the card text, so it looked as if a Treasure should have appeared. Cards drawn as part of "you may draw. If you do, ..." (Champion of Wits) are logged too.
- **Answering No** to an ability such as Sarkhan, Soul Aflame's now logs "chooses not to use Sarkhan, Soul Aflame's ability". It used to repeat the card text, as if he had become the copy. The question itself now quotes the card.
- **Doubled triggers** say how many were doubled: with two Lathlisses and Roaming Throne, "triggers 4 times: 2, and 2 more because of Roaming Throne".
- Paying 2 life for a shock land put onto the battlefield (Overgrown Tomb) is now in the log.

### Card pictures without lookups
- **Card pictures load even where Scryfall lookups are blocked**, as on some work networks and VPNs. The site now knows where every playable card's and token's picture is, so your browser goes straight to it. Pictures also appear sooner, without the wait for a lookup.
- 32 tokens and about 230 Arena-only card versions that had no picture now show a fitting painting.
- If one picture has moved, only that one is looked up. The notice now says whether pictures or only lookups are failing.

### The live site is checked after every deploy
- A browser opens every page, starts a practice game and leaves it again, and makes sure the new version is the one running and stays up. A broken deploy turns the run red and GitHub emails whoever started it.
- It can also be run by hand: Actions, **Check the live site**. `/health` now says which version (`commit`) is running.

### Prepared creatures can cast their spell
- **"This creature enters prepared" now works** (Adventurous Eater and 38 others): the creature used to arrive unprepared, so its spell was never offered.
- The spell is offered as a real spell, with its own name and cost: click the creature to cast it. It follows the usual timing, counts cost reductions and flash, isn't stopped by Cursed Totem or losing abilities, and only shows when you can pay for it. Bots cast them too.
- Only creatures with such a spell can become prepared. Token copies and Clones of one enter prepared.
- A prepared creature carries a **PREP** tag, and its preview says which spell is waiting.
- **Clone and the like** also get what the copied creature enters with, such as its +1/+1 counters.

### Middle lane: damage you can see travelling
- **The strip is now a lane**, lit in the colours of both sides. Damage runs down it from attacker to blocker with the number on it, the attacker's power counts down as it is shared out, and what comes back runs the other way.
- Toughness breaks off where a hit lands, and a creature that dies falls to pieces and leaves its place empty.
- Attacks nobody blocks have a scene too: the player's life stands at the end of the lane and drops as each hit lands.
- Room for up to 20 blockers in one lane, and for six fights at once (12 and three on a phone).
- In every style, effects no longer jump down for a moment when a big hit shakes the table.
- When bots play on by themselves after you are out, turns fly by several a second. The table then only updates, instead of trying to play out every card, which could freeze Safari.

### Cards that fight: every card in its own way
- **How a card fights follows from its abilities:** flyers rise and dive, tramplers plough on and push the blocker back, first strike and double strike are over before the other side has moved, and heavy creatures jump and land on top.
- Lifelink draws light to your life total, deathtouch leaves poison smoke, and the card names the abilities at work.
- Both sides come forward and take their damage in the same clash. Survivors show cracks until they are back in place.
- A card whose trigger resolves jumps and thumps down on the table.

### My mix: fights with more weight
- **Hits land:** a big attacker winds up, leaps and strikes its blockers one after the other, so it is plain who takes how much. The contact looks like the creature's colour, holds for an instant and pushes the cards around it.
- **The field** is lit in the colours of the creatures fighting.
- **Cards that die** break into pieces, and what is left flies to the graveyard. An exiled card dissolves in light, a returned one spins home.
- **Attacks nobody blocks** have their own scene: the creature leaps at the player, and the life total drops as it lands.
- **Large blocks:** every blocker comes to the fight, in two ranks when there are many (16 cards on a computer, 12 on a phone, the rest as "+4 more"), and they strike back together. Up to six fights show side by side; it was three. On a phone the cards make way when you have to divide damage.
- Cards that fight, Match broadcast and the small fights of most other styles gain from it too.

### Effects on one player's cards stay with that player
- **Archfiend of Depravity** only makes the player whose turn is ending sacrifice creatures. It used to take everybody's, on every opponent's turn.
- **Sleep, Kiora Bests the Sea God and Concussive Bolt** only hold down the chosen player's permanents, not everyone's.
- **Winds of Change, Whirlpool Warrior and Molten Psyche** no longer draw each player one card too many.

### See what is happening: action styles
- **Action style** in Settings and in the menu of a game: nine ways to play out blocks, damage, deaths, chains of triggers and removal, from cards that fight each other to a comic book. **No animations** keeps the arrows, labels and text.
- Only big fights get the full show, a tap or a key skips it, and nobody else at the table waits for it.
- **Blocks** are drawn as lines from each blocker to its attacker and stay on screen for a moment before the damage. The middle bar says who blocks what and what just happened.
- No more damage question when your damage exactly kills every blocker.

### Paying to attack, one creature at a time
- **Ghostly Prison, Propaganda and the like say which attacker each payment is for.** The question names it ("Pay {2} for Hill Giant to attack Bob?") and shows its picture; it used to show an internal number. On the table that creature glows orange, and the others say Paid, Not paid or Next.
- **Several attackers, one window:** tick the ones you want to pay for, see the total against the mana you can make, and pay once. It opens with all ticked when you can afford all. Taking the payment back returns to the choice, and bots pay for their strongest attackers first.
- The same for paying to block (Archangel of Tithes), and only the cards that really tax the attack are named.
- Dev fixture: `&prison=1` to `5`, or `all`, with `f=chooseOption` or `f=payMana`; `&prison=pick&mana=6` with `f=chooseCards`.

### Bots choose what suits their deck
- **Asked for a creature type, bots now pick the one their deck is built on.** Every level used to take the first type in the alphabet. Cards that count or boost creatures in play go by the board, cards like Kindred Dominance spare the bot's own creatures, and cards like Engineered Plague name the opponents' type.
- **The same for colors, card types, land types and players:** mana in a color the deck needs, protection from what the opponents play, and harm to the opponent who worries the bot most instead of the first in the list. Bots go by their own deck list and what everybody can see, never by hidden cards.
- The list of creature types no longer offers Forest, Island, Equipment, Food, Saga and other types that are not creature types.

### Spells that look like what they do
- **While a spell waits**, the line to each target draws in, in the card's colour, and locks on with a word for what will happen: Destroy, Exile, To hand, 3 damage, Boost.
- **When it resolves**, it flies to its targets as what it does: a shadow bolt and smoke for destroy, a column of light for exile, a swirl for bounce, a rune for a counterspell, rising chevrons for a boost, motes of light to your life total for life gain.
- **Red damage burns**: a fireball with embers, and damage from other cards streaks in their colour.
- Off with animations off or reduced motion. Dev fixture: `&spells=1`.

### The big moments, animated
- **Your commander arrives** from the command zone with gold rays and its name.
- **A countered spell** gets stamped "Countered", cracks on the stack and drops into its owner's graveyard.
- **Draws and mills** fly between library, hand and graveyard, with a count for big ones.
- **Tokens pour in** one by one, **equipment and auras** flash onto their creature, and **transforming cards flip**.
- **A player knocked out** gets a cracked, greyed seat and a banner that says why.
- **Gentler screen shake everywhere**: every shake is half as strong, small hits no longer shake the table, and shakes in a row don't pile up.
- All of it is off with animations off or reduced motion. Dev fixture: `&moments=1`.

### Opponents' commanders
- **You can see at a glance who you are up against.** Every opponent's commander is now a real card in their area, not a small round picture. Hover it to read it.
- **It stays when the commander leaves the command zone**, with a label for where it is (in play, graveyard, exile, hand) and a gold badge for its commander tax. On wide screens its current cost is under the card.
- On a phone, each opponent's box shows their commander's picture and name, and the Opps tab shows the card with its cost and tax.

### Easier for somebody new
- **A first deck in one click:** the deck builder without a deck shows ready-made decks to copy and change, for every format, beside importing a list and starting from nothing. It used to be two empty panes.
- **Formats page:** the four formats side by side, then the rules and banlist of the one you pick. Links to each part, and long lists start folded.
- **Signing in** has one button for each way: "I have an account" or "I'm new".
- **Phone game:** the top is one short bar (whose turn, turn, step), and opponents show "Hand 6, Creatures 1" instead of "1 cr · H6".

### A walk through the whole site
- **Conceding while you pay for a spell now concedes.** It only cancelled the spell and left you in the game. And someone who conceded while an opponent was paying can no longer come back when that opponent cancels.
- **Convoke says how many creatures it takes** when your lands do not cover the rest, instead of letting you tap none and then get stuck at a cost you cannot pay. If a cost cannot be met, the pay window says so.
- **A card preview goes away with its card.** After playing a card from your hand, the big picture could stay over your own board.
- **Phone:** the game menu is no longer see-through, "Your turn" has the colors of your theme, the options for bots and Random battle open in sight, and the buttons of a finished game no longer cover the art.
- The line above your board says "Everyone picks an opening hand" during mulligans. The window for ordering triggers is in plainer words.
- **Cards page:** cards you can play come first, jokes and digital-only cards last. **Tiers:** pick the month from a list. The browser tab says which page you are on, and links to a part of the Formats page no longer hide its heading under the bar.
- For development: the browser tests run four files at a time, each with its own server, and GitHub's check is split into jobs that run side by side. Merging a pull request that was up to date does not check the same files again.

### Explainers
- **Point at a format to see what it is.** Commander, Duel Commander, Brawl and Oathbreaker each say in a few lines how they play, with players, deck size and life. The "?" beside the switch compares all four, and works by tap on a phone.
- **The same for the other words of the site**: brackets, Game Changers, rated and casual, pods, random decks, bot difficulty, Planechase, Archenemy, ratings, ranks, seasons and tiers.
- **And in a game**: every step of the turn, the stack, priority, mulligans, auto-pass, auto-pay, stops, commander tax and damage, the monarch and the initiative. "Words explained" in the table menu lists them all, and so does the Formats page.
- **What sits on a player or a card explains itself too**: poison, rad, energy, experience and every other counter, stun, shield and finality counters, loyalty, the keyword tags (flying, ward, trample and so on), summoning sick, threshold and delirium. On a phone, "Inspect card" says what the counters and keywords of a card mean.
- **New on the table**, because they were not shown before: day and night beside the turn number, and on each player the city's blessing, the Ring and how many abilities it has, speed, and completed dungeons. The Ring-bearer and suspected creatures have a tag on the card, and Ward now has its tag with a cost as well.
- Works with the mouse, the keyboard (Tab, Escape) and touch. Words with a dotted line can be clicked or tapped to keep the text open.

### Bots that never played a card
- **A bot could go a whole game without casting anything.** With no other land out, it played Dimir Aqueduct (or any land that returns a land when it enters), returned that same land to its hand, and did it again every turn, even with basics in hand. Bots of every level now play another land first. The same goes for lands that are lost without another land or mana to pay for them, such as Karoo, Lotus Field and Rupture Spire.
- Bots no longer keep an opening hand whose only lands are like that, and after a mulligan they put expensive spells on the bottom instead of random cards.

### Brawl and Oathbreaker
- **Two more formats in the lobby's switch.** Everything that worked for Duel Commander works for both: bots, the queue, tables, invite links, challenges, random battles, Play again, the deck builder, imports, share links, and a ladder, ranks and tier list of their own.
- **Brawl** is the 100-card game Wizards calls Brawl, as on MTG Arena: one on one, 25 life, a free first mulligan, no commander damage, and only cards that are on Arena. A legendary planeswalker can lead the deck too. It is not Standard Brawl, which has 60 cards.
- **Oathbreaker** is for 2 to 4 players with 60 cards and 20 life. A planeswalker leads the deck, with a signature spell beside it in the command zone that can be cast only while that planeswalker is on your side of the battlefield. Two planeswalkers with partner bring a signature spell each.
- **Both go by their official banlists**: Brawl's of September 29, 2026 and Oathbreaker's of October 15, 2024. The Formats page lists them, and card pages say where a card is legal.
- **Ready-made decks**: 17 of the Commander ones have a Brawl version, and there are 10 new Oathbreaker decks made for this site.
- **The deck builder** leads you through an Oathbreaker deck (first the planeswalker, then the signature spell), "Make a Brawl version" copies a Commander deck, and a pasted list that says "Oathbreaker" is read as one.
- Not part of either: companions, and cards from outside the game.

### Duel Commander
- **A second format: Duel Commander, one on one.** 20 life, no commander damage, no free mulligan, and with two commanders only the first one you cast from the command zone can be cast from there. The rules are the ones on duelcommander.org.
- **Its own banlist**, as announced on November 30, 2026, with the legends that are banned only as a commander. The Formats page lists both, and the deck builder, card search and card pages go by them.
- **Pick it with the switch at the top of the lobby.** Bots, Find a match, tables, random battles, challenges and Play again all follow it, and each format remembers its own deck. When you join a table, the table's format counts.
- **Your Commander decks come along.** "Make a Duel version" copies a deck and exchanges the cards that are banned; the original stays as it is. 182 of the 188 ready-made decks have a Duel version, and the other 6 are led by a banned commander.
- **Its own ladder, ranks and tier list.** Card brackets, Planechase and Archenemy are not part of it.

### Games survive a restart
- **Running games come back after a deploy or a crash**, usually within seconds of the server being up again, with the same hands, board, clocks and table. Every move is saved the moment it is played. While you are away no clock runs and no bot plays; the first decisions get a minute extra, and a game waits 10 minutes for somebody to return.
- **A move that crashes the server is taken back** when the game returns, and you are told. If the same game stops the server a second time it is ended, so it cannot take other games down over and over.
- **When an update changes how something in your game works**, the game goes back to the last point where the old and the new version agree and says which turn that is. A rated game this happens to is no longer rated.
- The page says when the server is restarting and when your game is on its way back.

### Big attacks no longer take the server down
- **Attacking with Klauth and a lot of power crashed the server.** For "add X mana in any combination of colors" every colour split was listed in memory first: about 2 million at X = 84. The list now stops at the 260 it was cut to anyway, and the colour picker opens without it.
- When a server restart ends a game, the game's page says that instead of "nobody was left at the table (turn 0)".

### Why did that trigger twice?
- **The log and the stack say it.** "Old Gnawbone triggers 2 times because of Felix Five-Boots" names the card that adds triggers; "triggers 2 times, for Old Gnawbone and Grizzly Bears" names the cards that each set it off. Both at once are told apart. Cards drawn in secret and face-down cards are never named.

### Player pages, ranks and seasons
- **Every account has a page**: rating and rank for duels and pods, past seasons, most played commanders and the last 10 games with the rating each one won or cost. Games with people and games with bots are apart. Click a name on the ladder, at a table, in the online list or on the end screen, look someone up on the Ladder page, or click your own name at the top.
- Games at tables with a password count in the totals, but only the people who played them see them listed. Guests have no page; registering brings their games along.
- **Ranks** from Bronze to Mythic, from the 10th rated game on. They show on the ladder, at tables, beside your name and on the end screen, which says when you move up or down. The Formats page lists the ratings they start at.
- **Seasons** of three months. A new season starts with an empty ladder and brings every rating halfway back to 1000; old standings stay on the ladder page and on player pages. Season 1 runs until March 31, 2027.
- The rating beside your name is up to date right after a rated game.

### Your commander stands out
- **Your commander has its own place on your board**, bigger than your other cards on every screen and never cut off. Two commanders stand side by side. The place stays when the commander leaves the command zone and says where it is, so your board does not shift.
- **What it costs right now** stands under the card, with the commander tax and every discount or raise in play already counted.
- **When you can cast it, it glows gold and gets a Cast button.** Otherwise it says why not: not enough mana, on your turn, main phase only, after the stack. You can also click the card or drag it onto your board.

### A fairer ladder and tier list
- **Duels and pods are rated apart.** Two-player games and games of 3 or 4 have their own rating and their own ladder. A rating is marked provisional for its first 10 games.
- **Trading wins no longer pays.** Only Find a pod and tables that anyone can join can be rated: tables with a password or an invite link only are casual. The first 2 rated games against the same player within 7 days count in full, each further one half as much as the one before, for the winner and the loser. The end screen says when a game counted less.
- **Guests are no longer rated opponents**, since a new guest costs nothing. A game needs two players with an account to be rated; guests at such a table neither win nor cost rating. The host form, the table and the invite say so.
- **The tier list shows games between people.** Games with bots are behind a "Games: With bots" filter instead of mixed in. Planechase and Archenemy games no longer count.
- The Tiers page needs much less server memory: it reads one game at a time and leaves out the recorded moves.
- Ratings from before this change become pod ratings.

### See which type was chosen
- **A chosen creature type is written on the card**, for every player and spectator, on Cavern of Souls, Vanquisher's Banner and everything else that asks for a type. It stays as long as the card uses it; a card that asks each time shows it until the end of that turn. Card and land types work the same way.
- **When a spell asks for a type, the middle of the table says who chose what** for a few seconds ("Bob chose Goblin for Kindred Dominance").
- The "In effect" list names the type, and the card preview does too. Two copies of a card with different types are no longer stacked as one. A secret choice is shown only to the player who made it.

### Your decks and settings follow your account
- **Sign in on your phone and your decks are there.** Decks, starred decks, the lobby's deck, bot level and table and display settings are saved to your account and come along to every device. The first time you sign in, the decks in that browser are copied to your account. Card images and sound stay per device.
- **The newest edit wins**, deck by deck and setting by setting, also for edits made while the server could not be reached: they wait in the browser and are sent when it is back. The Decks page says whether everything is saved. Guests keep working as before, in one browser.
- Logging out takes your decks out of that browser. It first makes sure they are saved, and asks if some are not. Logging out in the middle of a game is refused instead of leaving the game behind.
- **Account** in Settings: change your password (signs out every other device), make a recovery code, or delete your account.
- **Forgot your password?** Registering now gives you a recovery code that sets a new password. Accounts from before can make one in Settings.
- **Deleting your account** removes your name, password, rating, decks and settings. Finished games stay for the others, with you shown as "Deleted player".
- Hosting: backups are compressed and thinned (the newest 4, one a day for a week, one a week for four weeks) instead of 14 full copies, and `RESTORE_FROM` takes the compressed files. `BACKUP_KEEP` now counts only the newest ones and defaults to 4.

### See what is in effect
- **"In effect" under the stack** lists what the stack doesn't show: what is about to happen ("sacrifice it at the beginning of the next end step"), effects that last, which cards they touch and when they end, extra and skipped turns. "Show all" adds every card in play that changes things for the rest of the table, player by player. Point at a line to ring its cards on the board. On phones it is in the Stack/Log tab, with a count on the bar.
- **The game log says what each trigger is.** The ability's text stands under "Woodfall Primus triggers", and two different abilities of one card are no longer merged into "×2". Persist, undying, ward, storm and other keywords say what they do.
- Blitz, dash and warp no longer put an empty ability on the stack as the creature enters.

### Cards always have art
- **Tokens are whole cards**, the same size as everything else, never a small text box. 46 tokens pointed at pictures that do not exist, 88 had none, and token copies of cards never had any. Now all 864 have art, and a copy shows the art of what it copies. A token that was never printed borrows a similar token's painting, with its own name and stats around it.
- **A card keeps its art in the graveyard.** One size of a picture failing to load used to turn the card into text everywhere; now another size of the same picture is used, and the failed one is tried again by itself.
- A printing without a picture falls back to another printing. If nothing can be loaded at all, the card shows an emblem in its colours. "Text-only cards" in Settings still gives compact text.

### Random battle
- **Random battle** in the lobby: everyone, bots included, is dealt a random ready-made deck when the game starts. Play it against 1 to 3 bots at once, open a table for other people, or find a pod of players who also want random decks (also a "Decks" choice in "Host a table" and "Find a pod"). None of it needs a deck of your own.
- No two players get the same commander, and nobody sees a deck before the game starts. While you decide on your opening hand, the table names your deck and lists its cards.
- A rematch deals new decks. Always casual.

### Everyone's deck after the game
- **"View deck" by each player on the end screen**: look through anyone's list, bots included, and **Copy to my decks** with one click. The same window opens from "Decks" beside your last games in the lobby and on the Replays page, from the page of an ended game, and at the end of a replay.
- Only the people who played a game can see its decks, and only once the whole game is over. A player who is knocked out while the others play on has to wait, and the server refuses until then.
- The end screen no longer scrolls sideways on phones.

### Replays you can find again and keep
- **"Your last game" in the lobby**, for a day after it ended, and a new **Replays** page with your last 20 games from the past 30 days: watch or download each. Leaving the end screen by accident no longer loses the replay. Practice games you conceded are included.
- **Download replay** on the end screen, in the lobby, on the Replays page, on the page of an ended game and in the viewer. The file (`.cmdreplay`, about 50 KB for a long game) opens on the Replays page for anyone, on any version of the site.
- Replays kept on the server are rebuilt with the current rules code. The viewer now says when the site was updated since the game, and shows the game up to the point where it no longer fits instead of refusing.
- **Replays of your own games show your hand**, seen from your seat, as in the game. Other players' hands stay hidden. A download asks whether to include your hand or leave it out for sharing.
- Long replays load reliably: about 100 times less data is sent, the page waits long enough, and rebuilding one no longer holds up running games.
- The viewer's controls have their own row, so they no longer cover the turn and step, and the Play button is readable.

### Assigning trample damage
- **Each blocker starts at the least damage that is lethal to it, and the rest goes through**, so most of the time you just press Confirm. Damage already marked on the blocker, deathtouch and what your other attackers assign to it are counted.
- **The numbers always add up**: one more on a blocker comes off the player, one less gives it back. Bigger buttons, a Max button per row, Reset, and typing a number no longer fights you. Each row says what the damage does ("Lethal", "Life 40 → 38").
- The same window is used for several blockers without trample, and for damage or counters you divide. Dev harness: `/dev/fixtures?f=distribute&trample=2` (`&total=`, `&walker=1`, `&plain=1`).

### Big hands
- **"Open hand"** appears beside your hand from 8 cards on (computer, tablet and phone). It opens every card in a window you can scroll, search, sort and filter by type. Click a card that glows to play it.
- **Pick what to keep**: when you have to discard several cards at once (end step or a spell), pick the cards to keep and the rest are discarded, or switch to picking the discards. The window starts with whichever takes fewer clicks. Picks are kept while you look at the table.
- Works for the hand of a player you control too. Very large hands also fan out flatter, so the outer cards no longer hang over what is below. Dev harness: `&hand=20`.

### Picking several cards
- **Effects that let you take several cards ask once.** Tiamat, Conflux, Protean Hulk, "cast any number of spells from among them" and similar effects open one window: click every card you want, then confirm. Cards that no longer fit your picks (same name, over the total, second of a kind) are greyed out and say why.
- Seasons Past and Threats Undetected no longer need manual steps.
- Cards on the boards keep one steady size instead of zooming with every action.

### Symbols in game text
- **Mana and tap symbols are drawn everywhere the table shows game text**: "add {G}{G}" is now two green symbols in the log, stack, prompts, buttons, menus, combat notes and messages. Tap, untap and energy have their own pictures, and three-part Phyrexian symbols show both colors. Tooltips and screen readers say "2 green mana".
- Costs that reached prompts as bare letters ("you may pay G?", "pay W U B R G") are symbols too, and shortened labels no longer cut a symbol in half.

### Dice rolls, front and centre
- **Every dice roll and coin flip plays in the middle of the table**: the die spins, then the number slams down big in the roller's colour. Above it: who rolled and for which card. Below it: for cards with a results table (Contact Other Plane and the like), the whole table with the line that came up lit; for several dice, the total. Dice a card says to ignore (Pixie Guide) grey out and are struck through. A natural 20 gets gold rays, a natural 1 cracks. Coin flips spin and land on heads, tails, or won/lost.
- A small chip by the roller's seat keeps the last roll for a few seconds.
- A roll now waits for the blow that caused it (Ancient Silver Dragon's hit, then its d20), and the turn banner waits for the roll, so a roll right before the turn passes is no longer hidden behind "X's turn". A trigger that resolves straight away is still named ("You roll a d20 · Ancient Silver Dragon").
- Bot rolls play a shorter version and never pause the game. With the system's reduced-motion setting the result fades in already settled; turning animations off hides it (the log still has every roll). Dev harness: `&dice=1`.
- The log now says which dice were ignored: "rolls 2d20: 16 (ignoring 7) = 16".

### The battlefield, in motion
- **Rows glide instead of snapping**: when a card arrives or leaves, the rest of the row slides over to its new place.
- **Cards go somewhere you can see**: a dying card flashes, cracks, throws off shards, shakes its seat and drops into its owner's graveyard; exiled cards bleach and burn away upward, then a mote of light drops into exile; bounced cards lift off and fly back to the hand (an opponent's to their hand count); cards put into the library flip face down on the way; tokens shatter where they were. The pile bumps as each one lands. When a few leave at once, they go one after another.
- **Tapping has weight**: permanents turn with a small settle, each tapped land sends a mana pip to the spell it paid for (or to the mana pool), and the untap step ripples across the board from left to right.
- **Board wipes hit hard**: when four or more cards die or are exiled at once, a shock wave rolls out from the spell, the whole table shakes and flashes, and each card cracks and shatters as the wave reaches it before dropping into its graveyard.
- **Combat as a scene, with punch**: attackers crouch, rear back and snap forward at what they attack with a kick of dust and a streak, and the defending seat glows and shakes; blockers slam into their attacker, both are knocked back, sparks burst and the table jolts. Every combat blow lunges deep, flashes its target white and cuts a slash across it, and the damage number slams in; a hit of 5 or more shakes the table with a huge number, and a hit that drops a player to 0 hits hardest.
- All of it is off with the animations setting or the system's reduced-motion setting. Dev harness: `&glide=1`, `&battle=1`.

### Bot difficulty
- **Easy, Normal and Hard bots.** Pick the level in Practice options, while queueing ("Play bots instead"), in "Play this deck" on the Decks page, or in the table room, where the host can also change each seated bot. The choice is remembered, and Rematch keeps each bot's level.
- Hard bots plan their mana, aim removal at what it really kills, hold board wipes until they help, keep home the blockers they need, see lethal through blockers and block together. They only use what a player in their seat could see.
- Each bot at a table now has its own grudges and personality. Before, all bots in a game shared one set.
- Engine: `botRespond(game, player, level)`, and `npm run arena` plays levels against each other. Server: `addBot.level`, `setBotLevel`, `level` on seated bots.

### Report a card
- **Report** at the table sends a misbehaving card with the whole game attached: decks, seed, every play and what was on screen, so nobody has to describe the board. Also on R (pointer on the card), right-click / long-press, the Menu, the card inspector, the ended-game page and the replay viewer. The note is optional; player names and chat are left out.
- Reports stay on the server and can be read only with a private key. `npm run reports -w @commandery/server` downloads and replays them (docs/CARD-REPORTS.md). New settings: `REPORTS_PUBLIC_KEY`, `BUILD_SHA`.

### Table animations: hits with a source
- **Every hit comes from somewhere**: when a spell, ability or attacker deals damage, a streak flies from the source (the stack item, or the creature) to its target and lands with an impact burst. Attackers lunge toward what they hit first. Players' mats jolt and flash red when they take damage.
- **Life totals drain instead of snapping**: the life orb counts down (or up) as each hit lands, with a big -3 / +4 rising above it. Lifelink shows a teal streak from the creature into its controller's life.
- **One beat at a time**: damage and life changes play in log order with a short gap, so a combat with several attackers reads as several hits. The gap shrinks when many are waiting, and when the table is far behind (bots playing fast) the oldest beats are applied at once.
- Life changes the log does not explain (manual life changes, paying life) still get a beat, with no streak. All of it is off when animations are off or the system asks for reduced motion; then the small number pops are back.
- **Counters name themselves**: four +1/+1 counters now read "+1/+1 ×4" on the card instead of "+4/+4" (the total stays in the tooltip and the P/T box).
- **Effects get their own beats too**: poison bubbles up off the poison count and tints the mat green; energy, experience and rad counters pop with their own colour; commander damage flashes gold with "Commander damage 14/21"; the monarch and the initiative fly as a gold streak from the old holder to the new one; the city's blessing shimmers; a player who is out of the game greys out. On permanents, +1/+1 counters ("+1/+1 ×2"), -1/-1 counters (red drip), other counters and pumps ("+3/+3") glow and label the card; the same change on many cards at once (an anthem, proliferate) is one beat. Day and night sweep across the table ("Night falls"). Effects ending at cleanup are not shown.
- Dev harness: `&hits=1` (a spell resolves into a player, then combat with lifelink), `&effects=1` (poison, energy, monarch, counters, nightfall).

### Features, round 17: Planechase and Archenemy
- **Planechase**: a shared planar deck of 10 random planes. The face-up plane sits with whoever's turn it is and changes the rules for everyone. On your turn, in a main phase with an empty stack, roll the planar die from the plane panel: the first roll each turn is free, then {1}, {2} and so on. Chaos (1 in 6) sets off the plane's chaos ability; planeswalk (1 in 6) moves to the next plane. Planeswalk-to, planeswalk-from and "whenever you roll the planar die" abilities work.
- **Archenemy**: the host is the archenemy, with 60 life and the first turn. At the start of each of their main phases they set the top scheme of a 20-card scheme deck in motion. One-shot schemes go back to the bottom once their ability is done, and ongoing schemes stay until they're abandoned. If the archenemy loses, everyone still in the game wins together.
- Pick a variant with the new Variant chips on Practice and in Set up a table. Variant tables are always casual and show a Planechase or Archenemy tag in the lobby, the table room and the invite page.
- Planes and schemes are chosen only from cards the rules engine fully automates (90 planes, 69 schemes), so nothing has to be resolved by hand. Phenomena are left out for now.
- Engine: `GameConfig.variant`, `GameView.variant` (plane, die cost, last roll, archenemy, face-up schemes, last scheme); trigger modes ChaosEnsues, PlanarDice, PlaneswalkedTo/From, SetInMotion and Abandoned; effects Planeswalk, ChaosEnsues, Abandon and RollPlanarDice. Planes and schemes can never be cast from the command zone. Server: `createTable.variant` (stored with the game, so replays rebuild it). Dev harness: `&variant=planechase` or `&variant=archenemy`.

### Features, round 15: undo requests, a better replay viewer
- **Undo** (casual games): the new Undo button next to Concede asks the table to take back your last action (a choice, a pass or a table tool). Everyone else still in the game gets Allow / Deny on a banner (30 seconds to answer; bots always allow); when all allow, the game rewinds to just before that action and everything after it is dropped. You can withdraw your request. Not available in rated games. Server: client message `undo`, server message `undo`; the room rebuilds the engine game from the shortened input log and keeps view versions counting up.
- **Replay viewer**: shows the turn, whose turn and the step; previous / next turn buttons and a "jump to turn" list; playback speed (0.5× to 4×); keys Left / Right (step), Shift+Left / Right (turn), Space (play / pause). The game-over window links to "Watch the replay", and games that ended because no human was left (for example after conceding to bots) can now be replayed.

### Features, round 14: commander damage, table presets, deck tracker
- **Commander damage panel**: one row per opposing commander with a bar toward 21, -1 / +1, and "Hit for N" (when the commander is on the battlefield) that adds its power as commander damage and takes the same life in one click. Opponents' mats show a chip per commander that has hit them ("Atraxa 7/21"), amber from 15 and red at 21.
- **Table presets** (table Menu): save your stops, auto-yield and watch list, layout, motion and table theme under a name, apply one in a click, and tick "use whenever I play <commander>" so that deck opens with it (a toast says when it applied).
- **Deck tracker** (Stats drawer): what's left in your library (your deck list minus every card of yours you can see), counts by type, average mana value, the chance your next draw is a land and of a land in 2 or 3 draws, and the full list of cards left. Engine: `PlayerView.deckList`, sent only to its owner.

### Lobby redesign and table invite links
- **One deck for the whole lobby**: a deck bar at the top shows the deck you play with (commander art, colours, saved or ready-made). Change deck opens one chooser with My decks and Ready-made tabs. Practice, the queue, hosting, joining, challenges and the table room all use it. A ready-made deck is saved to your decks the first time you play it.
- **Three ways to play side by side**: Practice (pick 1-3 bot opponents), Find a pod (pod size and bracket on the tile; while queued it shows a live timer and a way out), and Host a table.
- **Open tables as round-table tiles** with a seat marker for each seat (you, ready, not ready, bot, open), commanders, bracket and tags, with filters (free seat, no password, bracket). Live games are a compact list with Watch.
- **Your table** gets the whole main column: seats around a table (yours at the bottom), Host/You tags, ready states, remove a player, seat a bot from any open seat, add/fill bots, Start with the reason it is disabled, a Switch deck button when your seat uses a different deck from the deck bar, and table chat.
- **Invite links**: every table has a link (`/join/<table>/<code>`) with Copy and New link (host; the old link stops working). Opening it shows the table and your deck with one Take a seat button. The link skips the table password. Tables can be made invite-only, which keeps them out of Open tables. Server: `createTable.unlisted`, `joinTable.invite`, new `peekTable` and `newInvite`; the code is only sent to players at the table.
- Right rail: compact account (sign in on demand), challenges, players online with status and Message/Challenge, lobby and private chat tabs, theme switch.
- The first-visit banner is now one dismissible line.

### Features, round 13: clearer counters, labelled stats, plain-text Inspect, keyword tool
- **Counters you can read**: each counter is a solid pill with a big number. +1/+1 green (shows the total, like +2/+2), -1/-1 red, other counters violet with their name (3 CHARGE, 2 OIL). Loyalty and defense sit as a shield in the card's corner. Counters stay upright on tapped cards. Engine names like P1P1 or LOYALTY are shown as +1/+1 and Loyalty everywhere, including player counters and the right-click menu.
- **Life chart labels**: Life and Turn axes with tick values, gridlines, each player's current life at the end of their line, and a legend with names.
- **Inspect card** now shows the rules text in plain type beside the card (name, cost, type line, text, P/T), what's on it right now (counters, keywords, damage), and the other face of double-faced cards. Helps with non-English, full-art and busy printings.
- **Bigger board for whoever's turn it is**: when it's an opponent's turn their play area gets twice the width and their cards get bigger (on by default; toggle in the table Menu or Settings).
- **Give or remove a keyword** (right-click a permanent): pick Flying, Double Strike, Trample and others, or type one (Protection from red, Ward:2), until end of turn or for as long as it stays on the battlefield. Logged for everyone; touching another player's permanent asks them first, and rated games only allow it while resolving an effect manually. Engine: manual op `keyword`.
- Dev harness: `&board=1` adds charge, oil and -1/-1 counters; `&active=N` makes seat N the active player.

### Features, round 12: end-of-game summary
- The game-over window adds "How the game went": per player final life (with poison and commander damage), spells cast, lands played, attacks declared over the whole game, the worst single turn of life loss, how they lost, and the life chart for the full game.
- Dev harness: `&stats=1&over=1`.

### Features, round 11: board readability
- **Power/toughness colors**: green when a creature is bigger than its printed card, red when smaller, amber when one is up and the other down; hover for "Printed 1/1, now 3/3". Damage still turns it red.
- **Keyword tags** on permanents: FLY, RCH, 1ST, 2X, DTH, TRM, LL, VIG, MEN, HST, HEX, SHR, WRD, IND, DEF, INF, FSH (up to four on a card image, all of them on chips; hover for the full keyword, such as "Ward {2}").
- **Summoning sickness** shows a small "zz" on untapped creatures that can't attack yet.
- Dev harness: `&board=1` now includes a buffed flier and a shrunken, summoning-sick creature with three keywords.

### Features, round 10: table talk
- **Quick messages** above the game chat box: GL HF, Wait!, One moment, Go ahead, Nice play, Oops, Thanks, GG.
- **Point at a card**: right-click any card you can see and choose "Point at this card". Everyone in the game gets a chat line ("* Ana points at Sol Ring") and a pulsing gold ring on the card with your name; the "show" button in chat rings it again.
- **Card links in chat**: write [[Card Name]] and it becomes a link with the hover preview.
- **Chat bubbles**: what another player says pops up beside their portrait for 5 seconds, so you notice "Wait, I have a response!" without the chat open.
- All of it is ordinary game chat (the ping is a `/me` line with a marker), so the server is unchanged and the rate limit still applies.

### Features, round 9: priority control
- **Watch list** ("Stop me when an opponent casts"): name cards you always want to see coming (Cyclonic Rift, a wincon). When an opponent casts one you get priority while it's on top of the stack, even with smart auto-pass on or after "pass until end of turn"; the prompt says "Cyclonic Rift was cast (on your watch list)". Add from Settings or the in-game Menu, or with "Watch this card" on an opponent's spell on the stack.
- **Auto-yield** ("Never stop for triggers from"): triggers from these sources resolve without asking you. Add from Settings/Menu or with "Always yield" on a trigger on the stack.
- **Auto-pay preview**: the pay-mana panel says which sources Auto pay will tap ("Forest, Island") and marks them on the table with "auto G" tags until you start picking sources yourself. The engine sends the solver's plan as `autoPlan`.
- My play area packs tighter: lands share a row with artifacts, enchantments and planeswalkers, and empty zones are shorter, so lands stay on screen while the stack is up.
- Engine: `StopSettings.watchFor` / `autoYield` (validated, max 50 names each, recorded through setStops).

### Features, round 8: game trackers
- **Storm count** on the turn bar as soon as anyone casts a spell this turn.
- **This turn** badge on each mat: spells cast, lands played, cards drawn, life gained and lost (engine now sends `turnStats` per player).
- **Threshold** and **Delirium** badges when a graveyard has 7+ cards or 4+ card types. Monarch and Initiative badges explain themselves on hover.
- **Game stats** drawer (chart icon on the side rail): per-player table (life with this turn's gain/loss, spells, lands, cards drawn, graveyard cards/types) and a life-over-the-game chart, one line per player.
- Dev harness: `&stats=1`.

### Features, round 7: hands-on table
- **Table kit** (the tools drawer on the side rail) replaces the old collapsed toolbar: library actions (draw 1, draw N, mill N, look at the top N and arrange them, reveal the top card, search, shuffle), dice and chance (coin, d4 to d20, any-sided die, random player), a quick token palette (Treasure, Clue, Food, Blood, Map and 15 common creature tokens, with count, tapped and a "recent" row), and board tools (untap all, note).
- **Library pile menu**: click (or right-click) your library pile for the same library actions. Graveyard and exile piles have a right-click menu too.
- **Drag and drop**: drag a card from your hand onto your play area to play it (the normal rules path when it's playable, otherwise a table-tool move), or drag your cards onto your hand, library (top), graveyard or exile pile to move them.
- **Hotkeys**: D draw (or answer the manual draw prompt), T tap/untap the permanent under the pointer, U untap all, G graveyard, X exile. Listed in the shortcut help.
- **Engine**: new manual ops `roll` (2 to 1000 sides; 2 is a coin), `randomPlayer` and `revealTop`. They use the seeded game RNG (replays match), log for everyone, and are allowed in rated games because they gain no resources.

### Gameplay UX, step 6: play areas, card-play motion, manual draw
- **Zoned play areas (new default).** Every player's area is laid out in labeled zones: Creatures across the top, then Artifacts, Enchantments and "Planeswalkers & other", then Lands. A permanent with several types goes to the first that fits in that order (an artifact creature is a creature, an artifact land is a land). Attachments stay with their host. Each zone shows its count; empty zones stay as a dashed outline so the layout never shifts around.
- **Library, graveyard and exile piles.** Your mat has a pile column: library (card back and count, or the known top card), graveyard and exile (top card and count; click to look through). Opponents get the same piles in small, inline with their hand count. The old Lib/GY/Exile chips are gone in this layout.
- "Play areas" setting (Settings) and "Zoned play areas" (in-game Menu) switch back to the compact rows.
- **Card-play animations.** A spell you cast flies from your hand to the stack; an opponent's flies from their seat. When a permanent spell resolves it flies from the stack to its zone, and a land played from hand flies straight there. Tokens and other arrivals drop in. Cards you draw slide up into your hand, and new stack items slide in. Capped so a big turn stays readable; off with the Animations setting or when the system asks for reduced motion.
- **Manual draw (engine + client).** New option "Draw my own card each turn (click my library)" in Settings and the in-game Menu (sent with your stops as `manualDraw`). Your draw step then waits: your library pile glows and says "Draw", and clicking it (or the "Draw a card" button) draws. The rules draw is unchanged; skipped draws and empty libraries behave as before.
- Dev harness: `&board=1` (fuller boards), `&play=1` (cast, resolve and an opponent's play after 2.5 s), `&draw=1` (manual draw prompt).

### Gameplay UX, step 5: polish
- The hand fan fits a 1080p screen: cards sit 20px higher, droop less and tilt less, so the bottom edge (power/toughness) stays visible. Playable cards stand up out of the fan.
- Choices made while a spell or ability resolves (modes, X, targets, cards, scry, damage assignment) show a thumbnail of the card asking. Hover it to preview, click to pin.
- Phone: the reveal panel fits the screen (cards scroll sideways), and the Stack/Log tab gets a "Seen" list.
- Dev harness: `&src=1` puts a source card on the pending choice.

### Gameplay UX, step 4: combat motion
- Attackers step toward their target (up on your mat, down on opponents'), with a red glow. Tapped attackers keep their rotation because the slide uses the separate `translate` property.
- Blocks clash: blockers and the attackers they block do a short pop-and-shake, and blockers glow blue.
- Damage numbers float up from a permanent when damage is marked on it ("-3").
- A permanent that leaves the battlefield (dies, bounced, exiled) dissolves where it stood. Capped at 24 at once, so a board wipe stays readable.
- New "Combat animations" setting (Settings and the in-game Menu, on by default). Everything is off when the system asks for reduced motion.
- Dev harness: `/dev/fixtures?f=priority&combat=1&motion=1` (blocks, damage and a creature leaving after 2.5 s).

### Gameplay UX, step 3: seeing spells and what they target
- Cast spotlight: when an opponent casts a spell or activates an ability, the card shows large in the middle of the table for a moment, with "Bot 2 casts Root Out targeting Fellwar Stone". Triggers are left out because they're frequent. It can be turned off in Settings or the in-game Menu. Bots play fast, so this is often the only way to notice their spells.
- Target arrows: animated arrows run from the top stack item (or the one under the pointer) to each target, whether that's a player's life orb, a permanent (including grouped tokens) or another spell. Red for opponents' items, violet for yours.
- Scry, surveil and other "arrange" windows: each card gets one-click "To top / To bottom / To graveyard" buttons, and the card you'll draw next is tagged.

### Gameplay UX, step 2: hidden information you're allowed to see
- **Fix:** reveal windows sent by the engine (Duress-style hand reveals, "look at target player's hand", "reveal the top N", explore, revealed costs, the manual Reveal tool) were ignored by the game screen. A reveal panel now opens for each one: who revealed what, why, and where each card is now. Dismiss with "Got it".
- **Fix (engine):** cards revealed from a library were hidden from everyone, because the view never showed library cards. Library cards in a reveal window shown to you are now visible. Revealed cards stay known while the window lasts, even after they move, unless they turn face down. A shuffle forgets them. `libraryTopKnown` is now filled in when the top card is known.
- Opponents' known hand cards show on their mat (dashed "Hand" strip), with card backs for the cards you haven't seen. A known top card shows as a "Top: <card>" chip.
- New "Seen this game" drawer (eye icon): every card from an opponent's hand or library you were shown, with turn and reason.
- Dev harness: `/dev/fixtures?f=priority&reveal=1`.

### Gameplay UX, step 1: whose move is it? (`docs/reviews/gameplay-ux/`)
- Turn banner when the turn changes hands: large "Your turn" for you, a smaller one for opponents (Settings: every turn / only my turns / off).
- While the game waits on you, your mat and the decision panel glow and the panel carries a "Your move" tag. The phase bar shows a "Your turn" pill and "Your move" or "Waiting for <name>".
- The opponent the game is waiting on gets a "thinking / choosing targets / declaring blockers..." badge and a pulsing portrait.
- Under the Pass button: what happens if everyone passes ("Arc Lightning resolves", "go to combat", "Bot 2's turn starts").
- Background tab title changes to "● Your move" / "● Your turn". Optional chime (Settings, or the in-game Menu) when your turn starts or the game needs you while the tab is hidden; the old disabled Sound setting is gone.
- All motion is off under `prefers-reduced-motion`. Dev harness: `/dev/fixtures?f=priority&wait=1` shows the waiting state.

## [0.4.0] — 2026-12-06 — improvement loop, round 3 (release QA, deploy-ready hosting)
Review: `docs/reviews/round-3-qa.md` (verdict "conditionally ready"; its blockers are fixed below).
Measured: 439 tests passing; 40-game soak 0 exceptions, 0 invariant failures, 0 replay mismatches, 0 cancel-probe mismatches.

### Added (deploy-ready hosting; go-live needs the owner's hosting account)
- Hardened multi-stage `Dockerfile`: Forge card data fetched in its own cached stage and **pinned to a commit** (`FORGE_REF`), build + coverage stage, `npm prune --omit=dev`, runtime image with only compiled server/engine/web and generated data (105 MB tree), `NODE_ENV=production`, `HEALTHCHECK`, `SIGTERM` stop signal, non-root `node` user (entrypoint fixes ownership of a root-owned volume, then drops privileges), one-shot `RESTORE_FROM`. New `.dockerignore`.
- `scripts/fetch-forge.sh`: pinned SHA/tag/branch via `FORGE_REF` (default = pinned commit), `FORGE_DIR`, and a `FORGE_SRC` local-checkout override for offline builds.
- Recipes: `deploy/fly/fly.toml` (volume at `/data`, `/health` check, no auto-stop, websocket concurrency, 1 GB), `deploy/render/render.yaml` (Docker web service, persistent disk, health check), `deploy/compose/` (docker-compose + Caddy automatic HTTPS and websocket proxying, `TRUST_PROXY=1`).
- Server: `PUBLIC_ORIGIN` (auto-allowed WebSocket origin), HSTS behind a trusted HTTPS proxy, `/health` adds `version`, `draining`, `lastBackupAt` and returns 503 while draining, graceful SIGTERM (players get a "server restarting" notice, inputs saved, final backup, then close), online SQLite backups every 6 h to `BACKUP_DIR` keeping `BACKUP_KEEP` (`BACKUP_EVERY_MS`, `SHUTDOWN_NOTICE_MS`), boot-time config log. 5 new server tests.
- CI (`.github/workflows/ci.yml`): Node 22, npm cache, Forge cache keyed by `FORGE_REF`, card DB, build, coverage, all workspace tests, engine soak (10 games), Docker build (no push) with a `/health` and non-root smoke test.
- `docs/DEPLOY.md`: Fly.io, Render and VPS step by step, env table, custom domain and HTTPS, backups and restore, upgrading, monitoring, costs, pre-launch checklist, and a list of what could not be verified without Docker or a hosting account.
### Round 3 fixes (from `docs/reviews/round-3-qa.md`)
- **P0 concede / game over.** Conceding in a bot game now shows the "You're out" banner (Leave table / Keep watching) at once, on desktop and phone. The server pushes a final per-viewer `gameView` before `gameOver` even when the game is abandoned, the conceded player may keep watching the bots for `ABANDON_GAME_MS` (120 s; Leave table ends it immediately), and `GameTable` treats the server's `gameOver` result as authoritative (`finished = view.status === 'finished' || view.result || props.result`), so no "You have priority" panel survives the end. The "no players left" result reads "Game ended ... nothing was rated" instead of "The game is a draw" (`GameResult.abandoned`). Reloading a finished game shows "This game has ended" with the result, a replay link when one exists, and Back to lobby (new `gameEnded` reply to `spectate`) instead of "No such running game".
- **P1 ghost tables.** "Play vs 3 bots" creates a `practice` table: never listed, not joinable, dissolved (silently) when its game ends or the last human leaves. Open Tables also hides any table nobody is online at, and a table whose host closed the tab is removed after the disconnect grace (also after a game ends, seats of offline players are dropped).
- **P1 leaving after a game.** Back to lobby / Leave after a practice game lands on a clean lobby (no pre-game room); Rematch on a practice game deals straight away. After a human game, Back to lobby gives up the rematch seat; Rematch stays explicit. Leaving a table yourself no longer toasts "Table closed".
- **Rating farming.** A rated game counts only when every player has had `RATED_MIN_TURNS_EACH` turns (default 4); earlier ends are unrated, except that after one full round the losers still lose rating and the winner gains nothing. Documented on Formats, Ladder, README, DEPLOY.
- Guest name: a returning guest asking for their old name gets it back when only their own idle, offline guest state holds it.
- Phone search rows no longer truncate names (name gets its own line, actions wrap); colour pips and "Show them" are at least 40 px on touch/phone; "Within identity" is aligned with the pips and checkboxes; a new deck is named after its commander until you rename it; the Find-a-game card without decks points to Play vs 3 bots / Find players instead of a dead form; the hand-card preview opens right above the hovered card instead of over opponents; "Choose up to 2 cards (card)" is now "Choose up to 2 cards".
- Tests: the replay/leak test no longer flakes (it treated a legitimately revealed opponent card as a leak); +9 server, +6 web, +2 engine tests.
- Contracts (additive, optional): `createTable.practice`, `TableSummary.practice`, `leaveTable.gameId`, `tableClosed.silent`, `GameResult.abandoned`, new server message `gameEnded`.

### Fixed
- Engine: when the active player conceded mid-turn, another player could keep a priority decision in the aborted turn; it is now settled automatically (soak cancel-probe mismatch 1 in 1,052 → 0).
- `npm run build:cards` (and so `npm run setup` and the old Dockerfile) failed on a clean checkout because the card compiler imports the built `@commandery/shared`; `build:cards` now builds it first.
- Running games on a restart are saved and marked aborted (unchanged), now announced to players beforehand and documented.

## [0.3.0] — 2026-12-06 — improvement loop, round 2 (new-user journey, table feel, engine accuracy)
Reviews: `docs/reviews/round-2-decks.md`, `docs/reviews/round-2-table.md`.
Measured: coverage 68.3% full / 19.7% partial / 12.0% manual of Commander-legal cards (stricter analysis: cards that previously
claimed Full but fell back to manual mid-game are now counted honestly); precon slots 78.5% full; soak 9.4 decisions per
player-turn, 0 exceptions, 0 replay mismatches (1 cancel-probe state mismatch in 1,052 probes still open); 416 tests.

### Added (decks and new-user journey)
- Lobby hero ("Play Magic: Commander in your browser" + one-line pitch) with a "Play now" flow: searchable precon dropdown (sensible default, remembers the last pick), **Play vs 3 bots** (creates the table, adds bots, readies and starts: one click from a cold start) and **Find players** (queue). The precon is saved as a deck automatically (no duplicates), so it works with zero saved decks. Links to Formats / settings / deck builder.
- Phone navigation: below 760px the nav becomes a "Pages" button with a full-height sheet (48px rows, Settings and Formats included, card-art toggle and connection status inside).
- "Play this deck" on every deck (vs bots / find players / open a table), also in the sticky phone bar; lobby deck defaults to the last-edited deck or the one just chosen.
- Queue panel: live elapsed time, explanation of bracket widening (neighbouring brackets after 60 s) and "Play vs bots instead" (highlighted after 30 s); "Play vs 3 bots" next to "Queue up".
- Table room: inline reason when Start is disabled, one-click "Fill with bots" (fills every seat and readies the host), "Use deck" re-readies automatically.
- Deck sharing: "Copy share link" (deck page and Export). The deck is deflate-compressed + base64url into the URL hash (about 1.3 KB for 100 cards); `/decks/import#d=...` opens the import review with a clear error for damaged links. Client-only, no server change.
- Deckbuilder keyboard: `/` focuses search, Up/Down/PageUp/PageDown move a highlighted result (`aria-activedescendant`), Enter adds, Shift+Enter sets the commander; a new empty deck starts with a "Step 1: choose a commander" banner and commander-only results (one click to show all cards); "N more outside your commander's colors - show" hint; tap a card on a phone to open a readable card sheet with Add / Remove / Set commander.
- Card art on/off button (`Art: On/Off`) in the navbar (so also at the table) and the deckbuilder toolbar; a notice with Retry / "text only" when the image service cannot be reached.
- Test hand: shows your commander, Keep / Mulligan (London, first free, click cards to bottom), Draw for turn 1-5 one at a time, land / curve hints and a turn table (land drops, castable spells).
- Export styles: Plain, Moxfield (`1 Sol Ring (CMM) 400`) and Archidekt (`1x Sol Ring (cmm) 400 [Ramp]`), optional set codes and categories.
- Import from an open deck shows "Import into: a new deck / Replace this deck" up front (also for precons); companions are kept in their own slot (not counted in the 100, shown in the commander box, exported and shared) instead of being dropped.
- Automation legend (F / P / M) under the result count, F/P/M text badge on grid tiles; Ladder and Tiers empty states with calls to action ("Find a game", "Play a game", "How tiers work"), guests-are-not-ranked note, simulated-data note and the 10-game progress.
- Accessibility: one `h1` per page, skip link, modals with `aria-labelledby`, focus trap and focus return (only the topmost modal handles Escape), Ctrl+Z runs the newest Undo toast (Undo toasts live 15 s), validity dot has a text alternative, aria-labels for lobby / tiers / formats fields.
### Added (engine and server, table review)
- Log: every attack line names its defenders ("Bot 2 attacks Guest with X, Y; attacks Bot 3 with Z."); every resolving spell / ability leaves a line ("X resolves: <effect>", or "resolves, but nothing happens" when it changed nothing); manual fallbacks read "(not automated; P resolves it by hand)" or "skipped for Bot N" instead of engine jargon; unautomated keywords are announced once when the permanent enters.
- `sanitize.ts`: one cleaner for oracle-derived text in logs, the stack and prompts (CARDNAME / NICKNAME / EFFECTSOURCE, `{c:..}` `{p:..}` `{s:..}` `{n:..}`, `REP a_b` tables, `ABILITY`, `[optional]` brackets, "Token token"), tested over 2,000 real cards; a last-resort scrub also runs on every log line.
- Auto-pay and affordability understand filter mana sources (Signets, Talismans, filter lands such as Mystic Gate / Mossfire Valley: `{1},{T}: Add {R}{G}`): the solver pays the filter's cost from other sources first, then uses its output; they appear in `payMana` sources with their activation cost; activating one by hand now charges its cost. Variable-output sources (Cabal Coffers) stay manual.
- Job select keyword (Sage's Nouliths): creates the Hero token and attaches. Explore: extra land drop supported (`Effect` static `AdjustLandPlays`), fully automated.
- `G.noops` / soak "silent no-op" audit: abilities that resolve with no state change and no log are recorded and listed by card.
- Server: a conceded or eliminated player can `leaveTable` at once (their seat leaves the game too) and can create or join other tables; games with no human left (all conceded / left / disconnected past `ABANDON_GAME_MS`) end promptly, unrated, and leave Live games; Live games show the real turn.
- Session takeover sends `error{code:'replaced'}` to the old socket, then closes it with 4001.
### Changed (engine and server)
- `DEFAULT_STOPS.myTurn` is now `['main1','main2']` (upkeep, beginning of combat and end step are opt-in); declare-attackers is a decision, not a stop, so attacking never depends on stopping at beginning of combat.
- Coverage is more honest: an `Effect` whose embedded static uses a param the handler lacks (MayPlay, AffectedZone, ...) is now Partial/Manual (full 70.4% -> 68.3%).
### Fixed (engine and server, table review)
- `Attach`: `Defined$` is the host and `Object$` the attachment; Cloud / Final Fantasy equipment was attached backwards (log reversed, Equipment shown unattached).
- `ConditionDefined$ Self | ConditionPresent$ ...` ignored the defined object, so Cloud made Treasure whenever any creature had power 7+.
- Factorial slowdown of characteristics for self-referential statics (Heroes' Podium with many legendary creatures) could hang a game.
- Unaffordable-looking spells with filter lands in play (Maddening Hex with Mountain, Forest, Mossfire Valley) are castable again.
### Fixed (decks and new-user journey)
- Hover preview no longer covers the search toolbar or the deck list: it opens after 250 ms beside the hovered row (scaled to the free space) and stays below `[data-preview-avoid]` regions; still off on touch.
- Deck grid view: the copy count and +/- controls moved under the card, names no longer clipped.
- Import review: the "1 issue" badge now reads "5/100 cards - you can add the rest in the editor" (real rule problems are counted separately, hover shows details).
- Contrast: B mana pip (4.4:1 on panels, was 2.0:1), white-on-primary-button 5.3:1 (was 4.1:1) and hover 4.7:1; muted text slightly lighter. Selects / inputs show a visible `:focus-visible` outline (the `outline: none` is gone).
- Touch targets: +/- and the deck-editor buttons, nav rows, modal buttons and phone inputs are at least 44 px on phones.
- Documented hand-offs (game table, not changed here): chat input has no label, mulligan label and conceded-game copy live in `game/**`.

### Added (table UI, round 2)
Review: `docs/reviews/round-2-table.md` (screenshots `docs/reviews/r2-table/after-*.png`).
- Phones: the global nav is hidden during a game (Menu has Lobby / Decks / Settings links); the decision sheet is a one-line "peek" (title + primary buttons, tap "More" to expand) and every new decision starts compact; landscape is side by side (board left, decision + hand docked right). The board gets 70% of the viewport in portrait and 57% in landscape (it was ~27% and ~0%). The footer is hidden in games on every screen (no more page-height scroll).
- Event ticker: "Since your last move" (or "Happening now" while opponents act) with the casts, resolutions, attacks, damage and deaths since your previous decision, expandable to the full list; changed permanents pulse briefly and life totals pop a +/- delta.
- Pacing setting (Menu > "Pause on opponent actions": off / 0.5 s / 1 s): client-side queue that spaces out views while opponents act. Views are never dropped; your decision, game over and reconnect flush the queue at once.
- Combat clarity: an arrow with a label ("Bot 1 -> Bot 2 (3)") for every seat-to-seat attack, opponent vs opponent included (dashed when blocked); defending seats show "Attacked by 3 (Bot 1, Bot 2)"; phone opponent chips show "atk by N".
- "You're out" banner after conceding or being eliminated: "Leave table / Keep watching". Leave frees the table, drops the "Return to game" pill and goes to the lobby.
- Rated / Casual badge in the table header. In rated games the disallowed table tools are disabled up front with the reason (only tap, attach, transform, turn face up, reveal and notes work, the rest while a manual effect resolves); context menus, +/- life and commander damage follow the same rule.
- Second tab: when the server reports the session was taken over (error code `replaced` or close code 4001 / 4409) the offline banner becomes "This game is open in another tab or window - Use here". No automatic reconnect war; the nav status reads "open in another tab".
- Table menu: card art toggle, pacing, Escape closes it. Token picker shows the token's rules text. X prompts start at the largest affordable X.
### Fixed (table UI, round 2)
- The header no longer shows a stale "priority: Bot N"; it says "waiting for Bot N" or a "your decision" badge.
- Clicking an unaffordable card (a commander without enough mana, with its tax) explains why in a toast; the command-zone chip says "Can't cast yet: {cost} (includes +N tax)".
- Stack text is no longer ellipsised (scrolls instead); long option / charm-mode buttons wrap instead of clipping.
- Target chips say whose permanent it is ("yours", "Bot 2"). Mulligan buttons: "Keep hand" / "Mulligan (free)" with an explanation tooltip; conceded players see "You conceded" on the game-over screen and "conceded" on their seat.
- Lobby / game chat inputs have an accessible label.
- A conceded or eliminated player no longer counts as having an active game in the nav pill and lobby banner.

## [0.2.0] — 2026-12-06 — improvement loop, round 1 (deck import & building, game-table UX)
Reviews: `docs/reviews/round-1-decks.md`, `docs/reviews/round-1-table.md`.
### Added (decks)
- Import review step for paste / file / link: matched, not-found (with "did you mean" fixes), ignored (sideboard, maybeboard, companion) and unreadable lines, commander picker (auto-detected from headers, `[Commander]` tags, `*CMDR*`, a bare first block, or an MTGO sideboard), editable deck name, count toast.
- "From link" import for Archidekt and Moxfield through a new server endpoint `GET /api/import` (host allow-list, timeout, size cap, per-IP rate limit, cache); file upload for `.txt`/`.dek`/`.csv`; Download `.txt` export; backup/restore of all decks as `.json`.
- Scryfall-style search syntax (`c:` `id:` `t:` `o:` `mv` `pow` `tou` `r:` `is:` `set:`, `or`, parentheses, negation, regex), unknown-filter hints and "did you mean" for misspelt names.
- Deck editor: ramp/draw/removal/wipe counts, average MV, colour pips vs mana sources, group by type / mana value / category, list / compact / grid views, collapsible validation summary grouped by kind with jump-to-card and Remove, "Needs attention" list for unknown cards with one-click fixes, partner slot that filters the search to legal pairings, commander replacement toast with Undo.
- Deck library: unique default names, duplicate-name checks, colour pips, N/100, validity dot and last-edited time per deck, filter, sort, folders.
- Mobile deck editor: Decks / Search / Deck / Stats tabs, a sticky summary bar, always-visible `+ -` controls, no hover-preview takeover.
### Fixed (decks)
- A category header after `Commander` no longer turns every following card into a commander; section headers of every common form (`// Commander`, `Ramp (3)`, `SIDEBOARD:`, `[Commander{top}]`) are understood; CSV and `.dek` no longer import header rows as cards; Æ and single-slash names resolve; imports store canonical card names; an empty import can no longer be created.

### Added (table UI)
- New table layout: the decision panel is docked in the right column (collapsible) with the stack, table tools and log, so your own battlefield is never squeezed out by a prompt; seats are sized by their content and only the seats area scrolls. Opponent seats show life big, zone counts, commander damage, clocks and attackers at a glance, and any opponent board can be opened full size.
- Compact battlefield: identical permanents stack into one tile with a count ("Mountain x5", "Goblin Token x7"), lands sit in a compact row, and in text mode permanents are one-line chips (name, P/T, counters, attack/block target) where tapped = dimmed + hatched + a glyph instead of sideways text.
- Phone layout (<= 760px wide or short landscape): You / Opponents / Stack+Log tabs (tap or swipe), one-tap opponent chips for defenders and targets, the decision panel as a bottom sheet above a horizontally scrolling hand, 40px touch targets, long-press menu with "Inspect card".
- Fewer clicks: clicking a hand card with a single affordable action plays or casts it at once; Space/Enter = primary action, Esc = cancel, A = attack all, F2 / F4 / F6 = pass until end of turn / stack resolves / my turn; "Attack all -> player" per defender, clicking an attacker again cycles its defender, per-attacker defender dropdown; a lone single-target choice auto-confirms (toggle in Menu); mana sources collapse into "Mountain x5" with +/- and "selected 2 of 3" copy.
- Lists are fully clickable: attacker / blocker chips select, duplicates are numbered ("Goblin Token #2") with P/T and tapped state, and hovering a row flashes the matching tile on the table.
- Big pickers: option lists over 12 entries get a search box (your creature types first); card windows (library search, graveyards) get filter, sort (name / type / mana value) and type grouping; choices among permanents or cards in hand are made directly on the table / hand bar instead of in a window.
- Return to game: a "Return to game" pill in the nav (with your remaining decision time) and a banner in the lobby while a game runs, no stale pre-game table, and a confirmation before leaving a live game's page.
- Log grouped by turn with sticky headers, All / Mine / Combat filter, damage / death / life lines colour-coded, engine jargon translated.
- One non-stacking offline / rate-limited banner with a retry countdown and "Retry now" (identical toasts no longer stack).
- Table menu: stop steps (also marked on the step bar), auto-confirm, keyboard cheat sheet, concede / leave.
### Added (engine & server)
- Smart auto-pass: priority with nothing to do but pass (mana abilities don't count) is skipped. Measured in a 40-game soak: decisions per player-turn 19.5 → 8.0; forced pass-only stops 10.3 → 0.8.
- Auto-pick of forced choices (exactly as many legal targets/cards/options as required; never for optional, cost or commander-zone choices); unambiguous mana payments pay themselves. New settings in `StopSettings`: `autoPassNoActions`, `autoPick`, `autoPay` (`always` / `whenUnambiguous` / `never`), with toggles in Settings and the table Menu.
- Log lines for combat damage (one per damage step, with life totals), lifelink, commander damage totals and token deaths.
- Rate-limit errors carry `retryAfterMs`; guest limit raised to 60 per IP per hour.
### Fixed (engine)
- A "Cast" click after a table-tool action could run a different (stale) action, e.g. tap a land with no spell cast.
- Unaffordable "you may pay" costs are declined automatically instead of prompting.
- Library-search lists are sorted by name, so they no longer reveal library order.
- A commander moved to graveyard/exile with table tools now gets the command-zone choice immediately.
- Two crash cases found by the new soak seeds (unsupported `Count$` in a layer, intervening-if re-check).

## [0.1.0] — 2026-12-04
### Added
- Card database built from Forge scripts: 34,482 cards (32,517 Commander-legal), legality, color identity, Game Changers, partners, 188 precons, 864 tokens, bracket data.
- Deck parsing/export/validation and bracket estimator shared by client and server.
- Rules engine (TypeScript, deterministic, seeded): priority/stack, mana auto-pay solver, combat, SBAs, layers, all Commander rules; Forge-script interpreter (70.4% of Commander-legal cards fully automated, 80.0% of precon slots); manual-resolution fallback with table tools; practice bot; coverage and soak tools.
- Server: lobby, tables, queue, challenges, spectating, reconnect, clocks, SQLite persistence, Elo ladder, meta/tiers, replays.
- Web client: lobby, deckbuilder (search, validation, curve, precon import, goldfish), game table for every decision kind, ladder, tiers, formats, cards, settings, replays.
- README, Dockerfile, GPL-3.0 license, Forge fetch script.
### Fixed
- Mana abilities produced no mana with real cards (re-asked for {T} cost); solver could tap one land for two abilities; restricted mana used for any spell.
- Hexproof/shroud wrongly applied to spells on the stack; "can't be countered" not honoured.
### Security
- Strict input shape validation (malformed input could abort rated games).
- Closed leaks: hand→library log names, copy-token of hidden cards, face-down manual moves, consent prompt names, face-down commander flag.
- Per-IP auth/guest limits, replay limits, TRUST_PROXY, explicit dev mode, consent-based rematch, generic abort messages.
- Rated games: resource-creating table tools only during manual resolution.
