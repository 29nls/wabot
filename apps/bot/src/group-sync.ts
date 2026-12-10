export interface SyncGroupInput {
  jid: string;
  name: string;
  member_count?: number;
  owner_jid?: string | null;
}

export async function syncGroupsOnce(
  syncFn: (groups: SyncGroupInput[], complete: boolean) => Promise<unknown>,
  groups: SyncGroupInput[],
  complete = true
): Promise<void> {
  await syncFn(groups, complete);
}

/** Debounce factory: banyak event grup beruntun dijadwalkan ulang, bukan ditumpuk. */
export function debouncedSyncGroups(
  run: () => void,
  delayMs = 1_000
): { schedule: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
  };
}