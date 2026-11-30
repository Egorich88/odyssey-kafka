#!/bin/bash
set -euo pipefail

# Установка выполняется администратором на самом Ubuntu-брокере.
user=odyssey-monitor
home=/var/lib/odyssey-monitor
helper=/usr/local/libexec/odyssey-metrics
keys=/etc/ssh/odyssey-monitor.authorized_keys
config=/etc/ssh/sshd_config.d/90-odyssey-monitor.conf
sshd=/usr/sbin/sshd

[[ $EUID == 0 ]] || { echo "Требуются права администратора." >&2; exit 1; }
if [[ ${1:-} == --revoke && $# == 1 ]]; then
    # Match User остаётся действовать и запрещает другие способы входа.
    install -o root -g root -m 0644 /dev/null "$keys"
    exit
fi
[[ $# == 1 && -f $1 ]] || { echo "Передайте файл одного публичного ключа Ed25519." >&2; exit 2; }
public_key=$(cat -- "$1")
[[ $public_key =~ ^ssh-ed25519[[:blank:]]+([A-Za-z0-9+/]+={0,2})([[:blank:]][^[:cntrl:]]*)?$ ]] || exit 2
public_key="ssh-ed25519 ${BASH_REMATCH[1]}"
tmp=$(mktemp -d)
trap 'rm -f -- "$tmp/key" "$tmp/config" "$tmp/previous"; rmdir -- "$tmp"' EXIT
printf 'restrict %s\n' "$public_key" > "$tmp/key"
ssh-keygen -l -f "$1" >/dev/null
if getent passwd "$user" >/dev/null; then
    entry=$(getent passwd "$user")
    [[ $entry == *":$home:/bin/sh" && $(id -Gn "$user") == "$user" && $(id -u "$user") != 0 ]] || exit 3
else
    useradd --system --user-group --home-dir "$home" --shell /bin/sh "$user"
fi

install -d -o root -g root -m 0755 "$home" /usr/local/libexec
install -o root -g root -m 0755 "$(dirname -- "$0")/snapshot.py" "$helper"
cat > "$tmp/config" <<'CONF'
Match User odyssey-monitor
    AuthenticationMethods publickey
    AuthorizedKeysFile /etc/ssh/odyssey-monitor.authorized_keys
    AuthorizedKeysCommand none
    TrustedUserCAKeys none
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    DisableForwarding yes
    PermitTTY no
    PermitUserRC no
    ForceCommand /usr/local/libexec/odyssey-metrics
Match all
CONF
# Проверка итоговой конфигурации выполняется до перезагрузки sshd.
if [[ -e $config ]]; then cp -- "$config" "$tmp/previous"; fi
install -o root -g root -m 0644 "$tmp/config" "$config"
if ! "$sshd" -t || ! "$sshd" -T -C user=odyssey-monitor,host=localhost,addr=127.0.0.1 | grep -Fx "forcecommand $helper"; then
    if [[ -f $tmp/previous ]]; then install -o root -g root -m 0644 "$tmp/previous" "$config"
    else rm -- "$config"; fi
    exit 4
fi
systemctl reload ssh
install -o root -g root -m 0644 "$tmp/key" "$keys"
