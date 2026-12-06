// Morph / Megamorph / Disguise: the face-down casting option (castOptionsFor), the "turn face up" special action (legalActions /
// performSpecial in cast.ts) and the face-down 2/2 characteristics (baseChars) are implemented in the core. Registered here so
// cardSupport knows they are handled; Disguise's face-down ward comes from baseChars.
import { registerKeyword } from '../registry.js';

for (const k of ['Morph', 'Megamorph', 'Disguise']) registerKeyword(k, { passive: true });

// "You may choose not to untap CARDNAME during your untap step." is asked in turn.ts untapStep.
registerKeyword('You may choose not to untap CARDNAME during your untap step.', { passive: true });
