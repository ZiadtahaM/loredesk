/** Source of time for services. Core never reads the system clock directly. */
export interface Clock {
  /** Current time as an ISO 8601 UTC string. */
  now(): string;
}

export const systemClock: Clock = {
  now: (): string => new Date().toISOString(),
};

export interface FakeClock extends Clock {
  set(iso: string): void;
  advance(ms: number): void;
}

/** A clock tests can control; leases and history depend on predictable time. */
export function createFakeClock(start = "2026-01-01T00:00:00.000Z"): FakeClock {
  let current = parseIso(start);
  return {
    now: (): string => new Date(current).toISOString(),
    set: (iso: string): void => {
      current = parseIso(iso);
    },
    advance: (ms: number): void => {
      current += ms;
    },
  };
}

function parseIso(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new TypeError(`Invalid ISO date: ${iso}`);
  return ms;
}
