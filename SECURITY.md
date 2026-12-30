# Security

## Reporting a hole

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository, or write to doda1603@fulmio.de, in English or German.

What helps: which part, what somebody could do with it, and the steps to see it for yourself. A finished exploit is not needed.

Fulmio is made by one person in their spare time. You will get an answer, but there is no fixed deadline and no bounty. If you like, you are named when the fix is published.

## Please test on your own copy

The README shows how to run one in a few minutes, also with invented data. On the running service, leave alone:

- accounts and data of other people
- anything that slows the service down for others
- the services behind it, such as Open-Meteo, Cloudflare or OpenRouter

## Which version

Only the newest version on `main` gets fixes.

## What Fulmio promises, and what not

- The finance plan is end-to-end encrypted. If the operator or somebody with the database can read one, or an admin can let themselves into one, that is a hole.
- Messages in Crew are **not** end-to-end encrypted. They lie readable in the database, the app says so. The exception is still being built and not enabled for everybody: whatever two people send each other whose devices both have keys: texts, reactions, pictures, files and voice messages. If the server can read, forge or move one of those without the app noticing, that is a hole. [docs/crew-encryption.md](docs/crew-encryption.md) describes how it works and where it ends. Nobody from outside has checked it yet, reviews are very welcome.
- Passwords and recovery codes never leave the device, the server only gets values calculated from them. If the app sends one, or the server can make it do so, that is a hole. The exception are apps from before December 30, 2026.
- People in a call must not learn each other's IP address. If they can, that is a hole.
