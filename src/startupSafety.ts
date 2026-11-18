// Preferences are optional: denied storage and quota failures must not unmount the UI.
export const preferenceStorage = {
  getItem(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  setItem(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* Keep the session usable. */ }
  },
  removeItem(key: string): void {
    try { localStorage.removeItem(key); } catch { /* Keep the session usable. */ }
  },
};

export function finiteSettingNumber(value: unknown, fallback: number, min: number, max: number): number {
  if ((typeof value !== "number" && typeof value !== "string") || value === "" || (typeof value === "string" && !value.trim())) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export function defaultLowPerformanceMode(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
    && /win/i.test(navigator.platform || navigator.userAgent);
}

export function recoverySettings(raw: string | null): Record<string, unknown> {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
  } catch { /* Recover unreadable settings with safe defaults. */ }
  return { ...saved, lastVolume: 0.82, trackTransitionSeconds: 0, lowPerformanceMode: true };
}
