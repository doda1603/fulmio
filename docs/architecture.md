# How Fulmio fits together

```
frontend/   React page, installed web app, and the page inside the apps
backend/    one Go process: JSON API, live connections, background jobs
mobile/     shell for iOS and Android (Capacitor)
macos/      widget for the desktop
```

## Server

`cmd/main.go` wires everything by hand: repositories, services, handlers, background jobs, routes.

| Folder in `internal/` | Holds |
|---|---|
| `api` | Handlers, limits, middleware for paths and origins |
| `repository` | SQL. Every repository creates and extends its tables itself in `EnsureSchema`, there are no migration files |
| `models` | Types and rules that need no database |
| `services` | Outside data, caches, agents, push messages, background jobs |
| `safe` | Starts goroutines so that a panic in one of them does not end the process |

Things to know before changing something:

- **Signing in** uses a JWT as bearer token. `token_version` ends sessions, a new password ends all of them. Attempts are limited by network (with IPv6 by /64) and by account.
- **Admins** are only made in the database, see `cmd/make-admin`. Nobody gets rights by a name they choose. `SUPERADMIN` names the one admin who runs Crew.
- **Module rights** are what the admin allows and the user has switched on. Crew and the finance plan check them on the server, the other modules only check that somebody is signed in.
- **Every row belongs to somebody.** Queries name the user or the membership, an id alone is never enough. An empty id never means "for everybody". `RejectEmptyParams` turns away paths with empty parts.
- **One instance.** The hub for live connections, limits and caches live in memory.
- **Push messages** all leave through `sendPush` in `services/push_notifier.go`. Browsers get web push, the apps the same message through Firebase (`push_fcm.go`) and Apple (`push_apns.go`). All of them are encrypted for the device (RFC 8291), so the services that carry them cannot read them.
- **Little memory.** It is made for 512 MB. The loops for weather data start at different times, and whatever a client may choose has a limit before it costs memory.

## Page

`src/main.tsx` loads the texts of the chosen language and then opens the app (`src/app.tsx`), `src/router.tsx` lists every page, which is loaded when somebody opens it. Files in `routes/` are thin and set the title and who may come in. The page of a module lies in `components/<module>/`.

- **Logic without an interface lives in `lib/`**, with its test next to it. Longer processes (weather, shopping list, Crew, finance plan) are plain objects with `getView` and `subscribe`, read with `useSyncExternalStore`.
- **Offline:** the service worker keeps the app itself and some answers. Caches with data of an account have their names in `lib/pwa/accountData.ts` and are cleared when somebody signs out. The shopping list has its own queue (`lib/shoppingQueue.ts`), so ticking something off works in a store without reception.
- **Languages:** German texts stand in the code, marked with Lingui (`t`, `<Trans>`). `npm run texts` collects them into `src/locales`, where the translations are. Each module has its own file of texts there (`src/lib/i18n/areas.ts`), loaded together with its page. What the server says to somebody with an account (errors, push messages) it says in their language itself, with the same idea: the German sentence is the key, `backend/internal/i18n` has the translations. Switching loads the page anew, because many texts are made when their file is imported. Before somebody signs in it is English, whatever the browser says, until they pick another one there. After that it is the one of the account. Accounts and categories of the finance plan are stored in German in every language and translated when they are shown (`lib/financePlan/namen.ts`). The server sends codes for refusals (`refuse` in `api/errors.go`) and the page has the words.
- **Updates:** the page compares its build with that of the service worker and reloads when nobody is in the middle of something (`lib/pwa/appUpdate.ts`). The apps cannot do that. They ask the server which version the store has and which is the oldest that still works (`lib/native/appVersion.ts`, `api/app_versions.go`).
- **Addresses** of Fulmio itself stand in `lib/addresses.ts`. Installed apps keep them for good, so they only name ones that can be pointed elsewhere.
- **Outside services** the page may talk to stand in `lib/security/csp.ts`. The build puts them into a Content-Security-Policy. Scripts only run from files of their own.

## Modules

**Weather** asks Open-Meteo directly from the browser. The server adds what is not there: rain radar and thunderstorm cells of the DWD, official warnings, clouds from the satellite, measured sunshine, and how far the models were off at the nearest station. What the place somebody is at is called comes from a list built into the server (`internal/places`, made from GeoNames with `cmd/place-list`), so that no other service learns about it and nothing limits how many ask. The weather does not wait for the name (`lib/weather/herePlace.ts`). All calculations are in `lib/weather/`. Every hour has one icon, worked out in one place (`slotIcons.ts`), so that all views agree. The landscape and the nature shows are WebGL2, with a still picture as the fallback.

**Accounts** never show the server a password. The device makes two values of it, one to sign in and one that opens the account key, which in turn opens the keys of Crew (`lib/account/`, `account_key_repository.go`). The recovery code works the same way. How exactly: [crew-encryption.md](crew-encryption.md).

**Finance plan** encrypts on the device with AES-GCM. A random data key locks the plan (`envelope.ts`). The server keeps that key once per member, wrapped with the key of their account (`lib/account/planKey.ts`), so the Fulmio password opens the plan on every device and the recovery code of the account rescues it. Somebody who joins a plan gets in once with a code that a member shows them; the server never sees it. The server only checks the shape. If two people save at once, the page merges both (`merge.ts`). The interface sits in a shadow DOM with a stylesheet of its own.

**Crew** has servers with channels and roles. Every change in a channel gets a number, a device that misses one asks for exactly what it lacks. Files are always delivered as downloads. Calls go from device to device over WebRTC, but only through a relay (TURN), and the server removes addresses from the signals, so nobody learns the IP address of the others. Direct messages can be end-to-end encrypted, which is still being built ([crew-encryption.md](crew-encryption.md)). Agents only read what people wrote who agreed to that, and what an agent may do is decided in code, never in its prompt. Every answer reserves its highest possible price before it starts.

**Shopping list** puts every change into a queue first and shows it right away. The order of the aisles is learned from the order in which things are ticked off.

**Consumption** interpolates the counter at the ends of weeks and months, so readings may come on any day.
