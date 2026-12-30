# Answers for the store forms

What Apple and Google ask about Fulmio, to copy into App Store Connect and Play Console. It follows the privacy policy (`frontend/src/components/legal/Privacy.tsx`) and `ios/App/App/PrivacyInfo.xcprivacy`. Whoever changes what the app sends or stores changes all three, and then the forms.

The operator answers for these forms. Read them through before sending them.

## Addresses

| | |
|---|---|
| Privacy policy | `https://www.fulmio.de/datenschutz` |
| Delete an account | `https://www.fulmio.de/konto-loeschen` |
| Terms of use | `https://www.fulmio.de/nutzungsbedingungen` |
| Support | `https://www.fulmio.de`, doda1603@fulmio.de |

The privacy policy only counts once the details of the operator are in it (`VITE_LEGAL_…`).

## Both stores

- **Ads:** none. **In-app purchases:** none.
- **Age:** made for people from 16. Google, target audience: 16–17, 18 and over. Not made for children.
- **Sign-in for the reviewers:** they need an account with all modules, Crew included, that is already a member of a server with a few messages. Make it by hand and write its password only into the form, never into the project.
- **What people write (Crew):** chat, pictures, files, voice messages and calls between people. Messages, people and requests can be reported, people can be blocked, a filter covers insults, hate and sexual words, the operator decides on reports and can shut people out. New accounts agree to the terms.
- **AI:** agents in Crew answer with models of other companies, only for people who have agreed before. Their answers can be reported like any other message.
- **Trader in the EU (Digital Services Act):** a decision of the operator. A trader's address and phone number are public in the store.

## Apple

**Encryption.** `ITSAppUsesNonExemptEncryption` is `NO` in `Info.plist`, so App Store Connect does not ask. The reason: the app only uses standard methods that are part of iOS (HTTPS and WebRTC, WebCrypto in the web view, CryptoKit). One password hash of its own (bcrypt) signs in older accounts and encrypts nothing. Apple also mentions a yearly report to the US government that may be due for apps with exempt encryption. Whether it applies to an app with public source code is a question for somebody who knows that law.

**App privacy.** No tracking. Linked to the account, for app functionality unless something else stands there:

| Type | What it is |
|---|---|
| Precise Location | Places somebody saves for the weather, and their own location if they allow it |
| Photos or Videos | Pictures and videos in Crew |
| Audio Data | Voice messages in Crew, and what somebody says to an agent. Calls are not recorded |
| Other User Content | Messages, files, shopping lists, meter readings |
| User ID | User name and the ID of the account |
| Device ID | Address for notifications, only after switching them on |
| Product Interaction | Which module was used on which day, for analytics |

Not linked to anybody: Coarse Location for analytics, the country of a visit.

The finance plan and encrypted direct messages are not in the table: they are encrypted on the device, and nobody but the people themselves can read them.

## Google

**Data safety.** All data is encrypted in transit: yes. People can ask to have their data deleted: yes, with the address above.

| Type | Collected | Shared | Can people choose? | Purpose |
|---|---|---|---|---|
| Approximate location | yes | yes | no | App functionality, Analytics |
| Precise location | yes | yes | yes | App functionality |
| User IDs | yes | no | no | App functionality, Account management |
| Other in-app messages | yes | no | yes | App functionality |
| Photos, Videos | yes | no | yes | App functionality |
| Voice or sound recordings | yes | no | yes | App functionality |
| Files and docs | yes | no | yes | App functionality |
| Other user-generated content | yes | no | yes | App functionality |
| App interactions | yes | no | no | Analytics |
| Device or other IDs | yes | no | yes | App functionality |

- Location is shared because the phone asks weather and map services itself (Open-Meteo, OpenStreetMap, CARTO, Amazon). They get coordinates and the IP address, no account.
- Render, Backblaze, Cloudflare, Firebase and the database only work on our behalf, Google does not count that as sharing. The models behind the agents only get something after somebody has agreed.
- What is end-to-end encrypted does not have to be declared: the finance plan, encrypted direct messages.

**Foreground service, type microphone.** Google wants a description and a video:

> Fulmio has voice and video calls (module "Crew"). While somebody is in a call, a foreground service with a visible notification keeps the microphone available, so that the others still hear them when the screen is off or another app is open. It starts when they join a call and ends when they hang up. Without it Android would mute them in the middle of the conversation.

Use case: background audio access, or "other" with "voice and video calls". The video: open a voice channel, join, show the notification, change to another app, come back, hang up.

**Location:** only while the app is open, never in the background.
