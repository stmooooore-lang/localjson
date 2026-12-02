#!/usr/bin/env python3
# patch-docs.py - the document half of the accepted 2026-11-29 plan that was
# lost when the /tmp bundle was wiped by the sandbox. Anchors are taken from
# origin/main as of commit 5a51abe (2026-12-01) and re-checked before every
# replacement: a missing or moved anchor stops the run before anything is
# written.
#
# Documents are replaced line-by-line with a content check, because long lines
# are easy to mistype and a wrong anchor in a strategy document is worse than
# no document change.
import io
import sys

DOCS = sys.argv[1] if len(sys.argv) > 1 else '.'
PREFIX = DOCS if DOCS.endswith('/') else DOCS + '/'


def replace_line(path, lineno, must_contain, new_text):
    """Replace the line at 1-based lineno, but only if it still says what we
    think it says."""
    full = PREFIX + path
    lines = io.open(full, encoding='utf-8').read().split('\n')
    idx = lineno - 1
    if idx >= len(lines):
        print('PATCH FAIL %s:%d: file has only %d lines' % (path, lineno, len(lines)))
        sys.exit(1)
    if must_contain not in lines[idx]:
        print('PATCH FAIL %s:%d: expected %r, found %r' % (path, lineno, must_contain, lines[idx][:80]))
        sys.exit(1)
    lines[idx] = new_text
    io.open(full, 'w', encoding='utf-8').write('\n'.join(lines))
    print('  patched %s:%d -> %r' % (path, lineno, new_text[:60]))


def replace_exact(path, old, new, label):
    full = PREFIX + path
    s = io.open(full, encoding='utf-8').read()
    n = s.count(old)
    if n != 1:
        print('PATCH FAIL %s [%s]: expected 1, found %d' % (path, label, n))
        sys.exit(1)
    io.open(full, 'w', encoding='utf-8').write(s.replace(old, new, 1))
    print('  patched %s [%s]' % (path, label))


def append(path, text, heading):
    full = PREFIX + path
    s = io.open(full, encoding='utf-8').read()
    if heading in s:
        print('SKIP %s: %s already present' % (path, heading))
        return
    if not s.endswith('\n'):
        s += '\n'
    io.open(full, 'w', encoding='utf-8').write(s + text)
    print('  appended %s' % path)


# --- 1. SEO-PLAN: the KPI instrument must survive the GA decision -----------
replace_line(
    'SEO-PLAN.md', 114, 'Мониторинг:',
    '- **Мониторинг:** Vercel Analytics (реферальные источники: dev.to, IH, каталоги), '
    'GSC (покрытие/позиции целевых запросов по Google), Bing Webmaster API `GetQueryStats` '
    '(Bing/DDG/Yahoo). GA4 как инструмент KPI не используется.')

# --- 2. SPEC: GA4 becomes a web/offline distinction -------------------------
replace_exact(
    'SPEC.md', '- GA4: G-ZV5DKDT69T',
    '- GA4 (только веб): G-ZV5DKDT69T — офлайн-комплекты Pro не содержат аналитики (см. §12)',
    'GA4 line')

append(
    'SPEC.md',
    '''
## 12. Телеметрия: веб и офлайн-комплект (2026-11-29, применено 2026-12-01)

| | Веб-версия | Офлайн-комплект Pro |
| --- | --- | --- |
| GA4 (`G-ZV5DKDT69T`) | есть | **нет** |
| Сетевые запросы при открытии | GA4 + self-references | **ни одного** |
| Третья сторона по действию пользователя | — | форма поддержки в документации (Formspree), только по отправке формы |
| Кто проверяет | — | покупатель: DevTools → Network пусто |

Сборка офлайн-комплектов: `node bin/make-offline-packages.mjs` — снимает GA4,
пересобирает `localjson.zip` и `localjson-es.zip`, падает с exit 1, если
остаётся след аналитики или автоматический сетевой вызов.
''', '## 12. Телеметрия')

# --- 3. MARKETING-PLAN: renamed dev.to draft --------------------------------
replace_exact(
    'MARKETING-PLAN.md', '`marketing/devto-post.md`', '`marketing/devto-post-2.md`',
    'dev.to draft filename')

# --- 4. BACKLOG: scope of the GA4 cleanup ------------------------------------
replace_line(
    'BACKLOG.md', 21, 'Заменить GA4',
    '- [ ] **Уборка GA4 в офлайн-комплектах Pro** — уточнение решения 2026-11-17 от 2026-11-29: '
    'веб-версию (включая шаблон блога и статьи) **не трогаем**, аналитика остаётся; '
    'из офлайн-комплектов покупателя GA4 убран, архивы пересобраны, сборщик '
    '`bin/make-offline-packages.mjs` аудирует отсутствие сетевых вызовов. '
    'Гипотеза «TBT главной из-за GA4» по-прежнему не измерена. Бриф `tasks/vercel-analytics.md`.')

# --- 5. DECISIONS: the day's record -----------------------------------------
append(
    'DECISIONS.md',
    '''
## 2026-12-01. Уборка GA4 — только офлайн-комплекты; событийная очередь GSC; Bing-фактчекинг; переоценка публикаций

- **Уточнение решения 2026-11-17 по GA4:** веб-версию не трогаем (аналитика остаётся),
  из офлайн-комплектов Pro GA4 убран, архивы пересобраны. Обоснование основателя:
  галочка тарифа «локальная копия не содержит телеметрии» проверяема покупателем сама.
  Инструмент KPI в SEO-PLAN §7 переписан: GA4 больше не источник данных
  (Vercel Analytics + Bing/GSC). На сайте строка тарифа называется Data Safety и
  называет отсутствие телеметрии в скобках у офлайн-версии — правдой это стало
  в тот же коммит, что и очищенные HTML.
- **GSC-очередь стала событийной:** `ASK_EVERY_N_DAYS=3`, `PARK_AFTER_QUOTA=3`,
  URL паркуется после трёх отказов квоты и возвращается автоматически при смене
  coverageState на «Crawled - currently not indexed» (бесплатная инспекция, лимит
  2000/сутки, квоту индексирования не тратит). Оба застрявших URL
  (`compare-json-files`, `map-vendor-json`) запаркованы сразу: месяц ежедневных
  просьб дал только отказы квоты. Пустая/полностью запаркованная очередь = молчание,
  а не сообщение «всё проиндексировано».
- **Bing — отдельный механизм, не копия Google:** `scripts/bing-index.mjs`
  отправляет URL через `SubmitUrlBatch` в пределах опубликованной квоты
  (`GetUrlSubmissionQuota`, проверено вживую: 100/сутки), авто-подтверждает страницы
  по показам (`GetPageQueryStats`), а основателю задаёт один вопрос с кнопками
  «Индексирована / Нет / Позже» — потому что публичного API проверки индекса у Bing
  нет. Инструкция начинается со ссылки на вход.
- **Переоценка каналов публикаций по условиям сервисов, не по статистике:**
  Reddit/HN/AlternativeTo — класс низкой видимости, в KPI не входят; IH — порог
  не кармический, а «вовлечённость или платный Plus», поэтому прогрев аккаунта и
  есть канал; прогрев аккаунта вынесен за пределы этого репозитория как актив
  основателя.
- **Найдено по ходу и исправлено:** `escapeHtml` был no-op; `formatDate` писал
  локальную полночь как UTC (дата сдвигалась на день назад в не-UTC поясах и давала
  повторное напоминание в тот же день); оба бота читали `blog/assets/sitemap.xml`
  вместо корневого `sitemap.xml`; `Ask_Window`/порча состояния/`deleteMessage`
  вместо снятия клавиатуры.
''', '## 2026-12-01.')

print('patch-docs.py: done')