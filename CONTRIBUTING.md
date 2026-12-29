# Contributing

Thank you for wanting to help. For anything larger than a small fix, please open an issue first, so that nobody works for nothing.

## Rules of the house

- **Language:** code and comments are English, commit messages English or German. The interface is written in German and translated from there. Labels of the interface stay German in comments, in straight quotes.
- **Texts:** in translated modules every text stands in `` t`…` `` or `<Trans>`, the linter finds forgotten ones. Run `npm run texts` afterwards and fill in the empty lines in `frontend/src/locales`. In the backend a sentence for people goes through `fail` or `say`, its translation into `internal/i18n/english.go`, a test names the missing ones.
- **No keys, passwords, private names or addresses** in the code, not even as a fallback or in a test. They come from the environment.
- **No new outside service** without talking about it first. If one is added, it goes into `frontend/src/lib/security/csp.ts`, the privacy policy (`components/legal/Privacy.tsx`) and `components/legal/Licenses.tsx`.
- **React:** the React Compiler is on, so no `useMemo`, `useCallback` or `memo` by hand. The linter must have nothing to say.
- **Server:** answers with status 5xx go through `internalError` or `upstreamError`, never with the text of the error. Every goroutine runs through `internal/safe`. Whatever a client may choose has a limit.
- **Tests** belong next to the logic. Logic without an interface lives in `frontend/src/lib` and `backend/internal/models`.

## Before you open a pull request

```bash
cd frontend && npm run check && npm run lint && npm test && npm run build
```

```bash
cd backend && gofmt -l . && go vet ./... && go test ./...
```

`gofmt -l .` must print nothing. The same runs for every pull request, together with the tests against a database.

## Your contribution and the license

Fulmio is free software under the AGPL, version 3 or later. It is also meant to be sold one day, for example in app stores or to companies that cannot use the AGPL. That only works if the rights to every part are clear, so please read this before you open a pull request.

**What stays yours.** You keep the copyright of what you wrote and may use it anywhere else, in any way.

**What everybody gets.** Your contribution is published under the AGPL, version 3 or later. Nobody can take that back, also not the maintainer.

**What the maintainer gets.** You give [doda1603](https://github.com/doda1603), the maintainer of Fulmio, a non-exclusive right to use your contribution, without limits in time or place, free of charge and irrevocable. It covers copying, changing, publishing and distributing it as part of Fulmio or of what grows out of it, for money as well, and under other terms than the AGPL, such as those of app stores, commercial licenses or a later license of the project. It includes patents of yours that your contribution cannot be used without. The maintainer may pass this right on, for example to a company that carries on with Fulmio, and may grant others rights based on it.

**What you confirm.** You wrote the contribution yourself, or you have the right to give it away like this. If you made it at work, your employer agrees. Code from others is named in the pull request, with its source and license.

There is no pay for contributions, also not if Fulmio earns money.

You agree by ticking the box in the pull request. Without it, a contribution cannot be merged. If you do not want to agree, an issue that describes the problem or the idea helps just as much.
