export const MAX_OBSERVATIONS = 10_000;
export const MAX_COHORTS = 500;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1_000;

export type ProgressObservation = {
  kind: "progress";
  id: string;
  cohortId: string;
  studentId: string;
  courseId: string;
  observedAt: string;
  completionPercent: number;
};
export type AttendanceObservation = {
  kind: "attendance";
  id: string;
  cohortId: string;
  studentId: string;
  courseId: string;
  observedAt: string;
  status: "present" | "absent" | "late" | "excused";
};
export type Observation = ProgressObservation | AttendanceObservation;
export type SequencedObservation = Observation & { sequence: number };
type Diagnostic = { field: string; message: string };
export type ObservationValidation =
  | { ok: true; value: Observation }
  | { ok: false; diagnostics: Diagnostic[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 80 &&
    /^[A-Za-z0-9._:-]+$/.test(value);
}

function validTimestamp(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) &&
    new Date(time).toISOString().replace(/\.000Z$/, "Z") === value &&
    time <= now + MAX_FUTURE_SKEW_MS;
}

export function validateObservation(input: unknown, now = Date.now()): ObservationValidation {
  if (!isRecord(input)) {
    return { ok: false, diagnostics: [{ field: "body", message: "body must be a JSON object" }] };
  }
  const diagnostics: Diagnostic[] = [];
  for (const field of ["id", "cohortId", "studentId", "courseId"] as const) {
    if (!validId(input[field])) {
      diagnostics.push({ field, message: `${field} must be 1-80 characters using letters, numbers, dot, underscore, colon, or hyphen` });
    }
  }
  if (!validTimestamp(input.observedAt, now)) {
    diagnostics.push({ field: "observedAt", message: "observedAt must be a valid UTC ISO timestamp no more than five minutes in the future" });
  }
  if (input.kind !== "progress" && input.kind !== "attendance") {
    diagnostics.push({ field: "kind", message: "kind must be progress or attendance" });
  }
  if (input.kind === "progress" &&
      (typeof input.completionPercent !== "number" ||
       !Number.isFinite(input.completionPercent) ||
       input.completionPercent < 0 ||
       input.completionPercent > 100)) {
    diagnostics.push({ field: "completionPercent", message: "completionPercent must be a finite number from 0 to 100" });
  }
  if (input.kind === "attendance" &&
      !["present", "absent", "late", "excused"].includes(String(input.status))) {
    diagnostics.push({ field: "status", message: "status must be present, absent, late, or excused" });
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  const shared = {
    id: input.id as string,
    cohortId: input.cohortId as string,
    studentId: input.studentId as string,
    courseId: input.courseId as string,
    observedAt: input.observedAt as string,
  };
  if (input.kind === "progress") {
    return { ok: true, value: { ...shared, kind: "progress", completionPercent: input.completionPercent as number } };
  }
  return {
    ok: true,
    value: {
      ...shared,
      kind: "attendance",
      status: input.status as AttendanceObservation["status"],
    },
  };
}

export type PollOptions = { cohortId?: string; after: number; limit: number };
export type PollResult = { observations: SequencedObservation[]; nextCursor: number; hasMore: boolean };
export type AddResult =
  | { ok: true; value: SequencedObservation }
  | { ok: false; reason: "duplicate" | "cohort capacity reached" };

export class ObservationStore {
  private observations: SequencedObservation[] = [];
  private readonly ids = new Set<string>();
  private readonly cohortCounts = new Map<string, number>();
  private nextSequence = 1;

  get size(): number {
    return this.observations.length;
  }

  add(observation: Observation): AddResult {
    if (this.ids.has(observation.id)) {
      return { ok: false, reason: "duplicate" };
    }
    if (!this.cohortCounts.has(observation.cohortId) && this.cohortCounts.size >= MAX_COHORTS) {
      return { ok: false, reason: "cohort capacity reached" };
    }
    const sequenced = { ...observation, sequence: this.nextSequence++ };
    this.observations.push(sequenced);
    this.ids.add(observation.id);
    this.cohortCounts.set(observation.cohortId, (this.cohortCounts.get(observation.cohortId) ?? 0) + 1);
    if (this.observations.length > MAX_OBSERVATIONS) {
      const evicted = this.observations.shift()!;
      this.ids.delete(evicted.id);
      const remaining = this.cohortCounts.get(evicted.cohortId)! - 1;
      if (remaining === 0) this.cohortCounts.delete(evicted.cohortId);
      else this.cohortCounts.set(evicted.cohortId, remaining);
    }
    return { ok: true, value: sequenced };
  }

  poll(options: PollOptions): PollResult {
    const matching = this.observations.filter((item) =>
      item.sequence > options.after && (options.cohortId === undefined || item.cohortId === options.cohortId),
    );
    const observations = matching.slice(0, options.limit);
    return {
      observations,
      nextCursor: observations.at(-1)?.sequence ?? options.after,
      hasMore: matching.length > observations.length,
    };
  }
}
