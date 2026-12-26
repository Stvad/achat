# 13. Making recovery keys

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
| It stops between the identity and its signature on this device | Starting over, although the keys are here. Too rare to handle |
| Another app deletes the backup | The engine doesn't notice, also not after a restart. achat marks the backup as off, which the engine heeds when it starts, and asks to be reopened |

## Showing that it's saved

The key can't be shown again, so achat asks for its last four characters from the saved copy. Then it checks that this key fits what the account keeps about its current one (`recoveryKey.ts`), so a key that another device has replaced since is never called saved. Asking for all of it would prove more, but it is a lot to type from paper. Until it's done, the app says that the key isn't saved, and offers a new one.

From others: Element X's banner and wording, and a separate step to check. WhatsApp and Signal also offer a key that nobody but its owner can bring back, and Signal lets you make a new one at any time from a device that works.

## Starting over

Where this device still holds everything, it only makes a new recovery key. Otherwise it replaces the identity and deletes the backup, so it sits behind a warning and needs the password or the server's approval. Without it, an account whose set-up lost its answers would be stuck. It is also the only way on for someone who has lost everything.

## Reminders

They are encrypted with a key of the engine's own, which the recovery key opens. A new recovery key opens the same one, and counts as saved only if it does. After starting over on a device that couldn't read them, nobody can. Then achat gives up the old list, or it would ask for a recovery key for ever.

## Not done

- The key isn't tied to a passkey, as WhatsApp offers. The engine has no way to.
- Someone whose backup was paused by another app is asked for their recovery key, although this device has everything. "I can't get my keys back" should turn the backup on again without deleting anything (not tried).
- Unlocking can make the engine replace a backup whose key isn't the one in the account's secret storage (`recover_and_fix_backup`). That was so before, and changing it needs an engine build ([66](https://github.com/Stvad/achat/issues/66)). What else should change there is in [67](https://github.com/Stvad/achat/issues/67), and what to try on matrix.org and on phones in [68](https://github.com/Stvad/achat/issues/68).
