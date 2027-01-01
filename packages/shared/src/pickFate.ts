// What happens to a pick, in words
const ZONE = /\b(hand|battlefield|graveyard|top|bottom|library)s?\b/;
const ZONE_IN = /\b(?:into|onto|to|on|in)\b(?: \w+(?:'s)?){0,5}? (hand|battlefield|graveyard|top|bottom|library)s?\b/gi;
const JOINS = /\b(choose|select|pick|target)\b/i;
const DANGLING = / (on|to|of|with|for|from)$/;

const has = (text: string, word: string): boolean => new RegExp(`\\b${word}(s|es)?\\b`, 'i').test(text);

/** True when the prompt already tells what happens */
export function tellsFate(prompt: string, does: string): boolean {
  const verb = does.split(' ')[0]!;
  const zone = ZONE.exec(does)?.[1];
  if (zone) {
    // "a card in your graveyard" is where it is, not where it goes
    const at = prompt.search(/\b(return|put|shuffle)/i);
    return at >= 0 && [...prompt.slice(at).matchAll(ZONE_IN)].some((m) => m[1]!.toLowerCase() === zone);
  }
  if (/^put .*counters? on$/.test(does)) return /\bcounters? on\b|\b(put|for) .*counter/i.test(prompt);
  if (verb === 'give') return /\b(give|gets?|gains?)\b/i.test(prompt);
  if (verb === 'divide') return /\b(divid|distribut)/i.test(prompt);
  if (verb === 'stop') return /can't|stop/i.test(prompt);
  if (verb === 'force') return /\b(must|force)/i.test(prompt);
  return has(prompt, does.startsWith('gain control') ? 'control of' : verb);
}

export function fateTitle(prompt: string, does?: string): string {
  if (!does || tellsFate(prompt, does)) return prompt;
  const m = /^(.*?)[.:]?( \([^()]*(?: of |none)[^()]*\)| — .*)?$/s.exec(prompt)!;
  const whole = / — /.test(m[2] ?? '') && !JOINS.test(m[1]!);
  const [head, tail] = whole ? [prompt.replace(/[.:]$/, ''), ''] : [m[1]!, m[2] ?? ''];
  const joins = JOINS.test(head) && !/\?$/.test(head);
  return joins ? `${head} to ${does}${tail}` : `${prompt.replace(/[.:]$/, '')}: ${does}`;
}

/** Words for the button */
export function fateButton(prompt: string, does?: string, n = 1): string | null {
  const said = does ?? / to ((?:sacrifice|exile|discard|tap|untap|reveal|copy|keep|manifest|cloak|phase out|return|gain control of|take control of|remove counters from|put (?:on|onto|into) [^(:,?]+))\b[^(:,?]*$/i.exec(prompt.replace(/ \([^()]*\)/g, ''))?.[1] ?? /(?:^|: )(sacrifice|discard|exile|tap) /i.exec(prompt)?.[1];
  if (!said) return null;
  const short = said.replace(/,? (until|unless|under)\b.*$/, '').trim();
  const whole = DANGLING.test(short) ? `${short} ${n > 1 ? 'them' : 'it'}` : short;
  return whole.length > 42 ? null : whole[0]!.toUpperCase() + whole.slice(1);
}
