# AlternativeTo — текст листинга (готов к вставке)

**Статус:** текст готов. Публикация — за основателем (нужен его аккаунт; листинга нет, проверено 2026-11-13 в My Submissions).
**Куда:** alternative.to → Submit new application.
**Язык:** английский (площадка англоязычная).

---

## Поля формы

**Application name:** LocalJSON

**Website URL:** https://localjson-black.vercel.app/

**Short description (коротко, до ~100 символов):**

> Format, map and compare JSON entirely in your browser. No uploads, no server.

**Full description:**

> LocalJSON is a privacy-first JSON toolkit that runs entirely client-side: format, map vendor payloads to your schema, diff two JSON documents structurally, and convert JSON to CSV — without the data ever leaving your browser tab.
>
> Most online JSON tools ship your paste to their server for "processing". For throwaway test fixtures that is annoying; for the API responses, config files and customer records people actually paste into these tools, it is a leak waiting to happen. LocalJSON has no upload path at all — the whole tool is one HTML page, so there is nothing to send your data to. It parses the messy real-world inputs (unquoted keys, single quotes, trailing commas, wrapped quotes, escaped JSON) that strict parsers reject.
>
> The web app is free. A $5 lifetime Pro license adds a standalone offline HTML version for air-gapped or fully offline work — a single file with no CDN, no analytics and no network calls, audited at build time.

**Platform(s):** Web / Online, Self-Destructing? — выбрать: **Web**, **Windows** (offline kit работает в браузере, но файл открывается локально; можно отметить Web only, если сомнительно).

**Tags / Categories:** JSON, JSON Formatter, Developer Tools, Data Processor, Privacy-Focused, JSON Viewer, CSV Converter

**License model:** Freemium (free web app + one-time paid Pro license)

**Screenshots (2–3):**
- blog/assets/json-formatted-tree-view.png — tree view
- blog/assets/vendor-mapping-pipeline-comparison.png — mapping
- blog/assets/visual-json-comparison-view.png — diff

**Proprietary section:** Proprietary (source-visible repo: https://github.com/stmooooore-lang/localjson)

---

## Что НЕ писать

- Не обещать «open source» без проверки лицензии — в репозитории нет LICENSE-файла.
- Не указывать Windows/Mac/Linux как нативные платформы: это веб-инструмент (offline kit — тот же HTML-файл).
