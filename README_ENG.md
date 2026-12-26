<!-- readme-en:start -->
<img width="1254" height="1254" alt="Odyssey" src="https://github.com/user-attachments/assets/834dcd94-cf62-42b7-97d7-055ec4a46647" />

# Odyssey

[Русский](README.md) | **English**

[Kafka and JVM monitoring over JMX](docs/en/jmx.md) is available in the optional JMX backend variant of Open Source Core.

[Latest stable release](https://github.com/Egorich88/odyssey-kafka/releases/latest) · [Backend & JMX](https://hub.docker.com/r/egorich27/kafka-control-backend) · [Frontend](https://hub.docker.com/r/egorich27/kafka-control-frontend)

## Docker Hub Statistics

![ODYSSEY Docker Hub Statistics](https://raw.githubusercontent.com/Egorich88/odyssey-kafka/main/.github/assets/dockerhub-card.svg)


**Odyssey** is a modern, lightweight web interface **Kafka Monitoring & Management** for visual administration of Apache Kafka.
Built with Go and React from scratch: from console utilities to a production-ready microservice with automated CI/CD, containerization, release notifications and example Kubernetes manifests.

> The project was previously called Kafka System Control (KSC).
> The new name — Odyssey — reflects the essence of the tool: to be a reliable helm and map for the engineer in the stormy sea of Apache Kafka data.

### 📌 What Makes Odyssey Special?

The standard Go backend runs without Java. For Kafka and JVM monitoring over JMX, choose the [backend with the Java helper](docs/en/jmx.md). Both variants serve the same React application.


## 🌊 Why Odyssey

**A strong brand instead of a faceless name**

The previous technical name described the essence well, but sounded overloaded. Odyssey is a short, memorable name that is easy to type in the console, quick to search for and forms a unique IT brand of infrastructure software.

**A metaphor for SRE and DevOps**

In Greek mythology, Odysseus was a great navigator and captain who passed through reefs, storms and traps. Apache Kafka is a vast and unpredictable sea of data, where every day storms with consumer lags, broker failures and expired SSL certificates. Odyssey acts as a reliable and precise helm for the engineer.

**Fintech expertise**

The tool is designed with strict requirements for security, performance and usability, based on years of experience operating high-load platforms in major banking ecosystems.

**Clear positioning**

Positioning Odyssey as **Kafka Monitoring & Management** immediately states that it is a visual, lightweight yet powerful tool for comprehensive control, analysis and management of message queues.

## Odyssey Core features

### Community Edition v4.4.6 · Available now

- ✅ Russian and English UI, light and dark themes, Kafka profile switching, and a permanent Sidebar documentation link.
- ✅ Overview, Brokers, Topics, Consumer Groups, offsets, lag, and message search.
- ✅ Optional [Linux monitoring over SSH](docs/en/guide.md#linux-monitoring-over-ssh) with metric history, connection diagnostics, and Kafka process information.
- ✅ PLAINTEXT, mTLS, and SASL PLAIN or SCRAM over TLS. GSSAPI is temporarily disabled.
- ✅ A local owner account, server sessions, encrypted profiles, and a server-side Kafka address policy.
- ✅ A Docker HTTPS wizard with a local CA, custom PEM, or Let's Encrypt for eligible public domains.
- ✅ Optional JVM/JMX via a Java helper and [Kafka, SSH and JMX history in RAM + bbolt](docs/en/architecture.md) for 1, 6, 24 or 72 hours. Saved history survives restarts. Persistence is off by default. Restart the backend to apply changes.

### In Progress

ACL management, offset resets and broker operations are unavailable.

### Enterprise Edition · Roadmap

7- and 30-day options are roadmap items. Activation is unavailable.

[English documentation](https://egorich88.github.io/odyssey-kafka/en/) · [Документация RU](https://egorich88.github.io/odyssey-kafka/)


Open About in Settings for documentation and release history. The Brokers page shows cluster topology and metrics for the selected broker. Overview summarizes broker resource usage and certificate expiry dates.

## 🏗️ Architecture

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
  <img src="docs/assets/architecture.svg" width="100%" alt="Odyssey Community Edition — runtime and delivery">
</picture>

[Architecture and data flows](https://egorich88.github.io/odyssey-kafka/en/architecture/) · [Dark SVG](docs/assets/architecture.svg) · [Light SVG](docs/assets/architecture-light.svg)

| Component | Technologies |
|---|---|
| **Frontend** | React, Vite, TypeScript, CSS |
| **Backend** | Go, franz-go / kadm, net/http |
| **Infrastructure** | Docker, Docker Compose, GitHub Actions, Docker Hub, Terraform, Yandex Cloud |
| **Orchestration** | Kubernetes example manifests |
| **Notifications** | Telegram Bot API, MAX Bot API |

## Quick start

Use the source tree for the target tag and follow the [Docker HTTPS setup guide](docs/en/getting-started.md). The default setup wizard is at `http://localhost:8787/setup/`; the application opens at `https://localhost:8443`. Create the owner interactively on the Docker host and allow the bootstrap and advertised Kafka endpoints before connecting.

Preserve private volumes and the separate encryption key during upgrades. If older profiles still live in the browser, migrate them on the original origin first.


For localhost, run these commands from the release source directory with Docker Compose v2.

```bash
export COMPOSE_PROJECT_NAME=odyssey
docker compose --profile setup build
docker compose up -d https-local-init
```

After activating HTTPS and verifying the local CA fingerprint (SHA-256), create the owner once with `docker compose --profile setup run --rm owner-init`.

## 🔁 CI/CD (GitHub Actions)

CI/CD jobs

- **verify** — runs on pushes to `main` subject to path filters. Validates the build of backend and frontend components without publishing artifacts.
- **release** — runs on a version tag `v*`. Builds and pushes production images to Docker Hub, generates GitHub Release.
- 🧪 **deploy-to-kubernetes** — manual deployment scenario via `workflow_dispatch` on a tag with `deploy=true` after the `release` job succeeds.

Official images:
- `egorich27/kafka-control-backend`
- `egorich27/kafka-control-frontend`

## 🔔 Release Notifications

After a successful release workflow, Release Notifier reads the published GitHub Release and sends the summary to Telegram and MAX. It attaches `docs/screenshots/<tag>.png` when available.

<img src="https://cdn.simpleicons.org/telegram/26A5E4" width="16" height="16" alt="Telegram"> **Telegram**

<img src="https://github.com/user-attachments/assets/884de16b-5e86-4109-896c-19292cfd9d7e" width="16" height="16" alt="MAX" /> **MAX**

## 📦 Releases

Full version history is available on the
[Releases](https://github.com/Egorich88/odyssey-kafka/releases) page.

Each release includes:

- Ready-to-use Docker images.
- Detailed changelog, automatically generated from commits.
- Source code archive.

## 🤝 Author

🧑‍💻 **Egorich88**

The project was created as a demonstration of modern DevOps practices:
from console scripts to production-ready microservices with full CI/CD.

> "Movement – life!"

## 📄 License

This project is licensed under the **Apache License 2.0**. See [LICENSE](LICENSE) for details.

## ⚠️ Trademark

The name "Kafka" and the Kafka logo are registered trademarks of The Apache Software Foundation (ASF). Odyssey is an independent open-source tool designed to manage Apache Kafka clusters. Odyssey is not part of Apache Kafka, not endorsed or sponsored by ASF. All references to "Kafka" are used purely in a technical sense to denote compatible technology.

## Powered by

<img width="461" height="176" alt="Монтажная область 1" src="https://github.com/user-attachments/assets/65593be3-d1f2-4c96-90a3-210702ea3c29" />
<!-- readme-en:end -->
