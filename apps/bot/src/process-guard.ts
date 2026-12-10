// Guard proses daemon: rejection/exception tak tertangani dari handler
// (mis. Baileys sendMessage jalur command) tidak boleh mematikan proses.
// systemd Restart=always tetap menutupi crash total, tapi satu pesan buruk
// tidak boleh membunuh sesi WhatsApp yang sudah paired.

export interface ProcessGuardTarget {
  on(event: 'unhandledRejection' | 'uncaughtException', listener: (reason: unknown) => void): unknown;
}

/** Pesan aman untuk log operasional: nama error saja, tanpa nilai rahasia. */
export function safeErrorName(reason: unknown): string {
  if (reason instanceof Error) return reason.name || 'Error';
  if (reason && typeof reason === 'object' && 'name' in reason) {
    const name = (reason as { name?: unknown }).name;
    if (typeof name === 'string' && name) return name.slice(0, 80);
  }
  return typeof reason;
}

export function installProcessGuards(
  target: ProcessGuardTarget,
  log: (message: string) => void
): void {
  target.on('unhandledRejection', (reason) => {
    log(`unhandledRejection ditelan: ${safeErrorName(reason)}`);
  });
  target.on('uncaughtException', (reason) => {
    log(`uncaughtException ditelan: ${safeErrorName(reason)}`);
  });
}

/**
 * Bungkus panggilan async fire-and-forget (void handleMessage(...)).
 * Handler yang melempar dicatat lalu berhenti di call site ini — proses
 * tidak pernah melihat rejection.
 */
export async function runGuarded<T>(
  label: string,
  run: () => Promise<T>,
  log: (message: string) => void
): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    log(`${label} gagal: ${safeErrorName(error)}`);
    return undefined;
  }
}
