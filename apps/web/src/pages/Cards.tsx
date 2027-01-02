import { useEffect, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { bannedAsCommander, legalityIn, type ClientCard } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { CardFrame, displayFromClient } from '../components/CardFrame';
import { useArtPicker } from '../components/ArtPicker';
import { CardSearch } from '../components/CardSearch';
import { ColorPips, ManaCost, RichText } from '../components/ManaCost';
import { PLAYABLE_FORMATS } from '../components/FormatPicker';
import { leaderRole, roleName } from '../decks/leaders';
import { SupportBadge } from '../components/SupportBadge';

export function CardsPage() {
  const nav = useNavigate();
  return (
    <div className="page page-wide">
      <h1>Cards</h1>
      <CardSearch storageKey="commandery.search.cards" gridDefault onPick={(c: ClientCard) => nav(`/cards/${c.id}`)} defaultQuery={{ legalOnly: false }} />
    </div>
  );
}

const LEGAL_TEXT: Record<string, string> = { legal: 'Legal', banned: 'Banned', not_legal: 'Not legal' };

export function CardDetailPage() {
  const { id = '' } = useParams();
  const ensureIds = useCardCache((s) => s.ensureIds);
  const card = useCardCache((s) => s.byId[id]);
  const missing = useCardCache((s) => s.rev);
  useEffect(() => {
    void ensureIds([id]);
  }, [id, ensureIds]);
  const faces = useMemo(() => (card ? card.faces.map((_, i) => displayFromClient(card, i)) : []), [card]);
  if (!card) return <div className="page">{missing >= 0 ? <p className="muted">Loading card... <Link to="/cards">Back to search</Link></p> : null}</div>;
  return (
    <div className="page">
      <p>
        <Link to="/cards">&larr; All cards</Link>
      </p>
      <h1>{card.name}</h1>
      <div className="card-detail">
        <div className="detail-faces">
          {faces.map((d, i) => (
            <CardFrame key={i} d={d} size="lg" />
          ))}
          <button className="btn" onClick={() => useArtPicker.getState().open({ cardId: card.id, name: card.name })}>
            Choose art
          </button>
        </div>
        <div className="detail-info">
          {card.faces.map((f, i) => (
            <div key={i} className="panel">
              <h3>
                {f.name} <ManaCost cost={f.manaCost} />
              </h3>
              <div className="muted">{f.typeLine}</div>
              <div className="oracle">
                <RichText text={f.oracle} />
              </div>
              {f.power != null && (
                <div>
                  <strong>
                    {f.power}/{f.toughness}
                  </strong>
                </div>
              )}
              {f.loyalty != null && <div>Loyalty {f.loyalty}</div>}
              {f.defense != null && <div>Defense {f.defense}</div>}
            </div>
          ))}
          <table className="tbl">
            <tbody>
              <tr>
                <th>Color identity</th>
                <td>
                  <ColorPips colors={card.colorIdentity} />
                </td>
              </tr>
              <tr>
                <th>Mana value</th>
                <td>{card.cmc}</td>
              </tr>
              {PLAYABLE_FORMATS.map((f) => {
                const legal = legalityIn(card, f.id);
                const role = leaderRole(card, f.id);
                return (
                  <tr key={f.id}>
                    <th>{f.name}</th>
                    <td>
                      <span className={`badge legal-${legal}`}>{LEGAL_TEXT[legal]}</span>{' '}
                      {role && (legal === 'legal' || f.id === 'commander') && <span className="badge badge-good">can be your {roleName(role, f.id)}</span>}
                      {legal === 'legal' && bannedAsCommander(card, f.id) && <span className="badge badge-bad">banned as a commander</span>}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <th>Game Changer</th>
                <td>{card.gameChanger ? <span className="badge badge-gold">Yes</span> : 'No'}</td>
              </tr>
              {(card.bracketFlags.massLandDenial || card.bracketFlags.extraTurn || card.bracketFlags.chainedExtraTurn) && (
                <tr>
                  <th>Bracket flags</th>
                  <td>{[card.bracketFlags.massLandDenial && 'mass land denial', card.bracketFlags.extraTurn && 'extra turn', card.bracketFlags.chainedExtraTurn && 'chains extra turns'].filter(Boolean).join(', ')}</td>
                </tr>
              )}
              <tr>
                <th>Rules automation</th>
                <td>{card.support ? <SupportBadge level={card.support} /> : <span className="muted">unknown</span>}</td>
              </tr>
              {card.partner && (
                <tr>
                  <th>Partner</th>
                  <td>{card.partner.kind === 'partnerWith' ? `Partner with ${card.partner.name}` : card.partner.kind === 'other' ? card.partner.text : card.partner.kind}</td>
                </tr>
              )}
              <tr>
                <th>Max copies</th>
                <td>{card.maxCopies >= 999 ? 'any number' : card.maxCopies}</td>
              </tr>
              {card.rarity && (
                <tr>
                  <th>Rarity</th>
                  <td>{card.rarity}</td>
                </tr>
              )}
              {card.releaseDate && (
                <tr>
                  <th>Latest printing</th>
                  <td>{card.releaseDate}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
