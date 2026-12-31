/** How many bytes are sent for something that the engine encrypts with the recovery key's secret (`setSealedData`): it's written in base64, with the
 *  key's name, a nonce and a check beside it. engine-tests/reminderSize.test.ts compares it with what's really sent. */
export const sentSize = (content: unknown): number => Math.ceil(new TextEncoder().encode(JSON.stringify(content)).length / 3) * 4 + 200
