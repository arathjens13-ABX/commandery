// What a keyword's trigger does, in words, for the stack and the log: "Persist" alone doesn't say why the card came back.
const SAYS: Record<string, string> = {
  Annihilator: 'when it attacks, defending player sacrifices permanents',
  'Battle cry': 'when it attacks, each other attacking creature gets +1/+0 until end of turn',
  Bushido: 'when it blocks or becomes blocked, it gets a bonus until end of turn',
  Cascade: 'when you cast it, exile cards from the top of your library until you exile a cheaper nonland card, which you may cast for free',
  Champion: 'when it enters, exile another permanent you control or sacrifice it',
  'Cumulative upkeep': 'at the beginning of your upkeep, put an age counter on it, then pay its upkeep cost for each one or sacrifice it',
  Dethrone: 'when it attacks the player with the most life, put a +1/+1 counter on it',
  Echo: 'at the beginning of your upkeep, pay its echo cost or sacrifice it',
  Evoke: 'when it enters, sacrifice it because it was cast for its evoke cost',
  Evolve: 'when a bigger creature you control enters, put a +1/+1 counter on it',
  Exalted: 'when a creature you control attacks alone, that creature gets +1/+1 until end of turn',
  Flanking: 'when a creature without flanking blocks it, the blocker gets -1/-1 until end of turn',
  Gravestorm: 'when you cast it, copy it for each permanent put into a graveyard this turn',
  Increment: 'when you spend more mana on a spell than its power or toughness, put a +1/+1 counter on it',
  Ingest: 'when it deals combat damage to a player, that player exiles the top card of their library',
  Melee: 'when it attacks, it gets +1/+1 until end of turn for each opponent you attacked this combat',
  Mentor: 'when it attacks, put a +1/+1 counter on target attacking creature with less power',
  Myriad: 'when it attacks, create a tapped and attacking copy for each other opponent',
  Persist: 'when it dies with no -1/-1 counters on it, return it to the battlefield with a -1/-1 counter',
  Prowess: 'when you cast a noncreature spell, it gets +1/+1 until end of turn',
  Recover: 'when a creature is put into your graveyard, pay its recover cost to return it to your hand, or exile it',
  Ripple: 'when you cast it, reveal cards from the top of your library and cast any with the same name for free',
  Storm: 'when you cast it, copy it for each spell cast before it this turn',
  Training: 'when it attacks alongside a creature with greater power, put a +1/+1 counter on it',
  Undying: 'when it dies with no +1/+1 counters on it, return it to the battlefield with a +1/+1 counter',
  Ward: 'when an opponent targets it, counter that spell or ability unless they pay its ward cost',
};

/** "Persist" -> "Persist: when it dies with no -1/-1 counters on it, ...". Any other text is returned as it is. */
export function keywordTriggerText(text: string): string {
  const says = SAYS[text.trim()];
  return says ? `${text.trim()}: ${says}.` : text;
}
