# РОЗДІЛ 2. ОБҐРУНТУВАННЯ АРХІТЕКТУРНИХ РІШЕНЬ ТА ПРОЄКТУВАННЯ СИСТЕМИ

Вимоги, що трасуються в цьому розділі, наведено у [srs.md](srs.md); архітектурні рішення – у каталозі [adr/](adr/).

## 2.1. Контекстне та контейнерне моделювання системи (C4 Model)

<a id="diagram-level1"></a>

### 2.1.1. System Context Diagram (Рівень 1)

```mermaid
C4Context
  title TDCS – System Context
  Person(dev, "Developer", "Створює Pull Request, переглядає статус аналізу")
  Person(maint, "Maintainer", "Реєструє репозиторії, налаштовує Quality Gate")
  Person(admin, "Admin", "Керує ролями, переглядає журнал аудиту")
  System(tdcs, "TechDebt Control System", "Аналіз технічного боргу та Quality Gate для Python-репозиторіїв")
  System_Ext(gh, "GitHub", "OAuth, REST API, Webhooks, Status API, Git hosting")
  System_Ext(sonar, "SonarQube", "Опційне джерело метрик")
  Rel(dev, tdcs, "Переглядає метрики", "HTTPS")
  Rel(maint, tdcs, "Налаштовує політики", "HTTPS")
  Rel(admin, tdcs, "Адмініструє доступ", "HTTPS")
  Rel(gh, tdcs, "Доставляє події push / pull_request", "Webhook, HTTPS POST + HMAC SHA-256")
  Rel(tdcs, gh, "Автентифікація, статуси, клонування", "REST / HTTPS, Git over HTTPS")
  Rel(tdcs, sonar, "Імпорт метрик", "REST / HTTPS")
  Rel(dev, gh, "Push, Pull Request", "Git over HTTPS")
```

Система взаємодіє з трьома ролями користувачів ([srs.md, 1.3](srs.md#13-ролі-користувачів-rbac)) та двома зовнішніми системами. GitHub є одночасно джерелом подій (webhook) і приймачем результатів (Status API) – [SRS-FUN-03](srs.md#srs-fun-03), [SRS-FUN-17](srs.md#srs-fun-17). SonarQube – опційна залежність ([SRS-FUN-20](srs.md#srs-fun-20)).

<a id="diagram-level2"></a>

### 2.1.2. Container Diagram (Рівень 2)

```mermaid
C4Container
  title TDCS – Container Diagram
  Person(user, "User", "Developer / Maintainer / Admin")
  System_Ext(gh, "GitHub", "OAuth, REST API, Webhooks")
  System_Ext(sonar, "SonarQube", "Опційно")
  System_Boundary(b, "TechDebt Control System") {
    Container(nginx, "Reverse Proxy", "Nginx 1.27", "TLS termination, статика SPA, CSP, rate limit на рівні IP")
    Container(spa, "Web SPA", "Vue 3, TypeScript, Vite", "Список репозиторіїв, запуски, дашборд, налаштування Quality Gate")
    Container(api, "Backend API", "Python 3.12, FastAPI", "REST API, OAuth2 + JWT, RBAC, прийом webhook")
    Container(worker, "Analysis Worker", "Python 3.12, Celery 5", "Клонування, розрахунок метрик, TDI, hotspot, Quality Gate")
    Container(beat, "Scheduler", "Celery Beat", "Реконсиляція завислих запусків, очищення робочих каталогів")
    ContainerDb(db, "Database", "PostgreSQL 16", "Користувачі, репозиторії, запуски, метрики, політики, аудит")
    ContainerQueue(redis, "Broker / Cache", "Redis 7", "Черга Celery, result backend, лічильники Rate Limiting")
    Container(prom, "Prometheus", "Prometheus 2", "Збір метрик")
    Container(graf, "Grafana", "Grafana 11", "Дашборди моніторингу")
  }
  Rel(user, nginx, "Відкриває SPA, викликає API", "HTTPS")
  Rel(nginx, spa, "Віддає статичні файли", "HTTP / файлова система")
  Rel(spa, api, "Виклики API (через Nginx)", "REST / HTTPS, JSON, JWT cookie")
  Rel(nginx, api, "Проксіювання /api", "HTTP/1.1")
  Rel(gh, nginx, "Webhook", "HTTPS POST")
  Rel(api, db, "Читання / запис", "SQL / TCP 5432 (asyncpg)")
  Rel(api, redis, "Постановка задач, rate limit", "RESP / TCP 6379")
  Rel(worker, redis, "Отримання задач", "RESP / TCP 6379")
  Rel(beat, redis, "Періодичні задачі", "RESP / TCP 6379")
  Rel(worker, db, "Запис метрик і результатів", "SQL / TCP 5432 (psycopg)")
  Rel(worker, gh, "Клонування, Status API", "Git over HTTPS, REST / HTTPS")
  Rel(api, gh, "OAuth2, створення webhook", "REST / HTTPS")
  Rel(worker, sonar, "Імпорт метрик", "REST / HTTPS")
  Rel(prom, api, "Scrape /metrics", "HTTP")
  Rel(prom, worker, "Scrape :9808/metrics", "HTTP")
  Rel(graf, prom, "PromQL-запити", "HTTP")
```

Опис контейнерів та трасування вимог:

| Контейнер | Відповідальність | Вимоги |
|---|---|---|
| Reverse Proxy (Nginx) | TLS, віддача збірки SPA, заголовки CSP і HSTS, обмеження розміру тіла запиту | [SRS-NFR-SEC-05](srs.md#srs-nfr-sec-05) |
| Web SPA (Vue 3, TypeScript) | Інтерфейс користувача: 4 екрани | [SRS-FUN-18](srs.md#srs-fun-18), [SRS-FUN-19](srs.md#srs-fun-19) |
| Backend API (FastAPI) | Автентифікація, RBAC, CRUD репозиторіїв і політик, прийом webhook, постановка задач | [SRS-FUN-01](srs.md#srs-fun-01) – [SRS-FUN-06](srs.md#srs-fun-06), [SRS-FUN-21](srs.md#srs-fun-21), [SRS-FUN-22](srs.md#srs-fun-22) |
| Analysis Worker (Celery) | Аналіз коду, розрахунок метрик, Quality Gate, публікація статусу | [SRS-FUN-07](srs.md#srs-fun-07) – [SRS-FUN-17](srs.md#srs-fun-17) |
| Scheduler (Celery Beat) | Реконсиляція запусків у статусі `QUEUED` > 15 хв | [ADR-001](adr/0001-choice-of-technology.md) |
| Database (PostgreSQL) | Персистентність усіх доменних сутностей | [SRS-NFR-REL-04](srs.md#srs-nfr-rel-04) |
| Broker / Cache (Redis) | Черга задач, Rate Limiting | [ADR-001](adr/0001-choice-of-technology.md), [SRS-NFR-SEC-02](srs.md#srs-nfr-sec-02) |
| Prometheus, Grafana | Метрики та дашборди | [SRS-NFR-OBS-01](srs.md#srs-nfr-obs-01) |

Розділення Backend API і Analysis Worker на окремі контейнери з чергою між ними реалізує рішення [ADR-001](adr/0001-choice-of-technology.md) та забезпечує [SRS-NFR-PERF-02](srs.md#srs-nfr-perf-02).

<a id="diagram-level3"></a>

## 2.2. Компонентне моделювання критичного сервісу системи (C4 Model: Component)

Для декомпозиції обрано контейнер **Analysis Worker** – він містить основне обчислювальне навантаження системи (розрахунок метрик) і координаційну логіку (повторні спроби, тайм-аути, публікація статусу).

```mermaid
C4Component
  title Analysis Worker – Component Diagram
  ContainerQueue(redis, "Redis", "Celery broker")
  ContainerDb(db, "PostgreSQL", "Database")
  System_Ext(gh, "GitHub", "Git hosting, Status API")
  Container_Boundary(w, "Analysis Worker") {
    Component(task, "AnalyzeCommitTask", "Celery task", "Inbound: точка входу, retry policy, time limit")
    Component(dto, "TaskPayload", "Pydantic model", "Валідація аргументів задачі")
    Component(err, "TaskErrorHandler", "Celery signals", "Класифікація помилок: retryable / fatal, перехід статусів")
    Component(orch, "AnalysisOrchestrator", "Application service", "Сценарій аналізу: clone → metrics → TDI → gate → publish")
    Component(ws, "WorkspaceManager", "Python", "Тимчасовий каталог, shallow clone, ліміт розміру, очищення")
    Component(calc, "MetricsCalculator", "Domain service, Strategy", "Halstead + CC (radon), CK-метрики (ast)")
    Component(churn, "ChurnAnalyzer", "Domain service", "Частота змін файлів за 90 днів")
    Component(debt, "DebtScorer", "Domain service", "TDI та hotspot-індекс")
    Component(gate, "QualityGateEvaluator", "Domain service", "Оцінка політики і дельти метрик")
    Component(repo, "Repositories", "SQLAlchemy 2, Unit of Work", "AnalysisRunRepo, MetricRepo, PolicyRepo")
    Component(git, "GitClient", "GitPython, PyDriller", "Клонування та історія комітів")
    Component(ghc, "GitHubStatusClient", "httpx", "Status API, retry 3 × backoff")
    Component(vault, "TokenVault", "cryptography.Fernet", "Розшифрування токена доступу")
    Component(obs, "Telemetry", "prometheus_client, structlog", "Метрики та структуровані логи")
  }
  Rel(redis, task, "Доставка задачі", "RESP / TCP")
  Rel(task, dto, "Валідує аргументи", "виклик функції")
  Rel(task, orch, "Делегує виконання", "DI, інтерфейс IAnalysisService")
  Rel(task, err, "Передає винятки", "Celery signal task_failure")
  Rel(orch, ws, "Готує робочий каталог", "інтерфейс IWorkspace")
  Rel(ws, git, "Клонує репозиторій", "виклик методу")
  Rel(git, gh, "git clone --depth", "Git over HTTPS")
  Rel(orch, calc, "Обчислює метрики", "інтерфейс IMetricsCalculator")
  Rel(orch, churn, "Обчислює churn", "інтерфейс IChurnAnalyzer")
  Rel(churn, git, "Читає історію", "виклик методу")
  Rel(orch, debt, "Обчислює TDI, hotspot", "виклик методу")
  Rel(orch, gate, "Оцінює політику", "виклик методу")
  Rel(orch, repo, "Зберігає результати", "Unit of Work")
  Rel(repo, db, "SQL", "TCP 5432")
  Rel(orch, ghc, "Публікує статус", "інтерфейс IStatusPublisher")
  Rel(ghc, vault, "Отримує токен", "виклик методу")
  Rel(ghc, gh, "POST /statuses/{sha}", "REST / HTTPS")
  Rel(orch, obs, "Метрики, логи", "виклик методу")
```

Шари компонента:

- **Inbound:** `AnalyzeCommitTask`, `TaskPayload`, `TaskErrorHandler` – приймають задачу з черги, валідують аргументи, керують повторними спробами (`autoretry_for`, `retry_backoff=2`, `max_retries=3`) та обмеженням часу (`soft_time_limit=570`, `time_limit=600`) – [SRS-FUN-08](srs.md#srs-fun-08), [SRS-NFR-REL-01](srs.md#srs-nfr-rel-01).
- **Core:** `AnalysisOrchestrator` та доменні сервіси `MetricsCalculator`, `ChurnAnalyzer`, `DebtScorer`, `QualityGateEvaluator`. Доменні сервіси не залежать від SQLAlchemy, Celery чи httpx; залежності передаються через інтерфейси (Dependency Inversion) – [SRS-FUN-10](srs.md#srs-fun-10) – [SRS-FUN-16](srs.md#srs-fun-16).
- **Outbound:** `Repositories` (Unit of Work), `GitClient`, `GitHubStatusClient`, `TokenVault`, `Telemetry` – адаптери до PostgreSQL, Git, GitHub API та Prometheus – [SRS-FUN-17](srs.md#srs-fun-17), [SRS-NFR-SEC-03](srs.md#srs-nfr-sec-03), [SRS-NFR-OBS-01](srs.md#srs-nfr-obs-01).

Вихідний код аналізованого репозиторію не виконується: аналіз здійснюється лише парсингом (`ast.parse`), що виключає виконання стороннього коду у воркері.

## 2.3. Документування архітектурних рішень (Architecture Decision Records)

| ADR | Рішення | Статус |
|---|---|---|
| [ADR-001](adr/0001-choice-of-technology.md) | Celery + Redis як черга задач для асинхронного аналізу (альтернативи: RabbitMQ, Kafka) | Approved |

<a id="erd"></a>

## 2.4. Проєктування та моделювання баз даних

СУБД – PostgreSQL 16. Схема нормалізована до 3NF; агреговані значення `analysis_runs.tdi` та `analysis_runs.total_loc` є свідомою денормалізацією для швидкого побудування графіка історії ([SRS-FUN-18](srs.md#srs-fun-18)) без агрегації по `file_metrics`.

```mermaid
erDiagram
  USERS ||--o{ REPOSITORIES : "owns"
  USERS ||--o{ AUDIT_LOGS : "performs"
  USERS ||--o{ QUALITY_GATE_POLICIES : "updates"
  REPOSITORIES ||--o{ ANALYSIS_RUNS : "has"
  REPOSITORIES ||--|| QUALITY_GATE_POLICIES : "governed by"
  ANALYSIS_RUNS ||--o{ FILE_METRICS : "produces"
  FILE_METRICS ||--o{ CLASS_METRICS : "contains"
  ANALYSIS_RUNS ||--o| QUALITY_GATE_RESULTS : "evaluated as"
  QUALITY_GATE_POLICIES ||--o{ QUALITY_GATE_RESULTS : "applied in"

  USERS {
    uuid id PK
    bigint github_id UK
    varchar login "VARCHAR(39)"
    varchar email "VARCHAR(254) NULL"
    user_role role "ENUM VIEWER, MAINTAINER, ADMIN"
    bytea access_token_enc "Fernet"
    timestamptz last_login_at "NULL"
    timestamptz created_at
    timestamptz updated_at
  }
  REPOSITORIES {
    uuid id PK
    uuid owner_id FK
    bigint github_repo_id UK
    varchar full_name UK "VARCHAR(140)"
    varchar default_branch "VARCHAR(255)"
    bigint webhook_id "NULL"
    bytea webhook_secret_enc "Fernet"
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
    timestamptz deleted_at "NULL, soft delete"
  }
  ANALYSIS_RUNS {
    uuid id PK
    uuid repository_id FK
    char commit_sha "CHAR(40), UK with repository_id"
    char base_sha "CHAR(40) NULL"
    varchar branch "VARCHAR(255)"
    integer pr_number "NULL"
    run_trigger trigger "ENUM PUSH, PULL_REQUEST, MANUAL"
    run_status status "ENUM QUEUED, RUNNING, SUCCEEDED, FAILED, TIMED_OUT"
    smallint attempt "0..3"
    uuid delivery_id UK "X-GitHub-Delivery, NULL"
    integer total_loc "NULL"
    numeric tdi "NUMERIC(5,2) NULL, 0..100"
    varchar error_message "VARCHAR(1000) NULL"
    timestamptz queued_at
    timestamptz started_at "NULL"
    timestamptz finished_at "NULL"
  }
  FILE_METRICS {
    bigint id PK
    uuid run_id FK
    varchar path "VARCHAR(1024), UK with run_id"
    integer loc
    integer sloc
    integer cc_total
    integer cc_max
    numeric halstead_volume "NUMERIC(12,2)"
    numeric halstead_difficulty "NUMERIC(10,2)"
    numeric halstead_effort "NUMERIC(14,2)"
    integer churn_90d
    numeric tdi "NUMERIC(5,2), 0..100"
    numeric hotspot "NUMERIC(5,4), 0..1"
  }
  CLASS_METRICS {
    bigint id PK
    bigint file_metric_id FK
    varchar class_name "VARCHAR(255)"
    integer line_start
    integer wmc
    smallint dit
    smallint noc
    smallint cbo
    smallint lcom "LCOM4"
  }
  QUALITY_GATE_POLICIES {
    uuid id PK
    uuid repository_id FK "UK"
    numeric max_tdi "NUMERIC(5,2)"
    numeric max_tdi_delta "NUMERIC(5,2)"
    smallint max_function_cc
    smallint max_class_cbo
    boolean is_enabled
    integer version "optimistic lock"
    uuid updated_by FK "NULL"
    timestamptz created_at
    timestamptz updated_at
  }
  QUALITY_GATE_RESULTS {
    uuid id PK
    uuid run_id FK "UK"
    uuid policy_id FK
    integer policy_version
    gate_status status "ENUM PASSED, FAILED, ERROR"
    numeric tdi_base "NUMERIC(5,2) NULL"
    numeric tdi_head "NUMERIC(5,2)"
    numeric tdi_delta "NUMERIC(6,2) NULL"
    jsonb violations
    publish_status publish_status "ENUM PENDING, PUBLISHED, PUBLISH_FAILED"
    timestamptz evaluated_at
    timestamptz published_at "NULL"
  }
  AUDIT_LOGS {
    bigint id PK
    uuid actor_id FK "NULL"
    audit_action action "ENUM"
    varchar entity_type "VARCHAR(64)"
    uuid entity_id "NULL"
    jsonb payload
    inet ip
    timestamptz created_at
  }
```

Таблиця 2.1 – План індексування

| Таблиця | Індекс | Тип | Призначення |
|---|---|---|---|
| `users` | `github_id` UNIQUE | B-Tree | Пошук під час OAuth callback |
| `repositories` | `full_name` UNIQUE; `github_repo_id` UNIQUE | B-Tree | Маршрутизація webhook |
| `repositories` | `owner_id WHERE deleted_at IS NULL` | B-Tree (partial) | Список активних репозиторіїв |
| `analysis_runs` | `(repository_id, commit_sha)` UNIQUE | B-Tree | Ідемпотентність запуску ([SRS-FUN-07](srs.md#srs-fun-07)) |
| `analysis_runs` | `delivery_id` UNIQUE | B-Tree | Дедуплікація доставок ([SRS-FUN-05](srs.md#srs-fun-05)) |
| `analysis_runs` | `(repository_id, finished_at DESC)` | B-Tree | Історія метрик і пагінація |
| `analysis_runs` | `(status, queued_at) WHERE status = 'QUEUED'` | B-Tree (partial) | Реконсиляція завислих запусків |
| `file_metrics` | `(run_id, path)` UNIQUE; `(run_id, hotspot DESC)` | B-Tree | Рейтинг hotspot ([SRS-FUN-19](srs.md#srs-fun-19)) |
| `class_metrics` | `file_metric_id` | B-Tree | Вибірка класів файлу |
| `audit_logs` | `(created_at DESC)`; `(actor_id)` | B-Tree | Перегляд журналу; `audit_logs` – append-only |

Обмеження цілісності: `ON DELETE CASCADE` для `file_metrics` → `class_metrics` та `analysis_runs` → `file_metrics`; `ON DELETE RESTRICT` для `users` → `repositories`; `CHECK (tdi BETWEEN 0 AND 100)`, `CHECK (hotspot BETWEEN 0 AND 1)`, `CHECK (attempt BETWEEN 0 AND 3)`, `CHECK (commit_sha ~ '^[0-9a-f]{40}$')`. Політика зберігання: метрики файлів запусків старших 180 діб видаляються періодичною задачею, агреговані значення в `analysis_runs` зберігаються.

## 2.5. Специфікація міжсервісних контрактів (API)

Контракт інтерфейсу Web SPA → Backend API та GitHub Webhooks → Backend API зафіксовано у форматі OpenAPI 3.0.3 у файлі [openapi.yaml](api/openapi.yaml) (20 операцій, схема авторизації `cookieAuth` (JWT), схема `githubSignature` (HMAC SHA-256), уніфікований формат помилок Problem Details RFC 9457, коди 400/401/403/404/409/412/413/422/429/502). Валідність контракту перевіряється `openapi-spec-validator`.

Ключові операції:

| Операція | Призначення | Вимоги |
|---|---|---|
| `POST /webhooks/github` | Прийом подій, повертає 202 | [SRS-FUN-04](srs.md#srs-fun-04) – [SRS-FUN-06](srs.md#srs-fun-06) |
| `POST /repositories` | Реєстрація репозиторію і створення webhook | [SRS-FUN-02](srs.md#srs-fun-02), [SRS-FUN-03](srs.md#srs-fun-03) |
| `GET /analysis-runs/{runId}` | Стан запуску та результат Quality Gate | [SRS-FUN-16](srs.md#srs-fun-16) |
| `PUT /repositories/{repositoryId}/quality-gate-policy` | Оновлення порогів з `If-Match` | [SRS-FUN-15](srs.md#srs-fun-15) |
| `GET /repositories/{repositoryId}/metrics/history` | Дані дашборду | [SRS-FUN-18](srs.md#srs-fun-18) |

<a id="algorithms"></a>

## 2.6. Моделювання логіки критичних вузлів

Нотація: `:=` – присвоювання; `=` – порівняння; логічні оператори `AND`, `OR`, `NOT`; індекси елементів – `Files[i]`, `Classes[k]`, `Methods[k][m]`.

### 2.6.1. Алгоритм 1. Розрахунок CK-метрик через ast

Вхід: `Files[1..F]` – шляхи Python-файлів робочого каталогу. Вихід: `ClassMetrics[1..K]`.

1. `K := 0`; `Index := ∅`.
2. Для `i := 1..F`: якщо `Size(Files[i]) > 1 MB` – пропустити файл; `Tree := ast.parse(Files[i])`; при `SyntaxError` – `Skipped := Skipped ∪ {Files[i]}`, перехід до `i + 1`.
3. Для кожного вузла `ClassDef` дерева: `K := K + 1`; `Classes[K] := (name, bases, methods, attrs, refs)`; `Index[name] := K`.
4. Для `k := 1..K`:
   - `WMC := Σ CC(Methods[k][m])`, `m := 1..M_k`;
   - `DIT := 0`; `p := k`; `Visited := ∅`; поки `Classes[p].bases ≠ ∅ AND Classes[p].bases[1] ∈ Index AND p ∉ Visited AND DIT < 50`: `Visited := Visited ∪ {p}`; `p := Index[Classes[p].bases[1]]`; `DIT := DIT + 1`. Якщо `Classes[p].bases ≠ ∅ AND Classes[p].bases[1] ∉ Index AND Classes[p].bases[1] ≠ "object"` – `DIT := DIT + 1`;
   - `NOC := |{ j : Classes[k].name ∈ Classes[j].bases }|`;
   - `CBO := |(Classes[k].refs ∪ Classes[k].bases) \ ({Classes[k].name} ∪ Builtins)|`;
   - `LCOM := ComponentsCount(G_k)`, де вершини – методи `Methods[k][m]`, ребро між `m1`, `m2` існує, якщо `Attrs(m1) ∩ Attrs(m2) ≠ ∅ OR Calls(m1, m2) OR Calls(m2, m1)`;
   - `ClassMetrics[k] := (WMC, DIT, NOC, CBO, LCOM)`.
5. Повернути `ClassMetrics`, `Skipped`.

```mermaid
flowchart TD
  S(["Початок"]) --> IN[/"Ввід: Files[1..F]"/]
  IN --> I0["K := 0; i := 1"]
  I0 --> C1{"i ≤ F"}
  C1 -- "Ні" --> K0["k := 1"]
  C1 -- "Так" --> C2{"Size(Files[i]) > 1 MB OR NOT Parse(Files[i])"}
  C2 -- "Так" --> SK["Skipped := Skipped ∪ {Files[i]}"] --> INC["i := i + 1"] --> C1
  C2 -- "Ні" --> CL["Для кожного ClassDef: K := K + 1; Classes[K] := Extract(node); Index[name] := K"] --> INC
  K0 --> C3{"k ≤ K"}
  C3 -- "Ні" --> OUT[/"Вивід: ClassMetrics[1..K], Skipped"/] --> E(["Кінець"])
  C3 -- "Так" --> W["WMC := Σ CC(Methods[k][m])"]
  W --> D0["DIT := 0; p := k; Visited := ∅"]
  D0 --> C4{"bases[1] ∈ Index AND p ∉ Visited AND DIT < 50"}
  C4 -- "Так" --> D1["Visited := Visited ∪ {p}; p := Index[Classes[p].bases[1]]; DIT := DIT + 1"] --> C4
  C4 -- "Ні" --> N["NOC := |{j : name ∈ Classes[j].bases}|; CBO := |refs ∪ bases \ (self ∪ Builtins)|"]
  N --> L["LCOM := ComponentsCount(G_k); ClassMetrics[k] := (WMC, DIT, NOC, CBO, LCOM)"]
  L --> KI["k := k + 1"] --> C3
```

Edge cases: синтаксично некоректні або файли розміром понад 1 MB пропускаються з фіксацією в `Skipped`; цикли наслідування обмежуються множиною `Visited` та лімітом глибини 50; клас без методів має `WMC := 0`, `LCOM := 0`.

### 2.6.2. Алгоритм 2. Розрахунок індексу технічного боргу (TDI) та hotspot-індексу

Вхід: `FileMetrics[1..F]` (`cc_max`, `cc_total`, `halstead_difficulty`, `sloc`, `churn_90d`, класи). Вихід: `tdi[i]`, `hotspot[i]`, `TDI`.

Нормування (константи калібрування зафіксовано в конфігурації): `r1 := min(1, cc_max / 20)`; `r2 := min(1, halstead_difficulty / 30)`; `r3 := min(1, max WMC / 50)`; `r4 := min(1, max CBO / 14)`; `r5 := min(1, (max LCOM − 1) / 4)`. Для файлу без класів `r3 := 0`, `r4 := 0`, `r5 := 0`.

`tdi[i] := 100 · (0.30·r1 + 0.20·r2 + 0.20·r3 + 0.15·r4 + 0.15·r5)`

`TDI := Σ (sloc[i] · tdi[i]) / Σ sloc[i]`; якщо `Σ sloc[i] = 0`, то `TDI := 0`.

`hotspot[i] := (cc_total[i] / CCmax) · (churn_90d[i] / ChurnMax)`, де `CCmax := max cc_total`, `ChurnMax := max churn_90d`; якщо `CCmax = 0 OR ChurnMax = 0`, то `hotspot[i] := 0`.

```mermaid
flowchart TD
  S(["Початок"]) --> IN[/"Ввід: FileMetrics[1..F]"/]
  IN --> C0{"F = 0"}
  C0 -- "Так" --> Z["TDI := 0"] --> OUT
  C0 -- "Ні" --> M["CCmax := max cc_total[i]; ChurnMax := max churn_90d[i]; SumW := 0; SumS := 0; i := 1"]
  M --> C1{"i ≤ F"}
  C1 -- "Так" --> R["r1 := min(1, cc_max[i] / 20); r2 := min(1, D[i] / 30)"]
  R --> C2{"ClassesCount[i] > 0"}
  C2 -- "Так" --> RC["r3 := min(1, maxWMC[i] / 50); r4 := min(1, maxCBO[i] / 14); r5 := min(1, (maxLCOM[i] − 1) / 4)"]
  C2 -- "Ні" --> R0["r3 := 0; r4 := 0; r5 := 0"]
  RC --> T["tdi[i] := 100 · (0.30·r1 + 0.20·r2 + 0.20·r3 + 0.15·r4 + 0.15·r5)"]
  R0 --> T
  T --> C3{"CCmax = 0 OR ChurnMax = 0"}
  C3 -- "Так" --> H0["hotspot[i] := 0"]
  C3 -- "Ні" --> H1["hotspot[i] := (cc_total[i] / CCmax) · (churn_90d[i] / ChurnMax)"]
  H0 --> A["SumW := SumW + sloc[i] · tdi[i]; SumS := SumS + sloc[i]; i := i + 1"]
  H1 --> A
  A --> C1
  C1 -- "Ні" --> C4{"SumS = 0"}
  C4 -- "Так" --> Z
  C4 -- "Ні" --> T2["TDI := SumW / SumS"]
  T2 --> OUT[/"Вивід: tdi[1..F], hotspot[1..F], TDI"/]
  OUT --> E(["Кінець"])
```

Edge cases: порожній репозиторій або репозиторій без Python-файлів (`F = 0`) дає `TDI := 0` без ділення на нуль; відсутність історії git (shallow clone глибини 1) дає `ChurnMax = 0` і `hotspot := 0`, тому `ChurnAnalyzer` виконує клонування з `--shallow-since=90 days`.

### 2.6.3. Алгоритм 3. Оцінка Quality Gate з тайм-аутом і повторними спробами публікації

Вхід: `Run`, `Policy`, `Head` (метрики цільового коміту), `ChangedFiles[1..C]`, `Deadline := Run.started_at + 600 с`. Вихід: `GateResult`, статус GitHub.

1. Якщо `Policy.is_enabled = FALSE` – `Status := PASSED`, перейти до кроку 6.
2. `Base := FindRun(Run.repository_id, Run.base_sha, status = SUCCEEDED)`; якщо `Run.base_sha = NULL OR Base = NULL` – `Delta := NULL`, інакше `Delta := Head.TDI − Base.TDI`.
3. `V := ∅`; якщо `Head.TDI > Policy.max_tdi` – `V := V ∪ {MAX_TDI}`; якщо `Delta ≠ NULL AND Delta > Policy.max_tdi_delta` – `V := V ∪ {MAX_TDI_DELTA}`.
4. Для `j := 1..C`: якщо `ChangedFiles[j].cc_max > Policy.max_function_cc` – `V := V ∪ {(MAX_FUNCTION_CC, ChangedFiles[j])}`; для кожного класу `Classes[j][k]`: якщо `cbo > Policy.max_class_cbo` – `V := V ∪ {(MAX_CLASS_CBO, Classes[j][k])}`.
5. Якщо `Now() > Deadline` – `Status := ERROR`, `Run.status := TIMED_OUT`; інакше якщо `V = ∅` – `Status := PASSED`, інакше `Status := FAILED`.
6. `State := Map(Status)` (`PASSED → success`, `FAILED → failure`, `ERROR → error`); `attempt := 0`.
7. Поки `attempt < 3`: `Resp := POST /repos/{owner}/{repo}/statuses/{sha}` з тайм-аутом 10 с; якщо `Resp.code ∈ [200; 299]` – `publish_status := PUBLISHED`, вихід із циклу; якщо `Resp.code = 429 OR Resp.code ≥ 500 OR Timeout` – `attempt := attempt + 1`, очікування `2^attempt` с; інакше (`4xx`) – `publish_status := PUBLISH_FAILED`, вихід із циклу.
8. Якщо `attempt = 3` – `publish_status := PUBLISH_FAILED`; зберегти `GateResult`; записати подію в лог.

```mermaid
flowchart TD
  S(["Початок"]) --> IN[/"Ввід: Run, Policy, Head, ChangedFiles[1..C]"/]
  IN --> C0{"Policy.is_enabled = FALSE"}
  C0 -- "Так" --> P0["Status := PASSED"] --> MAP
  C0 -- "Ні" --> B["Base := FindRun(base_sha, SUCCEEDED)"]
  B --> C1{"base_sha = NULL OR Base = NULL"}
  C1 -- "Так" --> D0["Delta := NULL"]
  C1 -- "Ні" --> D1["Delta := Head.TDI − Base.TDI"]
  D0 --> V0["V := ∅"]
  D1 --> V0
  V0 --> C2{"Head.TDI > max_tdi"}
  C2 -- "Так" --> V1["V := V ∪ {MAX_TDI}"] --> C3
  C2 -- "Ні" --> C3{"Delta ≠ NULL AND Delta > max_tdi_delta"}
  C3 -- "Так" --> V2["V := V ∪ {MAX_TDI_DELTA}"] --> J0
  C3 -- "Ні" --> J0["j := 1"]
  J0 --> C4{"j ≤ C"}
  C4 -- "Так" --> V3["IF ChangedFiles[j].cc_max > max_function_cc: V := V ∪ {CC}; IF Classes[j][k].cbo > max_class_cbo: V := V ∪ {CBO}; j := j + 1"] --> C4
  C4 -- "Ні" --> C5{"Now() > Deadline"}
  C5 -- "Так" --> ER["Status := ERROR; Run.status := TIMED_OUT"] --> MAP
  C5 -- "Ні" --> C6{"V = ∅"}
  C6 -- "Так" --> PS["Status := PASSED"] --> MAP
  C6 -- "Ні" --> FS["Status := FAILED"] --> MAP
  MAP["State := Map(Status); attempt := 0"] --> C7{"attempt < 3"}
  C7 -- "Ні" --> PF["publish_status := PUBLISH_FAILED"] --> SAVE
  C7 -- "Так" --> POST[/"POST /statuses/{sha}, timeout 10 s"/]
  POST --> C8{"200 ≤ code ≤ 299"}
  C8 -- "Так" --> PB["publish_status := PUBLISHED"] --> SAVE
  C8 -- "Ні" --> C9{"code = 429 OR code ≥ 500 OR Timeout"}
  C9 -- "Так" --> RT["attempt := attempt + 1; Sleep(2^attempt)"] --> C7
  C9 -- "Ні" --> PF
  SAVE["Зберегти GateResult; записати лог"] --> OUT[/"Вивід: GateResult"/] --> E(["Кінець"])
```

Edge cases: відсутність базового запуску (перший PR або базовий аналіз завершився помилкою) вимикає лише правило дельти; цикл публікації обмежений трьома спробами (максимальне очікування 2 + 4 + 8 = 14 с); перевищення загального бюджету 600 с переводить запуск у `TIMED_OUT` з публікацією статусу `error`, що не блокує розробника назавжди – доступний ручний перезапуск ([SRS-FUN-09](srs.md#srs-fun-09)).

## 2.7. Інтеграційний аудит та верифікація цілісності доменів

Таблиця 2.2 – Матриця узгодженості типів (ERD ↔ OpenAPI ↔ алгоритми)

| Поле | PostgreSQL | OpenAPI | Алгоритм |
|---|---|---|---|
| Ідентифікатори сутностей | `UUID` | `string, format: uuid` | `Run.id` |
| `commit_sha`, `base_sha` | `CHAR(40)` + `CHECK` | `string, pattern ^[0-9a-f]{40}$` | `Run.base_sha` (Алг. 3) |
| `status` запуску | `ENUM run_status` (5 значень) | `RunStatus` (5 значень) | `TIMED_OUT` (Алг. 3) |
| `status` Quality Gate | `ENUM gate_status` | `GateStatus` | `PASSED / FAILED / ERROR` (Алг. 3) |
| `publish_status` | `ENUM publish_status` | `PublishStatus` | `PUBLISHED / PUBLISH_FAILED` (Алг. 3) |
| `tdi`, `tdi_head`, `tdi_base` | `NUMERIC(5,2)`, 0..100 | `number, double`, 0..100 | `tdi[i]`, `TDI` (Алг. 2) |
| `tdi_delta` | `NUMERIC(6,2)` | `number, double, nullable` | `Delta` (Алг. 3) |
| `hotspot` | `NUMERIC(5,4)`, 0..1 | `number, double`, 0..1 | `hotspot[i]` (Алг. 2) |
| `wmc, dit, noc, cbo, lcom` | `INTEGER / SMALLINT` | `integer, minimum: 0` | `ClassMetrics[k]` (Алг. 1) |
| `max_function_cc`, `max_class_cbo` | `SMALLINT` | `integer`, 1..100 | `Policy.*` (Алг. 3) |
| `attempt` | `SMALLINT CHECK 0..3` | `integer, 0..3` | `attempt` (Алг. 3) |
| Дати | `TIMESTAMPTZ` | `string, format: date-time` (UTC, ISO 8601) | `Deadline`, `Now()` |

**Production Readiness Report.** Перехресна перевірка схеми даних, API-контракту та алгоритмів не виявила блокуючих розбіжностей (Showstoppers): усі сутності й атрибути, що використовуються алгоритмами 1–3, мають відповідники в ERD та OpenAPI, перелічувані типи збігаються поелементно, діапазони значень узгоджені обмеженнями `CHECK` та `minimum/maximum`. Специфікації готові до передачі в реалізацію (Розділ 3).
