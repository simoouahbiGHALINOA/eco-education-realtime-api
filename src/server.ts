import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  MAX_COHORTS,
  MAX_OBSERVATIONS,
  ObservationStore,
  validateObservation,
} from "./observations.js";

const MAX_BODY_BYTES = 8_192;
const MAX_PAGE_SIZE = 200;

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_BODY_BYTES) {
      throw Object.assign(new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`), { status: 413 });
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw Object.assign(new Error("request body must be valid JSON"), { status: 400 });
  }
}

function parseInteger(value: string | null, fallback: number): number | null {
  if (value === null) return fallback;
  if (!/^(0|[1-9]\d*)$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function createApp(store = new ObservationStore()) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      send(response, 200, {
        status: "ok",
        service: "eco-education-realtime-api",
        observations: store.size,
        limits: { observations: MAX_OBSERVATIONS, cohorts: MAX_COHORTS },
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/observations") {
      try {
        const validation = validateObservation(await readJson(request));
        if (!validation.ok) {
          send(response, 422, { error: "invalid observation", diagnostics: validation.diagnostics });
          return;
        }
        const created = store.add(validation.value);
        if (!created.ok) {
          send(response, created.reason === "duplicate" ? 409 : 429, { error: created.reason });
          return;
        }
        send(response, 201, created.value);
      } catch (error) {
        const status = typeof error === "object" && error !== null && "status" in error
          ? Number((error as { status: unknown }).status)
          : 400;
        send(response, status, { error: error instanceof Error ? error.message : "invalid request" });
      }
      return;
    }
    if (request.method === "GET" && url.pathname === "/observations") {
      const cohortId = url.searchParams.get("cohortId") ?? undefined;
      const after = parseInteger(url.searchParams.get("after"), 0);
      const limit = parseInteger(url.searchParams.get("limit"), 100);
      if (after === null || limit === null || limit < 1 || limit > MAX_PAGE_SIZE) {
        send(response, 400, { error: `after must be a non-negative integer and limit must be from 1 to ${MAX_PAGE_SIZE}` });
        return;
      }
      send(response, 200, store.poll({
        ...(cohortId === undefined ? {} : { cohortId }),
        after,
        limit,
      }));
      return;
    }
    send(response, 404, { error: "not found" });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 4174);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer from 1 through 65535");
  }
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-education-realtime-api listening on http://127.0.0.1:${port}`);
  });
}
