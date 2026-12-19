# LocalJSON

**Format, map, and clean JSON data 100% in your browser. No uploads, no server, no account.**

LocalJSON is a privacy-first JSON toolkit that runs entirely client-side: paste data, work with it, close the tab. Nothing leaves the browser — there is no backend to send it to.

🌐 **[localjson-black.vercel.app](https://localjson-black.vercel.app/)** · Español: [/es/](https://localjson-black.vercel.app/es/)

## What it does

| Tool | What you get |
|---|---|
| **JSON Formatter** | Pretty-print / minify with configurable indent, syntax-highlighted tree view |
| **JSON Mapper** | Map vendor payloads to your schema: rename keys, drop fields, retype values, flatten nesting — declaratively |
| **JSON Compare** | Structural diff of two payloads: shows what actually changed, not what re-ordered |
| **JSON → CSV** | Flatten nested arrays/objects into clean CSV rows |
| **Schema / Validation** | Infer a schema from data, spot type drift across records |

Everything runs on `localStorage` and in-memory state. The Pro tier (lifetime license key) adds offline kits, deeper mapping rules and bulk operations — see [the Pro page](https://localjson-black.vercel.app/).

## Why client-side

B2B payloads are confidential by definition — customer records, payments, internal IDs. A tool that requires pasting them into a web form is a tool your security team will not approve. LocalJSON has no upload endpoint, so there is nothing to approve: the data never leaves the tab.

## For developers

- **Blog** — practical guides on JSON tooling: [localjson-black.vercel.app/blog/](https://localjson-black.vercel.app/blog/)
- **ES blog** — same content in Spanish, translated per-article as they are published
- **Offline Pro kits** — buyers get a fully self-contained HTML app (no CDN, no analytics, no network calls at all), built by [`bin/make-offline-packages.mjs`](bin/make-offline-packages.mjs) with a telemetry audit on every build

## Repo layout

```
index.html          the app (single page, EN/ES via i18n)
es/                 Spanish homepage
blog/               articles + generator (bin/build-blog.mjs)
scripts/            indexing bots: GSC URL Inspection + Bing submission,
                    unified ledger in state/index-ledger.json
bin/                article generator, blog builder, screenshot tool,
                    offline-package builder
acceptance/         blog validation suite (node acceptance/blog-check.mjs)
.github/workflows/  weekly article publish, indexing bots, blog build
```

## Running locally

No build step for the app itself — open `index.html`. Tests and builders:

```bash
node acceptance/blog-check.mjs   # validate blog output
node bin/build-blog.mjs          # rebuild blog pages + sitemap (idempotent)
node test-ledger.cjs             # indexing ledger/report suite (13 checks)
node test-run.cjs                # GSC bot suite (12 checks)
```

## License

The web app is free to use. The offline Pro kits are distributed to buyers via [Lava.top](https://app.lava.top) — see `INSTRUCTIONS.txt` inside each kit.
