# ==========================================
# СТЕЙДЖ 1: СБОРКА ПРИЛОЖЕНИЯ
# ==========================================
# Фиксируем стабильную мажорную версию Go. Компилятор сам подтянет минорные патчи безопасности.
FROM golang:1.27-alpine AS builder

# Устанавливаем git (необходим Go для скачивания некоторых внешних библиотек)
RUN apk add --no-cache git

WORKDIR /app

# Сначала копируем только файлы зависимостей.
# Это критически важно для эффективного кэширования слоев Docker.
COPY go.mod go.sum ./

# Скачиваем строго зафиксированные в go.sum зависимости
RUN go mod download

# Копируем весь остальной исходный код проекта
COPY . .

# Собираем статический бинарный файл:
# - CGO_ENABLED=0: отключает зависимости от C-библиотек (гарантирует переносимость)
# - GOOS=linux: целевая ОС — Linux
# - -trimpath: удаляет пути к файлам вашей локальной машины из бинарника (безопасность)
# - -ldflags="-s -w": вырезает отладочную информацию (уменьшает размер файла на ~40%)
RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath \
    -ldflags="-s -w" \
    -o kafka-backend .

# ==========================================
# СТЕЙДЖ 2: МИНИМАЛЬНЫЙ ФИНАЛЬНЫЙ ОБРАЗ
# ==========================================
# Фиксируем стабильную ветку Alpine. Не используем :latest, чтобы избежать внезапных поломок.
FROM alpine:3.20 AS core

# Устанавливаем корневые сертификаты (для HTTPS/TLS) и данные временных зон
RUN apk add --no-cache ca-certificates tzdata curl

# Создаем выделенную группу и пользователя с UID/GID 1001 без прав администратора
RUN addgroup -g 1001 -S appgroup && \
    adduser -u 1001 -S appuser -G appgroup -h /home/appuser

# Копируем скомпилированный бинарник из первого стейджа в системную директорию выполнения
COPY --from=builder /app/kafka-backend /usr/local/bin/kafka-backend
COPY --chmod=0555 owner-storage-init.sh /usr/local/bin/owner-storage-init

# Переключаемся на созданного безопасного пользователя.
# Теперь процесс внутри контейнера не имеет прав root на хост-машине.
USER appuser

# Документируем порт, который слушает приложение
EXPOSE 8080

# Метаданные образа согласно спецификации OpenContainers
LABEL org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.source="https://github.com/Egorich88/odyssey-kafka"

# Запуск приложения
CMD ["kafka-backend"]

FROM eclipse-temurin:21-jdk-jammy AS jmx-classes
COPY jmx/*.java /src/
RUN javac --release 21 -d /classes /src/*.java

FROM eclipse-temurin:21-jre-jammy AS jmx
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=core /usr/local/bin/kafka-backend /usr/local/bin/kafka-backend
COPY --from=core /usr/local/bin/owner-storage-init /usr/local/bin/owner-storage-init
COPY --from=jmx-classes /classes /opt/odyssey/jmx
USER 1001:1001
EXPOSE 8080
ENTRYPOINT []
CMD ["kafka-backend"]

# Обычные сборки без --target по-прежнему выпускают Go-образ.
FROM core AS standard
