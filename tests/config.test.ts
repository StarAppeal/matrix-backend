import { describe, it, expect, afterEach, vi } from "vitest";

const loadConfigWithEnv = async (vars: Record<string, string | undefined>) => {
    const envVars: Record<string, string | undefined> = {
        EXTRA_ALLOWED_ORIGINS: undefined,
        ADMIN_API_HOSTS: undefined,
        ...vars,
    };
    for (const key in envVars) {
        vi.stubEnv(key, envVars[key] as string);
    }
    const { config } = await import("../src/config/config");
    return config;
};

describe("config.ts", () => {
    afterEach(() => {
        vi.resetModules();
        vi.unstubAllEnvs();
    });

    describe("PORT configuration", () => {
        const requiredEnv = { FRONTEND_URL: "http://localhost:3000" };

        it("should default to 3000 if PORT is not set", async () => {
            const config = await loadConfigWithEnv({ ...requiredEnv, PORT: undefined });
            expect(config.port).toBe(3000);
        });

        it("should parse a valid PORT from the environment", async () => {
            const config = await loadConfigWithEnv({ ...requiredEnv, PORT: "8080" });
            expect(config.port).toBe(8080);
        });

        it.each([
            { case: "not a number", value: "abc" },
            { case: "a negative number", value: "-100" },
            { case: "zero", value: "0" },
            { case: "Infinity", value: "Infinity" },
        ])("should throw an error if PORT is $case", async ({ value }) => {
            const load = () => loadConfigWithEnv({ ...requiredEnv, PORT: value });
            await expect(load).rejects.toThrow("Env var PORT must be a positive number");
        });
    });

    describe("ADMIN_API_HOSTS configuration", () => {
        const requiredEnv = { FRONTEND_URL: "http://localhost:3000" };

        it("should allow every host when it is not set", async () => {
            const config = await loadConfigWithEnv(requiredEnv);
            expect(config.adminApiHosts).toEqual([]);
        });

        it("should parse a comma-separated list of hostnames", async () => {
            const config = await loadConfigWithEnv({
                ...requiredEnv,
                ADMIN_API_HOSTS: " Admin.Example.com , localhost,",
            });
            expect(config.adminApiHosts).toEqual(["admin.example.com", "localhost"]);
        });

        it.each(["https://admin.example.com", "admin.example.com/api", "admin.example.com:8080"])(
            "should reject %s, which is not a bare hostname",
            async (value) => {
                const load = () => loadConfigWithEnv({ ...requiredEnv, ADMIN_API_HOSTS: value });
                await expect(load).rejects.toThrow("ADMIN_API_HOSTS contains an invalid hostname");
            }
        );
    });

    describe("CORS Origin (FRONTEND_URL) configuration", () => {
        it.each([
            { case: "a valid HTTP URL", value: "http://localhost:3000" },
            { case: "a valid HTTPS URL", value: "https://example.com" },
            { case: "a URL with a path", value: "https://example.com/app/path" },
        ])("should accept $case", async ({ value }) => {
            const config = await loadConfigWithEnv({ FRONTEND_URL: value });
            expect(config.cors.origin).toEqual([new URL(value).origin]);
        });

        it.each([
            { case: "undefined", value: undefined, error: "Missing required env var: FRONTEND_URL" },
            { case: "an empty string", value: "", error: "Missing required env var: FRONTEND_URL" },
            { case: "only whitespace", value: "   ", error: "Missing required env var: FRONTEND_URL" },
            { case: "not a valid URL", value: "not-a-url", error: "FRONTEND_URL must be a valid URL" },
            { case: "missing the scheme", value: "localhost:3000", error: "FRONTEND_URL must be a valid URL" },
            { case: "not http(s)", value: "ftp://example.com", error: "FRONTEND_URL must be a valid URL" },
        ])("should throw an error if FRONTEND_URL is $case", async ({ value, error }) => {
            const load = () => loadConfigWithEnv({ FRONTEND_URL: value });
            await expect(load).rejects.toThrow(error);
        });
    });

    describe("Overall Config Object", () => {
        it("should create a complete config object with default values", async () => {
            const config = await loadConfigWithEnv({
                FRONTEND_URL: "http://localhost:3000",
                NODE_ENV: undefined,
                PORT: undefined,
            });

            expect(config).toEqual({
                env: "development",
                port: 3000,
                cors: {
                    origin: ["http://localhost:3000"],
                    credentials: true,
                },
                allowedOrigins: ["http://localhost:3000"],
                adminApiHosts: [],
            });
        });

        it("should create a config object with all custom values", async () => {
            const config = await loadConfigWithEnv({
                FRONTEND_URL: "https://myapp.com",
                NODE_ENV: "production",
                PORT: "9999",
            });

            expect(config).toEqual({
                env: "production",
                port: 9999,
                cors: {
                    origin: ["https://myapp.com"],
                    credentials: true,
                },
                allowedOrigins: ["https://myapp.com"],
                adminApiHosts: [],
            });
        });
    });

    describe("Allowed origins", () => {
        it("should normalize FRONTEND_URL to its origin", async () => {
            const config = await loadConfigWithEnv({ FRONTEND_URL: "https://example.com/app/path" });
            expect(config.allowedOrigins).toEqual(["https://example.com"]);
        });

        it("should add EXTRA_ALLOWED_ORIGINS as normalized, deduplicated origins", async () => {
            const config = await loadConfigWithEnv({
                FRONTEND_URL: "https://example.com",
                EXTRA_ALLOWED_ORIGINS: " http://localhost:5173/ , https://example.com,,https://admin.example.com/x",
            });
            expect(config.allowedOrigins).toEqual([
                "https://example.com",
                "http://localhost:5173",
                "https://admin.example.com",
            ]);
        });

        it("should also allow EXTRA_ALLOWED_ORIGINS for CORS", async () => {
            const config = await loadConfigWithEnv({
                FRONTEND_URL: "https://example.com",
                EXTRA_ALLOWED_ORIGINS: "http://localhost:5174",
            });
            expect(config.cors.origin).toEqual(["https://example.com", "http://localhost:5174"]);
        });

        it.each(["nope", "localhost:5173", "file:///tmp/x"])(
            "should throw if EXTRA_ALLOWED_ORIGINS contains %s",
            async (value) => {
                const load = () =>
                    loadConfigWithEnv({ FRONTEND_URL: "https://example.com", EXTRA_ALLOWED_ORIGINS: value });
                await expect(load).rejects.toThrow(`EXTRA_ALLOWED_ORIGINS contains an invalid URL: ${value}`);
            }
        );
    });
});

describe("loadRuntimeConfig", () => {
    const validEnv = {
        SECRET_KEY: "x".repeat(32),
        DB_NAME: "matrix",
        DB_CONN_STRING: "mongodb://localhost:27017/?replicaSet=rs0",
        LAST_FM_API_KEY: "lastfm",
        OWM_API_KEY: "owm",
        S3_ENDPOINT: "https://s3.example.com",
        S3_ACCESS_KEY_ID: "access",
        S3_SECRET_ACCESS_KEY: "secret",
        S3_BUCKET_NAME: "bucket",
    };

    const load = async (env: Record<string, string | undefined>) => {
        vi.stubEnv("FRONTEND_URL", "http://localhost:3000");
        const { loadRuntimeConfig } = await import("../src/config/config");
        return () => loadRuntimeConfig(env);
    };

    afterEach(() => {
        vi.resetModules();
        vi.unstubAllEnvs();
    });

    it("maps a complete environment", async () => {
        expect((await load(validEnv))()).toEqual({
            secretKey: "x".repeat(32),
            db: { name: "matrix", connString: "mongodb://localhost:27017/?replicaSet=rs0" },
            s3: {
                endpoint: "https://s3.example.com",
                accessKey: "access",
                secretAccessKey: "secret",
                bucket: "bucket",
            },
            lastFmApiKey: "lastfm",
            owmApiKey: "owm",
            guest: { enabled: false, maxActiveGuests: 200, ttlMs: 24 * 60 * 60 * 1000 },
            registrationEnabled: false,
            previewSidecarUrl: "http://ledmatrix-preview-sidecar:8765",
        });
    });

    it("takes the sidecar address for the health check from PREVIEW_SIDECAR_URL", async () => {
        const config = (await load({ ...validEnv, PREVIEW_SIDECAR_URL: "http://localhost:8765/" }))();
        expect(config.previewSidecarUrl).toBe("http://localhost:8765");
    });

    it("reads the guest access settings", async () => {
        const config = (
            await load({
                ...validEnv,
                GUEST_ACCESS_ENABLED: "true",
                MAX_ACTIVE_GUESTS: "50",
                GUEST_TTL_HOURS: "2",
                GUEST_LASTFM_USER: " demo-scrobbler ",
            })
        )();
        expect(config.guest).toEqual({
            enabled: true,
            maxActiveGuests: 50,
            ttlMs: 2 * 60 * 60 * 1000,
            lastFmUser: "demo-scrobbler",
        });
    });

    it('keeps registration closed unless it is "true"', async () => {
        expect((await load(validEnv))().registrationEnabled).toBe(false);
        expect((await load({ ...validEnv, REGISTRATION_ENABLED: "1" }))().registrationEnabled).toBe(false);
        expect((await load({ ...validEnv, REGISTRATION_ENABLED: "true" }))().registrationEnabled).toBe(true);
    });

    it('keeps guest access off for anything but "true"', async () => {
        expect((await load({ ...validEnv, GUEST_ACCESS_ENABLED: "1" }))().guest.enabled).toBe(false);
    });

    it("rejects an invalid guest limit", async () => {
        expect(await load({ ...validEnv, MAX_ACTIVE_GUESTS: "-1" })).toThrow(
            "Env var MAX_ACTIVE_GUESTS must be a positive number"
        );
    });

    it.each([
        ["SECRET_KEY", undefined, "CRITICAL ERROR: SECRET_KEY environment variable is not set or too short."],
        ["SECRET_KEY", "too-short", "CRITICAL ERROR: SECRET_KEY environment variable is not set or too short."],
        ["S3_ENDPOINT", undefined, "S3_ENDPOINT environment variable is not set."],
        [
            "S3_ACCESS_KEY_ID",
            undefined,
            "S3_ACCESS_KEY_ID and/or S3_SECRET_ACCESS_KEY environment variable is not set.",
        ],
        [
            "S3_SECRET_ACCESS_KEY",
            undefined,
            "S3_ACCESS_KEY_ID and/or S3_SECRET_ACCESS_KEY environment variable is not set.",
        ],
        ["S3_BUCKET_NAME", undefined, "S3_BUCKET_NAME environment variable is not set."],
        ["DB_NAME", undefined, "DB_NAME and/or DB_CONN_STRING environment variable is not set."],
        ["DB_CONN_STRING", undefined, "DB_NAME and/or DB_CONN_STRING environment variable is not set."],
        ["LAST_FM_API_KEY", undefined, "CRITICAL ERROR: LAST_FM_API_KEY environment variable is not set."],
        ["OWM_API_KEY", undefined, "CRITICAL ERROR: OWM_API_KEY environment variable is not set."],
    ])("throws when %s is %s", async (key, value, message) => {
        const run = await load({ ...validEnv, [key]: value });
        expect(run).toThrow(message);
    });
});
