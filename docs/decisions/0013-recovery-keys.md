# 13. Making recovery keys

> **Status:** decided 2026-12-26, built, not yet tried on matrix.org or real phones.

A friend who only uses achat needs a verified device, a key backup and a recovery key. Losing or replacing the keys of an account that has some is the worst thing achat could do.

## Only when asked, and only into an empty account

- Nothing is made until someone taps "Make my recovery key". A banner above the room list offers it, and "Later" hides it for a week.
- Right before that, achat asks the server for the identity, the backup and the recovery key. All three must be missing. An error or no answer counts as "there may be some".
- Then it calls the engine's `resetIdentity`, the only call that makes an identity. If the server wants a password or an approval, an identity exists by now, and achat calls it off.
- Afterwards it checks that the account's keys are this device's, and again when the person says that the key is saved.
- `replace_backup` is never used.

The server alone isn't enough of a guard. Measured with Synapse 1.167:

| What happens | Result |
|---|---|
| Two devices ask 60 ms apart | The second is refused |
| Two devices ask at the same moment | Both can be told that it worked, and at most one key opens anything |
| Someone approved a reset in the last 10 minutes (read in Synapse, not measured) | A replacement needs no approval |
| The upload arrives and every answer is lost | The account has an identity that nobody holds. Only starting over helps |
| It stops after the identity | This device can finish, with the same identity |

## Showing that it's saved

The key can't be shown again, so achat asks for its last four characters from the saved copy. Asking for all of it would prove more, but it is a lot to type from paper. Until it's done, the app says that the key isn't saved, and offers a new one.

From others: Element X's banner and wording, and a separate step to check. WhatsApp and Signal also offer a key that nobody but its owner can bring back, and Signal lets you make a new one at any time from a device that works.

## Starting over

It replaces the identity and deletes the backup, so it sits behind a warning and needs the password or the server's approval. Without it, an account whose set-up lost its answers would be stuck. It is also the only way on for someone who has lost everything.

## Not done

- The key isn't tied to a passkey, as WhatsApp offers. The engine has no way to.
- Unlocking can make the engine replace a backup whose key isn't the one in the account's secret storage (`recover_and_fix_backup`). That was so before, and changing it needs an engine build.
