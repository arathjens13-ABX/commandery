import { Fragment } from 'react';
import { parseManaCost, splitSymbols, type ParsedSymbol } from '../lib/mana';

const COLOR_CLASS: Record<string, string> = { W: 'w', U: 'u', B: 'b', R: 'r', G: 'g' };

export function ManaSymbol({ sym, size = 'md' }: { sym: ParsedSymbol; size?: 'sm' | 'md' | 'lg' }) {
  let cls = 'pip';
  let label = sym.inner;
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
      cls += ' pip-phy pip-' + (COLOR_CLASS[sym.colors[0] ?? ''] ?? 'n');
      label = 'Φ';
      break;
    default:
      cls += ' pip-n';
  }
  return (
    <span className={`${cls} pip-${size}`} style={style} title={sym.raw} aria-label={sym.raw}>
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

/** Text with embedded {symbols} rendered as pips. */
export function RichText({ text, size = 'sm' }: { text: string; size?: 'sm' | 'md' }) {
  return (
    <>
      {text.split('\n').map((line, li) => (
        <Fragment key={li}>
          {li > 0 && <br />}
          {splitSymbols(line).map((seg, i) => ('text' in seg ? <Fragment key={i}>{seg.text}</Fragment> : <ManaSymbol key={i} sym={seg.sym} size={size} />))}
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
