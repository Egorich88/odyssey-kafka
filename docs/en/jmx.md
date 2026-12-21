# Kafka and JVM monitoring

Select the optional Core backend image with the `-jmx` tag suffix. The standard backend contains no Java. Both variants use the same frontend. With `compose.jmx.yml`, set `ODYSSEY_JMX_IMAGE=egorich27/kafka-control-backend:v4.4.5-jmx` to select this release explicitly. Kubernetes and OpenShift users select the backend image and set `ODYSSEY_JMX_ALLOWED_NETWORKS` and `ODYSSEY_JMX_ALLOWED_PORTS`. Allow egress to the registry and server ports. No incoming JMX port is required.

Configure both broker ports for TLS, use a read-only JMX account and configure its credentials separately from Kafka listeners. In Settings, enter the trusted CA, account, and broker ID to hostname mappings. For mTLS, also provide the client certificate chain and an unencrypted PKCS#8 PEM key. Save and test a broker. The common ports, interval and timeout apply across the profile. Encrypted passwords and private keys are never returned by the read API.

Overview uses Kafka byte counters and per-topic message counters when available. Brokers displays the maximum observed broker p95 in each time window. The broker drawer separates host, Kafka and JVM metrics. A missing MBean leaves its own value unavailable. A counter reset or JVM restart requires a new baseline. Disabling JMX leaves Kafka API and SSH available.

The integration fixture exercised Kafka 4.3.1 on OpenJDK 21. Deployment examples for Docker and Ubuntu, the MBean list and troubleshooting are in the [Russian setup guide](https://egorich88.github.io/odyssey-kafka/jmx/).
