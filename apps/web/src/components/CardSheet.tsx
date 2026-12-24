// A readable card sheet for touch devices: tap a card row to read its text, with the actions next to it.
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import type { ReactNode } from 'react';
import type { ClientCard } from '@commandery/shared';
import { CardFrame, displayFromClient } from './CardFrame';
import { Modal } from './Modal';

interface Sheet {
  card: ClientCard;
  actions?: ReactNode;
}
export const useCardSheet = create<{ sheet: Sheet | null; open(s: Sheet): void; close(): void }>((set) => ({
  sheet: null,
  open: (sheet) => set({ sheet }),
  close: () => set({ sheet: null }),
}));

export const isTouchLike = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;

export function CardSheetHost() {
  const { sheet, close } = useCardSheet();
  if (!sheet) return null;
  const c = sheet.card;
  const text = c.faces.map((f) => `${f.name}${f.manaCost ? ' ' + f.manaCost : ''}\n${f.typeLine}\n${f.oracle}${f.power ? `\n${f.power}/${f.toughness}` : ''}`).join('\n\n');
  // at the end of the page, so it also covers a window that opened it
  return createPortal(
    <Modal title={c.name} onClose={close}>
      <div className="card-sheet">
        <div className="card-sheet-art">
          <CardFrame d={displayFromClient(c)} size="lg" />
        </div>
        <pre className="card-sheet-text">{text}</pre>
        <div className="row gap wrap card-sheet-actions" onClick={close}>
          {sheet.actions}
          <button className="btn grow" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
