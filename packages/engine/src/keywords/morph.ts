// Morph / Megamorph / Disguise
import { registerKeyword } from '../registry.js';

for (const k of ['Morph', 'Megamorph', 'Disguise']) registerKeyword(k, { passive: true });

registerKeyword('You may choose not to untap CARDNAME during your untap step.', { passive: true });
