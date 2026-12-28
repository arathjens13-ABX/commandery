import { useState, type ReactNode } from 'react';
import type { FormatId } from '@commandery/shared';
import { displayFromClient } from '../components/CardFrame';
import { deckHover } from '../components/Preview';
import { RichText } from '../components/ManaCost';
import type { HandPlayed } from './byHand';
import { leaderRole, roleName } from './leaders';

const OPEN_UP_TO = 3;

export function Fold({ summary, start = false, className, children }: { summary: ReactNode; start?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <details className={className} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}

export function HandPlayedCards({ cards, format }: { cards: HandPlayed[]; format: FormatId }) {
  return (
    <>
      <p className="muted small">
        Everything else in this deck is automatic. The game may skip the parts below or do only some of them. When one comes up, check what happened and do the rest yourself: right-click a card or player, or press and hold on a phone. Rated games allow fewer of these tools.
      </p>
      <ul className="plain-list by-hand">
        {cards.map(({ card, role, parts }) => (
          <li key={card.id}>
            <Fold
              start={cards.length <= OPEN_UP_TO}
              summary={
                <summary {...deckHover(displayFromClient(card))}>
                  <strong>{card.name}</strong>
                  {role && <span className="badge by-hand-role">{role === 'companion' ? 'Companion' : roleName(leaderRole(card, format) ?? 'leader', format)}</span>}
                </summary>
              }
            >
              {parts.length ? parts.map((t) => <p key={t}><RichText text={t} size="in" /></p>) : <p>Part of this card. Read its text when you play it.</p>}
            </Fold>
          </li>
        ))}
      </ul>
    </>
  );
}
