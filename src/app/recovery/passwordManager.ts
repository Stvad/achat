/** Chrome and its relatives can hand something to the phone's password manager. Safari can't. */
interface PasswordCredentialConstructor {
  new (data: {id: string; name?: string; password: string}): Credential
}
const constructor = () => (globalThis as {PasswordCredential?: PasswordCredentialConstructor}).PasswordCredential

export const hasPasswordManager = (): boolean => typeof constructor() === 'function'

/** The browser asks the person. It doesn't say what they answered. */
export const offerToPasswordManager = async (userId: string, key: string): Promise<void> => {
  const PasswordCredential = constructor()
  // Not under the user id alone, or it would take the place of the account's password.
  if (PasswordCredential) await navigator.credentials.store(new PasswordCredential({id: `Recovery key for ${userId}`, password: key}))
}
