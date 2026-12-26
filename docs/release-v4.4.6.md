# Odyssey v4.4.6 — Persistent Metrics Storage

**Русский**

- В Community Edition добавлено локальное хранение истории Kafka, SSH и JVM/JMX в bbolt. По умолчанию запись выключена. Настройки применяются после перезапуска backend.
- Срок хранения — 1, 6, 24 или 72 часа. По умолчанию 72 часа и лимит 2 ГиБ. Старые настройки на 7 и 30 дней ограничиваются 72 часами. До перехода сохраните и проверьте резервную копию. При наличии прежней базы подтвердите очистку старых точек через `ODYSSEY_METRICS_CONFIRM_72H=true` после проверки копии.
- После перезапуска графики объединяют сохранённые данные с оперативной историей в RAM. Абсолютный диапазон учитывает границы доступных измерений.
- После первого часа шаг агрегации составляет минуту, после суток — пять минут. События сохраняются без усреднения.
- Для Docker Compose предусмотрен отдельный том, для Kubernetes — отдельный PVC и одна реплика backend. Перед обновлением проверьте права каталога и подготовьте резервную копию. Подробности в `docs/metrics-storage.md`.
- Для JMX используйте `ODYSSEY_JMX_IMAGE=egorich27/kafka-control-backend:v4.4.6-jmx`.

**English**

- Community Edition adds local bbolt history for Kafka, SSH and JVM/JMX. Persistence is off by default. Restart the backend to apply saved changes.
- Choose 1, 6, 24 or 72 hours of retention. Defaults are 72 hours and a 2 GiB budget. Legacy 7- and 30-day settings are capped at 72 hours. Back up the existing database and verify the backup before authorizing cleanup of older samples with `ODYSSEY_METRICS_CONFIRM_72H=true`.
- Charts combine recovered history with recent samples in RAM. The absolute date picker respects available history bounds.
- Samples roll up to one minute after an hour and five minutes after a day. Events remain individual records.
- Docker Compose uses a dedicated volume. Kubernetes uses a separate PVC and a single backend replica. Check permissions and prepare a backup before upgrading. See `docs/metrics-storage.md`.
- Select the JMX image with `ODYSSEY_JMX_IMAGE=egorich27/kafka-control-backend:v4.4.6-jmx`.
