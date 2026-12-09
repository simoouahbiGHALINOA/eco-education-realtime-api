import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../dist/server.js";
import {
  MAX_COHORTS,
  MAX_OBSERVATIONS,
  ObservationStore,
  validateObservation,
} from "../dist/observations.js";

const now = Date.now();
const timestamp = new Date(now).toISOString();
const progress = (overrides = {}) => ({
  kind: "progress",
  id: "progress-1",
  cohortId: "cohort-1",
  studentId: "student-1",
  courseId: "course-1",
  observedAt: timestamp,
  completionPercent: 62.5,
  ...overrides,
});

test("validates progress and attendance records with explicit field constraints", () => {
  const validProgress = validateObservation(progress(), now);
  assert.equal(validProgress.ok, true);
  const validAttendance = validateObservation({
    kind: "attendance",
    id: "attendance-1",
    cohortId: "cohort-1",
    studentId: "student-1",
    courseId: "course-1",
    observedAt: timestamp,
    status: "late",
  }, now);
  assert.equal(validAttendance.ok, true);

  const invalid = validateObservation(progress({ completionPercent: 101, studentId: "", observedAt: "tomorrow" }), now);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.deepEqual(invalid.diagnostics.map(({ field }) => field), ["studentId", "observedAt", "completionPercent"]);
  }
  const badAttendance = validateObservation({ ...progress(), kind: "attendance", status: "unknown" }, now);
  assert.equal(badAttendance.ok, false);
});

test("bounds history, evicts oldest entries, and pages using stable cursors", () => {
  const store = new ObservationStore();
  for (let index = 0; index < MAX_OBSERVATIONS + 1; index += 1) {
    const result = store.add({
      ...progress({ id: `record-${index}` }),
      kind: "progress",
    });
    assert.equal(result.ok, true);
  }
  assert.equal(store.size, MAX_OBSERVATIONS);
  assert.equal(store.poll({ after: 0, limit: 1 }).observations[0].id, "record-1");
  const page = store.poll({ after: MAX_OBSERVATIONS, limit: 1 });
  assert.equal(page.observations[0].id, `record-${MAX_OBSERVATIONS}`);
  assert.equal(page.hasMore, false);
});

test("bounds cohort cardinality and rejects duplicate observation ids", () => {
  const store = new ObservationStore();
  const first = validateObservation(progress(), now);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(store.add(first.value).ok, true);
  assert.deepEqual(store.add(first.value), {
    ok: false,
    reason: "duplicate",
  });
  for (let index = 2; index <= MAX_COHORTS; index += 1) {
    const candidate = validateObservation(progress({ id: `id-${index}`, cohortId: `cohort-${index}` }), now);
    assert.equal(candidate.ok, true);
    if (candidate.ok) assert.equal(store.add(candidate.value).ok, true);
  }
  const overflow = validateObservation(progress({ id: "extra", cohortId: "overflow" }), now);
  assert.equal(overflow.ok, true);
  if (overflow.ok) {
    assert.deepEqual(store.add(overflow.value), { ok: false, reason: "cohort capacity reached" });
  }
});

test("HTTP API ingests observations and provides bounded polling", async (t) => {
  const server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  const created = await fetch(`${base}/observations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(progress()),
  });
  assert.equal(created.status, 201);
  const record = await created.json();
  assert.equal(record.sequence, 1);
  const polled = await fetch(`${base}/observations?cohortId=cohort-1&after=0&limit=1`);
  assert.equal(polled.status, 200);
  assert.equal((await polled.json()).observations[0].id, "progress-1");
  const invalid = await fetch(`${base}/observations?limit=201`);
  assert.equal(invalid.status, 400);
});
