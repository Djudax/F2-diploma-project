# ЛР №5. SRS (ISO/IEC/IEEE 29148), C4 Levels 1–3, ADR

Захист: 5 хв. Максимум: 8 балів.

Фінальні артефакти: [docs/srs.md](../srs.md), [docs/2_design.md](../2_design.md) (2.2, 2.3), [docs/adr/0001-choice-of-technology.md](../adr/0001-choice-of-technology.md).

## Завдання 1. SRS

### ЧЕРНЕТКА (імпорт з ЛР4)

> **System Context:** система аналізує репозиторії GitHub і публікує статус. **FR:** SRS-FUN-01 Система має реєструвати репозиторії та приймати webhook. SRS-FUN-02 Система має рахувати метрики Холстеда, Мак-Кейба та CK. SRS-FUN-03 Система має рахувати TDI і hotspot і показувати дашборд. SRS-FUN-04 Система має оцінювати Quality Gate. SRS-FUN-05 Авторизація через GitHub. **NFR:** SRS-NFR-PERF-01 p95 ≤ 300 мс при 50 RPS; SRS-NFR-REL-01 3 повторні спроби; SRS-NFR-SEC-01 JWT. **Verification:** тести, k6. **Glossary:** TDI, Hotspot, JWT, Webhook, Quality Gate.

### Звіт ШІ-аудитора (промпт «Аудитор вимог ISO/IEC/IEEE 29148» – дослівно з методички, підставлено стек і чернетку)

1. **Атомарність:** SRS-FUN-01 містить 2 дії (реєстрація + прийом webhook); SRS-FUN-02 – 3 групи метрик; SRS-FUN-03 – 3 дії (TDI, hotspot, дашборд). Вимоги неатомарні.
2. **Вимірюваність NFR:** відсутні вимоги до часу аналізу, часу відповіді на webhook, тривалості TTL токенів, лімітів запитів; «3 повторні спроби» без затримок і умов.
3. **Верифікація:** «тести» – не метод; потрібні pytest з еталонними фікстурами, k6 з порогом `p(95)<300`, fault injection для GitHub API, Trivy, `docker kill` для перевірки acks_late.
4. **Gap Analysis:** відсутні: перевірка підпису webhook; ідемпотентність доставок; тайм-аут аналізу; RBAC і аудит; шифрування токенів; Rate Limiting; CORS/CSP; резервне копіювання; метрики Prometheus.

### Рішення студента

| Зауваження | Рішення |
| --- | --- |
| Атомарність FR | Прийнято: 5 вимог → 22 атомарні (SRS-FUN-01 … SRS-FUN-22) |
| Відсутні NFR | Прийнято: 16 NFR з ID за категоріями PERF / SCAL / REL / SEC / OBS / MAINT |
| Інструменти верифікації | Прийнято: таблиця Verification Criteria з утилітами |
| «Додати реплікацію PostgreSQL і SLA 99,95 %» | Відхилено: система розгортається на одному VPS; замість реплікації – щодобовий pg_dump, RPO 24 год, RTO 2 год; доступність 99,0 % |
| «Додати OIDC-провайдер Keycloak» | Відхилено: автентифікацію делеговано GitHub OAuth2, окремий IdP надлишковий |

## Завдання 2. C4 Context і Container

### ЧЕРНЕТКА (перша версія Container)

```text
C4Container
  Person(user, "User")
  System_Boundary(b, "TDCS") {
    Container(spa, "Frontend", "Vue")
    Container(api, "Backend", "FastAPI")
    ContainerDb(db, "DB", "PostgreSQL")
  }
  Rel(user, spa, "використовує")
  Rel(spa, api, "передає дані")
  Rel(api, db, "зберігає")
  Rel(api, gh, "звертається")
```

### Звіт ШІ-рев'юера (промпт «Рев'юер архітектури C4» – дослівно з методички)

1. Трасування: відсутні Analysis Worker і Redis, задекларовані в SRS (SRS-FUN-06, ADR); відсутній зовнішній GitHub як `System_Ext` (стрілка на неоголошений вузол `gh`).
2. Контейнери: асинхронний аналіз виконується в «Backend» – суперечить SRS-NFR-PERF-02.
3. Протоколи: «використовує», «передає дані», «зберігає» – абстрактні підписи; не вказано HTTPS, SQL/TCP, RESP/TCP.
4. Інфраструктура: відсутні Reverse Proxy (TLS, CSP), Scheduler (реконсиляція), Prometheus/Grafana.

### Виправлення

Додано контейнери Nginx, Web SPA (Vue 3, TypeScript), Backend API, Analysis Worker, Scheduler, PostgreSQL, Redis, Prometheus, Grafana; кожна стрілка має протокол (REST / HTTPS, SQL / TCP 5432, RESP / TCP 6379, Webhook HTTPS POST + HMAC, Git over HTTPS). Під діаграмою – таблиця трасування контейнер → вимоги SRS.

## Завдання 3. C4 Component (Analysis Worker)

### ЧЕРНЕТКА

```text
AnalyzeTask --> MetricsCalculator --> PostgreSQL
AnalyzeTask --> GitHub (POST status)
MetricsCalculator --> git clone
```

### Звіт ШІ-аудитора (промпт «Аудитор компонентного рівня» – дослівно)

1. Порушення шарів: `MetricsCalculator` пише напряму в PostgreSQL – доменний сервіс залежить від інфраструктури.
2. SOLID: задача Celery викликає GitHub напряму – Tight Coupling; немає інтерфейсів для підміни в тестах.
3. Пайплайн: відсутні валідація аргументів задачі, класифікація помилок (retryable/fatal), телеметрія.
4. Безпека: не показано розшифрування токена; не зафіксовано, що код репозиторію не виконується; немає ліміту розміру клону.

### Виправлення

Введено шари Inbound (`AnalyzeCommitTask`, `TaskPayload`, `TaskErrorHandler`) → Core (`AnalysisOrchestrator`, `MetricsCalculator` (Strategy), `ChurnAnalyzer`, `DebtScorer`, `QualityGateEvaluator`) → Outbound (`Repositories` + Unit of Work, `GitClient`, `GitHubStatusClient`, `TokenVault`, `Telemetry`); зв'язки підписано (інтерфейси, DI, Unit of Work).

## Завдання 4. ADR-001

### ЧЕРНЕТКА

> ADR-001: Вибір брокера. Context: потрібна черга. Alternatives: Celery + Redis, RabbitMQ, Kafka. Decision: Celery + Redis, бо популярний і простий. Consequences: просто налаштувати.

### Звіт ШІ-судді (промпт «ADR Reviewer» – дослівно)

1. Аргументи «популярний», «простий» – неінженерні; потрібні: навантаження (подій/с), вимоги retry/time limit, ресурси VPS.
2. Альтернативи без обмежень: Kafka – JVM, ≈ 1 GB RAM, ручна реалізація retry/DLQ; RabbitMQ – додатковий контейнер, але нативні AMQP-підтвердження.
3. Consequences лише позитивні: не вказано SPOF Redis, visibility timeout і повторне виконання, втрату задач без AOF.

### Виправлення

Context прив'язано до SRS-NFR-PERF-02/03, REL-01/02 та навантаження ≤ 1 подія/с; таблиця альтернатив за 6 критеріями; Consequences містять 4 негативні наслідки з компенсаціями (AOF, реконсилятор, `visibility_timeout=3600` > `time_limit=600`, ідемпотентність). Статус – Approved.

**Підсумок студента:** аудит змістив обґрунтування з «простоти» на відповідність навантаженню та явну компенсацію ризиків Redis як брокера.

## Завдання 5. Git

```bash
git checkout main && git pull
git checkout -b feature/chapter2-architecture
git add docs/srs.md docs/adr docs/2_design.md docs/README.md
git commit -m "docs: implement ISO 29148 SRS, model C4 levels 1-3 via Mermaid and log ADR-001"
git push origin feature/chapter2-architecture
```

**Опис PR:**

> - SRS за ISO/IEC/IEEE 29148: 22 FR, 16 NFR, Verification Criteria, Glossary.
> - C4 Model у Mermaid: Context, Container (9 контейнерів, протоколи на всіх стрілках), Component (Analysis Worker).
> - ADR-001: Celery + Redis vs RabbitMQ vs Kafka – Approved.
> - Трасування: `2_design.md` → `srs.md#srs-*` та `adr/`.

## Пітч (5 хв)

1. (0:00–1:15) SRS: атомарні FR з ID, NFR з числами, таблиця верифікації (k6, pytest, Trivy).
2. (1:15–2:30) C4 L1/L2: зовнішні системи; 9 контейнерів, окремий Web SPA, протоколи.
3. (2:30–3:30) C4 L3: шари Inbound → Core → Outbound, DI, код репозиторію не виконується.
4. (3:30–4:30) ADR-001: чому не Kafka; негативні наслідки та компенсації.
5. (4:30–5:00) PR: Files changed, рендер діаграм GitHub, клік по посиланню на SRS-FUN-06.

## Самоперевірка

| Завдання | Стан |
| --- | --- |
| 1 (1.5 б) | Виконано |
| 2 (2 б) | Виконано; синтаксис Mermaid перевірено парсером mermaid@11 |
| 3 (2 б) | Виконано |
| 4 (1.5 б) | Виконано |
| 5 (1 б) | Виконано локально; push, PR |

## Діаграми лабораторної роботи

Джерело діаграм (Mermaid) – [2_design.md](../2_design.md); нижче – рендер у PNG.

### C4 рівень 1 – System Context

![C4 рівень 1 – System Context](../diagrams/c4-context.png)

### C4 рівень 2 – Container

![C4 рівень 2 – Container](../diagrams/c4-container.png)
