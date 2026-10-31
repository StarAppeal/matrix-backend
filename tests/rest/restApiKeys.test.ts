import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { RestApiKeys } from "../../src/rest/restApiKeys";
import { ApiKeyService } from "../../src/services/db/apiKeyService";
import { createTestApp, defaultMockPayload } from "../helpers/testSetup";

const KEY_ID = "64b7f0c2a1b2c3d4e5f60718";

describe("RestApiKeys", () => {
    let service: { listForUser: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
    let app: ReturnType<typeof createTestApp>;

    beforeEach(() => {
        service = { listForUser: vi.fn(), create: vi.fn(), remove: vi.fn() };
        app = createTestApp(new RestApiKeys(service as unknown as ApiKeyService).createRouter(), "/api-keys");
    });

    it("lists the keys of the user without their hashes", async () => {
        service.listForUser.mockResolvedValue([
            { _id: KEY_ID, name: "HA", prefix: "lmx_abcdef", tokenHash: "secret", scopes: ["display:write"] },
        ]);

        const res = await request(app).get("/api-keys").expect(200);

        expect(service.listForUser).toHaveBeenCalledWith(defaultMockPayload.uuid);
        expect(res.body.data).toEqual([
            expect.objectContaining({ id: KEY_ID, name: "HA", prefix: "lmx_abcdef", scopes: ["display:write"] }),
        ]);
        expect(JSON.stringify(res.body)).not.toContain("secret");
    });

    it("creates a key and returns the token once", async () => {
        service.create.mockResolvedValue({ ok: true, key: { id: KEY_ID, name: "HA" }, token: "lmx_token" });

        const res = await request(app).post("/api-keys").send({ name: "  HA  " }).expect(201);

        expect(service.create).toHaveBeenCalledWith(defaultMockPayload.uuid, "HA");
        expect(res.body.data).toEqual({ key: { id: KEY_ID, name: "HA" }, token: "lmx_token" });
    });

    it("rejects a missing name and the key limit with 400", async () => {
        await request(app).post("/api-keys").send({}).expect(400);
        service.create.mockResolvedValue({ ok: false, error: "LIMIT_REACHED" });

        const res = await request(app).post("/api-keys").send({ name: "eleventh" }).expect(400);

        expect(res.body.data.details).toEqual({ code: "API_KEY_LIMIT_REACHED" });
    });

    it("deletes own keys and answers 404 for others", async () => {
        service.remove.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

        await request(app).delete(`/api-keys/${KEY_ID}`).expect(200);
        await request(app).delete(`/api-keys/${KEY_ID}`).expect(404);
        await request(app).delete("/api-keys/not-an-id").expect(400);
        expect(service.remove).toHaveBeenCalledWith(defaultMockPayload.uuid, KEY_ID);
    });
});
