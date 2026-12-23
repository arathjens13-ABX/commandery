import { Fragment } from 'react';
import { parseManaCost, splitSymbols, symbolName, type ParsedSymbol } from '../lib/mana';

const COLOR_CLASS: Record<string, string> = { W: 'w', U: 'u', B: 'b', R: 'r', G: 'g' };

/** Symbols that are pictures on a real card, not letters. Drawn here so they never depend on a font or a download. */
const GLYPH: Record<string, React.ReactNode> = {
  T: <path d="M4.6 12.4A4.6 4.6 0 1 1 12 7.2M12.9 3.6 12.2 8 8 6.7" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
  Q: <path d="M11.4 12.4A4.6 4.6 0 1 0 4 7.2M3.1 3.6 3.8 8 8 6.7" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
  E: <path d="M9.6 1.8 3.8 9h3.4L6.2 14.2 12.2 6.8H8.6z" fill="currentColor" />,
};

/** `in` sizes the symbol to the text around it. */
export function ManaSymbol({ sym, size = 'md', decorative }: { sym: ParsedSymbol; size?: 'in' | 'sm' | 'md' | 'lg'; /** inside a control that already names the mana */ decorative?: boolean }) {
  let cls = 'pip';
  let label: React.ReactNode = sym.inner;
  let style: React.CSSProperties | undefined;
  switch (sym.kind) {
    case 'color':
      cls += ' pip-' + COLOR_CLASS[sym.inner];
      break;
    case 'colorless':
      cls += ' pip-c';
      label = '◇';
      break;
    case 'snow':
      cls += ' pip-snow';
      label = '❄';
      break;
    case 'generic':
    case 'x':
      cls += ' pip-n';
      break;
    case 'hybrid': {
      const [a, b] = sym.colors;
      cls += ' pip-hybrid';
      style = { ['--pa' as string]: `var(--mana-${COLOR_CLASS[a ?? 'W']})`, ['--pb' as string]: `var(--mana-${COLOR_CLASS[b ?? a ?? 'W']})` };
      label = '';
      break;
    }
    case 'twobrid': {
      cls += ' pip-hybrid';
      style = { ['--pa' as string]: 'var(--mana-n)', ['--pb' as string]: `var(--mana-${COLOR_CLASS[sym.colors[0] ?? 'W']})` };
      label = '2';
      break;
    }
    case 'phyrexian':
      cls += ' pip-phy';
      if (sym.colors.length > 1) {
        cls += ' pip-hybrid';
        style = { ['--pa' as string]: `var(--mana-${COLOR_CLASS[sym.colors[0]!]})`, ['--pb' as string]: `var(--mana-${COLOR_CLASS[sym.colors[1]!]})` };
      } else cls += ' pip-' + (COLOR_CLASS[sym.colors[0] ?? ''] ?? 'n');
      label = 'Φ';
      break;
    default:
      cls += sym.inner.length > 2 ? ' pip-n pip-word' : ' pip-n';
      if (GLYPH[sym.inner]) label = <svg viewBox="0 0 16 16" aria-hidden>{GLYPH[sym.inner]}</svg>;
  }
  const name = symbolName(sym);
  return (
    <span className={`${cls} pip-${size}`} style={style} {...(decorative ? { 'aria-hidden': true } : { role: 'img', title: name, 'aria-label': name })}>
      {label}
    </span>
  );
}

export function ManaCost({ cost, size = 'md' }: { cost: string | null | undefined; size?: 'sm' | 'md' | 'lg' }) {
  const syms = parseManaCost(cost);
  if (!syms.length) return null;
  return (
    <span className="mana-cost">
      {syms.map((s, i) => (
        <ManaSymbol key={i} sym={s} size={size} />
      ))}
    </span>
  );
}

/** One line of game text (a log line, a prompt, a button) with its {symbols} drawn, sized to the words around them. */
export function GameText({ text, size = 'in' }: { text: string; size?: 'in' | 'sm' | 'md' }) {
  return <>{splitSymbols(text).map((seg, i) => ('text' in seg ? <Fragment key={i}>{seg.text}</Fragment> : <ManaSymbol key={i} sym={seg.sym} size={size} />))}</>;
}

/** Rules text: like GameText, and keeps its line breaks. */
export function RichText({ text, size = 'sm' }: { text: string; size?: 'in' | 'sm' | 'md' }) {
  return (
    <>
      {text.split('\n').map((line, li) => (
        <Fragment key={li}>
          {li > 0 && <br />}
          <GameText text={line} size={size} />
        </Fragment>
      ))}
    </>
  );
}

export function ColorPips({ colors, size = 'md' }: { colors: readonly string[]; size?: 'sm' | 'md' | 'lg' }) {
  if (!colors.length) return <ManaSymbol sym={{ raw: '{C}', inner: 'C', kind: 'colorless', colors: [] }} size={size} />;
  const order = ['W', 'U', 'B', 'R', 'G'];
  return (
    <span className="mana-cost">
      {order
        .filter((c) => colors.includes(c))
        .map((c) => (
          <ManaSymbol key={c} sym={{ raw: `{${c}}`, inner: c, kind: 'color', colors: [c] }} size={size} />
        ))}
    </span>
  );
}
