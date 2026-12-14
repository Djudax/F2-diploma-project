# РОЗДІЛ 2. ОБҐРУНТУВАННЯ АРХІТЕКТУРНИХ РІШЕНЬ ТА ПРОЄКТУВАННЯ СИСТЕМИ

Вимоги, що трасуються в цьому розділі, наведено у [srs.md](srs.md); архітектурні рішення – у каталозі [adr/](adr/).

## 2.1. Обґрунтування архітектурного стилю та патернів проєктування

### 2.1.1. Глобальний архітектурний стиль

Для системи обрано стиль **модульного моноліту з асинхронним виконанням обчислювальних задач**. Кодова база Backend API та Analysis Worker є єдиним Python-пакетом з модулями `integration`, `analysis`, `quality_gate`, `reporting`, `identity`, проте розгортається у двох типах процесів (контейнерах): HTTP-процес FastAPI та процес Celery-воркера. Взаємодія процесів відбувається лише через чергу Redis та спільну базу даних PostgreSQL.

Вибір обґрунтовано такими характеристиками навантаження та вимогами SRS:

1. **Різний профіль ресурсів.** Обробка HTTP-запитів є I/O-bound і короткою (p95 ≤ 300 мс, [SRS-NFR-PERF-01](srs.md#srs-nfr-perf-01)), аналіз репозиторію – CPU-bound і тривалим (до 300 с, [SRS-NFR-PERF-03](srs.md#srs-nfr-perf-03)). Виконання аналізу в процесі API заблокувало б event loop та порушило вимогу [SRS-NFR-PERF-02](srs.md#srs-nfr-perf-02) щодо відповіді на webhook. Винесення аналізу у воркер ізолює ці профілі: кількість воркерів масштабується незалежно (2–4, [SRS-NFR-SCAL-01](srs.md#srs-nfr-scal-01)).
2. **Відмова від мікросервісів.** При навантаженні до 200 подій на добу та одному VPS мікросервісна декомпозиція додає мережеві виклики між сервісами, розподілені транзакції та окремі конвеєри розгортання без вимірюваної вигоди. Модульний моноліт зберігає локальні ACID-транзакції PostgreSQL для запису результатів аналізу (запуск, метрики файлів, результат Quality Gate фіксуються в одній транзакції).
3. **Межі модулів.** Модулі взаємодіють через явні інтерфейси прикладного шару; прямий імпорт ORM-моделей іншого модуля заборонено правилом лінтера `import-linter`, що зберігає можливість подальшого виділення модуля `analysis` в окремий сервіс.

Ризики стилю та їх компенсація:

| Ризик | Компенсація |
| --- | --- |
| Redis – єдина точка відмови черги | AOF-персистентність, реконсилятор запусків `QUEUED` > 15 хв ([ADR-001](adr/0001-choice-of-technology.md)) |
| Каскадні збої при недоступності GitHub API | Тайм-аут 10 с на виклик, 3 повторні спроби з експоненційною затримкою; після вичерпання – стан `PUBLISH_FAILED` без блокування воркера ([SRS-NFR-REL-01](srs.md#srs-nfr-rel-01)) |
| Повторне виконання задачі (at-least-once) | Ідемпотентність за ключем `(repository_id, commit_sha)` і `delivery_id` ([SRS-FUN-05](srs.md#srs-fun-05), [SRS-FUN-07](srs.md#srs-fun-07)) |
| Виснаження пам'яті воркера на великому репозиторії | `worker_max_memory_per_child=1 GB`, ліміт розміру клону 500 MB, `worker_concurrency=2` |
| Спільна БД як точка зв'язаності процесів | Міграції Alembic як єдине джерело схеми; воркер використовує лише репозиторії свого модуля |

### 2.1.2. Патерни мікрорівня

| Патерн | Місце застосування | Проблема, що вирішується |
| --- | --- | --- |
| Layered / Clean Architecture | Шари Inbound → Core → Outbound у кожному модулі | Ізоляція доменних формул метрик від FastAPI, Celery та SQLAlchemy; модульне тестування формул без БД |
| Dependency Injection | `Depends()` у FastAPI; фабрика залежностей у воркері | Підміна адаптерів GitHub і БД тестовими дублерами |
| Repository + Unit of Work | `AnalysisRunRepository`, `MetricRepository`; `SqlAlchemyUnitOfWork` | Атомарний запис запуску, метрик і результату Quality Gate в одній транзакції |
| Strategy | `IMetricsCalculator`: `RadonCalculator`, `AstCkCalculator`, опційно `SonarQubeImporter` | Додавання джерела метрик без зміни `AnalysisOrchestrator` |
| Retry with Exponential Backoff | Celery `autoretry_for`; `GitHubStatusClient` | Обробка транзієнтних збоїв GitHub API (5xx, 429) |
| Idempotent Consumer | Обробник webhook, задача `AnalyzeCommitTask` | Повторні доставки webhook і повторне виконання задач |

Патерн CQRS свідомо не застосовується: модель читання (історія метрик) обслуговується індексами PostgreSQL та денормалізованим полем `analysis_runs.tdi`, а окреме сховище читання при цільовому навантаженні 50 RPS не дає вимірюваного виграшу та ускладнює узгодженість даних.

### 2.1.3. Реєстр архітектурних рішень

| ADR | Рішення | Статус |
| --- | --- | --- |
| [ADR-001](adr/0001-choice-of-technology.md) | Celery + Redis як черга задач для асинхронного аналізу (альтернативи: RabbitMQ, Kafka) | Approved |

## 2.2. Контекстне та контейнерне моделювання системи (C4 Model: Levels 1–2)

<a id="diagram-level1"></a>

### 2.2.1. System Context Diagram (Рівень 1)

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

### 2.2.2. Container Diagram (Рівень 2)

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
| --- | --- | --- |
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

## 2.3. Компонентне моделювання та опис серверного ядра (C4 Model: Level 3)

### 2.3.1. Analysis Worker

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

### 2.3.2. Серверне ядро Backend API

```mermaid
C4Component
  title Backend API – Component Diagram
  Container(spa, "Web SPA", "Vue 3, TypeScript")
  System_Ext(gh, "GitHub", "OAuth, REST API, Webhooks")
  ContainerDb(db, "PostgreSQL", "Database")
  ContainerQueue(redis, "Redis", "Broker, rate limit")
  Container_Boundary(a, "Backend API") {
    Component(mw, "Security Middlewares", "Starlette middleware", "CORS, body size limit, request ID, rate limiter")
    Component(authg, "AuthGuard", "FastAPI dependency", "Перевірка JWT з cookie, CSRF double-submit")
    Component(rbac, "RoleGuard", "FastAPI dependency", "RBAC: require_role(MAINTAINER)")
    Component(sig, "WebhookSignatureVerifier", "FastAPI dependency", "HMAC SHA-256, hmac.compare_digest")
    Component(ctrl, "Routers", "FastAPI APIRouter", "auth, repositories, analysis, quality-gate, webhooks, admin")
    Component(dto, "DTO Schemas", "Pydantic v2", "extra=forbid, обмеження довжин і діапазонів")
    Component(svc, "Application Services", "Python", "RepositoryService, AnalysisService, PolicyService, AuthService")
    Component(own, "OwnershipPolicy", "Domain service", "Перевірка доступу до об'єкта (BOLA/IDOR)")
    Component(audit, "AuditLogger", "Domain service", "Запис подій аудиту")
    Component(uow, "Unit of Work + Repositories", "SQLAlchemy 2 (async)", "Параметризовані запити")
    Component(q, "TaskPublisher", "Celery client", "apply_async з ідемпотентним task_id")
    Component(ghc, "GitHubClient", "httpx", "OAuth token exchange, webhook API")
    Component(err, "GlobalErrorHandler", "exception_handler", "Problem Details RFC 9457, без stack trace")
  }
  Rel(spa, mw, "REST / HTTPS, JSON", "через Nginx")
  Rel(gh, mw, "Webhook", "HTTPS POST")
  Rel(mw, ctrl, "Передає запит", "ASGI")
  Rel(ctrl, authg, "Depends", "DI")
  Rel(ctrl, rbac, "Depends", "DI")
  Rel(ctrl, sig, "Depends (webhooks)", "DI")
  Rel(ctrl, dto, "Валідація тіла", "Pydantic")
  Rel(ctrl, svc, "Виклик use case", "DI, інтерфейси")
  Rel(svc, own, "Перевірка власника", "виклик методу")
  Rel(svc, audit, "Подія аудиту", "виклик методу")
  Rel(svc, uow, "Транзакція", "Unit of Work")
  Rel(svc, q, "Постановка задачі", "виклик методу")
  Rel(svc, ghc, "OAuth, створення webhook", "виклик методу")
  Rel(uow, db, "SQL", "TCP 5432, asyncpg")
  Rel(q, redis, "Задача", "RESP / TCP 6379")
  Rel(mw, redis, "Лічильники rate limit", "RESP / TCP 6379")
  Rel(ghc, gh, "REST", "HTTPS")
  Rel(ctrl, err, "Винятки", "exception_handler")
```

Шлях запиту в Backend API:

1. **Inbound Layer.** Nginx обмежує розмір тіла (`client_max_body_size 1m`) і передає запит у FastAPI. `Security Middlewares` присвоюють `X-Request-ID`, застосовують CORS-політику (лише origin SPA) та Rate Limiting (алгоритм fixed window з лічильником у Redis, 100 запитів/хв на користувача). Залежності `AuthGuard` і `RoleGuard` виконуються до коду роутера: при невалідному JWT повертається 401, при недостатній ролі – 403. Тіло запиту валідується Pydantic-схемою з `extra="forbid"`.
2. **Core Layer.** Прикладні сервіси реалізують сценарії (реєстрація репозиторію, ручний запуск, оновлення політики). `OwnershipPolicy` перевіряє, що ресурс належить репозиторію, доступному користувачу; доступ до чужого об'єкта повертає 404, а не 403, щоб не розкривати факт існування. Сервіси не залежать від FastAPI та SQLAlchemy – залежності надаються через інтерфейси.
3. **Outbound Layer.** `Unit of Work` фіксує зміни однією транзакцією; `TaskPublisher` ставить задачу в Celery після успішного commit (уникнення задачі для неіснуючого запису); `GitHubClient` виконує виклики з тайм-аутом 10 с.
4. `GlobalErrorHandler` перетворює винятки на відповіді Problem Details; трасування стеку записується лише в лог з `X-Request-ID`.

## 2.4. Контур безпеки програмного рішення (Application Security)

Таблиця 2.3 – Засоби захисту за категоріями OWASP Top 10 (2021) та OWASP API Security Top 10 (2023)

| Загроза | Механізм захисту | Компонент |
| --- | --- | --- |
| A01 Broken Access Control, API1 BOLA | `RoleGuard` (RBAC) для кожної мутуючої операції; `OwnershipPolicy` для кожного доступу за ідентифікатором; UUID v4 замість послідовних ідентифікаторів | Backend API |
| A02 Cryptographic Failures | TLS 1.2+ на Nginx, HSTS `max-age=31536000`; GitHub-токени та секрети webhook зашифровані Fernet (AES-128-CBC + HMAC-SHA256), ключ – у змінній середовища, не в репозиторії | Nginx, TokenVault |
| A03 Injection | Лише параметризовані запити SQLAlchemy; заборона `text()` з конкатенацією (правило Ruff/Bandit); код аналізованих репозиторіїв не виконується, лише `ast.parse`; `git` викликається зі списком аргументів без shell | Repositories, GitClient |
| API3 Mass Assignment | Pydantic-схеми з `extra="forbid"`; поля `role`, `owner_id`, `version` не приймаються з тіла запитів користувача | DTO Schemas |
| A04 Insecure Design | Підпис webhook HMAC SHA-256 з `hmac.compare_digest` (захист від timing attack); дедуплікація за `X-GitHub-Delivery` | WebhookSignatureVerifier |
| A05 Security Misconfiguration | CSP `default-src 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`; вимкнені `/docs` і `/openapi.json` у production | Nginx, FastAPI |
| A06 Vulnerable Components | Trivy (образи та залежності) і `pip-audit` у CI; блокування збірки при CRITICAL/HIGH ([SRS-NFR-SEC-04](srs.md#srs-nfr-sec-04)); Dependabot | GitHub Actions |
| A07 Identification and Authentication Failures | GitHub OAuth2 з параметром `state` (32 байти, перевірка в cookie); JWT HS256 з ключем ≥ 256 біт, TTL 15 хв; refresh-токен 7 діб з ротацією та списком відкликаних `jti` у Redis | AuthService |
| XSS / CSRF | JWT лише в cookie `HttpOnly; Secure; SameSite=Strict` (недоступний JavaScript); double-submit CSRF-токен у заголовку `X-CSRF-Token` для POST/PUT/PATCH/DELETE; Vue екранує інтерполяцію, `v-html` заборонено правилом ESLint | AuthGuard, SPA |
| API4 Unrestricted Resource Consumption | Rate Limiting 100 запитів/хв на користувача, 60/хв на IP для webhook; ліміт тіла 1 MB; пагінація `limit ≤ 100`; ліміт розміру клону 500 MB і `time_limit=600` с | Middlewares, Worker |
| A09 Security Logging and Monitoring Failures | `AuditLogger` (append-only таблиця `audit_logs`); структуровані JSON-логи з `X-Request-ID`; алерт Grafana при > 20 відповідях 401 за 5 хв | AuditLogger, Grafana |
| A10 SSRF | Воркер клонує лише `https://github.com/{full_name}.git` для зареєстрованих репозиторіїв; URL SonarQube задається адміністратором у конфігурації, не користувачем | GitClient |

Секрети (`JWT_SECRET`, `FERNET_KEY`, `GITHUB_CLIENT_SECRET`) передаються в контейнери через Docker secrets; файл `.env` внесено до `.gitignore`, у CI виконується перевірка `gitleaks`. Контейнери API і воркера запускаються від непривілейованого користувача з файловою системою `read_only`, за винятком робочого каталогу `/tmp/workspaces`.

## 2.5. Специфікація міжсервісних контрактів та топологія API-маршрутів

### 2.5.1. API-контракт

Контракт інтерфейсу Web SPA → Backend API та GitHub Webhooks → Backend API зафіксовано у форматі OpenAPI 3.0.3 у файлі [openapi.yaml](api/openapi.yaml) (20 операцій, схема авторизації `cookieAuth` (JWT), схема `githubSignature` (HMAC SHA-256), уніфікований формат помилок Problem Details RFC 9457, коди 400/401/403/404/409/412/413/422/429/502). Валідність контракту перевіряється `openapi-spec-validator`.

Ключові операції:

| Операція | Призначення | Вимоги |
| --- | --- | --- |
| `POST /webhooks/github` | Прийом подій, повертає 202 | [SRS-FUN-04](srs.md#srs-fun-04) – [SRS-FUN-06](srs.md#srs-fun-06) |
| `POST /repositories` | Реєстрація репозиторію і створення webhook | [SRS-FUN-02](srs.md#srs-fun-02), [SRS-FUN-03](srs.md#srs-fun-03) |
| `GET /analysis-runs/{runId}` | Стан запуску та результат Quality Gate | [SRS-FUN-16](srs.md#srs-fun-16) |
| `PUT /repositories/{repositoryId}/quality-gate-policy` | Оновлення порогів з `If-Match` | [SRS-FUN-15](srs.md#srs-fun-15) |
| `GET /repositories/{repositoryId}/metrics/history` | Дані дашборду | [SRS-FUN-18](srs.md#srs-fun-18) |

<a id="algorithms"></a>

### 2.5.2. Карта інтерфейсних маршрутів системи

Таблиця 2.4 – Топологія API-маршрутів (базовий шлях `/api/v1`)

| ID | Метод | URI | Вхідні параметри / Payload | Доступ | Призначення | Контейнер-обробник |
| --- | --- | --- | --- | --- | --- | --- |
| API-REQ-01 | GET | `/auth/github/login` | – | публічний | Redirect на GitHub OAuth | Backend API |
| API-REQ-02 | GET | `/auth/github/callback` | query: `code` (string ≤ 64), `state` (string 32–64) | публічний | Обмін коду на токен, видача JWT | Backend API |
| API-REQ-03 | POST | `/auth/refresh` | cookie `refresh_token` | публічний | Ротація токенів | Backend API |
| API-REQ-04 | POST | `/auth/logout` | header `X-CSRF-Token` | JWT | Відкликання refresh-токена | Backend API |
| API-REQ-05 | GET | `/users/me` | – | JWT | Профіль користувача | Backend API |
| API-REQ-06 | GET | `/repositories` | query: `page ≥ 1`, `limit 1..100` | JWT, VIEWER | Список репозиторіїв | Backend API |
| API-REQ-07 | POST | `/repositories` | body: `full_name` (string ≤ 140, pattern) | JWT, MAINTAINER | Реєстрація, створення webhook | Backend API → GitHub |
| API-REQ-08 | GET | `/repositories/{repositoryId}` | path: UUID | JWT, VIEWER | Дані репозиторію | Backend API |
| API-REQ-09 | DELETE | `/repositories/{repositoryId}` | path: UUID | JWT, MAINTAINER | Soft delete, видалення webhook | Backend API → GitHub |
| API-REQ-10 | GET | `/repositories/{repositoryId}/analysis-runs` | path: UUID; query: `page`, `limit`, `status` (RunStatus) | JWT, VIEWER | Історія запусків | Backend API |
| API-REQ-11 | POST | `/repositories/{repositoryId}/analysis-runs` | body: `branch` (string ≤ 255, опційно) | JWT, MAINTAINER | Ручний запуск, 202 | Backend API → Redis → Worker |
| API-REQ-12 | GET | `/analysis-runs/{runId}` | path: UUID | JWT, VIEWER | Стан запуску і Quality Gate | Backend API |
| API-REQ-13 | GET | `/analysis-runs/{runId}/files` | path: UUID; query: `page`, `limit`, `sort` (enum) | JWT, VIEWER | Метрики файлів, hotspot-рейтинг | Backend API |
| API-REQ-14 | GET | `/repositories/{repositoryId}/metrics/history` | query: `from`, `to` (date-time), `branch` | JWT, VIEWER | Дані дашборду (≤ 500 точок) | Backend API |
| API-REQ-15 | GET | `/repositories/{repositoryId}/quality-gate-policy` | path: UUID | JWT, VIEWER | Політика + ETag | Backend API |
| API-REQ-16 | PUT | `/repositories/{repositoryId}/quality-gate-policy` | header `If-Match`; body: QualityGatePolicyUpdate | JWT, MAINTAINER | Оновлення порогів | Backend API |
| API-REQ-17 | POST | `/webhooks/github` | headers: `X-GitHub-Event`, `X-GitHub-Delivery` (UUID), `X-Hub-Signature-256`; body ≤ 1 MB | HMAC | Прийом подій, 202 | Backend API → Redis → Worker |
| API-REQ-18 | GET | `/audit-logs` | query: `page`, `limit`, `action` | JWT, ADMIN | Журнал аудиту | Backend API |
| API-REQ-19 | PATCH | `/users/{userId}/role` | body: `role` (UserRole) | JWT, ADMIN | Зміна ролі | Backend API |
| API-REQ-20 | – (вихідний) | `POST https://api.github.com/repos/{owner}/{repo}/statuses/{sha}` | body: `state`, `target_url`, `description` (≤ 140), `context` | OAuth-токен | Публікація Status Check | Analysis Worker → GitHub |

Усі мутуючі маршрути (POST, PUT, PATCH, DELETE), крім `/auth/refresh` та `/webhooks/github`, вимагають JWT і заголовок `X-CSRF-Token`. Ідентифікатори користувачів і токени не передаються в query-параметрах.

### 2.5.3. Потоки даних (Data Flows)

**Потік 1. Webhook → аналіз → Status Check (UC-01).**

1. GitHub надсилає `POST /api/v1/webhooks/github` (HTTPS, JSON ≤ 1 MB) із заголовками `X-GitHub-Event: pull_request`, `X-GitHub-Delivery`, `X-Hub-Signature-256`.
2. Nginx перевіряє розмір тіла (413 при перевищенні) та ліміт 60 запитів/хв на IP, проксіює запит у Backend API.
3. `WebhookSignatureVerifier` знаходить репозиторій за `repository.id` з payload, розшифровує секрет і порівнює HMAC SHA-256 через `hmac.compare_digest`; при невідповідності – 401.
4. Сервіс перевіряє дублікат `delivery_id` (UNIQUE-індекс); при дублікаті повертає 202 з `reason: DUPLICATE_DELIVERY`.
5. В одній транзакції створюється `analysis_runs` зі статусом `QUEUED` (`INSERT ... ON CONFLICT (repository_id, commit_sha) DO NOTHING`); після commit задача публікується в Redis з `task_id = run_id`; відповідь 202 повертається до 500 мс.
6. Воркер отримує задачу, встановлює `RUNNING`, публікує статус `pending`, клонує репозиторій (`git clone --shallow-since=90.days`, ліміт 500 MB) у `/tmp/workspaces/{run_id}`.
7. Обчислюються метрики (алгоритми 1–2), результати записуються пакетними `INSERT` в `file_metrics` і `class_metrics`.
8. Оцінюється Quality Gate (алгоритм 3), результат записується в `quality_gate_results`, статус публікується через Status API; робочий каталог видаляється у блоці `finally`.

**Потік 2. Перегляд дашборду (SPA → API).**

1. SPA викликає `GET /api/v1/repositories/{id}/metrics/history?from=...&to=...` з cookie `access_token` (`withCredentials: true` в Axios).
2. CORS дозволяє лише origin SPA з `Access-Control-Allow-Credentials: true`.
3. `AuthGuard` валідує JWT; `OwnershipPolicy` перевіряє доступ до репозиторію.
4. Запит використовує індекс `(repository_id, finished_at DESC)`; при понад 500 точках виконується агрегація `date_trunc('day', finished_at)`.
5. Відповідь кешується в Redis на 60 с за ключем `(repository_id, from, to, branch)`; кеш інвалідовується після завершення нового запуску.

## 2.6. Моделювання користувацького досвіду та транзакційних сценаріїв (Use Cases)

### 2.6.1. Діаграма прецедентів

Діаграму прецедентів побудовано в CASE-інструменті StarUML 7 (UML 2.5); файл моделі – [`diagrams/use-case.mdj`](diagrams/use-case.mdj), експорт – `diagrams/use-case.png`.

![Діаграма прецедентів](diagrams/use-case.png) Специфікація елементів діаграми наведена у [diagrams/use-case-spec.md](diagrams/use-case-spec.md).

![Діаграма прецедентів TDCS](diagrams/use-case.png)

Межа системи: «TechDebt Control System». Первинні актори (зліва): Developer, Maintainer, Admin (узагальнення: Admin → Maintainer → Developer). Вторинні актори (справа): GitHub, SonarQube.

Рисунок 2.1 – Діаграма прецедентів системи TDCS

### 2.6.2. UC-01. Запуск аналізу за webhook і публікація Status Check

| Атрибут | Значення |
| --- | --- |
| ID та назва | UC-01: Запуск аналізу за webhook і публікація Status Check |
| Первинний актор | Developer (ініціює подію через push / Pull Request у GitHub) |
| Вторинні актори | GitHub (Webhooks, REST API, Status API) |
| Короткий опис | Автоматична оцінка змін Pull Request за метриками технічного боргу та блокування злиття при порушенні політики Quality Gate |

**Preconditions.**

Продуктові:

1. Репозиторій зареєстровано в системі (`repositories.is_active = TRUE`), webhook створено (`webhook_id IS NOT NULL`).
2. Для репозиторію існує політика Quality Gate (`quality_gate_policies.is_enabled = TRUE`).
3. Developer має право push у репозиторій GitHub і відкрив Pull Request у гілку за замовчуванням.

Інфраструктурні:

1. Контейнери API, Worker, PostgreSQL, Redis у стані `healthy` (`GET /healthz` = 200, `redis PING` = `PONG`).
2. Активний щонайменше один воркер Celery (черга `analysis` має споживача).
3. OAuth-токен власника репозиторію дійсний (останній виклик GitHub API не повернув 401).
4. Для пари (репозиторій, SHA HEAD) відсутній запис у `analysis_runs`.

**Main Success Scenario (Happy Path).**

| Крок | Дія актора | Реакція та відповідь системи |
| --- | --- | --- |
| 1 | Developer виконує push у гілку Pull Request | GitHub формує подію `pull_request` (action `synchronize` або `opened`) і надсилає `POST /api/v1/webhooks/github` |
| 2 | – | API перевіряє `X-Hub-Signature-256` (HMAC SHA-256, `compare_digest`), перевіряє `X-GitHub-Delivery` на дублікат (`SELECT ... WHERE delivery_id = :id`) |
| 3 | – | API в одній транзакції виконує `INSERT INTO analysis_runs (status='QUEUED', trigger='PULL_REQUEST', commit_sha, base_sha, pr_number, delivery_id)`; після commit – `apply_async(task_id=run_id)`; повертає 202 `{accepted: true, run_id}` |
| 4 | – | Воркер отримує задачу, виконує `UPDATE analysis_runs SET status='RUNNING', started_at=now(), attempt=attempt+1`; викликає Status API зі станом `pending` |
| 5 | – | Воркер виконує shallow clone у `/tmp/workspaces/{run_id}`, обчислює метрики (алгоритми 1–2), виконує пакетний `INSERT` у `file_metrics`, `class_metrics` |
| 6 | – | Воркер оцінює Quality Gate (алгоритм 3) відносно базового запуску `base_sha`; у транзакції записує `quality_gate_results`, `UPDATE analysis_runs SET status='SUCCEEDED', tdi, total_loc, finished_at` |
| 7 | – | Воркер публікує Status Check `success` або `failure` з `context = tdcs/quality-gate`, `target_url` = сторінка запуску в SPA; `publish_status := PUBLISHED`; видаляє робочий каталог |
| 8 | Developer відкриває Pull Request у GitHub | GitHub відображає статус перевірки; при `failure` та увімкненому правилі захисту гілки кнопка злиття заблокована |
| 9 | Developer переходить за `target_url` | SPA викликає `GET /api/v1/analysis-runs/{runId}` і `GET /analysis-runs/{runId}/files?sort=hotspot`; відображає порушені умови та hotspot-файли |

**Postconditions.**

1. У `analysis_runs` існує запис зі статусом `SUCCEEDED`, заповненими `tdi`, `total_loc`, `finished_at`.
2. У `file_metrics` та `class_metrics` збережено метрики всіх проаналізованих файлів і класів.
3. У `quality_gate_results` збережено результат з `policy_version`, `violations`, `publish_status = PUBLISHED`.
4. У GitHub для коміту `commit_sha` встановлено статус з контекстом `tdcs/quality-gate`.
5. Робочий каталог видалено; метрика `analysis_duration_seconds` оновлена в Prometheus.

**Alternative Flows.**

| ID | Старт із кроку | Умова-тригер | Обробка | Повернення на крок |
| --- | --- | --- | --- | --- |
| AF-01A | 2 | Повторна доставка з тим самим `X-GitHub-Delivery` | API повертає 202 `{accepted: false, reason: DUPLICATE_DELIVERY}`, нова задача не створюється | Завершення сценарію (результат попередньої доставки чинний) |
| AF-01B | 3 | Запис для (репозиторій, `commit_sha`) вже існує (той самий коміт у двох подіях) | `INSERT ... ON CONFLICT DO NOTHING`; API повертає 202 з `run_id` існуючого запуску | 8 |
| AF-01C | 1 | Подія `pull_request` з action `closed`, `labeled` або push не містить змін Python-файлів | API повертає 202 `{reason: IGNORED_EVENT}` | Завершення сценарію |
| AF-01D | 6 | Базовий запуск для `base_sha` відсутній (перший PR) | Правило `MAX_TDI_DELTA` не оцінюється, `tdi_delta := NULL`; інші правила оцінюються | 7 |
| AF-01E | 6 | `quality_gate_policies.is_enabled = FALSE` | `status := PASSED`, `description = "Quality Gate disabled"` | 7 |

**Exception Flows.**

EF-01A. Недоступність GitHub API під час публікації статусу

- Умова тригеру: Status API повертає HTTP 5xx, 429 або з'єднання перевищує тайм-аут 10 с.

| Крок | Дії для UI / користувача | Технічні дії сервера та БД |
| --- | --- | --- |
| 1 | У SPA запуск відображається як «Аналіз завершено, публікація статусу повторюється» | `GitHubStatusClient` повторює запит до 3 разів із затримкою 2, 4, 8 с; при 429 використовує заголовок `Retry-After`, якщо він менший за 60 с |
| 2 | При невдачі всіх спроб SPA показує «Статус не опубліковано в GitHub» і кнопку «Повторити публікацію» (MAINTAINER) | `quality_gate_results.publish_status := PUBLISH_FAILED`; метрики збережено (транзакція кроку 6 вже зафіксована); подія в лог з `run_id`; лічильник `github_publish_failures_total` збільшується |

EF-01B. Падіння воркера під час аналізу

- Умова тригеру: контейнер воркера завершено (OOM, перезапуск) після кроку 4.

| Крок | Дії для UI / користувача | Технічні дії сервера та БД |
| --- | --- | --- |
| 1 | SPA відображає статус `RUNNING` | Задача не підтверджена (`acks_late=True`); після `visibility_timeout` Redis повертає її в чергу; Docker перезапускає контейнер (`restart: unless-stopped`) |
| 2 | – | Новий воркер отримує задачу; `attempt := attempt + 1`; метрики попередньої спроби видаляються (`DELETE FROM file_metrics WHERE run_id = :id`) у тій самій транзакції, що й новий запис – повторне виконання ідемпотентне |
| 3 | Якщо `attempt > 3`, SPA показує «Аналіз завершився помилкою» | `analysis_runs.status := FAILED`, `error_message` заповнено; GitHub-статус `error`; злиття не блокується автоматично |

EF-01C. Перевищення тайм-ауту аналізу

- Умова тригеру: тривалість задачі досягає `soft_time_limit = 570` с.

| Крок | Дії для UI / користувача | Технічні дії сервера та БД |
| --- | --- | --- |
| 1 | – | Celery генерує `SoftTimeLimitExceeded`; обробник відкочує незавершену транзакцію (`ROLLBACK`), видаляє робочий каталог |
| 2 | SPA показує «Аналіз перевищив ліміт 10 хв» | `analysis_runs.status := TIMED_OUT`; GitHub-статус `error` з `description = "Analysis timed out"`; при досягненні `time_limit = 600` с процес примусово завершується |

### 2.6.3. UC-02. Налаштування порогів Quality Gate

| Атрибут | Значення |
| --- | --- |
| ID та назва | UC-02: Налаштування порогів Quality Gate |
| Первинний актор | Maintainer |
| Вторинні актори | – |
| Короткий опис | Зміна порогів політики, що застосовуються до наступних запусків аналізу репозиторію |

**Preconditions.** Продуктові: Maintainer автентифікований (дійсний JWT), роль `MAINTAINER` або `ADMIN`; репозиторій активний; відкрито екран «Налаштування Quality Gate». Інфраструктурні: API і PostgreSQL у стані `healthy`; для репозиторію існує рядок `quality_gate_policies` з `version ≥ 1`.

**Main Success Scenario.**

| Крок | Дія актора | Реакція та відповідь системи |
| --- | --- | --- |
| 1 | Maintainer відкриває екран налаштувань | SPA виконує `GET /repositories/{id}/quality-gate-policy`; API перевіряє JWT, `OwnershipPolicy`; повертає політику та `ETag: "{version}"` |
| 2 | Maintainer змінює `max_tdi`, `max_tdi_delta`, `max_function_cc`, `max_class_cbo` | SPA валідує діапазони відповідно до схеми OpenAPI (0..100, 1..100) |
| 3 | Maintainer підтверджує збереження | SPA надсилає `PUT` з `If-Match: "{version}"` та `X-CSRF-Token` |
| 4 | – | API перевіряє JWT, CSRF, роль (`RoleGuard`), валідує DTO (`extra="forbid"`); виконує `UPDATE quality_gate_policies SET ..., version = version + 1 WHERE id = :id AND version = :v` |
| 5 | – | В тій самій транзакції `AuditLogger` записує `POLICY_UPDATED` з попередніми і новими значеннями; API повертає 200 з новим `ETag` |
| 6 | Maintainer бачить підтвердження | SPA оновлює стан у Pinia store |

**Postconditions.** `quality_gate_policies.version` збільшено на 1; у `audit_logs` є запис `POLICY_UPDATED`; наступні запуски аналізу використовують нову версію політики (`quality_gate_results.policy_version`).

**Alternative Flows.**

| ID | Старт із кроку | Умова-тригер | Обробка | Повернення на крок |
| --- | --- | --- | --- | --- |
| AF-02A | 4 | `UPDATE` змінив 0 рядків (політику змінив інший користувач) | API повертає 412; SPA показує актуальні значення та різницю | 2 |
| AF-02B | 4 | Значення поза діапазоном (наприклад, `max_tdi = 150`) або зайве поле `version` у тілі | API повертає 422 з переліком полів | 2 |
| AF-02C | 4 | Роль користувача `VIEWER` | API повертає 403; SPA блокує форму | Завершення сценарію |

**Exception Flows.**

EF-02A. Втрата з'єднання з PostgreSQL під час збереження

- Умова тригеру: помилка з'єднання або тайм-аут запиту 5 с на кроці 4.

| Крок | Дії для UI / користувача | Технічні дії сервера та БД |
| --- | --- | --- |
| 1 | SPA показує «Зміни не збережено. Спробуйте пізніше»; значення форми зберігаються | Транзакція відкочується (`ROLLBACK`): ні політика, ні запис аудиту не змінені; API повертає 503 Problem Details; лог з `X-Request-ID` |

EF-02B. Закінчення терміну дії access-токена

- Умова тригеру: на кроці 4 JWT прострочений.

| Крок | Дії для UI / користувача | Технічні дії сервера та БД |
| --- | --- | --- |
| 1 | – | API повертає 401; Axios-інтерцептор виконує `POST /auth/refresh` і повторює запит один раз |
| 2 | При невдачі оновлення SPA перенаправляє на вхід, значення форми зберігаються в `sessionStorage` | Refresh-токен відсутній або відкликаний; запис аудиту не створюється |

## 2.7. Проєктування та документування моделей даних (ERD)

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

Таблиця 2.5 – План індексування

| Таблиця | Індекс | Тип | Призначення |
| --- | --- | --- | --- |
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

## 2.8. Моделювання логіки критичних вузлів

Нотація: `:=` – присвоювання; `=` – порівняння; логічні оператори `AND`, `OR`, `NOT`; індекси елементів – `Files[i]`, `Classes[k]`, `Methods[k][m]`.

### 2.8.1. Алгоритм 1. Розрахунок CK-метрик через ast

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

### 2.8.2. Алгоритм 2. Розрахунок індексу технічного боргу (TDI) та hotspot-індексу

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

### 2.8.3. Алгоритм 3. Оцінка Quality Gate з тайм-аутом і повторними спробами публікації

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

## 2.9. Інтеграційний аудит та висновок про готовність архітектури до реалізації

Таблиця 2.6 – Матриця узгодженості типів (ERD ↔ OpenAPI ↔ алгоритми)

| Поле | PostgreSQL | OpenAPI | Алгоритм |
| --- | --- | --- | --- |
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

## Висновки до розділу 2

Обґрунтовано архітектурний стиль модульного моноліту з асинхронним виконанням аналізу: розділення HTTP-процесу FastAPI та Celery-воркерів через чергу Redis ізолює I/O-bound обробку запитів від CPU-bound розрахунку метрик і забезпечує відповідь на webhook до 500 мс при тривалості аналізу до 300 с. Вибір черги задач зафіксовано в ADR-001 з явним описом компромісів (Redis як єдина точка відмови, at-least-once доставка) та механізмів їх компенсації.

Архітектуру змодельовано на трьох рівнях C4 Model з трасуванням кожного контейнера та компонента на вимоги SRS; спроєктовано контур Application Security за категоріями OWASP Top 10, модель даних із 8 сутностей у 3NF із планом індексування, API-контракт OpenAPI 3.0 з 20 операціями та уніфікованою обробкою помилок, а також специфікації прецедентів UC-01 і UC-02 з альтернативними та виключними потоками для сценаріїв недоступності GitHub API, падіння воркера і перевищення тайм-ауту аналізу.

Алгоритми розрахунку CK-метрик, індексу технічного боргу, hotspot-індексу та оцінки Quality Gate формалізовано з обробкою граничних випадків. Інтеграційний аудит підтвердив узгодженість типів між схемою даних, API-контрактом і алгоритмами. Програмна реалізація спроєктованих компонентів, контейнеризація та інструментальна верифікація нефункціональних вимог є предметом Розділу 3.
