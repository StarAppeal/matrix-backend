const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

export interface CacheLimits {
    maxEntries?: number;
    /** Counted for Buffer values only; other values count as 0. */
    maxBytes?: number;
}

const sizeOf = (value: unknown): number => (Buffer.isBuffer(value) ? value.length : 0);

export class CacheService {
    private cache = new Map<string, { value: unknown; expiresAt: number; size: number }>();
    private totalBytes = 0;
    private readonly maxEntries: number;
    private readonly maxBytes: number;
    private inFlight = new Map<string, Promise<unknown>>();
    private readonly cleanupInterval?: NodeJS.Timeout;

    constructor(cleanupIntervalMs = 60000, limits: CacheLimits = {}) {
        this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
        this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
        if (cleanupIntervalMs > 0) {
            this.cleanupInterval = setInterval(() => this.cleanup(), cleanupIntervalMs);
            if (this.cleanupInterval.unref) {
                this.cleanupInterval.unref();
            }
        }
    }

    private cleanup(): void {
        const now = Date.now();
        for (const [key, item] of this.cache.entries()) {
            if (now >= item.expiresAt) {
                this.remove(key);
            }
        }
    }

    private remove(key: string): void {
        const item = this.cache.get(key);
        if (!item) return;
        this.totalBytes -= item.size;
        this.cache.delete(key);
    }

    /** Drops the least recently used entries until the limits hold again. */
    private evict(): void {
        for (const key of this.cache.keys()) {
            if (this.cache.size <= this.maxEntries && this.totalBytes <= this.maxBytes) return;
            this.remove(key);
        }
    }

    async getOrSet<T>(key: string, ttlMs: number, computeFn: () => Promise<T>): Promise<T> {
        const cached = this.cache.get(key);
        if (cached) {
            if (Date.now() < cached.expiresAt) {
                // Re-insert so the Map order stays least recently used first
                this.cache.delete(key);
                this.cache.set(key, cached);
                return cached.value as T;
            } else {
                this.remove(key);
            }
        }

        const existingPromise = this.inFlight.get(key);
        if (existingPromise) {
            return existingPromise as Promise<T>;
        }

        const promise = computeFn()
            .then((result) => {
                const size = sizeOf(result);
                this.remove(key);
                if (size <= this.maxBytes) {
                    this.cache.set(key, { value: result, expiresAt: Date.now() + ttlMs, size });
                    this.totalBytes += size;
                    this.evict();
                }
                this.inFlight.delete(key);
                return result;
            })
            .catch((err) => {
                this.inFlight.delete(key);
                throw err;
            });

        this.inFlight.set(key, promise);
        return promise;
    }

    clear(key?: string): void {
        if (key) {
            this.remove(key);
            this.inFlight.delete(key);
        } else {
            this.cache.clear();
            this.totalBytes = 0;
            this.inFlight.clear();
        }
    }

    destroy(): void {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
        }
        this.clear();
    }
}
