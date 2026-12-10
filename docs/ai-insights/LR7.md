# ЛР №7. Architectural Narrative, Use Cases, API-топологія, AppSec, Docs Quality Gate

Захист: 6 хв. Максимум: 8 балів.

Фінальні артефакти: [docs/2_design.md](../2_design.md) (2.1–2.9, висновки), [docs/diagrams/use-case-spec.md](../diagrams/use-case-spec.md), [.github/workflows/docs-linter.yml](../../.github/workflows/docs-linter.yml), [.markdownlint.json](../../.markdownlint.json), моноліт [F2_Diploma_Chapters1-2_Chupak.docx](../export/F2_Diploma_Chapters1-2_Chupak.docx).

Примітка щодо нумерації: структура методички (2.1–2.8) доповнена підрозділом 2.8 «Моделювання логіки критичних вузлів» (алгоритми з ЛР6), тому інтеграційний аудит має номер 2.9.

## Завдання 1. Обґрунтування архітектурного стилю

### ЧЕРНЕТКА

> Для системи обрано мікросервісну архітектуру, бо це сучасно і добре масштабується. Є сервіс API, сервіс аналізу і фронтенд. Використовується CQRS для розділення читання і запису, Repository для доступу до БД і Singleton для конфігурації. Система надійна, бо використовує чергу.

### Architectural Review Log (промпт «Краш-тест архітектурного обґрунтування» – дослівно; ШІ не генерував текст, лише зауваження)

1. «Мікросервіси – це сучасно» – не аргумент; на C4 Container API та Worker використовують спільну БД і один пакет коду – це не мікросервіси. Протиріччя тексту і схеми.
2. CQRS надлишковий при 50 RPS і одній БД: яке окреме сховище читання? Як забезпечується узгодженість?
3. Singleton для конфігурації ускладнює тестування – чому не DI?
4. «Надійна, бо черга» – що відбувається при падінні Redis? При повторній доставці? При недоступності GitHub API – каскадне блокування воркерів?
5. Не згадано: SPOF Redis, at-least-once і ідемпотентність, ліміти пам'яті воркера на великих репозиторіях, зв'язаність через спільну БД.

### Відповіді студента (зміни в тексті 2.1)

- Стиль перекваліфіковано на **модульний моноліт з асинхронними воркерами**; аргументи – різний профіль ресурсів (I/O-bound vs CPU-bound), SRS-NFR-PERF-02/03, локальні ACID-транзакції.
- CQRS явно відхилено з обґрунтуванням; Singleton замінено на DI.
- Додано таблицю ризиків стилю з компенсаціями (AOF + реконсилятор, тайм-аут 10 с + 3 спроби, ідемпотентність, `worker_max_memory_per_child`, `import-linter`).

## Завдання 2. Use Case діаграма (StarUML) та специфікації

Діаграма будується в StarUML за [use-case-spec.md](../diagrams/use-case-spec.md): межа системи, 3 первинні актори з узагальненням, 2 вторинні, 17 прецедентів, `«include»`/`«extend»`. Експорт PNG → `docs/diagrams/use-case.png`, файл моделі → `docs/diagrams/use-case.mdj` (додати до коміту).

Порядок дій у StarUML (≈ 15 хв):

1. File → New; Model → Add Diagram → Use Case Diagram.
2. Палітра: Subject → назва «TechDebt Control System».
3. Actor ×5 (зліва Developer, Maintainer, Admin; справа GitHub, SonarQube зі стереотипом `system`).
4. Generalization: Maintainer → Developer, Admin → Maintainer.
5. Use Case ×17 усередині Subject (назви з таблиці специфікації).
6. Association: актор → прецедент (таблиця «Прецеденти»).
7. Include / Extend за таблицею «Залежності»; для Extend задати Extension Point.
8. File → Export Diagram As → PNG.

### ЧЕРНЕТКА UC-01 (до аудиту)

| Крок | Дія актора | Реакція системи |
| --- | --- | --- |
| 1 | Розробник робить push | Система отримує webhook |
| 2 | – | Система аналізує код |
| 3 | – | Система зберігає дані |
| 4 | – | Система відправляє статус у GitHub |

Exception: «Якщо GitHub недоступний – показати помилку».

### Use Case Review Log (промпт «Краш-тест Use Case специфікацій» – дослівно)

1. Preconditions не розділено на продуктові та інфраструктурні; не вказано стан воркера, Redis, токена, відсутність дубліката запуску.
2. Happy Path: «аналізує код», «зберігає дані» – без конкретики (які запити, де перевірка підпису, коли задача ставиться в чергу відносно commit транзакції).
3. Alternative Flows відсутні: повторна доставка, той самий SHA у двох подіях, перший PR без базового коміту, вимкнена політика; немає «Старт із кроку №X / Повернення на крок №Y».
4. Exception Flows: «показати помилку» – що з даними? Скільки спроб? Що при падінні воркера посеред запису метрик (часткові дані)? Що при тайм-ауті – чи блокується PR назавжди?
5. UC-02: конкурентне редагування політики (lost update), прострочений JWT, втрата з'єднання з БД – не описано.

### Виправлення студента

UC-01 і UC-02 переписано (підрозділ 2.6): 9 і 6 кроків Happy Path з конкретними SQL-операціями, перевірками і викликами API; AF-01A–E, AF-02A–C з посиланням на кроки; EF-01A (недоступність GitHub API: 3 спроби 2/4/8 с, `PUBLISH_FAILED`), EF-01B (падіння воркера: `acks_late`, ідемпотентне видалення часткових метрик, `FAILED` після 3 спроб), EF-01C (тайм-аут: `ROLLBACK`, `TIMED_OUT`, статус `error`), EF-02A (`ROLLBACK` політики і аудиту), EF-02B (refresh-токен). Відповідні `«extend»` додано в діаграму (UC-15, UC-16, UC-17).

## Завдання 3. Топологія API та Data Flows

### ЧЕРНЕТКА

| ID | Метод | URI | Payload |
| --- | --- | --- | --- |
| API-REQ-01 | GET | /repositories?user_id=… | – |
| API-REQ-02 | POST | /analysis | repo_id |
| API-REQ-03 | GET | /runs/{id} | – |

### API Integration Review Log (промпт «Краш-тест мережевої взаємодії» – дослівно)

1. Розбіжності з openapi.yaml: `/analysis` і `/runs` відсутні в контракті; у контракті `/repositories/{repositoryId}/analysis-runs`, `/analysis-runs/{runId}`.
2. Безпека: `user_id` у query – IDOR і витік у логах; GET `/runs/{id}` без перевірки власника; мутуючі маршрути без CSRF.
3. Інваріанти: немає пагінації, Max Body Size для webhook, CORS з credentials, Rate Limiting; не описано контейнер-обробник.

### Виправлення

Матриця з 20 маршрутів, 100 % відповідність openapi.yaml, колонки «Доступ» і «Контейнер-обробник»; `user_id` видалено (ідентифікація з JWT); `OwnershipPolicy` (404 для чужих об'єктів); пагінація `limit ≤ 100`; ліміт тіла 1 MB (Nginx + 413); CORS лише для origin SPA; Data Flow 1 (webhook → Status Check) і Data Flow 2 (дашборд, кешування 60 с).

## Завдання 4. Серверне ядро та AppSec

### ЧЕРНЕТКА

> Сервер захищений JWT-токенами. Дані валідуються Pydantic. Паролі не зберігаються, бо вхід через GitHub. Використовується HTTPS.

### AppSec Vulnerability Log (промпт «Краш-тест контуру безпеки бекенду» – дослівно)

1. Security theater: «захищений JWT» – алгоритм, TTL, де зберігається токен, як відкликається?
2. OWASP: BOLA/IDOR – хто перевіряє, що `runId` належить доступному репозиторію? Mass Assignment – чи можна передати `role` або `version` у тілі? Injection – `git clone` з даними користувача через shell?
3. Інфраструктура: Rate Limiting, CSRF при cookie, XSS, підпис webhook і timing attack, шифрування GitHub-токенів у БД, секрети в `.env`, сканування залежностей, Audit Logging, SSRF через URL репозиторію.

### Виправлення

- 2.3.2: друга C4 Component діаграма – Backend API (Security Middlewares, AuthGuard, RoleGuard, WebhookSignatureVerifier, DTO, OwnershipPolicy, AuditLogger, GlobalErrorHandler) і опис шляху запиту Inbound → Core → Outbound.
- 2.4: таблиця з 12 загроз OWASP Top 10 / API Security Top 10 з конкретними механізмами: JWT HS256 (ключ ≥ 256 біт, TTL 15 хв), refresh з ротацією і списком `jti`, `HttpOnly; Secure; SameSite=Strict`, double-submit CSRF, `extra="forbid"`, `hmac.compare_digest`, Fernet для токенів, Trivy + pip-audit + gitleaks, append-only `audit_logs`, обмеження SSRF.
- Примітка: Argon2id/Bcrypt не застосовуються, оскільки система не зберігає паролів (автентифікація делегована GitHub OAuth2); це зазначено як свідоме рішення.

## Завдання 5. Консолідація і Docs Quality Gate

- Моноліт Розділів 1–2: [F2_Diploma_Chapters1-2_Chupak.docx](../export/F2_Diploma_Chapters1-2_Chupak.docx) – завантажити в Google Docs (діаграми Mermaid вставити як PNG, експортовані з GitHub або Mermaid Live Editor).
- CI: `.github/workflows/docs-linter.yml` – 3 jobs: markdownlint (`DavidAnson/markdownlint-cli2-action`), валідація OpenAPI, перевірка синтаксису Mermaid. Локальний прогін: markdownlint – «0 issues in 0 files», OpenAPI – valid, Mermaid – 8/8 OK.

### AI Insights (налаштування лінтера)

Перший прогін markdownlint дав помилки MD060 (стиль роздільників таблиць `|---|`). Виправлено нормалізацією роздільників до `| --- |` у всіх файлах; правило MD013 (довжина рядка) вимкнено як неприйнятне для україномовних абзаців; для MD033 дозволено лише `<a>` (якорі трасування SRS).

```bash
git checkout main && git pull
git checkout -b feature/chapter2-final
git add -A
git commit -m "docs: consolidate chapter 2 with use cases, API topology, AppSec and add docs quality gate"
git push origin feature/chapter2-final
```

**Опис PR:**

> - 2.1: обґрунтування модульного моноліту з асинхронними воркерами, патерни, ризики.
> - 2.3–2.4: C4 Component Backend API, AppSec за OWASP Top 10.
> - 2.5: топологія 20 маршрутів, Data Flows. 2.6: UC-01, UC-02 (Happy Path, AF, EF).
> - CI: Docs Quality Gate (markdownlint, OpenAPI, Mermaid).

## Пітч (6 хв)

1. (0:00–1:00) 2.1: чому модульний моноліт, а не мікросервіси; таблиця ризиків.
2. (1:00–2:45) StarUML-діаграма; UC-01 Happy Path, EF-01B (падіння воркера).
3. (2:45–3:45) Матриця маршрутів, Data Flow webhook; IDOR і CSRF.
4. (3:45–4:45) AppSec: 3–4 рядки таблиці OWASP.
5. (4:45–6:00) PR із зеленим статусом Docs Quality Gate; моноліт Розділів 1–2.

## Самоперевірка

| Завдання | Стан |
| --- | --- |
| 1 (1.25 б) | Виконано |
| 2 (3 б) | Специфікації виконано; діаграму намалювати в StarUML за специфікацією, експортувати PNG |
| 3 (1.25 б) | Виконано |
| 4 (1.25 б) | Виконано |
| 5 (1.25 б) | Виконано локально; після push перевірити зелений статус Actions |

## Діаграми лабораторної роботи

Джерело діаграм (Mermaid) – [2_design.md](../2_design.md); нижче – рендер у PNG.

### Діаграма прецедентів (Use Case)

![Діаграма прецедентів (Use Case)](../diagrams/use-case.png)

### C4 рівень 3 – компоненти Analysis Worker

![C4 рівень 3 – компоненти Analysis Worker](../diagrams/c4-component-worker.png)

### C4 рівень 3 – компоненти Backend API

![C4 рівень 3 – компоненти Backend API](../diagrams/c4-component-api.png)
