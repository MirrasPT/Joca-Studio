export interface ThumbnailCacheEntry {
  readonly url: string;
  readonly byteLength: number;
  readonly revokeOnEvict?: boolean;
}

interface PendingLoad {
  readonly promise: Promise<ThumbnailCacheEntry | null>;
  readonly controller: AbortController;
  waiting: number;
}

export interface ClientThumbnailCacheOptions {
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  readonly onRevoke?: (url: string) => void;
}

const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * Bounded LRU thumbnail cache shared by web and mobile explorers.
 * Evicts least-recently-used thumbnails when entry count or byte budget is exceeded,
 * revoking object URLs cleanly to avoid memory leaks on huge folders.
 */
export class ClientThumbnailCache {
  private readonly entries = new Map<string, ThumbnailCacheEntry>();
  private readonly inFlight = new Map<string, PendingLoad>();
  private totalBytes = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly onRevoke: (url: string) => void;

  constructor(options?: ClientThumbnailCacheOptions) {
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
    this.onRevoke =
      options?.onRevoke ??
      ((url) => {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(url);
        }
      });
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get(key: string): ThumbnailCacheEntry | undefined {
    const found = this.entries.get(key);
    if (!found) return undefined;
    this.entries.delete(key);
    this.entries.set(key, found);
    return found;
  }

  set(key: string, entry: ThumbnailCacheEntry): void {
    if (entry.byteLength > this.maxBytes) {
      if (entry.revokeOnEvict) this.onRevoke(entry.url);
      return;
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.byteLength;
      this.entries.delete(key);
      if (existing.revokeOnEvict && existing.url !== entry.url) {
        this.onRevoke(existing.url);
      }
    }
    this.entries.set(key, entry);
    this.totalBytes += entry.byteLength;
    this.evictIfNeeded();
  }

  /** Shares one load between everyone who asks for the key, and stops it once all of them leave. */
  getOrLoad(
    key: string,
    loader: (signal: AbortSignal) => Promise<ThumbnailCacheEntry | null>,
    signal?: AbortSignal,
  ): Promise<ThumbnailCacheEntry | null> {
    const cached = this.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = this.inFlight.get(key) ?? this.start(key, loader);
    pending.waiting += 1;
    signal?.addEventListener(
      "abort",
      () => {
        pending.waiting -= 1;
        if (pending.waiting > 0) return;
        if (this.inFlight.get(key) === pending) this.inFlight.delete(key);
        pending.controller.abort();
      },
      { once: true },
    );
    return pending.promise;
  }

  private start(
    key: string,
    loader: (signal: AbortSignal) => Promise<ThumbnailCacheEntry | null>,
  ): PendingLoad {
    const controller = new AbortController();
    const promise = loader(controller.signal)
      .then((entry) => {
        if (entry !== null) {
          this.set(key, entry);
        }
        return entry;
      })
      .finally(() => {
        if (this.inFlight.get(key) === pending) this.inFlight.delete(key);
      });
    const pending: PendingLoad = { promise, controller, waiting: 0 };
    this.inFlight.set(key, pending);
    return pending;
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      if (entry.revokeOnEvict) this.onRevoke(entry.url);
    }
    this.entries.clear();
    this.totalBytes = 0;
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.byteLength;
        if (oldest.revokeOnEvict) this.onRevoke(oldest.url);
      }
    }
  }
}

export function buildThumbnailCacheKey(input: {
  readonly environmentId: string;
  readonly rootKey: string;
  readonly path: string;
  readonly modifiedAtMs: number | null;
  readonly sizeBytes: number | null;
  readonly maxSize: number;
}): string {
  return `${input.environmentId}|${input.rootKey}|${input.path}|${input.modifiedAtMs ?? "u"}|${input.sizeBytes ?? "u"}|${input.maxSize}`;
}
