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
