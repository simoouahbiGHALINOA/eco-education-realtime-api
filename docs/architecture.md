# Architecture: cohort observation feed

## Components and event lifecycle

`src/server.ts` is a dependency-free HTTP adapter. It bounds request body reads, translates invalid requests to HTTP diagnostics, and exposes a polling endpoint. `src/observations.ts` owns the discriminated progress/attendance types, validation rules, and `ObservationStore`. Observations are accepted only after all shared and kind-specific fields validate, then assigned a monotonically increasing sequence number for cursor-based polling.

The feed is in-memory by design. It retains the latest 10,000 observations and no more than 500 active cohort IDs; inserting beyond the event window evicts the oldest record. IDs are unique while their observations remain retained. Once an observation is evicted, its ID may be reused. A process restart clears the feed.

## Poll contract

`GET /observations` optionally filters by `cohortId`, accepts an exclusive `after` sequence cursor, and limits page size to 200. The response includes the observations, `nextCursor`, and `hasMore`. Pass the returned cursor as `after` to continue polling. Monotonic sequence numbers avoid timestamp collisions between events.

## Validation and resource boundaries

- Request bodies are limited to 8 KiB.
- IDs are 1–80 characters from letters, digits, dot, underscore, colon, and hyphen.
- Observation timestamps must be valid UTC ISO timestamps and no more than five minutes in the future.
- Progress completion is finite and within 0–100; attendance status uses a fixed enum.
- Retained history is limited to 10,000 records and 500 cohorts.
- Poll requests return 1–200 events (100 by default).

## Verification

`npm run check` runs strict TypeScript checking without emitting; `npm run lint` checks source and tests; `npm test` builds and runs unit plus HTTP integration tests. No external datastore, broker, telemetry export, or student-data persistence is included.
