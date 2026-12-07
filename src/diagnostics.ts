export type RequestOutcome = "ok" | "timeout" | "cancelled" | "http_error" | "api_error" | "invalid_response" | "network_error";

const libraryEndpoints = new Set([
  "ping", "getAlbumList2", "getArtists", "getAlbum", "getScanStatus", "getPlaylists", "getStarred2",
]);
const albumListTypes = new Set(["alphabeticalByName", "newest", "recent", "frequent"]);

type DiagnosticEvent =
  | { event: "navidrome.request"; endpoint: string; outcome: RequestOutcome; durationMs: number; status?: number; apiCode?: number; offset?: number; listType?: string; albumCount?: number }
  | { event: "library.refresh"; phase: "started" | "complete" | "failed"; source: "connect" | "refresh"; durationMs?: number; albums?: number }
  | { event: "catalog.sync"; phase: "started" | "progress" | "complete" | "failed" | "superseded"; completedAlbums: number; totalAlbums: number; songs: number; durationMs: number }
  | { event: "catalog.storage"; operation: "read" | "write"; outcome: "ok" | "error"; durationMs: number; songs?: number };

type RecordedEvent = DiagnosticEvent & { at: string; sequence: number };
const events: RecordedEvent[] = [];
const failures: RecordedEvent[] = [];
let sequence = 0;

// Keep a separate allowance for failures so active catalog writes can't evict them.
export function recordDiagnostic(event: DiagnosticEvent) {
  const failed = (event.event === "navidrome.request" && event.outcome !== "ok" && event.outcome !== "cancelled")
    || (event.event === "catalog.storage" && event.outcome === "error")
    || ("phase" in event && event.phase === "failed");
  const buffer = failed ? failures : events;
  if (buffer.length === (failed ? 50 : 150)) buffer.shift();
  buffer.push({ at: new Date().toISOString(), sequence: ++sequence, ...event });
}

export function recordNavidromeRequest(
  endpoint: string,
  params: Record<string, string | string[]>,
  outcome: RequestOutcome,
  durationMs: number,
  status?: number,
  albumCount?: number,
  apiCode?: number,
) {
  // Catalog progress summarizes successful album-detail requests.
  if (!libraryEndpoints.has(endpoint) || (endpoint === "getAlbum" && outcome === "ok")) return;
  const offset = typeof params.offset === "string" ? Number(params.offset) : undefined;
  const type = params.type;
  recordDiagnostic({
    event: "navidrome.request", endpoint, outcome, durationMs: Math.round(durationMs), status, apiCode,
    offset: offset !== undefined && Number.isSafeInteger(offset) && offset >= 0 ? offset : undefined,
    listType: typeof type === "string" && albumListTypes.has(type) ? type : undefined,
    albumCount,
  });
}

export function downloadDiagnostics(app: { version: string; build: string; platform: string }) {
  const orderedEvents = [...events, ...failures].sort((left, right) => left.sequence - right.sequence);
  const report = JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), app, events: orderedEvents }, null, 2);
  const url = URL.createObjectURL(new Blob([report], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "prism-diagnostics.json";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}
