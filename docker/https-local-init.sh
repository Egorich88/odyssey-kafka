#!/bin/sh
# Подтверждаем только штатный локальный сертификат после запуска Nginx.
set -eu
origin=${ODYSSEY_PUBLIC_ORIGIN:-}
port=${ODYSSEY_HTTPS_PORT:-8443}
[ "${ODYSSEY_AUTO_LOCAL_HTTPS:-true}" = true ] || exit 0
[ "${ODYSSEY_PUBLIC_HOST:-localhost}" = localhost ] || exit 0
[ "${ODYSSEY_HTTPS_BIND:-127.0.0.1}" = 127.0.0.1 ] || exit 0
case "$port" in ''|*[!0-9]*) exit 1;; esac
if [ "$origin" != "https://localhost:$port" ]; then
    [ "$port" = 443 ] && [ "$origin" = https://localhost ] || exit 0
fi

state=${ODYSSEY_TLS_STATE:-/state}
frontend="$state/frontend"
public="$state/public"
[ ! -e "$public/active.json" ] || exit 0
[ "$(readlink "$frontend/live")" = . ] && [ ! -e "$frontend/.activation" ] || exit 0
work=$(mktemp -d)
receipt=$(mktemp "$public/.local-activation.XXXXXX")
trap 'rm -f "$work/peer" "$work/current.der" "$work/expected.der" "$receipt"; rmdir "$work"' EXIT

for attempt in 1 2 3 4 5; do
    if timeout 4 openssl s_client -connect "${ODYSSEY_TLS_PEER:-frontend-service:8443}" -servername localhost \
        -verify_hostname localhost -verify_return_error -CAfile "$frontend/ca.crt" \
        </dev/null >"$work/peer" 2>/dev/null; then
        break
    fi
    [ "$attempt" -lt 5 ] || exit 1
    sleep 1
done
openssl x509 -in "$work/peer" -outform DER >"$work/current.der"
openssl x509 -in "$frontend/server.crt" -outform DER >"$work/expected.der"
cmp -s "$work/current.der" "$work/expected.der"
[ "$(readlink "$frontend/live")" = . ] && [ ! -e "$frontend/.activation" ] || exit 0
expires=$(openssl x509 -in "$frontend/server.crt" -enddate -noout | cut -d= -f2-)
generation=$(openssl rand -hex 16)
printf '{"type":"local","expires":"%s","origin":"%s","generation":"%s"}\n' "$expires" "$origin" "$generation" >"$receipt"
chmod 644 "$receipt"
# Не перезаписываем подтверждение, если оператор уже активировал сертификат.
ln "$receipt" "$public/active.json" || [ -f "$public/active.json" ]
