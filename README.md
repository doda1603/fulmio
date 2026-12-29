# Fulmio

A private all-in-one app: weather, group chat, shopping lists, a finance plan and a tracker for electricity, gas and water, behind one login. No ads, no tracking, no e-mail address needed.

It runs in the browser, as an installed web app, and as an app for iOS and Android. **The interface is in German and English.** For now only admins can switch, `OPEN_TO_ALL` in `frontend/src/lib/i18n/languages.ts` opens it to everybody. Code and comments are English.

| Module | What it does |
|---|---|
| Weather | Consensus of several models with ensembles, rain radar, official warnings, calibrated sunshine and station data. The page is a landscape that follows the real sky |
| Crew | Servers with text and voice channels, calls with camera and screen, direct messages, files, and AI agents if you want them |
| Shopping list | Shared lists that also work without reception, sorted the way you walk through your store |
| Finance plan | Long-term plan with pension, loans and scenarios. End-to-end encrypted, the server cannot read it |
| Consumption | Meters, costs, solar power, comparison with last year |

## Built with

React 19, TypeScript, Vite and Tailwind in `frontend/`. Go with Gin and MariaDB in `backend/`. Capacitor in `mobile/`, a small native widget for macOS in `macos/`. How the parts fit together: [docs/architecture.md](docs/architecture.md).

## Try it on your computer

You need Node 26, Go 1.26 or newer, and MariaDB 11 (or Docker for it).

1. Settings. Fill in `DB_PASSWORD` with anything and `JWT_SECRET` with the output of `openssl rand -base64 64`, everything else may stay empty for now:

   ```bash
   cp backend/cmd/.env.example backend/cmd/.env
   ```

2. Database, if you do not have one:

   ```bash
   docker compose --env-file backend/cmd/.env up -d --wait
   ```

3. Server, on port 8089. It creates its tables by itself:

   ```bash
   cd backend/cmd && go run .
   ```

4. Page, in a second terminal, then open <http://localhost:5173>:

   ```bash
   cd frontend && npm ci && npm run dev
   ```

5. Create an account in the app. To make it an admin:

   ```bash
   cd backend/cmd && go run ./make-admin <username>
   ```

   With `SUPERADMIN=<username>` in `.env` it also runs Crew: AI agents, limits and reports.

6. If you like, 160 invented people who have been chatting for a year:

   ```bash
   cd backend/cmd && go run ./crew-testdata -into fulmio -me <username>
   ```

## What needs an account elsewhere

All of it is optional, `backend/cmd/.env.example` explains every setting.

| For | You need |
|---|---|
| Push messages | A VAPID key pair, made on your computer |
| Calls in Crew | Cloudflare Realtime (TURN). Calls only run through it, so that nobody sees the address of the others |
| Files in Crew | Any storage that speaks S3 |
| AI agents in Crew | OpenRouter. Owners of a server can also connect an account of their own |
| Map below the radar | A free key from CARTO, `VITE_CARTO_KEY` in `frontend/.env` |

The weather comes from [Open-Meteo](https://open-meteo.com), which is free for non-commercial use only. If you run Fulmio with ads or subscriptions, you need a plan there.

## Run it for others

Build the page with the address of your API, then serve `frontend/dist` as static files with `index.html` as the fallback:

```bash
cd frontend && VITE_API_URL=https://api.example.org/api npm run build
```

- Build the server with `cd backend && go build -o fulmio ./cmd`. It reads its settings from the environment, or from `.env` next to where it starts.
- `CORS_ORIGINS` has to name the address of the page. Set `GIN_MODE=release`.
- **Client addresses:** The server believes the header `CF-Connecting-IP`. Behind Cloudflare that is right. Without Cloudflare in front, have your proxy remove that header, otherwise everybody can get around the limits for signing in.
- Only one instance at a time: live connections and limits live in its memory.
- Send `X-Frame-Options: DENY` with the page. The Content-Security-Policy is already part of the build.
- Legal notice and privacy policy are written for Germany. Your details go into `frontend/.env`, see the example there. They describe what the original does, check them for your installation.
- Set `VITE_SOURCE_URL` to your repository, see [License](#license).

## Tests

```bash
cd frontend && npm run check && npm run lint && npm test
```

```bash
cd backend && go vet ./... && go test ./...
```

Tests that need a database skip themselves unless `CREW_DB_ENV` names the env file of an empty one. They write to it, so never use a real one.

## Contributing and security

[CONTRIBUTING.md](CONTRIBUTING.md) says how to help. Found a hole? Please do not open an issue, see [SECURITY.md](SECURITY.md).

## License

Copyright © 2025–2026 [doda1603](https://github.com/doda1603) and contributors.

Fulmio is free software under the [GNU Affero General Public License](LICENSE), version 3 or later. In short: use it, change it, pass it on. If you let others use a changed version, also only over a network, they must be able to get its source.

The name Fulmio and its logo are not part of that license. Please give your own version a different name.

Fonts, icons and packages have licenses of their own: see `frontend/public/fonts`, `frontend/public/licenses` and, in every build, `licenses.txt`. The app lists them, and the sources of its data, under `/lizenzen`.
