# LocalJSON — Backlog

## Высокий

- [ ] **Аудит EN/ES архивов** — проверить содержимое localjson.zip и
  localjson-es.zip после всех правок.
- [ ] **Аудит индексации в поисковиках** — проверить Google Search Console, Bing Webmaster Tools и Яндекс.Вебмастер. Убедиться, что страницы индексируются, нет ошибок сканирования, и настроен канонический домен (Vercel).
- [ ] **Аудит мультиязычного SEO** — проверить корректность hreflang (en, es, x-default), canonical-тегов на / и /es/, а также убедиться, что переключение языка работает без принудительных редиректов.

## Средний

- [ ] **Product Hunt: поддержка листинга** — обновлять описание, добавлять Changelog, собирать upvotes. Листинг активен (SPEC.md:99).
- [ ] **Core Web Vitals** — ~~измерено 2026-11-12 через Lighthouse CI, см. раздел «Закрыто 2026-11-12»~~.
- [ ] **Исправление ошибок GSC** — исправить ошибки покрытия/индексации в Google Search Console.
- [ ] **Запрос индексации обновлённых страниц** — запросить индексацию для /index.html и новых страниц блога (квота GSC).
- [ ] **Индексация URL из sitemap** — убедиться, что все URL из sitemap.xml проиндексированы.
- [ ] **Добавление в каталоги JSON-инструментов** — Product Hunt (листинг активен), Indie Hackers (листинга нет — 404), AlternativeTo (**листинга нет** — проверено основателем в My Submissions 2026-11-13), остальные каталоги.
- [ ] **Testimonials / Social Proof** — собрать реальные отзывы, комментарии PH, скриншоты пользователей; добавить логотипы с разрешения.
- [ ] **Собрать 3 реальных отзыва (Twitter, Reddit, PH) после запуска и добавить блок на главную.**
- [ ] **Испанский checkout** — обновить ссылку покупки Lava.top для ES версии (LocalJSON_Pro_Documentation_and_License_Key_es.html).

## Низкий

- [x] **Инди Хакерс: найти старые посты и обновить листинг** — **выполнено 2026-11-12**: листинга `indiehackers.com/product/localjson` не существует (404), обновлять нечего; написан новый черновик `marketing/indie-hackers-draft.md`. Бриф `tasks/indie-hackers-post.md`.
- [x] **Проверить личный кабинет основателя на AlternativeTo на предмет загруженной оффлайн-версии** — **выполнено 2026-11-13**: основатель открыл My Submissions, **листинга LocalJSON на AlternativeTo нет**. Гипотеза 2026-11-13 (DECISIONS) закрыта как опровергнутая: «правила площадки запрещают ссылки в описании» остаются верны, но публикации не было никогда. Записи приведены к факту: `SPEC.md` §7, `MARKETING-PLAN.md`, `BACKLOG.md` (каталоги). Единственный пункт загрузки оффлайн-версии по-прежнему — Lava.top.
- [ ] **Написать README.md как витрину репозитория** — GitHub сейчас отображает покупательскую инструкцию «Thank you for your purchase!» как README репозитория; у публичного входа в проект нет описания продукта и ссылок на сайт. Частично снято 2026-11-13: `README.txt`/`README_es.txt` переименованы в `INSTRUCTIONS.txt`/`INSTRUCTIONS_es.txt`, чтобы покупательские заметки не притворялись README проекта. Осталось написать сам `README.md`. Внесено 2026-11-12 из `MARKETING-PLAN.md`.
- [x] **Починить или удалить `write_spec.py`** — **выполнено 2026-11-13**: файл был повреждён (дублирование строк вплоть до невалидного содержимого), переписан целиком на чистый шаблон без `/offline/ (future)`, `/activate/ (future)` и TODO про каталоги. Повторный запуск возвращает в `SPEC.md` только исправленные записи.
- [ ] **Email-база** — если каналы покажут результат.
- [ ] **Backlink strategy** — сейчас только пассивные каталоги.
- [ ] **Обновление SPEC.md**: убрать осиротевший хвост «Phase 5:
  Performance & UX» в конце файла.

## Закрыто 2026-10-07 и 2026-10-08

- [x] i18n EN/ES паритет 90 ключей
- [x] Переключатель языков работает
- [x] ES offline package локализован
- [x] .vercelignore — закрыты публичные архивы, документы, bin/
- [x] ES URL в index.html через i18n
- [x] EN/ES Lava продукты актуальны
- [x] GSC-прогон — SEO работает технически
- [x] Отдельный URL /es/ с генератором (SEO)
- [x] seo-check.mjs выровнен под новый hreflang
- [x] ES meta (title, description, og) переведены

## Закрыто 2026-10-27 (текущий спринт)

- [x] **Автоматизация блога** — Gemini API, GitHub Actions (еженедельно), Playwright скриншоты, авто-публикация (коммиты 43ed777, 67ec864, 88f6e06, f034d97, 1b04457, 4972c8d, 7e41acf, 86dcad0, b898c51, 57a2ab3, 6880cdb, cccf123).
- [x] **Восстановление Pro-версии** — сохранение ключа в localStorage (localjson_pro_key), подсказка в модалке, инструкция на странице документации (EN/ES) (коммит 420ce18).
- [x] **SEO-связка главной и блога** — ссылка Blog в футере (и /es/), блок «What's New / Novedades» с последними 3 записями и ссылкой на /blog/ (коммиты 6880cdb, 4346ac6, cccf123).
- [x] **Удаление Reddit из стратегии** — удалён из BACKLOG, SPEC, добавлена запись в DECISIONS (коммит e5d87e7).
- [x] **Обновление статуса Product Hunt** — статус изменён на «поддержка листинга», добавлен Changelog (коммит d854deb).
- [x] **P0 фиксы /es/** — twitter:url, ссылка «Inicio» в футере, таблица Free vs Pro полностью на испанском (уже было в коммите 36476d7; подтверждено после регенерации /es/).

## Закрыто 2026-11-03 … 2026-11-07

- [x] **noindex для страниц документации** — meta robots + X-Robots-Tag в vercel.json, URL убраны из sitemap.xml (коммит 6feda0b).
- [x] **Perf блога** — width/height/loading/decoding у `<img>` в генераторе, Cache-Control на год для /blog/assets/ (коммит da1c505).
- [x] **Hacker News исключён** — временная блокировка Show HN для новых аккаунтов; маркетинговые черновики переведены на dev.to (коммиты 9c603a3, 71ab88c).
- [x] **dev.to: первая статья опубликована** (2026-11-04, коммит 10d74c1).
- [x] **Умная очередь GSC + IndexNow** — `scripts/pick-url.js` с кнопками «Готово/Квота», `state/gsc-queue.json`, `scripts/submit-indexnow.mjs`, шаги в обоих воркфлоу (коммит bb72e6e).
- [x] **Правки бота: кликабельная ссылка на GSC + исчезающие кнопки** (коммит 01736df).
- [x] **JSON-LD Offer с price** — исправлены ошибки GSC «Product snippets» / «Merchant listings» на EN и /es/ (коммит 01736df).
- [x] **Удаление легаси-брифов из корня** — i18n-refactor-task.md, seo-foundation-task.md, remove-debug-js-task.md (коммит 76f63ae).
- [x] **UX бота Telegram: копируемый URL + отклик на кнопки** — HTML `<code>` для целевого URL, тост через `answerCallbackQuery` с текстом, `editMessageText` заменяет сообщение и снимает клавиатуру (коммиты e3f58a9, 7ebb8d4, 50ec575).
- [x] **Внутренние ссылки в футере** — `Documentation` и `Offline Version` уже стоят в футере `index.html` (строки 771-772). Задача снята: ссылалась на несуществующую страницу `/activate/`, которую аудит 2026-11-11 признал ошибкой спеки (см. SPEC.md §6).
- [x] **Архив брифов `fix-and-polish` и `fix-ux`** — оба выполнены (правки в `index.html`, все 16 требований проверены, `final-polish-check.mjs` проходит). Перенесены из `tasks/` в `docs/archive/` как история, чтобы открытые брифы не смешивались с выполненными.
- [x] **Гибрид ботовых сообщений: сырой URL + отклик** — GSC-ссылка печатается текстом (`&` экранируется в `&amp;` под HTML-режимом), тост через `answerCallbackQuery` с текстом и `editMessageText` со снятой клавиатурой (коммит 50ec575).

## Закрыто 2026-11-12

- [x] **Core Web Vitals измерены (Lighthouse CI)** — `lighthouserc.json` + `.github/workflows/lighthouse-ci.yml` (weekly + `workflow_dispatch`, НЕ на каждый пуш). Замерены три URL: `/`, `/es/`, `/blog/json-formatter-online/`. Цифры базлайна — в `SEO-PLAN.md` §9 (LCP 1034–1093 / 841–892 / 871–879 мс; TBT 659–970 / 164–175 / 78–109 мс; CLS 0.00 на всех трёх). Внимание: цифры раннего локального замера под песочницей (LCP 1.96/3.13/2.84 с, TBT 3.27/3.44/3.47 с) были завышены в 5–6× и здесь не приводятся как базлайн — см. `DECISIONS.md` 2026-11-12, п.4. `@lhci/cli` добавлен в devDependencies (пинит lighthouse 13.6.0) — сайт по-прежнему без build step. Бриф `tasks/lighthouse-ci.md`, принят 2026-11-12.
- [x] **Инди Хакерс: разведка + черновик поста** — листинга `indiehackers.com/product/localjson` не существует (**404**, проверено 2026-11-12 пятью способами); обновлять нечего, поэтому написан новый черновик в `marketing/indie-hackers-draft.md`. Запись в SPEC.md про «Active listing (confirmed by owner)» исправлена. Бриф `tasks/indie-hackers-post.md`, принят 2026-11-12.

## Закрыто 2026-11-13 … 2026-11-15

- [x] **GSC-01 — выгрузка состояния индексации через Search Console API** — `scripts/gsc-check.mjs` (ESM, ноль зависимостей): JWT на встроенном `node:crypto`, обмен на access-токен, `urlInspection/index:inspect` по каждому URL sitemap, вердикт PASS/NEUTRAL/FAIL + `coverageState`. Retry 3× с backoff, AbortController 30 с, явная ошибка при отсутствии кред, `--json`/`--out`/`--fail-on-error`, проверка владения свойством. Первый реальный прогон в CI 2026-11-12 (7 URL: 4 PASS, 3 NEUTRAL). Важно: публичного эндпоинта «Coverage report» в Search Console API **не существует** — требование брифа выполнено через URL Inspection API; зафиксировано в `DECISIONS.md`.
- [x] **Бот перестал напоминать о уже проиндексированных страницах** — в `scripts/pick-url.js` перед выбором URL вызывается GSC-фильтр: все URL из `state/gsc-queue.json` проверяются через API, страницы с вердиктом PASS и `coverageState` «Submitted and indexed»/«Indexed» удаляются из очереди, остаются только не в индексе. Подтверждено в продакшене: очередь сократилась с 6 URL до 2 (`compare-json-files`, `map-vendor-json` — ровно те, что GSC называет «Discovered - currently not indexed»).
- [x] **Бот: отклик кнопок и живучесть состояния** — `answerCallbackQuery` с текстом тоста «✅ Принято!» уходит первым, затем `editMessageText` заменяет сообщение и снимает клавиатуру; воркфлоу коммитит очередь тремя попытками с `git pull --rebase` при non-fast-forward; `state.lastSentDate` пишется только после успешной отправки, напоминание — одно утром по `Europe/Madrid`. Воркфлоу `daily-index-reminder.yml` зелёный (автокоммиты `ffdf16c`, `188b299`).
- [x] **Наведение порядка в файлах репозитория** — `write_spec.py` переписан; `README.txt` → `INSTRUCTIONS.txt`, `README_es.txt` → `INSTRUCTIONS_es.txt`; `marketing/devto-post.md` → `marketing/devto-post-2.md` (не дубль опубликованной статьи); AlternativeTo зафиксирован как не опубликованный (`SPEC.md` §7, `MARKETING-PLAN.md`, `BACKLOG.md`, `DECISIONS.md`).

## Отменено решением основателя

- **Тестовый покупательский флоу end-to-end** — ОТМЕНЕНО 2026-11-11. Нет бюджета на тестовые покупки, Pro-режим подтверждён в браузере основателя, механизм `?auth=success` проверен как живой. Не тратим деньги ради галочки в чек-листе.
- **Архив брифов** — решения об архивации и таск-структуре здесь не требуется: в `tasks/` остались только три актуальных брифа (GSC API, Lighthouse CI, Indie Hackers).
