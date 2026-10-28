type NodeEnv = "development" | "test" | "production";

interface BaseConfig {
    env: NodeEnv;
    port: number;
    cors: {
        origin: string;
        credentials: boolean;
    };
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

function optionalString(name: string, value: string | undefined, fallback: string): string {
    return value ?? fallback;
}

function isValidUrl(u: string): boolean {
    try {
        new URL(u);
        return true;
    } catch {
        return false;
    }
}

const NODE_ENV = optionalString("NODE_ENV", process.env.NODE_ENV, "development") as NodeEnv;
const PORT = optionalNumber("PORT", process.env.PORT, 3000);

const FRONTEND_URL = required("FRONTEND_URL", process.env.FRONTEND_URL);
if (!isValidUrl(FRONTEND_URL)) {
    throw new Error("FRONTEND_URL must be a valid URL");
}

export const config: BaseConfig = {
    env: NODE_ENV,
    port: PORT,
    cors: {
        origin: FRONTEND_URL,
        credentials: true,
    },
};

export interface RuntimeConfig {
    secretKey: string;
    db: { name: string; connString: string };
    s3: { endpoint: string; accessKey: string; secretAccessKey: string; bucket: string };
    lastFmApiKey: string;
    owmApiKey: string;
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
    };
}
