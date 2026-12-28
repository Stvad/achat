/** In a reaction: whose message it's for. Homeservers can't look that up for a push rule, so whoever reacts says it (decision 24).
 *  `worker/matrixPush.ts` and `public/sw.js` have their own copy. */
export const REACTS_TO = 'dev.achat.reacts_to'
