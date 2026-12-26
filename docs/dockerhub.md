# Odyssey Kafka · Community Edition v4.4.6

## Available now

Use the frontend with the matching backend for Overview, Brokers, Topics, Consumer Groups, lag, offsets and message search. Owner authentication protects access to encrypted connection profiles. SSH is optional. For JVM monitoring choose the backend tag ending in -jmx with the Java helper.

Mount a dedicated persistent volume at /var/lib/odyssey/metrics for one backend. Persistence defaults to off. Save settings and restart to apply. The backend combines recent samples in RAM with local bbolt history and recovers saved measurements after restart. Choose 1, 6, 24 or 72 hours (default 72) with a 2 GiB default disk budget. Back up before upgrading from longer retention.

## Planned

ACL CRUD, offset reset and broker operations are unavailable.

[Setup and deployment](https://github.com/Egorich88/odyssey-kafka/blob/main/README_ENG.md#quick-start)
