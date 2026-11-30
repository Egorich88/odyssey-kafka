#!/usr/bin/python3 -I
"""Ограниченный обработчик системных счётчиков Linux для ForceCommand."""
import json
import os
import re
import subprocess
from pathlib import Path
import sys
import time


def cpu():
    lines = Path("/proc/stat").read_text().splitlines()
    ticks = list(map(int, lines[0].split()[1:9]))
    return {"total_ticks": sum(ticks), "idle_ticks": ticks[3] + ticks[4],
            "logical_cpus": sum(line.split()[0][3:].isdigit()
                                for line in lines if line.startswith("cpu"))}


def memory():
    values = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        key, value = line.split(":", 1)
        if key in ("MemTotal", "MemAvailable"):
            values[key] = int(value.split()[0]) * 1024
    return {"total_bytes": values["MemTotal"], "available_bytes": values["MemAvailable"]}


def network():
    result = {}
    for line in Path("/proc/net/dev").read_text().splitlines()[2:]:
        name, columns = line.rsplit(":", 1)
        if name.strip() != "lo":
            fields = columns.split()
            result[name.strip()] = {"rx_bytes": int(fields[0]), "tx_bytes": int(fields[8])}
    return result


def disk():
    # Путь к файлу и список каталогов принадлежат администратору хоста.
    config = Path("/etc/odyssey-monitor/log-dirs")
    paths = [line.strip() for line in config.read_text().splitlines()
             if line.strip() and not line.lstrip().startswith("#")]
    filesystems = {}
    for path in paths:
        root = Path(path)
        device = str(root.stat().st_dev)
        if device in filesystems:
            continue
        values = os.statvfs(root)
        filesystems[device] = {
            "total_bytes": values.f_blocks * values.f_frsize,
            "used_bytes": (values.f_blocks - values.f_bfree) * values.f_frsize,
            "available_bytes": values.f_bavail * values.f_frsize,
        }
    return filesystems


def kafka_status():
    # Имя службы задаётся только в конфигурации администратора Ubuntu.
    unit = Path("/etc/odyssey-monitor/kafka-unit").read_text().strip()
    if not re.fullmatch(r"[A-Za-z0-9_.@-]+\.service", unit):
        raise ValueError("invalid unit")
    output = subprocess.run(
        ["/usr/bin/systemctl", "show", "-p", "ActiveState", "-p", "LoadState",
         "-p", "MainPID", "-p", "ExecMainStartTimestampMonotonic", "--", unit],
        check=True, capture_output=True, text=True, timeout=2,
    ).stdout
    status = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
    if status.get("LoadState") != "loaded":
        raise ValueError("unit not loaded")
    result = {"state": status["ActiveState"]}
    start = int(status.get("ExecMainStartTimestampMonotonic", 0))
    if result["state"] == "active" and int(status.get("MainPID", 0)) > 0 and start > 0:
        uptime = time.monotonic() - start / 1_000_000
        if uptime >= 0:
            result["uptime_seconds"] = int(uptime)
            result["started_at"] = int(time.time() - uptime)
    return result


def kafka_uptime():
    data = kafka_status()
    if "uptime_seconds" not in data:
        raise ValueError("process start unavailable")
    return data


def kafka_version():
    # Версия задаётся инвентаризацией артефакта установки, отдельно для каждого узла.
    version = Path("/etc/odyssey-monitor/kafka-version").read_text().strip()
    if not re.fullmatch(r"[0-9]+\.[0-9]+(?:\.[0-9]+)?(?:[-+][A-Za-z0-9.]+)?", version):
        raise ValueError("invalid installed version")
    return {"installed_version": version}


def main():
    operations = {"metrics.cpu": cpu, "metrics.memory": memory, "metrics.network": network, "metrics.disk": disk,
                  "kafka.status": kafka_status, "kafka.uptime": kafka_uptime,
                  "kafka.version": kafka_version}
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    if command != "metrics.snapshot" and command not in operations:
        return 2
    result = {}
    for name, read in operations.items():
        if command == "metrics.snapshot" and name == "kafka.uptime":
            continue
        if command in ("metrics.snapshot", name):
            try:
                result[name] = {"status": "available", "value": read()}
            except PermissionError:
                result[name] = {"status": "permission_denied"}
            except (OSError, ValueError, IndexError, KeyError, subprocess.SubprocessError):
                result[name] = {"status": "unavailable"}
    boot_id = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    print(json.dumps({"version": 1, "host_id": boot_id, "metrics": result}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
