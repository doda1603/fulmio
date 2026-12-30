# Fulmio

**One private app instead of ten that sell your data:** weather, a finance plan, shopping lists, group chat and more, behind one login. No ads, no tracking, no e-mail address needed, free of charge.

### → [fulmio.de](https://fulmio.de)

[![The weather page: a lake in front of the real mountains around Banff at sunrise, minus five degrees](docs/screenshots/weather.webp)](https://fulmio.de)

It runs in the browser and as an installed web app. Apps for iOS and Android are coming soon, see [what comes next](#what-comes-next). The interface starts in English, German is one tap away on the first page. All people, messages and amounts in the pictures are invented.

## Why I built it

I was tired of endless subscriptions and countless apps that collect and sell my data. So I built what I need every day myself, and I am happy to share it.

| Module | Where it stands |
|---|---|
| [Weather](#weather) | What I am proudest of, together with the finance plan |
| [Finance plan](#finance-plan) | What I am proudest of, together with the weather |
| [Shopping list](#shopping-list) | Looks simple, and has a lot in it. Proud of this one, too |
| [Crew](#crew-not-finished-yet) | Proud of it already, but it is not finished |
| [Utility tracker, crypto prices](#what-i-am-not-happy-with-yet) | Work, but I am not happy with them yet |
| Currency converter | A small helper |

## Weather

Many weather apps show one number and a sun icon. This one works out how far the forecast can be trusted, and the page looks like the weather outside.

<table>
<tr>
<td width="25%"><img src="docs/screenshots/weather-phone-banff.webp" alt="Banff on a clear winter morning"></td>
<td width="25%"><img src="docs/screenshots/weather-phone-tromso.webp" alt="Tromsø in fog, in the dark of the polar night"></td>
<td width="25%"><img src="docs/screenshots/weather-phone-queenstown.webp" alt="Queenstown at dawn"></td>
<td width="25%"><img src="docs/screenshots/weather-phone-cape-town.webp" alt="Cape Town in the evening sun"></td>
</tr>
</table>

These four pictures were taken within two minutes. The mountains are not decoration: they are the real profile of each place, worked out from elevation data. Sun, clouds, fog, snow and light follow the hour you drag to.

**What is behind the numbers**

- **A consensus instead of one model.** Three models and the 122 runs of their ensembles are weighted by terrain and by how many days ahead you look. Every day shows how much they agree.
- **It corrects itself.** Near a station of the German weather service, the forecast is compared with what was really measured over the last 45 days. In a test with 20 stations and 90 days, that made the error of the lows 12 to 17 % smaller for the first five days, and that of the highs about 7 %. I also tried to adjust the weights of the models that way. It made the forecast worse, so it is not in there.
- **It grades itself.** A card at the end of the page shows how good the forecast really was.
- **No false drizzle.** The average of many runs drizzles far more often than any single one. Fulmio keeps only as many wet hours as the models have on average, starting with those most of them agree on.
- **Sunshine that was measured.** Up to now from the satellite, after that a mix of seven models, adjusted anew every day.
- **One truth on the whole page.** Every hour has one icon, worked out in one place. What a sentence says, the icon shows as well: whether it is rain, sleet or freezing rain, and from when on it is called a storm.
- **Rain radar, official warnings, thunderstorm cells, pollen, tides,** and in winter a card for snow and slippery roads that also knows when the ground is frozen although the air is not.

[![The next 14 days below a halo of ice crystals around the sun](docs/screenshots/weather-days.webp)](docs/screenshots/weather-days.webp)

Scroll down and the lake dissolves into a scene that fits the weather. There are thirteen, from a supercell over an ice cave to northern lights, drawn live on the graphics card. This one is diamond dust, which really does appear in clear, cold air.

[![All 51 runs of the European ensemble for the next 15 days](docs/screenshots/weather-runs.webp)](docs/screenshots/weather-runs.webp)

If you want to know it exactly, you can: all runs of the European ensemble, 15 days ahead, with the climate average of 1991 to 2020. On top of that there are widgets for the iPhone and the Mac, a morning report, and pictures to share that are drawn on your own device.

## Finance plan

Where will your money be in one, ten or forty years? The plan works it out month by month until the end of your life, including pension, loans, taxes and inflation. And nobody can read it except you and whoever you share it with.

[![The finance plan of an invented couple until 2084, with goals, milestones and retirement](docs/screenshots/finance-overview.webp)](docs/screenshots/finance-overview.webp)

- **End-to-end encrypted.** The plan is locked on your device, with a password of its own and a recovery code. The server only stores something it cannot read. If two people change the plan at the same time, both changes are merged.
- **Up to eight scenarios side by side.** Buy or rent, with or without a child, part-time or not. The page explains *why* the lines drift apart, item by item. Templates for a child, a home, a new job or a car fill in the details.
- **Answers instead of tables.** Does the money last? When could you retire at the earliest? How much more would you have to put aside? Which assumption matters most?
- **Honest about uncertainty.** The investment account runs through 500 possible courses. "It is enough" comes with "in 65 of 100 outcomes".
- **Real rules.** Loans with fixed-rate periods, follow-up financing and extra repayments, taxes on interest and gains with their allowance, the German statutory pension with its deductions, an emergency fund that is filled up first.
- **It stays true.** Once a month you enter what is really in the accounts, and the plan shows how far you are off. At the end of the year there is a review.

<table>
<tr>
<td width="50%"><a href="docs/screenshots/finance-scenarios.webp"><img src="docs/screenshots/finance-scenarios.webp" alt="Three scenarios compared"></a></td>
<td width="50%"><a href="docs/screenshots/finance-money-flow.webp"><img src="docs/screenshots/finance-money-flow.webp" alt="Where the money of a month goes, from the salaries over the accounts to the categories"></a></td>
</tr>
<tr>
<td>Three scenarios, and what sets them apart</td>
<td>Where the money of a month goes</td>
</tr>
</table>

[![Retirement: Yes, that is enough](docs/screenshots/finance-retirement.webp)](docs/screenshots/finance-retirement.webp)

The answer "Yes, that is enough" is checked by tests against the full calculation, month by month, in 288 different situations. That is the kind of detail I enjoy. It is a calculator, not financial advice.

## Shopping list

A list sounds simple, until you stand in a store without reception while somebody at home adds the milk.

<table>
<tr>
<td width="70%"><a href="docs/screenshots/shopping-list.webp"><img src="docs/screenshots/shopping-list.webp" alt="A shared shopping list, sorted by aisles, while Maya is in the store"></a></td>
<td width="30%"><img src="docs/screenshots/shopping-list-phone.webp" alt="The same list on a phone"></td>
</tr>
</table>

- **Works without reception.** Everything you tick off is there at once and is sent later, with the time you really ticked it off.
- **Learns your store.** From the order in which you tick things off, it works out the order of the aisles. In a simulation with random stores, 92 % of the pairs of aisles were in the right order after ten trips, and 99 % after twenty.
- **Knows what is due.** Whoever buys coffee every two weeks is reminded in time.
- **Understands what you type:** "2-3 lemons", "6 pack of water", "500g mince". Each item finds its aisle by itself, in English and German.
- **Made for two.** You see who is in the store right now, what was added in the meantime and what was not available. Templates put a whole recipe on the list.

## Crew (not finished yet)

<table>
<tr>
<td width="77%"><a href="docs/screenshots/crew.webp"><img src="docs/screenshots/crew.webp" alt="A channel in Crew: people plan a hike, an AI agent answers a question and remembers a rule"></a></td>
<td width="23%"><img src="docs/screenshots/crew-phone.webp" alt="The same channel on a phone"></td>
</tr>
</table>

**Why I built it.** I wanted something like Discord or Fluxer, but simple and fast, without all the things nobody needs. And with a place for AI agents: people talk as they always do, and in each channel you can add an agent for good, or call one in for a single question.

**What it can do**

- Servers with text and voice channels, open or private, and three simple roles
- Direct messages, replies, reactions, search, voice messages, files up to 25 MB
- Calls with up to eight people, with camera and screen sharing. They only run through a relay, so nobody learns the IP address of the others
- Agents that answer when called, listen in, search the web, take on tasks at fixed times, speak in calls and remember what the channel tells them to. Everybody can see that memory
- Owners of a server can connect their own OpenRouter account, choose the models and set limits
- Blocking, reporting, and a filter that runs on our own server

**What I care about.** Nothing you write goes to an AI unless you have agreed to it, even if somebody else calls the agent. The operator cannot look into channels in the app, only at a message somebody has reported. But Crew is not end-to-end encrypted, and the app says so. For direct messages I [want to change that](#what-comes-next).

**What is missing.** Ringing in the apps for iOS and Android, and time on real phones and networks: so far, calls have mostly been tested in browsers and simulators. Expect rough edges.

## What I am not happy with yet

<table>
<tr>
<td width="50%"><a href="docs/screenshots/utilities.webp"><img src="docs/screenshots/utilities.webp" alt="Utility tracker with electricity, gas, water and solar power"></a></td>
<td width="50%"><a href="docs/screenshots/crypto.webp"><img src="docs/screenshots/crypto.webp" alt="Crypto prices in a table"></a></td>
</tr>
<tr>
<td><b>Utility tracker:</b> meters, costs, solar power, comparison with last year</td>
<td><b>Crypto prices:</b> current prices and favourites</td>
</tr>
</table>

Both work, but neither is where I want it to be. They will change.

## What comes next

| When | What |
|---|---|
| Soon | **Apps for iOS and Android.** They already run, the code is in [`mobile/`](mobile/README.md). They still need time on real phones, and then their way into the stores |
| Early 2027 | **Apps for Linux, macOS and Windows.** That is when I start working on them |
| Planned | **End-to-end encryption for direct messages in Crew.** So that nobody but the two of you can read them, not even with access to the database. Whether that is possible for group channels as well, I do not know yet |

These are plans, not promises.

## How it is made

Fulmio started in 2024, at first entirely without AI. By now the code is written with Claude Opus.

It is still not the classic kind of vibe coding. I have worked in IT for many years. I decide what gets built and how it should behave, and I check what comes out. About 2,800 tests for the page and 450 for the server run with every push, together with type checks, a linter and a scan for keys.

What brings it all together is the dashboard:

[![The dashboard with the weather and a card for every module](docs/screenshots/dashboard.webp)](docs/screenshots/dashboard.webp)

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
| Push messages in browsers | A VAPID key pair, made on your computer |
| Push messages in the Android app | A Firebase project, free of charge, see [mobile/README.md](mobile/README.md#messages-on-android) |
| Push messages in the iOS app | A paid Apple developer account, see [mobile/README.md](mobile/README.md#messages-on-ios) |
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

Copyright © 2024–2026 [doda1603](https://github.com/doda1603) and contributors.

Fulmio is free software under the [GNU Affero General Public License](LICENSE), version 3 or later. In short: use it, change it, pass it on. If you let others use a changed version, also only over a network, they must be able to get its source.

The name Fulmio and its logo are not part of that license. Please give your own version a different name.

Fonts, icons and packages have licenses of their own: see `frontend/public/fonts`, `frontend/public/licenses` and, in every build, `licenses.txt`. The app lists them, and the sources of its data, under `/lizenzen`.
