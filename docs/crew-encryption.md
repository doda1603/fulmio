# Encrypted direct messages in Crew

For everybody who wants to check them. This page says what is protected, how it works down to the bytes, and where it ends. It describes version 10.43.0 (December 30, 2026). If the code does something else, the code is wrong or this page is, and both are worth a report.

**State:** still being built and switched off by default. It has been reviewed once, by Claude, the AI the code is written with. Nobody from outside has checked it yet. That is what this page is for.

**Found something?** Please do not open an issue. [SECURITY.md](../SECURITY.md) says where to write.

## In short

- Two people in a direct message each have a pair of keys (ECDH on P-256). Both devices calculate the same key from them, so the key of a conversation is never sent.
- Every message is encrypted with AES-GCM 256 and bound to its channel, its author and an id of its own. Every attachment has a random key of its own, which stands inside the message.
- The private key lies encrypted on the server. A recovery code opens it, or a short-lived code from a device that already has it.
- As soon as both people have keys, the conversation changes over by itself, and never back.
- Only WebCrypto, no crypto library.
- There is **no forward secrecy**: whoever gets hold of a private key can read earlier messages too. That is a choice: a new device gets the history back, as far as it was written with the newest keys.

Channels, groups and calls are not part of this.

## What it protects against

| Who | What they must not be able to do |
|---|---|
| The operator, or somebody with a copy of the database, the file storage or the logs | Read texts, reactions, file names or files. They are not told what kind of file something is either, but may guess it from its size |
| Somebody who has **taken over the server** and answers every request as they like | The same. And, once a device has seen the keys of the other person: make it send something readable, slip in a key of their own, forge a message, or move one into another conversation or to another author, without the app refusing it or showing a warning. This holds where the program does not come from that server, so in the apps, but not in a browser. More exceptions stand under [Known limits](#known-limits) |
| The other person, with a program of their own | Run something on your device, or send something that is shown but cannot be reported |
| Somebody with a stolen session, but without the password | Set up or replace keys, or open the existing ones |

What it does not protect against: a device somebody else controls, a script that runs in the page, and in a browser whoever delivers the page itself. In the apps for iOS and Android the program is part of the package. A conversation is only as safe as the weaker of its two sides.

### What the server still sees

Who writes to whom and when, who is typing and what has been read. Which message answers which, that there is a reaction and when it goes away again, when something was edited. How long everything inside a message is together, in steps of 128 bytes, and exactly how large an attachment is. The words somebody searches for, because the same search also covers readable channels.

Push messages about encrypted messages say who has written, and otherwise only "New message". They are encrypted for the device, so Google, Apple and Mozilla cannot read that either.

## Building blocks

- Binary values are standard Base64 with padding, in JSON as well as inside the strings below (`<public>`, `<proof>`). Exceptions: the JSON Web Key, which is base64url as usual, and the marks of reactions, which are hex.
- Texts are UTF-8, numbers inside strings are decimal, `|` is that character.
- IDs of accounts, channels and messages are UUIDs in lower case.
- The result of AES-GCM is always the ciphertext followed by the tag of 16 bytes.

### Codes and slots

Codes use Crockford's Base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), 5 random bits for each character.

| Code | Characters | Bits | Valid |
|---|---|---|---|
| Recovery code, shown as `CREW-XXXX-XXXX-XXXX-XXXX` | 16 | 80 | until it is replaced |
| Device code, shown as `XXXX-XXXX-XXXX` | 12 | 60 | 10 minutes, handed out once |

"Valid" is what the server enforces. Whoever has kept an older slot can go on trying, and all slots wrap the same root key: a new recovery code does not help if somebody has the old one and an old copy of the database, only beginning anew does. The app says so.

The server never gets either of the codes. It keeps **slots**, a random root key of 32 bytes, wrapped with a key made from the code:

```text
kek  = PBKDF2-HMAC-SHA256(code in capitals, without the dashes and the leading "CREW-", salt: 16 random bytes, 600,000 rounds, 32 bytes)
slot = { type, iter, salt, iv: 12 random bytes, wk: AES-256-GCM(kek, iv, root key) }
```

### The keys of an account

```text
(private, public) = ECDH key pair on P-256, public as an uncompressed point (65 bytes)
secret = { iv: 12 random bytes, ct: AES-256-GCM(root key, iv, JSON Web Key of the private key,
           additional data: "fulmio crew identity 1|<account>|<version>|<public>") }
```

`version` begins at 1 and counts up when somebody begins anew. The server keeps the public keys of all versions, but `secret` and the recovery slot only of the newest. Setting up keys, replacing them and making a new recovery code each take the password of the account.

On a device the private key lies in IndexedDB as a `CryptoKey` that cannot be exported. The root key lies next to it in readable form, otherwise no further device could be added from there.

### The key for a conversation

```text
shared = ECDH(own private key, public key of the other)          32 bytes
pair   = "fulmio crew pair 1|<channel>|<A>:<version>:<public>|<B>:<version>:<public>"
         A is the one whose account id sorts first
texts  = HKDF-SHA256(shared, salt: 32 zero bytes, info: pair + "|texts")    AES-256-GCM key
marks  = HKDF-SHA256(shared, salt: 32 zero bytes, info: pair + "|marks")    HMAC-SHA256 key, 32 bytes
```

It stays the same until one of the two has a new version.

### A message

The device chooses a UUID for each message, called `<name>` here (`client_id` in the code). The server also gives it a number that counts up. With a message it gets the name, the number of the message it answers, the ids of its attachments, and this envelope:

```text
{ v, by, to, iv, ct, proof }

by, to  versions of the keys of the author and of the other person
ct      AES-256-GCM(texts, iv: 12 random bytes, content,
        additional data: "fulmio crew message <v>|<channel>|<author>|<name>|<by>|<to>|<proof>")
content JSON, as bytes filled up with spaces at the end to a multiple of 128, none if it fits already
```

| In the content | |
|---|---|
| `text` | at most 4,000 characters (UTF-16 units) |
| `key` | 32 random bytes for the proof, only for this message |
| `files` | what it says about its attachments, as one string of JSON, at most 10,240 bytes. If it is there, `v` is 2, otherwise 1. A device refuses anything else, because the proof of `v` 1 does not cover it |
| `answers` | name of the message it answers |
| `quote` | `{ by, text }`: account and words, if the message it answers was readable. Only shown if the server says the same. So neither the author nor the server alone can put words into somebody's mouth |
| `at` | when it was written, in milliseconds, by the clock of its author |
| `first` | the first `at`, if this version replaces an earlier one |

An edited message keeps its name and gets a new `iv`, `key` and `proof`.

### The proof, for reports

If somebody reports a message, the superadmin gets to read exactly that one. So that nobody can report what was never written, the server keeps a proof from the moment the message comes in:

```text
v 1: proof = HMAC-SHA256(key, "fulmio crew proof 1|<channel>|<author>|<name>|<text>")
v 2: proof = HMAC-SHA256(key, "fulmio crew proof 2|<channel>|<author>|<name>|<length of files in bytes>|<files>|<text>")
```

Whoever reports hands out `text`, `files` and `key`, and the server calculates it again. The receiving device checks the proof as well and shows nothing it does not fit, otherwise somebody could send what cannot be reported. `answers`, `quote`, `at` and `first` are not part of the proof. With `files` the superadmin also gets the keys of the attachments. They are deleted with the decision.

### Attachments

```text
blob  = iv (12 random bytes) + AES-256-GCM(key: 32 random bytes, iv, content)
files = JSON list of { id, key, size, name? , width?, height?, length_ms?, wave? }
```

`id` is what the server calls the blob, `size` that of the content, the blob is 28 bytes larger. Without a `name` it is a picture, whatever else is there. With `name` and `length_ms` it is a voice message, and `wave` its shape in 64 hex digits. The proof covers the id and the key, and the server never replaces a blob under its id. The server stores all of them as "encrypted" and nothing else. The receiving device recognises pictures, voice messages and PDFs by their content, cleans the names and never believes the sender what something is.

### Reactions

```text
mark = first 8 bytes of HMAC-SHA256(marks, "<name>|<account>|<reaction>"), as hex
       <name> of the message, <account> of the one who reacts, for example "heart"
```

The device compares it with the marks of all reactions there are. What fits none is not shown. `marks` belongs to the versions that stand in the message. If it is edited after a change of keys, earlier reactions to it are lost.

### Safety number

Twelve groups of five digits, the same on both sides. Six for each person, the one whose account id sorts first comes first:

```text
bytes = PBKDF2-HMAC-SHA512(public key: 65 bytes, salt: "fulmio crew number 1|<account>", 100,000 rounds, 30 bytes)
group = 5 bytes as a number (big endian) mod 100,000, filled up with zeros on the left
```

It covers the newest key of both, not older ones.

## What a device decides itself

A server that lies can answer every request as it likes. So the device keeps its own memory in IndexedDB:

- **Per conversation:** which account the other person has, and the number of the first encrypted message it has opened.
- **Per person:** the public keys it has agreed to, and whether somebody has compared the safety number.
- **Per user name:** which account goes by it.

This memory lies next to the keys and shares their fate. It survives a session that has expired and signing in again with the same account. It goes together with the keys when somebody signs out, when another account signs in, or when the browser clears its data. After that the device asks for a code again, and everything begins with a first contact.

What follows from that:

1. Once a device has seen keys of the other person in a conversation, everything there goes out encrypted or not at all, whatever the server says about the conversation, the account or the keys.
2. A first key is accepted as it is (trust on first use). Another newest key later stops writing until somebody has confirmed it. A tap is enough for that, comparing the safety number is offered next to it. The same goes for another account under a known user name.
3. Another account in a known conversation is refused.
4. Own keys on the device go before older ones, or none, from the server.
5. Next to an opened text stand only author, quote and attachments as the text or the device knows them. The server adds the times and what has become of an attachment.

What the app shows if something is wrong:

| Case | What happens |
|---|---|
| Changed, moved, given to somebody else, a proof that does not fit, the same message under a second number | Not shown, "This message is damaged or was changed on its way" |
| Readable, although the conversation is encrypted by now | Open lock. After the first encrypted message also a warning |
| Written with keys one of the two has replaced | Key symbol. If it came after newer keys were in use, a warning |
| Written with new keys nobody has confirmed yet | Warning |
| `at` more than 24 hours away from the time of the server | Warning with the time of the author |
| An attachment the text says nothing about | Warning |

The server has rules of its own, against old apps and mistakes: readable texts and files are refused once both people have keys, and so is anything encrypted with versions that are not the newest.

## Known limits

- **First contact.** Until somebody compares the safety number, a device trusts the server to have named the right key, and that on every new device. The server can also claim that the other person has no keys at all. The device then writes readable, and the line below the name says "Not encrypted yet".
- **The server can bring a first contact about**, by naming another account when somebody signs in. The device then has to ask for the recovery code again. Whoever sees that without a reason should compare the safety number.
- **The past on a new device.** The safety number only covers the newest keys. Older ones also come from the server, and one of them could be its own. With that it can invent old messages of both people. They carry the key symbol, a warning only if they stand after newer ones.
- **Before the beginning.** What two people wrote before they had keys stays readable and carries an open lock. The server can invent something there, on known devices too, because the numbers come from it.
- **No forward secrecy**, and nobody recovers from a stolen key by itself. Only beginning anew helps, and only for what comes later. Whoever records messages today could also open them with a large quantum computer one day.
- **Beginning anew costs history.** What was written with the old keys can only be read on devices that have them already.
- **Who wrote something, in the end only the server knows.** Both people calculate the same key, so each of them could make a message in the name of the other. The server does not accept that, it goes by who is signed in. The two together could forge something, so a report proves something to the operator, but not to others.
- **Edited or deleted before the report.** Then the earlier version is gone and cannot be reported any more, as with readable messages.
- **Bringing back.** While the page is open, a device notices if an older version of a message comes back. After loading the page anew it does not know that there was a newer one. The server can also bring back deleted messages and removed reactions.
- **Leaving out and delaying.** The server can keep messages back, change their order and show other times within 24 hours. Nothing in the app points that out.
- **Copies on the device are readable**: the last messages, pictures and what is not sent yet. They go when somebody signs out, not when a session expires.
- **A script in the page could take the keys with it**, see the root key above. A strict Content-Security-Policy stands against that.
- **The words of the filter** for offensive texts come from the server. A device looks for them itself and tells nobody what it has found, but whoever controls the server also controls what is hidden.
- **The list of conversations** shows the last message of each. The server says which one that is, so it can put an older one there that this device has not seen since the page was loaded. Readable text in an encrypted conversation does not show up in it, nor anything the conversation itself warns about.
- **Ticks come from the server.** One says that it has the message, two that the other person has read it. It can claim both.
- **Hits of the search** that the server finds itself are shown as it sends them. Only the message they lead to is checked.

## Where to look

Beginning with what matters most, paths under `frontend/src/lib/crew/` if nothing else is said:

| File | What is in it |
|---|---|
| `sealing.ts` | Messages, proof, marks. Only calculates |
| `identity.ts`, `../crypto/keySlots.ts` | Keys of an account, codes, slots, safety number |
| `enclosures.ts` | Attachments and what is checked about them |
| `sealer.ts` | Opens and closes, and decides whether something may go out at all |
| `keyring.ts`, `identityStore.ts` | Which keys count, and the memory of the device |
| `session.ts` | Every text that is sent goes through `sealed()`, every message of a conversation that comes in through `opened()` |
| `sealedSearch.ts`, `gather.ts`, `digestLetters.ts`, `lines.ts` | The other ways in: the search, the lists of files, the card on the dashboard, the list of conversations |
| `takenOver.test.ts` | A server that lies, played against all of the above together |
| `backend/internal/models/crew_sealed.go`, `crew_identity.go` | Form of what comes in, and `Proves` for reports |
| `backend/internal/repository/crew_sealed_repository.go`, `crew_identity_repository.go` | What gets in, and what stays in the database |

`sealing.test.ts` and `crew_sealed_test.go` contain the same fixed values for the proof, so that the two languages do not drift apart.

## Trying it

The [README](../README.md#try-it-on-your-computer) shows how to start a copy. Set `CREW_ENCRYPTION=*` in `backend/cmd/.env`, create two accounts in two browser profiles, and set up keys for both under Crew → You → Encryption (on a computer behind the own name). The language can be switched on the page for signing in.

```bash
cd frontend && npx vitest run src/lib/crew
```

```bash
cd backend && go test ./internal/models ./internal/api
```

Please test on your own copy and not on the running service.

## Open questions

1. Is there any answer of the server, or any order of answers, that makes a device send something readable or encrypt for somebody else?
2. Is it sound to use one key per pair for all messages, with random nonces of 96 bits, given that both people write with it?
3. Does the proof hold what it promises in both directions? Nobody may be able to report what was not written, and nothing may be shown that cannot be reported.
4. Is the memory of the device enough, or can it be led astray in more ways than those above?
5. Do the texts in the app promise more than the code holds?
