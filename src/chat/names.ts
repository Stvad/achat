/** Anyone can take any name, so where two people could be mixed up, the id tells them apart. */
export const nameOf = (id: string, name: string | null, ambiguous: boolean) => (!name ? id : ambiguous ? `${name} (${id})` : name)
