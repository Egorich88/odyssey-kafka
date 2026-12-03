#!/bin/sh
set -eu
project=${ODYSSEY_COMPOSE_PROJECT:-}
mode=${ODYSSEY_DEPLOYMENT:-}
if [ -z "$mode" ] && [ -n "$project" ]; then mode=compose; fi
[ -n "$mode" ] || exit 0
case "$mode" in
    compose)
        case "$project" in ''|[!a-z0-9]*|*[!a-z0-9_-]*) exit 1;; esac
        automatic=false
        if [ "${ODYSSEY_AUTO_LOCAL_HTTPS:-true}" = true ] &&
           [ "${ODYSSEY_PUBLIC_HOST:-localhost}" = localhost ] &&
           [ "${ODYSSEY_HTTPS_BIND:-127.0.0.1}" = 127.0.0.1 ]; then
            port=${ODYSSEY_HTTPS_PORT:-8443}
            origin=${ODYSSEY_PUBLIC_ORIGIN:-https://localhost:8443}
            if [ "$origin" = "https://localhost:$port" ] ||
               { [ "$port" = 443 ] && [ "$origin" = https://localhost ]; }; then automatic=true; fi
        fi
        printf '{"deployment":"compose","project":"%s","autoLocal":%s}\n' "$project" "$automatic";;
    kubernetes|openshift) printf '{"deployment":"%s"}\n' "$mode";;
    *) exit 1;;
esac > /tmp/odyssey-setup.json
