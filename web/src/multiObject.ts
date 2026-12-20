/** Bounded catalogue loading; every candidate passes the existing SHA-256
 * verification and scientific schema checks before it enters the overview.
 */
import { loadEntry, type Entry } from "./catalogue.ts";
import type { VerifiedOrbit } from "./epochResolver.ts";

export const MAX_OVERVIEW_ENTRIES = 24;
export const MAX_CONCURRENT_LOADS = 3;

export type OverviewLoad = {
  orbits: VerifiedOrbit[];
  failed: { designation: string; reason: string }[];
  omitted: number;
};

export async function loadOverview(
  base: string,
  entries: Entry[],
  signal: AbortSignal,
): Promise<OverviewLoad> {
  const selected = entries.slice(0, MAX_OVERVIEW_ENTRIES);
  const completed: (VerifiedOrbit | undefined)[] = new Array(selected.length);
  const failed: OverviewLoad["failed"] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < selected.length) {
      if (signal.aborted) return;
      const at = cursor++;
      const entry = selected[at];
      try {
        const data = await loadEntry(base, entry, signal);
        if (!signal.aborted) completed[at] = { entry, data };
      } catch (error) {
        if (signal.aborted) return;
        failed.push({
          designation: entry.designation,
          reason: error instanceof Error ? error.message : "Dataset unavailable",
        });
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENT_LOADS, selected.length) },
      () => worker()),
  );
  if (signal.aborted) throw Error("Overview load cancelled");
  return {
    orbits: completed.filter((value): value is VerifiedOrbit => !!value),
    failed,
    omitted: Math.max(0, entries.length - selected.length),
  };
}
