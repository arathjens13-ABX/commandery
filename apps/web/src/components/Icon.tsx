import type { SVGProps } from 'react';

/** Starfall icon set: 24px grid, 1.5px round strokes in currentColor. Decorative unless a label is given. */
const PATHS = {
  sigil: (
    <>
      <path d="M12 2.5 14 9.5 21 12 14 14.5 12 21.5 10 14.5 3 12 10 9.5Z" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  attack: (
    <>
      <path d="M19 3h2v2L9.5 16.5l-2-2Z" />
      <path d="M6 13l5 5M4 20l3.5-3.5" />
    </>
  ),
  block: (
    <>
      <path d="M12 3 4 6v6c0 4.5 3.4 7.7 8 9 4.6-1.3 8-4.5 8-9V6Z" />
      <path d="M12 7v10" />
    </>
  ),
  library: (
    <>
      <rect x="7" y="3" width="12" height="16" rx="1.5" />
      <path d="M4 6v13a2 2 0 0 0 2 2h10" />
    </>
  ),
  graveyard: <path d="M6 21V10a6 6 0 0 1 12 0v11ZM4 21h16M12 9v6M9.5 11.5h5" />,
  mana: <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-6 1.5 1 2 2.5 2 4 1-1.5 1.5-4 1-8Z" />,
  settings: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, label, ...rest }: { name: IconName; size?: number; label?: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
