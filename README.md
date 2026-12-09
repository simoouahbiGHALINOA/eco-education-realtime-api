# ECO Education Realtime API

Strict TypeScript API for bounded cohort progress and attendance observations. Clients submit validated events and poll by monotonic cursor; the service keeps a bounded in-memory window and does not persist student records.

## Requirements and commands

Node.js 22 or later.

```powershell
npm ci
npm run check
npm run lint
npm test
npm run build
npm start
```

By default the API listens on `127.0.0.1:4174`; configure another port with `PORT`.

## API

- `GET /health` — service state and configured capacity.
- `POST /observations` — create a `progress` or `attendance` observation.
- `GET /observations?cohortId=cohort-1&after=0&limit=100` — poll a cohort from an exclusive sequence cursor.

Progress example:

```json
{
  "kind": "progress",
  "id": "p-1001",
  "cohortId": "cohort-2026-fall",
  "studentId": "s-1001",
  "courseId": "math-101",
  "observedAt": "2026-09-10T12:00:00Z",
  "completionPercent": 72.5
}
```

Attendance uses the same identity and timestamp fields with `"kind": "attendance"` and `status` set to `present`, `absent`, `late`, or `excused`. Timestamps must be UTC ISO values and cannot be more than five minutes in the future. Identifiers are limited to 80 URL-safe characters. Progress is between 0 and 100 inclusive.

The service retains at most 10,000 observations across 500 cohorts, evicting the oldest record when the event window fills. Poll pages are limited to 200 rows (default 100). Duplicate IDs return 409, invalid observations return 422 with field diagnostics, exhausted cohort capacity returns 429, and invalid cursors/page limits return 400. Restarting the process clears this in-memory event window.

## Scope and privacy

This is a small local service, not a durable event store or student information system. It has no authentication and binds only to loopback by default. Keep it behind an authenticated gateway and TLS if adapting it for a trusted deployment.

See [architecture](docs/architecture.md) for capacity and polling semantics.
