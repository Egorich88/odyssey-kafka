# Architecture · Community Edition v4.4.6

The diagram shows the v4.4.5 baseline. Version 4.4.6 adds optional local metric storage.

<a href="../../assets/architecture.svg"><img src="../../assets/architecture.svg" alt="Odyssey CE runtime and delivery pipelines" width="100%"></a>

Full size · <a href="../../assets/architecture.svg">Dark SVG</a> · <a href="../../assets/architecture-light.svg">Light SVG</a>

Arrows show who initiates a request. Dashed paths require separate monitoring settings. The lower panel describes delivery and runs independently of the application.

## From the browser to the cluster

In Docker Compose, Nginx serves the React and TypeScript SPA built by Vite. The browser connects over HTTPS on port 8443. Nginx forwards `/api/` to `https://backend-service:8080` and verifies the backend certificate. Only the backend opens monitoring connections.

The Go REST API uses **FranzProvider** in the same process. Its 14 interfaces share franz-go clients. **kgo** speaks the Kafka binary protocol, **kadm** provides administrative operations and **kmsg** defines protocol requests and responses. The server checks bootstrap and advertised addresses. Supported connections include PLAINTEXT, mTLS and SASL over TLS with PLAIN or SCRAM-SHA-256/512.

## Monitoring

| Source | Connection and data |
| --- | --- |
| Kafka API | Broker metadata, partitions, leaders, ISR, group offsets and lag. |
| [SSH](guide.md#linux-monitoring-over-ssh) | The SSH collector verifies the Linux host key and reads CPU, memory, filesystem and uptime measurements. |
| [JVM and Kafka JMX](jmx.md) | The Go collector starts a local Java 21 helper in the backend JMX image. It exchanges data over stdin/stdout. The helper connects to the broker JVM through the JMX registry and RMI server for heap, GC, threads, Kafka byte counters and request latency. |

SSH and JMX are optional and independent of Kafka authentication. A missing measurement is unknown. A timeout alone does not establish that a broker is offline. Offset changes and byte counter changes measure different quantities.

## Storage and access

History is scoped to the profile, revision and cluster. Restarting clears RAM buffers. With persistence enabled, the backend reads committed samples from bbolt for the selected period (1, 6, 24 or 72 hours). Sessions remain in memory.

One local owner signs in using a server session. The backend checks origin, CSRF, selected profile and revision for changes. The encrypted owner and profiles file `owner.enc` and its separate key `owner.key` use the Compose volumes `owner-data` and `owner-key`. Preserve both and the separate TLS material.

Kafka permissions still apply. Authorized topic changes include creation, configuration and deletion. Consumer groups and message search are read-only. There is no ACL management API or offset reset in this version.

## Deployment and delivery

Compose provides the HTTPS setup flow and persistent owner volumes. The Kubernetes examples use one backend replica. Kafka and ZooKeeper claims do not persist Odyssey owner data. Plan storage, key access and TLS separately. OpenShift configuration notes do not constitute a validated deployment bundle.

On a version tag, GitHub Actions publishes the backend, backend JMX and frontend images to Docker Hub, then creates the GitHub Release. MkDocs builds both languages for GitHub Pages. Telegram and MAX announce releases only. The SVG card reads release tags and Docker Hub repository statistics. Both backend variants share a pull count.

## Community scope

The public `@odyssey/registry` extension registry is empty. Enterprise HA and persistent metric retention are outside this release.
