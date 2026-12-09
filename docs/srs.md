# Software Requirements Specification (SRS)

Специфікація вимог до програмного забезпечення за структурою ISO/IEC/IEEE 29148.

| Атрибут | Значення |
| --- | --- |
| Система | TechDebt Control System (TDCS) |
| Версія документа | 1.1 (після ШІ-аудиту) |
| Статус | Approved |
| Цільове середовище | Один VPS: 4 vCPU, 8 GB RAM, 80 GB SSD; Docker Compose |

## 1. System Context

### 1.1. Межі системи (Scope)

Система TDCS виконує автоматизований аналіз Python-репозиторіїв, розміщених у GitHub, обчислює метрики складності та технічного боргу, оцінює політику Quality Gate для кожного коміту або Pull Request та публікує результат як GitHub Status Check. До меж системи належать: Vue 3 SPA, REST API, фонові воркери аналізу, PostgreSQL, Redis, контур моніторингу (Prometheus, Grafana).

Поза межами системи: виконання тестів проєкту, аналіз мов, відмінних від Python, керування правилами захисту гілок у GitHub (налаштовується адміністратором репозиторію вручну).

### 1.2. Зовнішні взаємодії

| Зовнішня сторона | Тип | Взаємодія |
| --- | --- | --- |
| Developer | Person | Переглядає статус аналізу та дашборд метрик через SPA |
| Maintainer | Person | Реєструє репозиторії, налаштовує політики Quality Gate |
| Admin | Person | Керує ролями користувачів, переглядає журнал аудиту |
| GitHub OAuth | System_Ext | Автентифікація користувачів (OAuth2 Authorization Code) |
| GitHub REST API | System_Ext | Створення webhook, отримання даних PR, публікація статусів |
| GitHub Webhooks | System_Ext | Доставка подій `push`, `pull_request` |
| SonarQube Web API | System_Ext (опційно) | Імпорт додаткових метрик |

### 1.3. Ролі користувачів (RBAC)

| Роль | Права |
| --- | --- |
| `VIEWER` | Перегляд репозиторіїв, запусків аналізу та метрик |
| `MAINTAINER` | Права `VIEWER` + реєстрація репозиторіїв, ручний запуск аналізу, керування політиками Quality Gate |
| `ADMIN` | Права `MAINTAINER` + керування ролями, перегляд журналу аудиту |

## 2. Functional Requirements

### 2.1. Інтеграція з GitHub

- <a id="srs-fun-01"></a>**SRS-FUN-01.** Система повинна автентифікувати користувача через GitHub OAuth2 (Authorization Code Flow) зі скоупами `read:user`, `repo`, `admin:repo_hook`.
- <a id="srs-fun-02"></a>**SRS-FUN-02.** Система повинна дозволяти користувачу з роллю `MAINTAINER` зареєструвати репозиторій за повною назвою `owner/name`.
- <a id="srs-fun-03"></a>**SRS-FUN-03.** Система повинна створювати webhook у GitHub для зареєстрованого репозиторію з подіями `push` і `pull_request` та унікальним секретом.
- <a id="srs-fun-04"></a>**SRS-FUN-04.** Система повинна відхиляти доставку webhook з невалідним підписом `X-Hub-Signature-256` з кодом 401.
- <a id="srs-fun-05"></a>**SRS-FUN-05.** Система повинна ігнорувати повторну доставку події з тим самим `X-GitHub-Delivery` (ідемпотентність).

### 2.2. Оркестрація аналізу

- <a id="srs-fun-06"></a>**SRS-FUN-06.** Система повинна створювати запис запуску аналізу (`AnalysisRun`) зі статусом `QUEUED` і ставити задачу в чергу Celery для кожної прийнятої події.
- <a id="srs-fun-07"></a>**SRS-FUN-07.** Система повинна виконувати не більше одного запуску аналізу для пари (репозиторій, SHA коміту).
- <a id="srs-fun-08"></a>**SRS-FUN-08.** Система повинна переводити запуск у статус `TIMED_OUT`, якщо аналіз триває понад 600 с.
- <a id="srs-fun-09"></a>**SRS-FUN-09.** Система повинна дозволяти користувачу з роллю `MAINTAINER` запустити аналіз вручну для гілки за замовчуванням.

### 2.3. Аналіз коду

- <a id="srs-fun-10"></a>**SRS-FUN-10.** Система повинна обчислювати для кожного Python-файлу: LOC, SLOC, сумарну та максимальну цикломатичну складність, метрики Холстеда (V, D, E).
- <a id="srs-fun-11"></a>**SRS-FUN-11.** Система повинна обчислювати для кожного класу метрики WMC, DIT, NOC, CBO, LCOM4.
- <a id="srs-fun-12"></a>**SRS-FUN-12.** Система повинна обчислювати кількість комітів, що змінювали файл, за останні 90 днів (churn).
- <a id="srs-fun-13"></a>**SRS-FUN-13.** Система повинна обчислювати індекс технічного боргу файлу та репозиторію в діапазоні [0; 100].
- <a id="srs-fun-14"></a>**SRS-FUN-14.** Система повинна обчислювати hotspot-індекс файлу в діапазоні [0; 1].

### 2.4. Quality Gate

- <a id="srs-fun-15"></a>**SRS-FUN-15.** Система повинна зберігати для кожного репозиторію одну активну політику Quality Gate з порогами: `max_tdi`, `max_tdi_delta`, `max_function_cc`, `max_class_cbo`.
- <a id="srs-fun-16"></a>**SRS-FUN-16.** Система повинна оцінювати політику Quality Gate для пари (базовий коміт, цільовий коміт) з результатом `PASSED` або `FAILED` та переліком порушених умов.
- <a id="srs-fun-17"></a>**SRS-FUN-17.** Система повинна публікувати результат через GitHub Status API з контекстом `tdcs/quality-gate`.

### 2.5. Звітність

- <a id="srs-fun-18"></a>**SRS-FUN-18.** Система повинна надавати історію значень TDI та агрегованих метрик репозиторію за вибраний період.
- <a id="srs-fun-19"></a>**SRS-FUN-19.** Система повинна надавати перелік 10 файлів з найвищим hotspot-індексом для запуску аналізу.
- <a id="srs-fun-20"></a>**SRS-FUN-20.** Система може імпортувати метрики із SonarQube Web API, якщо інтеграцію налаштовано (опційна вимога).

### 2.6. Безпека та аудит

- <a id="srs-fun-21"></a>**SRS-FUN-21.** Система повинна перевіряти роль користувача перед виконанням кожної мутуючої операції.
- <a id="srs-fun-22"></a>**SRS-FUN-22.** Система повинна записувати в журнал аудиту: вхід користувача, реєстрацію та видалення репозиторію, зміну політики Quality Gate, зміну ролі.

## 3. Non-Functional Requirements

Усі значення є цільовими для середовища, зазначеного в шапці документа.

| ID | Категорія | Вимога |
| --- | --- | --- |
| <a id="srs-nfr-perf-01"></a>SRS-NFR-PERF-01 | Продуктивність | Latency читальних ендпоінтів `GET /api/v1/*`, p95 ≤ 300 мс при 50 RPS протягом 5 хв |
| <a id="srs-nfr-perf-02"></a>SRS-NFR-PERF-02 | Продуктивність | Час відповіді `POST /api/v1/webhooks/github`, p95 ≤ 500 мс |
| <a id="srs-nfr-perf-03"></a>SRS-NFR-PERF-03 | Продуктивність | Тривалість аналізу репозиторію ≤ 50 000 LOC, p95 ≤ 300 с |
| <a id="srs-nfr-scal-01"></a>SRS-NFR-SCAL-01 | Масштабованість | Підтримка 50 зареєстрованих репозиторіїв і 2–4 воркерів Celery без зміни коду |
| <a id="srs-nfr-rel-01"></a>SRS-NFR-REL-01 | Надійність | Повторні спроби викликів GitHub API: 3, затримка 2, 4, 8 с при HTTP 5xx, 429 або тайм-ауті з'єднання |
| <a id="srs-nfr-rel-02"></a>SRS-NFR-REL-02 | Надійність | 0 втрачених задач при примусовому завершенні контейнера воркера (`acks_late=True`, `task_reject_on_worker_lost=True`) |
| <a id="srs-nfr-rel-03"></a>SRS-NFR-REL-03 | Надійність | Доступність API ≥ 99,0 % за календарний місяць |
| <a id="srs-nfr-rel-04"></a>SRS-NFR-REL-04 | Надійність | Резервна копія PostgreSQL (`pg_dump`) щодоби; RPO ≤ 24 год, RTO ≤ 2 год |
| <a id="srs-nfr-sec-01"></a>SRS-NFR-SEC-01 | Безпека | JWT (HS256): access-токен TTL 15 хв, refresh-токен TTL 7 діб; зберігання в cookie `HttpOnly; Secure; SameSite=Strict` |
| <a id="srs-nfr-sec-02"></a>SRS-NFR-SEC-02 | Безпека | Rate Limiting: 100 запитів/хв на користувача, 60 запитів/хв на IP для webhook; відповідь 429 з заголовком `Retry-After` |
| <a id="srs-nfr-sec-03"></a>SRS-NFR-SEC-03 | Безпека | GitHub-токени та секрети webhook зберігаються зашифрованими (Fernet: AES-128-CBC + HMAC-SHA256) |
| <a id="srs-nfr-sec-04"></a>SRS-NFR-SEC-04 | Безпека | 0 вразливостей рівня CRITICAL та HIGH в образах контейнерів за Trivy |
| <a id="srs-nfr-sec-05"></a>SRS-NFR-SEC-05 | Безпека | CORS дозволяє лише origin SPA; Nginx встановлює заголовки CSP `default-src 'self'`, HSTS, `X-Content-Type-Options: nosniff` |
| <a id="srs-nfr-obs-01"></a>SRS-NFR-OBS-01 | Observability | Експорт метрик Prometheus: `http_request_duration_seconds`, `analysis_duration_seconds`, `celery_queue_length`; інтервал збору 15 с |
| <a id="srs-nfr-maint-01"></a>SRS-NFR-MAINT-01 | Супровід | Покриття тестами backend ≥ 80 %, frontend ≥ 70 % |
| <a id="srs-nfr-maint-02"></a>SRS-NFR-MAINT-02 | Супровід | Максимальна цикломатична складність функцій власного коду системи ≤ 10 |

## 4. Verification Criteria

| Вимога | Метод верифікації | Інструмент |
| --- | --- | --- |
| SRS-FUN-01, SRS-FUN-21 | Інтеграційний тест з мок-сервером OAuth; тест відмови 403 для ролі `VIEWER` | pytest, httpx |
| SRS-FUN-04, SRS-FUN-05 | Тест з невалідним підписом (очікується 401) та повторним `X-GitHub-Delivery` (очікується 202 без нової задачі) | pytest |
| SRS-FUN-06 – SRS-FUN-08 | Інтеграційний тест черги з Redis у контейнері; тест тайм-ауту зі штучною затримкою | pytest, Testcontainers |
| SRS-FUN-10, SRS-FUN-11 | Порівняння з еталонними значеннями на фікстурних Python-файлах; звірка CC з radon і Lizard | pytest |
| SRS-FUN-13 – SRS-FUN-16 | Табличні тести формул з граничними значеннями | pytest (parametrize) |
| SRS-FUN-17 | Контрактний тест запиту до Status API на мок-сервері | pytest, respx |
| SRS-FUN-18, SRS-FUN-19 | E2E-сценарій у SPA | vitest, Playwright |
| SRS-NFR-PERF-01, SRS-NFR-PERF-02 | Навантажувальний тест: 50 RPS, 5 хв; поріг `p(95)<300` | k6 |
| SRS-NFR-PERF-03 | Аналіз еталонного репозиторію 50 000 LOC, 20 прогонів | pytest-benchmark, Prometheus |
| SRS-NFR-REL-01 | Fault injection: мок GitHub повертає 503 двічі | pytest, respx |
| SRS-NFR-REL-02 | `docker kill` воркера під час аналізу; перевірка повторного виконання | Docker, pytest |
| SRS-NFR-REL-03 | Моніторинг uptime | Prometheus, Grafana |
| SRS-NFR-SEC-01, SRS-NFR-SEC-05 | Перевірка атрибутів cookie та заголовків відповіді | pytest, OWASP ZAP baseline |
| SRS-NFR-SEC-02 | Перевищення ліміту, очікується 429 | k6 |
| SRS-NFR-SEC-04 | Сканування образів у CI | Trivy |
| SRS-NFR-MAINT-01, SRS-NFR-MAINT-02 | Звіт покриття та статичний аналіз у CI | pytest-cov, vitest coverage, SonarQube, radon |

## 5. Glossary

| Термін | Визначення |
| --- | --- |
| Technical Debt | Накопичені структурні дефекти коду, що підвищують вартість подальших змін |
| TDI (Technical Debt Index) | Нормований інтегральний показник боргу в діапазоні [0; 100], розрахований за формулою розділу 2.6 |
| Hotspot | Файл з одночасно високою складністю та високою частотою змін за історією git |
| Quality Gate | Набір умов, невиконання яких блокує злиття Pull Request |
| Webhook | HTTP-зворотний виклик, яким GitHub повідомляє систему про подію в репозиторії |
| Status Check | Статус коміту в GitHub (`pending`, `success`, `failure`, `error`), що публікується через Status API |
| JWT | JSON Web Token – підписаний токен із claims користувача для stateless-автентифікації |
| Latency p95 | Значення часу відповіді, яке не перевищують 95 % запитів |
| Idempotency | Властивість операції давати той самий результат при повторному виконанні |
