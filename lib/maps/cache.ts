import { processSingleton } from "@/lib/process-singleton";

/**
 * A small time-limited cache for map lookups (module spec §15: "calls are
 * rate-limited, cached and fall back to straight-line distance"). Per process,
 * the oldest entry out first, and a lookup already under way is shared by the
 * callers that ask for the same thing meanwhile. Only answers are kept: a
 * failure is never cached, so an outage ends when the provider is back.
 */
interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class LookupCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inFlight = new Map<string, Promise<T | undefined>>();

  constructor(
    private readonly ttlMs: number,
    private readonly limit: number,
  ) {}

  /**
   * The kept answer, or the result of `load` (kept when it is not `undefined`).
   * `ttlOf` gives one answer a shorter (or longer) life than the cache's own.
   */
  async get(
    key: string,
    load: () => Promise<T | undefined>,
    now: () => number = Date.now,
    ttlOf?: (value: T) => number,
  ): Promise<T | undefined> {
    const kept = this.entries.get(key);
    if (kept && kept.expiresAt > now()) return kept.value;
    if (kept) this.entries.delete(key);

    const running = this.inFlight.get(key);
    if (running) return running;

    const started = load()
      .then((value) => {
        if (value !== undefined) this.keep(key, value, now(), ttlOf?.(value));
        return value;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, started);
    return started;
  }

  private keep(key: string, value: T, at: number, ttlMs: number = this.ttlMs) {
    if (this.entries.size >= this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: at + ttlMs });
  }

  clear() {
    this.entries.clear();
    this.inFlight.clear();
  }

  get size() {
    return this.entries.size;
  }
}

/** One cache per kind of lookup, shared by every copy of this module in the process. */
export function sharedCache<T>(name: string, ttlMs: number, limit: number): LookupCache<T> {
  return processSingleton(`maps:cache:${name}`, () => new LookupCache<T>(ttlMs, limit));
}

/**
 * Lets at most `max` calls run at once; the rest wait their turn. Keeps a
 * burst of shoppers or a job sweep from opening dozens of connections to a
 * provider at the same moment.
 */
export class Gate {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await work();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }
}

export function sharedGate(name: string, max: number): Gate {
  return processSingleton(`maps:gate:${name}`, () => new Gate(max));
}
