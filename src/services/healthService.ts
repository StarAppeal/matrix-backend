import mongoose from "mongoose";

export type HealthStatus = "ok" | "degraded" | "down";

export interface HealthReport {
    status: HealthStatus;
    checks: {
        database: "ok" | "down";
        preview: "ok" | "down" | "unknown";
        capacity: "ok" | "full";
    };
}

export interface PreviewStatus {
    connected: boolean;
    full: boolean;
}

export interface HealthChecks {
    pingDatabase: () => Promise<void>;
    /** Null when the sidecar cannot be asked at all. */
    previewStatus: () => Promise<PreviewStatus | null>;
    guestLimitReachedRecently: () => boolean;
}

const CHECK_TIMEOUT_MS = 3000;
const DEFAULT_CACHE_MS = 15_000;

/**
 * Backs `GET /api/healthz?deep=1` for an external monitor. The endpoint is public, so the result
 * is cached and concurrent requests share one run instead of each pinging Mongo and the sidecar.
 */
export class HealthService {
    private cached: { at: number; report: HealthReport } | null = null;
    private running: Promise<HealthReport> | null = null;

    constructor(
        private readonly checks: HealthChecks,
        private readonly cacheMs = DEFAULT_CACHE_MS,
        private readonly now: () => number = Date.now
    ) {}

    public async report(): Promise<HealthReport> {
        if (this.cached && this.now() - this.cached.at < this.cacheMs) {
            return this.cached.report;
        }
        this.running ??= this.run().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    private async run(): Promise<HealthReport> {
        const [database, preview] = await Promise.all([
            this.checks.pingDatabase().then(
                () => "ok" as const,
                () => "down" as const
            ),
            this.checks.previewStatus().catch(() => null),
        ]);
        const full = (preview?.full ?? false) || this.checks.guestLimitReachedRecently();
        const checks: HealthReport["checks"] = {
            database,
            preview: preview === null ? "unknown" : preview.connected ? "ok" : "down",
            capacity: full ? "full" : "ok",
        };
        const status: HealthStatus =
            database === "down" ? "down" : checks.preview === "ok" && !full ? "ok" : "degraded";

        const report = { status, checks };
        this.cached = { at: this.now(), report };
        return report;
    }
}

export async function pingMongo(): Promise<void> {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Not connected to MongoDB");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("MongoDB ping timed out")), CHECK_TIMEOUT_MS);
    });
    try {
        await Promise.race([db.admin().ping(), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/** Reads the sidecar's `/healthz`, which also tells whether the preview service is connected. */
export function sidecarPreviewStatus(sidecarUrl: string): () => Promise<PreviewStatus | null> {
    return async () => {
        try {
            const res = await fetch(`${sidecarUrl}/healthz`, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
            if (!res.ok) return null;
            const body = (await res.json()) as {
                preview_connected?: boolean;
                device_sessions?: number;
                max_device_sessions?: number;
            };
            return {
                connected: body.preview_connected === true,
                full:
                    typeof body.device_sessions === "number" &&
                    typeof body.max_device_sessions === "number" &&
                    body.device_sessions >= body.max_device_sessions,
            };
        } catch {
            return null;
        }
    };
}
