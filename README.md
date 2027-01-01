# Fulmio

**One private app instead of ten that sell your data.** Chat, weather, shopping list and finance plan behind one login. No ads, no tracking, no e-mail address and no phone number needed, free of charge.

### → [fulmio.de](https://fulmio.de)

[![The weather page: a lake in front of the real mountains around Banff at sunrise, minus five degrees](docs/screenshots/weather.webp)](https://fulmio.de)

It runs in the browser and as an installed web app. Apps for iOS and Android are coming soon, the one for Android [straight from us](https://www.fulmio.de/android), without a store. On Windows, macOS and Linux, [the browser installs it](https://www.fulmio.de/computer). See [what comes next](#what-comes-next). The interface starts in English, German is one tap away on the first page. All people, messages and amounts in the pictures are invented.

## The four it is all about

<table>
<tr>
<td width="50%" valign="top"><a href="#crew"><img src="docs/screenshots/crew.webp" alt="A channel in Crew"></a><h3><a href="#crew">Crew</a></h3>Discord and WhatsApp in one app: chats with friends, servers for groups, calls, and AI agents if you want them. Nobody earns money with your conversations.</td>
<td width="50%" valign="top"><a href="#weather"><img src="docs/screenshots/weather-days.webp" alt="The next 14 days"></a><h3><a href="#weather">Weather</a></h3>Three models and 122 runs instead of one number, corrected with what was really measured. It tells you how far you can trust it.</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="#shopping-list"><img src="docs/screenshots/shopping-list.webp" alt="A shared shopping list"></a><h3><a href="#shopping-list">Shopping list</a></h3>Works in a store without reception, learns the order of your aisles and knows when the coffee runs out.</td>
<td width="50%" valign="top"><a href="#finance-plan"><img src="docs/screenshots/finance-overview.webp" alt="A finance plan until 2084"></a><h3><a href="#finance-plan">Finance plan</a></h3>Your money until the end of your life, month by month. End-to-end encrypted, so not even I can read it.</td>
</tr>
</table>

There is also a utility tracker, crypto prices and a currency converter. They work, but they are [not where I want them to be](#what-i-am-not-happy-with-yet).

## Why I built it

I was tired of endless subscriptions and countless apps that collect and sell my data. So I built what I need every day myself, and I am happy to share it.

## Why not just use the big ones?

Large companies have more people and more money. What they do not have is a reason to leave your data alone.

| | With the big ones | Here |
|---|---|---|
| **Crew** | One app for friends and another one for groups. WhatsApp belongs to Meta, a company that lives from advertising, and wants your phone number | Both in one app, with nothing but a user name. No ads, no profile of you |
| **Weather** | Often one number and an icon. What an app does with your location can be another story: The Weather Channel app was [sued over it](https://9to5mac.com/2020/08/20/ibm-settles-la-lawsuit-over-the-weather-channel-app-selling-user-location-data/) in Los Angeles. Its owner called the claims baseless, settled, and changed what it tells its users | Shows how much the models agree, and afterwards how good the forecast was. Your location only goes to the services the page is made of: forecast, radar and map. What the place is called, our own server looks up in its own list |
| **Shopping list** | What you buy says a lot about you, and that is worth money | Nobody looks at your list to sell you something. It only learns for you: your aisles, your rhythm |
| **Finance plan** | The company decides how long it exists. Intuit [closed Mint](https://techcrunch.com/2023/11/02/personal-finance-monarch-intuit-mint), which had 3.6 million active users in 2021, and pointed them to another product of its own | Never asks for access to your bank. Only you and whoever you let in can open it. The code is open, you can run it yourself |

There are things they do better, too. Your friends are already there, their apps are in every store, and WhatsApp encrypts all personal chats end to end, which [Crew does not do yet](#what-is-missing).

## Crew

**Discord and WhatsApp in one app.** That is the goal: one place for the people you know and for the groups you belong to, simple and fast, without all the things nobody needs. I am proud of it already, but it is not finished.

[![A channel in Crew: people plan a hike, an AI agent answers a question and remembers a rule](docs/screenshots/crew.webp)](docs/screenshots/crew.webp)

<table>
<tr>
<td width="33%"><img src="docs/screenshots/crew-chats-phone.webp" alt="The list of chats on a phone"></td>
<td width="33%"><img src="docs/screenshots/crew-chat-phone.webp" alt="A conversation between two people, with speech bubbles and ticks"></td>
<td width="33%"><img src="docs/screenshots/crew-phone.webp" alt="A channel on a phone"></td>
</tr>
<tr>
<td>Your chats</td>
<td>Between two people, like in a messenger</td>
<td>A channel on a server, like in Discord</td>
</tr>
</table>

- **Chats like in WhatsApp.** Speech bubbles, ticks you can switch off, voice messages, pictures, files up to 25 MB and calls. A user name is enough: no phone number, and nobody asks for your address book.
- **Servers like in Discord.** Text and voice channels, open or private, three simple roles, mentions, replies, reactions and a search across everything.
- **Calls with up to eight people,** with camera and screen sharing. They only run through a relay, so nobody learns the IP address of the others.
- **AI agents, if you want them.** Call one in for a single question, or give a channel one for good. They search the web, take on tasks at fixed times, speak in calls and remember what the channel tells them to. Everybody can see that memory.
- **Your server, your rules.** Owners can connect their own OpenRouter account, choose the models and set limits. There is blocking, reporting, and a filter that runs on our own server.

### Private conversations are not a business model

It cannot be right that large corporations make money with the data around our private conversations.

The words in a WhatsApp chat are end-to-end encrypted, and that is good. But when you talk, how often and with whom is a picture of your life as well. Outside Europe, WhatsApp's [privacy policy](https://www.whatsapp.com/legal/privacy-policy) names offers and ads in Meta's other products as one of the reasons for sharing information with them. Since 2025 there are [ads in WhatsApp itself](https://techcrunch.com/2025/06/16/whatsapp-is-adding-ads-to-the-status-screen), in Status and Channels.

On Discord, calls are end-to-end encrypted, but text messages are not, and there are [no plans to change that](https://discord.com/blog/every-voice-and-video-call-on-discord-is-now-end-to-end-encrypted). Discord says that it does not sell personal information. Part of its money comes from [sponsored content](https://discord.com/privacy).

In Crew nobody earns anything with what you write or whom you write to:

- No ads, no profile of you, and no data for advertisers.
- The operator cannot look into chats and channels in the app, only at a message somebody has reported.
- Nothing you write goes to an AI unless you have agreed to it, even if somebody else calls the agent.
- You do not have to believe me. The code is open, and you can [run it on your own server](#run-it-for-others).

### What is missing

- **End-to-end encryption for everybody.** Channels are not encrypted that way, their messages lie readable in the database, and the app says so. For chats between two people it is built: texts, pictures, files and voice messages, opened by your password on every device, without any keys to look after. It is not switched on for everybody yet, and nobody from outside has checked it. [How it works](docs/crew-encryption.md), reviews are very welcome.
- **Group chats without a server.** So far a group is a server with at least one channel.
- **Ringing** in the apps for iOS and Android, and time on real phones and networks: so far, calls have mostly been tested in browsers and simulators. Expect rough edges.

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

## Finance plan

Where will your money be in one, ten or forty years? The plan works it out month by month until the end of your life, including pension, loans, taxes and inflation. And nobody can read it except you and whoever you share it with.

[![The finance plan of an invented couple until 2084, with goals, milestones and retirement](docs/screenshots/finance-overview.webp)](docs/screenshots/finance-overview.webp)

- **End-to-end encrypted.** The plan is locked on your device, and your Fulmio password opens it on every other one. The server only stores something it cannot read.
- **Made for two.** If two people change the plan at the same time, both changes are merged. Whoever joins needs a code from somebody who is already in, so not even an admin gets in alone.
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
| 2027 | **Apps of their own for Linux, macOS and Windows.** Until then it [installs from the browser](https://www.fulmio.de/computer), with a window and an icon of its own |
| Planned | **End-to-end encryption for all chats between two people in Crew.** It is built, so that nobody but the two of you can read them, not even with access to the database. Before everybody gets it, somebody else should have looked at it. Whether that is possible for channels as well, I do not know yet |

These are plans, not promises.

## How it is made

Fulmio started in 2024, at first entirely without AI. By now the code is written with Claude Opus.

It is still not the classic kind of vibe coding. I have worked in IT for many years. I decide what gets built and how it should behave, and I check what comes out. About 3,000 tests for the page and 500 for the server run with every push, together with type checks, a linter and a scan for keys.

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
- Set `PASSWORD_SECRET` before the first account exists, and keep a copy of it. It seals everything in the database that passwords could be guessed from. If it is lost, everybody needs their recovery code.
- `CREW_ENCRYPTION=*` switches on encrypted chats between two people. Nobody from outside has checked them yet, so read [how they work](docs/crew-encryption.md) first.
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
