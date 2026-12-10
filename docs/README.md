# Документація кваліфікаційного проєкту

Навігаційний дашборд документації (Docs-as-Code).

## Зміст

| Файл | Розділ пояснювальної записки |
| --- | --- |
| [proposal.md](proposal.md) | Thesis Proposal |
| [0_intro.md](0_intro.md) | Вступ і науковий апарат |
| [1_analysis.md](1_analysis.md) | Розділ 1. Аналіз предметної області та постановка задачі |
| [2_design.md](2_design.md) | Розділ 2. Проєктування системи |
| [srs.md](srs.md) | Специфікація вимог (ISO/IEC/IEEE 29148) |
| [adr/](adr/) | Architecture Decision Records |
| [api/openapi.yaml](api/openapi.yaml) | API-контракт OpenAPI 3.0 |
| [diagrams/use-case-spec.md](diagrams/use-case-spec.md) | Специфікація діаграми прецедентів (StarUML) |
| [3_implementation.md](3_implementation.md) | Розділ 3. Реалізація, тестування, розгортання |
| [4_conclusions.md](4_conclusions.md) | Висновки |

## Робочі документи

- Монолітний документ Розділів 1–2: [F2_Diploma_Chapters1-2_Chupak.docx](export/F2_Diploma_Chapters1-2_Chupak.docx)
- Монолітний документ Розділу 1: [F2_Diploma_Chapter1_Chupak.docx](export/F2_Diploma_Chapter1_Chupak.docx) (хмарна копія Google Docs з правом «Can comment»: [посилання](https://docs.google.com/) – вставити після завантаження).

## Ключові нефункціональні вимоги (NFRs Matrix)

| Категорія | Цільове значення (один VPS: 4 vCPU, 8 GB RAM) |
| --- | --- |
| Latency API, p95 | ≤ 300 мс при 50 RPS |
| Відповідь на webhook, p95 | ≤ 500 мс |
| Аналіз репозиторію ≤ 50 000 LOC, p95 | ≤ 5 хв |
| Повторні спроби при збоях GitHub API | 3 (2, 4, 8 с) |
| Втрата задач при падінні воркера | 0 |
| Автентифікація | GitHub OAuth2 + JWT у httpOnly cookie |
| Вразливості образів (Trivy) | 0 CRITICAL / HIGH |

## Контроль якості документації

Кожен Pull Request у `main` перевіряється конвеєром [Docs Quality Gate](../.github/workflows/docs-linter.yml): markdownlint, валідація OpenAPI, перевірка синтаксису Mermaid.

## Календарний план

| № з/п | Назва етапу кваліфікаційної роботи | Термін виконання | Статус |
| --- | --- | --- | --- |
| 1 | Аналіз предметної області, методів оцінки технічного боргу та програмних аналогів | Жовтень 2026 | Done |
| 2 | Формалізація функціональних і нефункціональних вимог (SRS), фіксація ADR | Листопад 2026 | Done |
| 3 | Проєктування архітектури за моделлю C4, моделі даних (ERD) та API-контракту OpenAPI | Листопад – Грудень 2026 | Done |
| 4 | Алгоритмізація розрахунку CK-метрик, індексу боргу, hotspot-індексу та Quality Gate | Грудень 2026 | Done |
| 5 | Реалізація ядра аналізу метрик, REST API та фонових воркерів Celery | Січень – Лютий 2027 | To Do |
| 6 | Реалізація Vue 3 SPA та інтеграції з GitHub webhook і Status API | Березень 2027 | To Do |
| 7 | Контейнеризація (Docker Compose), конвеєр CI/CD та контур Observability | Березень 2027 | To Do |
| 8 | Інструментальний аудит: pytest, vitest, k6, Trivy, статичний аналіз | Квітень 2027 | To Do |
| 9 | Науково-практична апробація: тези доповіді або стаття | Квітень 2027 | To Do |
| 10 | Нормоконтроль, перевірка на плагіат, передзахист | Травень 2027 | To Do |
