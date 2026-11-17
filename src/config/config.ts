type NodeEnv = "development" | "test" | "production";

interface BaseConfig {
    env: NodeEnv;
    port: number;
    cors: {
        origin: string[];
        credentials: boolean;
    };
    allowedOrigins: string[];
    adminApiHosts: string[];
}

function required(name: string, value: string | undefined): string {
    if (!value || value.trim() === "") {
        throw new Error(`Missing required env var: ${name}`);
    }
    return value;
}

function optionalNumber(name: string, value: string | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Env var ${name} must be a positive number`);
    }
    return n;
}

// Rejects scheme-less input like "localhost:5173", whose origin would be the string "null"
function isValidUrl(u: string): boolean {
    try {
        const { protocol } = new URL(u);
        return protocol === "http:" || protocol === "https:";
    } catch {
        return false;
    }
}

const NODE_ENV = (process.env.NODE_ENV ?? "development") as NodeEnv;
const PORT = optionalNumber("PORT", process.env.PORT, 3000);

const FRONTEND_URL = required("FRONTEND_URL", process.env.FRONTEND_URL);
if (!isValidUrl(FRONTEND_URL)) {
    throw new Error("FRONTEND_URL must be a valid URL");
}

function parseAllowedOrigins(frontendUrl: string, extra: string | undefined): string[] {
    const extras = (extra ?? "")
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean)
        .map((o) => {
            if (!isValidUrl(o)) {
                throw new Error(`EXTRA_ALLOWED_ORIGINS contains an invalid URL: ${o}`);
            }
            return new URL(o).origin;
        });
    return [...new Set([new URL(frontendUrl).origin, ...extras])];
}

const ALLOWED_ORIGINS = parseAllowedOrigins(FRONTEND_URL, process.env.EXTRA_ALLOWED_ORIGINS);

// Hostnames, not URLs: /api/admin compares them with the Host header. A typo would hide the admin API everywhere.
function parseAdminApiHosts(value: string | undefined): string[] {
    return (value ?? "")
        .split(",")
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean)
        .map((host) => {
            if (!/^[a-z0-9.-]+$/.test(host)) {
                throw new Error(`ADMIN_API_HOSTS contains an invalid hostname: ${host}`);
            }
            return host;
        });
}

const ADMIN_API_HOSTS = parseAdminApiHosts(process.env.ADMIN_API_HOSTS);

export const config: BaseConfig = {
    env: NODE_ENV,
    port: PORT,
    cors: {
        origin: ALLOWED_ORIGINS,
        credentials: true,
    },
    allowedOrigins: ALLOWED_ORIGINS,
    adminApiHosts: ADMIN_API_HOSTS,
};

export interface GuestConfig {
    enabled: boolean;
    maxActiveGuests: number;
    ttlMs: number;
    lastFmUser?: string;
}

export function loadGuestConfig(env: NodeJS.ProcessEnv = process.env): GuestConfig {
    const lastFmUser = env.GUEST_LASTFM_USER?.trim();
    return {
        enabled: env.GUEST_ACCESS_ENABLED === "true",
        maxActiveGuests: optionalNumber("MAX_ACTIVE_GUESTS", env.MAX_ACTIVE_GUESTS, 200),
        ttlMs: optionalNumber("GUEST_TTL_HOURS", env.GUEST_TTL_HOURS, 24) * 60 * 60 * 1000,
        ...(lastFmUser && { lastFmUser }),
    };
}

export interface RuntimeConfig {
    secretKey: string;
    db: { name: string; connString: string };
    s3: { endpoint: string; accessKey: string; secretAccessKey: string; bucket: string };
    lastFmApiKey: string;
    owmApiKey: string;
    guest: GuestConfig;
    registrationEnabled: boolean;
    /** Internal address of the preview sidecar, asked by the deep health check. */
    previewSidecarUrl: string;
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
    const {
        SECRET_KEY,
        DB_NAME,
        DB_CONN_STRING,
        LAST_FM_API_KEY,
        OWM_API_KEY,
        S3_ENDPOINT,
        S3_ACCESS_KEY_ID,
        S3_SECRET_ACCESS_KEY,
        S3_BUCKET_NAME,
    } = env;

    if (!SECRET_KEY || SECRET_KEY.length < 32) {
        throw new Error("CRITICAL ERROR: SECRET_KEY environment variable is not set or too short.");
    }

    if (!S3_ENDPOINT) {
        throw new Error("S3_ENDPOINT environment variable is not set.");
    }

    if (!S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
        throw new Error("S3_ACCESS_KEY_ID and/or S3_SECRET_ACCESS_KEY environment variable is not set.");
    }

    if (!S3_BUCKET_NAME) {
        throw new Error("S3_BUCKET_NAME environment variable is not set.");
    }

    if (!DB_NAME || !DB_CONN_STRING) {
        throw new Error("DB_NAME and/or DB_CONN_STRING environment variable is not set.");
    }

    if (!LAST_FM_API_KEY) {
        throw new Error("CRITICAL ERROR: LAST_FM_API_KEY environment variable is not set.");
    }

    if (!OWM_API_KEY) {
        throw new Error("CRITICAL ERROR: OWM_API_KEY environment variable is not set.");
    }

    return {
        secretKey: SECRET_KEY,
        db: { name: DB_NAME, connString: DB_CONN_STRING },
        s3: {
            endpoint: S3_ENDPOINT,
            accessKey: S3_ACCESS_KEY_ID,
            secretAccessKey: S3_SECRET_ACCESS_KEY,
            bucket: S3_BUCKET_NAME,
        },
        lastFmApiKey: LAST_FM_API_KEY,
        owmApiKey: OWM_API_KEY,
        guest: loadGuestConfig(env),
        registrationEnabled: env.REGISTRATION_ENABLED === "true",
        previewSidecarUrl: (env.PREVIEW_SIDECAR_URL || "http://ledmatrix-preview-sidecar:8765").replace(/\/$/, ""),
    };
}
