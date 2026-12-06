import type { SupportLevel } from '@commandery/shared';

const TITLES: Record<SupportLevel, string> = {
  full: 'Fully automated by the rules engine',
  partial: 'Partially automated: some abilities need manual resolution',
  manual: 'Not automated: resolve with table tools',
};

export function SupportBadge({ level, compact }: { level?: SupportLevel | string; compact?: boolean }) {
  if (!level) return null;
  const lv = level as SupportLevel;
  return (
    <span className={`badge support support-${lv}`} title={TITLES[lv] ?? String(level)}>
      {compact ? lv[0]!.toUpperCase() : lv[0]!.toUpperCase() + lv.slice(1)}
    </span>
  );
}
