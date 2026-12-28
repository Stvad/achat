/** The servers people can sign in to. The page may connect to no others: `connect-src` in public/_headers has to
 *  name the same ones, or signing in fails there (servers.test.ts). */
export const SERVERS: readonly string[] = ['matrix.org']

/** Null where any server can be typed, which is for tests: on this computer the build is served with a rule of its own. */
export const serversAt = (hostname: string): readonly string[] | null => (hostname === 'localhost' ? null : SERVERS)
