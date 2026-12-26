#!/bin/sh
set -eu
umask 077

# Не исправляем права существующих данных автоматически и не читаем секреты.
uid=${ODYSSEY_CONTAINER_UID:-1001}
gid=${ODYSSEY_CONTAINER_GID:-1001}
case "$uid:$gid" in *[!0-9:]*|:|*:|:*) exit 1;; esac
if [ "${1:-}" = metrics-only ]; then
    set -- "${ODYSSEY_METRICS_DIR:?}"
    [ -e "$1" ] || mkdir "$1"
else
    set -- "${ODYSSEY_DATA_DIR:-/var/lib/odyssey/data}" "$(dirname "${ODYSSEY_KEY_FILE:-/var/lib/odyssey/keys/owner.key}")" ${ODYSSEY_METRICS_DIR:+"$ODYSSEY_METRICS_DIR"}
fi
for directory do
    [ -d "$directory" ] && [ ! -L "$directory" ] || { echo 'Ожидается обычный каталог приватного тома' >&2; exit 1; }
    if [ "$(stat -c '%u:%g:%a' "$directory")" = "$uid:$gid:700" ]; then
        continue
    fi
    entry=$(find "$directory" -mindepth 1 -maxdepth 1 -print -quit) || exit 1
    [ -z "$entry" ] || { echo 'Существующий непустой том имеет небезопасные права; требуется ручная проверка' >&2; exit 1; }
    chown "$uid:$gid" "$directory"
    chmod 700 "$directory"
done
echo 'Приватные тома готовы; существующие данные сохранены.'
