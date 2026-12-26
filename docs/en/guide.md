# User guide

## Kafka connections

Use one or more bootstrap addresses and choose the authentication mode for the listener. Odyssey supports PLAINTEXT, mTLS, and SASL over TLS with PLAIN or SCRAM-SHA-256/512. GSSAPI is temporarily disabled. Kafka 3.x in ZooKeeper mode and Kafka 4.x in KRaft mode connect through the Kafka protocol.

## Screens

| Screen | What it shows or does |
| --- | --- |
| Overview | Cluster KPIs, brokers, certificates, throughput, consumer groups, and events. |
| Brokers | Broker addresses and available broker metadata. Expanded Overview offers cards, a list, search, and filters. |
| Topics | Topics, partitions, and configuration. Mutations require owner authorization and Kafka permissions. |
| Consumer Groups | Group state, members, offsets, and lag when available. |
| Search | Reads messages from the selected topic using the configured search parameters. |
| ACL | Placeholder. Odyssey cannot list or edit Kafka ACLs. Broker permissions still apply. |

## Monitoring and troubleshooting

The Brokers page uses the shared cluster health snapshot. Select a node from the logical topology, bar chart, or table to open its details, events, assigned partitions, and readable configuration. Viewing configuration requires Kafka DescribeConfigs permission. A controller-only quorum leader appears in the summary.

In the Topics view, leader spread is the maximum minus the minimum leader count among brokers hosting replicas of the topic. Partial partition details are flagged. Disk utilization is weighted by observed capacities. Resource history and Produce/Fetch p95 require additional data sources. Restart, logs, configuration edits, replica reassignment, and preferred leader election are unavailable.

Odyssey uses the Kafka protocol and derives throughput from observed offset changes. An unknown broker state means there is insufficient availability evidence. Disk data, Kafka version, and controller roles depend on available evidence. CPU, memory, and continuous cluster uptime may be unavailable. Missing values appear as N/A.

If a connection fails, check the allowed server-side addresses and ports, advertised listeners, TLS chain, credentials, and Kafka ACLs. Settings contains language, themes, and version checks. In Docker, HTTPS settings show certificate details and local replacement or renewal commands. Upgrade using the release instructions and preserve the private volumes.

## Linux monitoring over SSH

SSH is optional. Allow the intended server addresses and SSH ports in `ODYSSEY_SSH_ALLOWED_NETWORKS` and `ODYSSEY_SSH_ALLOWED_PORTS`. In the selected Kafka profile, enter the broker ID, SSH endpoint, and the verified public host key. Save to generate the Odyssey key.

On Ubuntu, place the public key in `odyssey.pub` alongside `monitoring/install-ubuntu.sh` and `monitoring/snapshot.py`. Run `sudo bash install-ubuntu.sh odyssey.pub` and select **Test connection** in Odyssey. To revoke access, run `sudo bash install-ubuntu.sh --revoke` on the broker and remove its mapping from the profile. Use `monitoring/ansible/configure.yml` for several brokers, starting with one host.

Overview and Brokers use shared backend samples. The broker drawer shows CPU, memory, disk, inbound traffic, and outbound traffic within the selected range. History is scoped to the profile, revision and cluster. Restarting clears RAM buffers. With persistence enabled, the backend reads committed samples from bbolt for the selected period (1, 6, 24 or 72 hours). SSH filesystem totals deduplicate configured Kafka log directories. Where those totals are unavailable, the Kafka API can show usage of the fullest filesystem. A trusted version file and the configured systemd unit provide Kafka version, start time, and process uptime. Configure [JMX monitoring](jmx.md) to collect Produce and Fetch latency.
