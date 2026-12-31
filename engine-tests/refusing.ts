/** An answer in place of the server's, for `phone.network.between`. The engine reads the address off it, which one made by hand doesn't have. */
export const refusing = ({url}: Request, status: number, body: object): Response => Object.defineProperty(Response.json(body, {status}), 'url', {value: url})
