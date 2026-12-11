// Cost-reducing keywords whose rules live in cast.ts (totalCastSlots / payWithResources): Affinity, Convoke, Delve, Improvise.
import { registerKeyword } from '../registry.js';

for (const k of ['Affinity', 'Convoke', 'Delve', 'Improvise']) registerKeyword(k, { passive: true });
registerKeyword('AlternateAdditionalCost', { passive: true });
