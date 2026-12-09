# Специфікація діаграми прецедентів (StarUML)

Діаграма будується в StarUML (Model → Add Diagram → Use Case Diagram). Файл моделі зберігається як `docs/diagrams/use-case.mdj`, експорт – File → Export Diagram As → PNG у `docs/diagrams/use-case.png`.

## Межа системи

Subject (System Boundary): **TechDebt Control System**.

## Актори

| Актор | Тип | Розташування |
| --- | --- | --- |
| Developer | Первинний | Ліворуч |
| Maintainer | Первинний, узагальнення від Developer | Ліворуч |
| Admin | Первинний, узагальнення від Maintainer | Ліворуч |
| GitHub | Вторинний (зовнішня система, стереотип `«system»`) | Праворуч |
| SonarQube | Вторинний (`«system»`, опційний) | Праворуч |

Зв'язки узагальнення (Generalization): `Maintainer → Developer`, `Admin → Maintainer`.

## Прецеденти

| ID | Прецедент | Асоціації |
| --- | --- | --- |
| UC-01 | Запустити аналіз за webhook і опублікувати Status Check | Developer (ініціатор, через GitHub), GitHub |
| UC-02 | Налаштувати пороги Quality Gate | Maintainer |
| UC-03 | Увійти через GitHub OAuth | Developer, GitHub |
| UC-04 | Зареєструвати репозиторій | Maintainer, GitHub |
| UC-05 | Переглянути дашборд динаміки метрик | Developer |
| UC-06 | Переглянути статус і результати аналізу | Developer |
| UC-07 | Запустити аналіз вручну | Maintainer |
| UC-08 | Керувати ролями користувачів | Admin |
| UC-09 | Переглянути журнал аудиту | Admin |
| UC-10 | Перевірити підпис webhook | – (включається в UC-01) |
| UC-11 | Обчислити метрики та індекс боргу | – (включається в UC-01, UC-07) |
| UC-12 | Оцінити Quality Gate | – (включається в UC-01) |
| UC-13 | Опублікувати Status Check | GitHub (включається в UC-01) |
| UC-14 | Імпортувати метрики SonarQube | SonarQube |
| UC-15 | Обробити збій публікації (повторні спроби) | – |
| UC-16 | Обробити тайм-аут аналізу | – |
| UC-17 | Обробити конфлікт версії політики | – |

## Залежності

| Тип | Від | До | Обґрунтування |
| --- | --- | --- | --- |
| `«include»` | UC-01 | UC-10 | Перевірка підпису обов'язкова |
| `«include»` | UC-01 | UC-11 | Спільна логіка розрахунку (DRY) |
| `«include»` | UC-07 | UC-11 | Спільна логіка розрахунку (DRY) |
| `«include»` | UC-01 | UC-12 | Оцінка політики обов'язкова |
| `«include»` | UC-01 | UC-13 | Публікація обов'язкова |
| `«include»` | UC-02, UC-04, UC-05, UC-06, UC-07, UC-08, UC-09 | UC-03 | Потрібна автентифікація |
| `«extend»` | UC-15 | UC-13 | Extension point: «GitHub API недоступний» (EF-01A) |
| `«extend»` | UC-16 | UC-11 | Extension point: «тривалість > 570 с» (EF-01C) |
| `«extend»` | UC-17 | UC-02 | Extension point: «версія змінилася» (AF-02A) |
| `«extend»` | UC-14 | UC-11 | Extension point: «інтеграцію SonarQube увімкнено» |

Напрямок стрілок: `«include»` – від базового прецеденту до включеного; `«extend»` – від розширення до базового прецеденту.
