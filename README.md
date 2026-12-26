<!-- readme-ru:start -->
<img width="1254" height="1254" alt="Odyssey" src="https://github.com/user-attachments/assets/834dcd94-cf62-42b7-97d7-055ec4a46647" />

# Odyssey

**Русский** | [English](README_ENG.md)

[Мониторинг Kafka и JVM через JMX](docs/jmx.md) входит в опциональный вариант backend Open Source Core.

[Последняя стабильная версия](https://github.com/Egorich88/odyssey-kafka/releases/latest) · [Backend & JMX](https://hub.docker.com/r/egorich27/kafka-control-backend) · [Frontend](https://hub.docker.com/r/egorich27/kafka-control-frontend)

## Docker Hub Statistics

![ODYSSEY Docker Hub Statistics](https://raw.githubusercontent.com/Egorich88/odyssey-kafka/main/.github/assets/dockerhub-card.svg)


**Odyssey** — современный легковесный веб-интерфейс **Kafka Monitoring & Management** для визуального администрирования Apache Kafka. 
Построен на Go и React с нуля: от консольных утилит до production-готового микросервиса с автоматизированным CI/CD, контейнеризацией, уведомлениями о релизах и примерами манифестов Kubernetes.

> Раньше проект назывался Kafka System Control (KSC).
> Новое имя — Odyssey — отражает суть инструмента: быть надёжным штурвалом и картой для инженера в бушующем море данных Apache Kafka.

### 📌 В чем фишка Odyssey?

Для стандартного backend на Go среда Java не требуется. Для мониторинга JVM и Kafka через JMX выберите [вариант backend с Java Helper](docs/jmx.md). Оба варианта используют один frontend на React.


## 🌊 Почему Odyssey?

**Сильный бренд вместо «безликости»**

Прежнее техническое название отлично описывало суть, но звучало перегруженно. Odyssey — короткое, запоминающееся имя, которое легко пишется в консоли, быстро гуглится и формирует уникальный ИТ-бренд инфраструктурного ПО.

**Метафора для SRE и DevOps**

В греческой мифологии Одиссей — великий штурман и капитан, прошедший сквозь рифы, шторма и ловушки. Apache Kafka — это огромное и непредсказуемое море данных, где каждый день штормит от лагов консьюмеров, падения брокеров и просроченных SSL-сертификатов. Odyssey выступает в роли надёжного и точного штурвала для инженера.

**Экспертиза из Финтеха**

Инструмент спроектирован с учетом жестких требований к безопасности, производительности и удобству, основанных на многолетнем опыте эксплуатации высоконагруженных платформ в крупнейших банковских экосистемах.

**Чёткое позиционирование**

Позиционирование Odyssey как **Kafka Monitoring & Management** сразу заявляет, что это визуальный, легкий, но при этом мощный инструмент всестороннего контроля, анализа и управления очередями сообщений.

## Возможности Odyssey Core

### Community Edition v4.4.6 · Реализовано

- ✅ Интерфейс RU/EN, светлая и тёмная темы, переключение Kafka-профилей и ссылка на документацию в Sidebar.
- ✅ Обзор, брокеры, топики, группы потребителей, offsets, lag и поиск сообщений.
- ✅ Опциональный [мониторинг Linux по SSH](docs/guide.md#мониторинг-linux-по-ssh) с историей метрик, диагностикой и сведениями о процессе Kafka.
- ✅ PLAINTEXT, mTLS и SASL PLAIN или SCRAM поверх TLS. GSSAPI временно отключён.
- ✅ Локальный владелец, серверные сессии, зашифрованные профили и серверная политика адресов.
- ✅ Мастер HTTPS в Docker с локальным CA, собственным PEM или Let's Encrypt для подходящего публичного домена.
- ✅ Опциональный JVM/JMX через Java helper и [история метрик Kafka, SSH и JMX в RAM + bbolt](docs/metrics-storage.md) на 1, 6, 24 или 72 часа. После перезапуска история восстанавливается из bbolt. Запись отключена по умолчанию. Для применения настроек перезапустите backend.

### В разработке

Управление ACL, сброс offsets и операции управления брокерами пока недоступны.

### Enterprise Edition · Roadmap

Периоды 7 и 30 дней обозначены как планы. Активация отсутствует.

[Документация RU](https://egorich88.github.io/odyssey-kafka/) · [English documentation](https://egorich88.github.io/odyssey-kafka/en/)


В разделе «О продукте» доступны документация и история выпусков. Страница «Брокеры» показывает топологию и метрики выбранного брокера. На странице «Обзор» можно проверить нагрузку брокеров и сроки действия сертификатов.

## 🏗️ Архитектура

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
  <img src="docs/assets/architecture.svg" width="100%" alt="Odyssey Community Edition — работа приложения и публикация">
</picture>

[Архитектура и потоки данных](https://egorich88.github.io/odyssey-kafka/architecture/) · [Dark SVG](docs/assets/architecture.svg) · [Light SVG](docs/assets/architecture-light.svg)


| Компонент | Технологии |
|---|---|
| **Frontend** | React, Vite, TypeScript, CSS |
| **Backend** | Go, franz-go / kadm, net/http |
| **Инфраструктура** | Docker, Docker Compose, GitHub Actions, Docker Hub, Terraform, Yandex Cloud |
| **Оркестрация** | Примеры манифестов Kubernetes |
| **Уведомления** | Telegram Bot API, MAX Bot API |

## Быстрый старт

Используйте исходники выбранного тега и пройдите [мастер HTTPS](docs/https-first-run.md). Стандартные адреса Docker-установки: мастер на `http://localhost:8787/setup/`, интерфейс на `https://localhost:8443`. Владелец создаётся интерактивно на Docker-хосте. Разрешите bootstrap и advertised endpoints Kafka на сервере перед подключением.

Для обновления сохраните приватные тома и отдельный ключ. Если профили ещё находятся в браузере, сначала выполните [миграцию на прежнем origin](docs/security-owner-migration.md).


Из корня исходников релиза с Docker Compose v2 для localhost выполните следующие команды.

```bash
export COMPOSE_PROJECT_NAME=odyssey
docker compose --profile setup build
docker compose up -d https-local-init
```

После активации HTTPS и сверки SHA-256 локального CA создайте владельца один раз командой `docker compose --profile setup run --rm owner-init`.

## 🔁 CI/CD (GitHub Actions)

Основные задачи CI/CD

- **verify** — запускается при push в `main` с учётом фильтров путей. Проверяет корректность сборки backend и frontend компонентов без публикации артефактов.
- **release** — запускается для тега версии `v*`. Осуществляет сборку и пуш продакшн-образов в Docker Hub, формирует GitHub Release.
- 🧪 **deploy-to-kubernetes** — ручной запуск сценария развертывания через `workflow_dispatch` на теге с флагом `deploy=true` после успешной задачи `release`.

Официальные образы:
- `egorich27/kafka-control-backend`
- `egorich27/kafka-control-frontend`

## 🔔 Уведомления о релизах

После успешного релизного запуска CI/CD сервис Release Notifier читает опубликованный GitHub Release и отправляет описание в Telegram и MAX. Если доступен файл `docs/screenshots/<тег>.png`, он прикладывается к сообщению.

<img src="https://cdn.simpleicons.org/telegram/26A5E4" width="16" height="16" alt="Telegram"> **Telegram**

<img src="https://github.com/user-attachments/assets/884de16b-5e86-4109-896c-19292cfd9d7e" width="16" height="16" alt="MAX" /> **MAX**


## 📦 Релизы
Вся история версий доступна на странице
[Releases](https://github.com/Egorich88/odyssey-kafka/releases).

Каждый релиз включает:

- Docker-образы, готовые к использованию.

- Подробный changelog.

- Архив исходного кода.

## 🤝 Автор

🧑‍💻**Egorich88**

Проект создан как демонстрация современных DevOps-подходов:
от консольных скриптов до production-готовых микросервисов с полным CI/CD.

«**Movement – life!**»

## 📄 Лицензия

Этот проект распространяется под лицензией **Apache License 2.0**. Подробности в файле [LICENSE](LICENSE).

## ⚠️ Товарный знак

Название «Kafka» и логотип Kafka являются зарегистрированными товарными знаками The Apache Software Foundation (ASF). Odyssey — это независимый инструмент с открытым исходным кодом, предназначенный для управления кластерами Apache Kafka. Odyssey не является частью Apache Kafka, не поддерживается и не спонсируется ASF. Все упоминания «Kafka» и «Кафка» используются исключительно в техническом смысле для обозначения совместимой технологии.

## Powered by

<img width="461" height="176" alt="Монтажная область 1" src="https://github.com/user-attachments/assets/65593be3-d1f2-4c96-90a3-210702ea3c29" />
<!-- readme-ru:end -->
