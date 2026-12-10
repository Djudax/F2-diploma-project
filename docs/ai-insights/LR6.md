# ЛР №6. ERD, OpenAPI, алгоритми, інтеграційний аудит

Захист: 5 хв. Максимум: 8 балів.

Фінальні артефакти: [docs/2_design.md](../2_design.md) (у фінальній нумерації ЛР7: 2.7 ERD, 2.5 API, 2.8 алгоритми, 2.9 аудит), [docs/api/openapi.yaml](../api/openapi.yaml).

## Завдання 1. Модель даних (PostgreSQL 16)

### ЧЕРНЕТКА

```text
erDiagram
  USER ||--o{ REPOSITORY : owns
  REPOSITORY ||--o{ ANALYSIS_RUN : has
  ANALYSIS_RUN ||--o{ FILE_METRIC : has
  FILE_METRIC ||--o{ CLASS_METRIC : has
  REPOSITORY ||--o{ QUALITY_GATE_POLICY : has
  ANALYSIS_RUN { int id PK  varchar status  varchar sha  float tdi }
  FILE_METRIC { int id PK  int run_id FK  text path  float cc  float halstead }
  QUALITY_GATE_POLICY { int id PK  int repo_id FK  float threshold }
```

### Звіт ШІ-аудитора даних (промпт «Data Layer Reviewer» – дослівно, СУБД: PostgreSQL 16)

1. **3NF:** `QUALITY_GATE_POLICY.threshold` – один поріг на кілька різних правил (неатомарне значення за змістом); результат Quality Gate не має окремої сутності – буде дублюватися в `ANALYSIS_RUN`.
2. **Цілісність:** зв'язок REPOSITORY–POLICY 1:M суперечить SRS-FUN-15 (одна активна політика); відсутні `QualityGateResult`, `AuditLog`, `User` без атрибутів.
3. **Типи:** `int id` – передбачувані ідентифікатори (IDOR), у SRS – UUID; `varchar sha` без довжини → `CHAR(40)`; `float tdi` → `NUMERIC(5,2)`; `varchar status` → ENUM; `text path` → `VARCHAR(1024)`.
4. **Індекси:** UNIQUE `(repository_id, commit_sha)` для ідемпотентності; `delivery_id` UNIQUE; `(repository_id, finished_at DESC)` для історії; `(run_id, hotspot DESC)`.
5. **Gap:** `created_at/updated_at`, `deleted_at` (soft delete репозиторію), `version` для оптимістичного блокування політики, `attempt` для повторних спроб, зашифровані токени.

### Виправлення

8 сутностей (User, Repository, AnalysisRun, FileMetric, ClassMetric, QualityGatePolicy, QualityGateResult, AuditLog); UUID для доменних сутностей, BIGINT identity для масових таблиць метрик; ENUM для статусів; NUMERIC для TDI/hotspot; CHECK-обмеження; план індексування (Таблиця 2.5). Денормалізація `analysis_runs.tdi` обґрунтована побудовою графіка історії.

## Завдання 2. API-контракт (OpenAPI 3.0.3, YAML)

### ЧЕРНЕТКА

```yaml
openapi: 3.0.0
info: { title: TDCS, version: '1' }
paths:
  /api/v1/get_repos:
    post:
      responses:
        '200': { description: ok }
  /api/v1/runRepoAnalysis:
    post:
      requestBody:
        content:
          application/json:
            schema: { type: object, properties: { repo_id: { type: integer } } }
      responses:
        '200': { description: ok }
```

### Звіт ШІ-аудитора API (промпт «API Reviewer» – дослівно)

1. Синтаксис: відсутні `components`, схеми відповідей; `requestBody.required` не вказано.
2. REST: `POST /get_repos` → `GET /repositories`; дієслово в шляху `runRepoAnalysis` → `POST /repositories/{repositoryId}/analysis-runs` з 202 Accepted (асинхронна операція); `repo_id: integer` суперечить UUID.
3. Помилки: не описано 400/401/403/404/409/422/429; немає єдиного формату помилки.
4. Безпека: відсутні `securitySchemes`; webhook без підпису; мутуючі запити без захисту від CSRF при cookie-автентифікації; немає пагінації.

### Виправлення

20 операцій; `securitySchemes`: `cookieAuth` (JWT у cookie) та `githubSignature` (HMAC); `X-CSRF-Token` для мутуючих запитів; Problem Details (RFC 9457); пагінація `page/limit ≤ 100`; `If-Match` + 412 для політики; обмеження `pattern`, `minimum/maximum`, `maxLength`, `additionalProperties: false`. Валідність підтверджено `openapi-spec-validator` (результат: «OpenAPI valid»).

## Завдання 3. Алгоритми (блок-схеми)

### ЧЕРНЕТКА

> Алгоритм 1: проходимо по всіх файлах, якщо файл парситься, то для кожного класу рахуємо WMC, DIT, NOC, CBO, LCOM. Алгоритм 2: TDI = середнє нормованих метрик, hotspot = складність * кількість комітів. Алгоритм 3: якщо TDI більше порогу або TDI виріс більше ніж на дельту – FAILED, інакше PASSED, потім відправляємо статус у GitHub, якщо помилка – пробуємо ще раз.

### Звіт ШІ-нормоконтролера (промпт «Algorithm & Flowchart Auditor» – дослівно)

1. Нормоконтроль: немає оператора `:=`; умови сформульовані розмовно («якщо файл парситься»); відсутні індекси `Files[i]`, `Classes[k]`.
2. Edge cases: Алг.1 – цикл наслідування (`class A(B)`, `class B(A)`) дає нескінченний цикл при обчисленні DIT; SyntaxError не оброблено. Алг.2 – ділення на нуль при `Σ sloc = 0`, `max churn = 0`; hotspot не нормований (необмежений діапазон). Алг.3 – «пробуємо ще раз» без ліміту спроб і затримки (ризик нескінченного циклу); не описано відсутність базового коміту; немає загального тайм-ауту.
3. Видано структуру блоків: Термінатор → Ввід → Процес (`:=`) → Рішення (`AND/OR`) → Вивід → Термінатор.

### Виправлення

- Алг.1: `Visited` + ліміт глибини 50; пропуск файлів > 1 MB та з SyntaxError (`Skipped`).
- Алг.2: явні формули з вагами 0.30/0.20/0.20/0.15/0.15, нормування `min(1, x / T)`; перевірки `F = 0`, `SumS = 0`, `CCmax = 0 OR ChurnMax = 0`; hotspot ∈ [0; 1].
- Алг.3: `attempt < 3`, затримка `2^attempt`, розрізнення 429/5xx (повтор) і 4xx (без повтору); `Delta := NULL` без базового запуску; `Deadline := started_at + 600 с` → `TIMED_OUT`.
- Схеми виконано в Mermaid `flowchart TD` (термінатор `([ ])`, ввід/вивід `[/ /]`, рішення `{ }`); синтаксис перевірено парсером mermaid@11.

## Завдання 4. Інтеграційний аудит

### Звіт ШІ-валідатора (промпт «Data & Logic Gatekeeper» – дослівно)

| Розбіжність | Виправлення |
| --- | --- |
| Алг.3 оперує станом `TIMED_OUT`, ENUM у БД мав лише `QUEUED/RUNNING/DONE/ERROR` | ENUM `run_status` = OpenAPI `RunStatus` = 5 значень |
| Алг.3 записує результат публікації, в БД поля немає | Додано `publish_status` (ENUM) і `published_at`; у OpenAPI – `PublishStatus` |
| OpenAPI `tdi_delta` без `nullable`, Алг.3 допускає `NULL` | `nullable: true`; у БД `NUMERIC(6,2) NULL` |
| Алг.3 використовує `policy.version`, у результаті немає версії | Додано `quality_gate_results.policy_version` |
| `attempt` у БД без обмеження, Алг.3 – максимум 3 | `CHECK (attempt BETWEEN 0 AND 3)`, OpenAPI `maximum: 3` |

**Production Readiness Report:** Showstoppers відсутні; таблиця узгодженості типів – підрозділ 2.9.

## Завдання 5. Git

```bash
git checkout feature/chapter2-architecture
git add docs/api docs/2_design.md docs/README.md
git commit -m "docs: complete chapter 2 data models, API specs and mathematical algorithms"
git push origin feature/chapter2-architecture
```

**Опис PR:**

> Спроєктовано шар даних ERD (8 сутностей, 3NF, план індексів) у Mermaid; створено OpenAPI 3.0.3 контракт (20 операцій, JWT cookie, HMAC webhook, Problem Details); зафіксовано логіку 3 критичних алгоритмів за правилами нормоконтролю (`:=`, `AND/OR`, індекси); конфлікти інтеграції усунено (Production Readiness Report).

## Пітч (5 хв)

1. (0:00–1:15) ERD: сутності, PK/FK, ENUM, індекси, чому UUID.
2. (1:15–2:15) OpenAPI: ресурси, 202 для асинхронних операцій, `securitySchemes`, 4xx/5xx.
3. (2:15–4:00) Алгоритми: формули CK/TDI/hotspot; edge cases – цикл наслідування, ділення на нуль, ліміт спроб і тайм-аут.
4. (4:00–5:00) Таблиця узгодженості типів; PR, рендер схем у GitHub.

## Самоперевірка

| Завдання | Стан |
| --- | --- |
| 1 (2 б) | Виконано |
| 2 (2 б) | Виконано, валідовано |
| 3 (2 б) | Виконано |
| 4 (1 б) | Виконано |
| 5 (1 б) | Виконано локально; push, PR |

## Діаграми лабораторної роботи

Джерело діаграм (Mermaid) – [2_design.md](../2_design.md); нижче – рендер у PNG.

### ERD бази даних

![ERD бази даних](../diagrams/erd.png)

### Алгоритм 1 – розрахунок CK-метрик

![Алгоритм 1 – розрахунок CK-метрик](../diagrams/alg-ck-metrics.png)

### Алгоритм 2 – TDI та hotspot

![Алгоритм 2 – TDI та hotspot](../diagrams/alg-tdi-hotspot.png)

### Алгоритм 3 – Quality Gate

![Алгоритм 3 – Quality Gate](../diagrams/alg-quality-gate.png)
