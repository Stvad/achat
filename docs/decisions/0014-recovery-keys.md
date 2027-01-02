# 14. Making recovery keys

> **Status:** decided 2026-12-26, built, not yet tried on matrix.org or real phones.

A friend who only uses achat needs a verified device, a key backup and a recovery key. Losing or replacing the keys of an account that has some is the worst thing achat could do.

## Only when asked, and only into an empty account

- Nothing is made until someone taps "Make my recovery key". A banner above the room list offers it, and "Later" hides it for a week.
- Right before that, achat asks the server for the identity, the backup and the recovery key. All three must be missing. An error, no answer, or one that doesn't mention this device counts as "there may be some".
- It asks for the identity itself (`/keys/query`), because the engine answers from what it last heard. A device that missed a change could otherwise replace a good recovery key with one that opens nothing.
- Then it calls the engine's `resetIdentity`, the only call that makes an identity. If the server wants a password or an approval, an identity exists by now, and achat calls it off.
- A new recovery key for existing keys is made only on a device that holds all of them, as the server has them now.
- `replace_backup` is never used.

The server alone isn't enough of a guard. Measured with Synapse 1.167:

| What happens | Result |
|---|---|
| Two devices ask 60 ms apart | The second is refused |
| Two devices ask at the same moment | Both can be told that it worked. At most one key opens anything, and sometimes neither does |
| Someone approved a reset in the last 10 minutes (read in Synapse, not measured) | A replacement needs no approval |
| The upload arrives and every answer is lost | The account has an identity that nobody holds. Only starting over helps |
| It stops while making the backup or the recovery key | This device can finish, with the same identity |
| It stops between the identity and its signature on this device | Starting over, although the keys are here |
| Another app deletes or replaces the backup | The SDK notices when it next uploads a key. Ours also looks at its start, and before a new recovery key is made. It keeps the old backup's key |

## Entering the key never touches the backup

The SDK's call for this (`recover_and_fix_backup`) deletes all of the account's backups on the server if the stored key doesn't open the current one, and makes an empty one. Measured with Synapse: one failed request while it fetches that key was enough to delete a good backup. The old one may hold the only copy of some keys, or another device may still read it.

So our engine only opens the backup (`engine/patches/0004`). A request that fails is an error like any other. If the key really doesn't open the backup, achat says so, and leaves the choice to the person:

- **Go on at a device that still shows the old messages.** If it has the backup's key, it can make a new recovery key that opens the backup. If not, its new backup gets the keys to those messages.
- **Make a new backup here.** The old one isn't deleted. Matrix keeps it next to the new one, though apps only use the newest.
- **Not now.** Nothing changes. Sending and reading new messages works.

Two devices can do that at the same moment. Then the recovery key may end up opening the backup that was just replaced, although each device can read its own. So a device looks a second time before it says that the backup is on. The one that lost waits 4 to 16 seconds and tries again: it makes another only if the recovery key doesn't open the one there is by then.

The recovery key may still open an older backup, and a device may hold the key to one. Before another key takes its place, it's put into the account's secret storage as `dev.achat.old_backup.<public key>`. Nothing reads that yet, but the recovery key of that time still opens it.

If another app turned the backup off for the whole account, achat asks whether to turn it on again.

Only starting over still deletes backups.

## Showing that it's saved

The key can't be shown again, so achat asks for its last four characters from the saved copy. Then it checks that this key fits what the account keeps about its current one (`recoveryKey.ts`), so a key that another device has replaced since is never called saved. Asking for all of it would prove more, but it is a lot to type from paper. Until it's done, the app says that the key isn't saved, and offers a new one.

From others: Element X's banner and wording, and a separate step to check. WhatsApp and Signal also offer a key that nobody but its owner can bring back, and Signal lets you make a new one at any time from a device that works.

## Starting over

Where this device still holds everything, it only makes a new recovery key. Otherwise it replaces the identity and deletes the backup, so it sits behind a warning and needs the password or the server's approval. Without it, an account whose set-up lost its answers would be stuck. It is also the only way on for someone who has lost everything.

## Reminders

They are encrypted with a key of the engine's own, which the recovery key opens. A new recovery key opens the same one, and counts as saved only if it does. The engine makes another only if neither the new recovery key nor the device has one. If it can’t read the one on the device just then, it makes none, and that recovery key doesn’t count as saved: achat asks for one more, and the reminders stay. Entering a recovery key that doesn’t open the one there is, as after a reset in another app, makes none either. That device then gets it from another one, or from a recovery key made there. After starting over on a device that couldn't read them, nobody can. Then achat gives up the old list, or it would ask for a recovery key for ever.

## Not done

- The key isn't tied to a passkey, as WhatsApp offers. The engine has no way to.
- Someone whose backup was paused by another app is asked for their recovery key, although this device has everything. "I can't get my keys back" should turn the backup on again without deleting anything (not tried).
- If the connection drops between uploading a new identity and signing this device with it, only starting over helps, although the keys are here. That takes an account a few seconds old, so there's nothing to lose yet.
- An older backup's keys aren't moved into the new one, although the recovery key may open it.
- `userSecurity` for oneself still answers from what the engine last heard ([67](https://github.com/Stvad/achat/issues/67)). achat asks the server itself.
- What to try on matrix.org and on phones is in [68](https://github.com/Stvad/achat/issues/68).
