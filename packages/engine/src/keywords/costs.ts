import { registerKeyword } from '../registry.js';

for (const k of ['Affinity', 'Convoke', 'Delve', 'Improvise']) registerKeyword(k, { passive: true });
registerKeyword('AlternateAdditionalCost', { passive: true });
