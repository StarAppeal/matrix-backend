import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { authenticateApiKey, requireApiScope } from "../../../src/rest/middleware/authenticateApiKey";
import { ApiKeyService } from "../../../src/services/db/apiKeyService";
import { UserService } from "../../../src/services/db/UserService";

describe("authenticateApiKey middleware", () => {
    let apiKeyService: { findByToken: ReturnType<typeof vi.fn>; touch: ReturnType<typeof vi.fn> };
    let userService: { getActiveTokenVersion: ReturnType<typeof vi.fn> };
    let app: express.Express;
    const key = { _id: "k1", userUuid: "u1", scopes: ["display:write"] };

    beforeEach(() => {
        apiKeyService = { findByToken: vi.fn(), touch: vi.fn().mockResolvedValue(undefined) };
        userService = { getActiveTokenVersion: vi.fn().mockResolvedValue(0) };
        app = express();
        app.use(authenticateApiKey(apiKeyService as unknown as ApiKeyService, userService as unknown as UserService));
        app.get("/read", (req, res) => res.send({ user: req.apiKey?.userUuid }));
        app.get("/write", requireApiScope("display:write"), (_req, res) => res.send({ ok: true }));
        app.use((_err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
            res.status(500).send({ ok: false });
        });
    });

    it("attaches the key of a valid token and records its use", async () => {
        apiKeyService.findByToken.mockResolvedValue(key);

        const response = await request(app).get("/read").set("Authorization", "Bearer lmx_abc").expect(200);

        expect(response.body).toEqual({ user: "u1" });
        expect(apiKeyService.findByToken).toHaveBeenCalledWith("lmx_abc");
        expect(apiKeyService.touch).toHaveBeenCalledWith(key);
    });

    it("accepts the auth scheme in any case", async () => {
        apiKeyService.findByToken.mockResolvedValue(key);

        await request(app).get("/read").set("Authorization", "bearer lmx_abc").expect(200);
        expect(apiKeyService.findByToken).toHaveBeenCalledWith("lmx_abc");
    });

    it("rejects other schemes and an empty token", async () => {
        await request(app).get("/read").set("Authorization", "Basic lmx_abc").expect(401);
        await request(app).get("/read").set("Authorization", "Bearer ").expect(401);
        expect(apiKeyService.findByToken).not.toHaveBeenCalled();
    });

    it("rejects missing and unknown keys", async () => {
        await request(app).get("/read").expect(401);
        apiKeyService.findByToken.mockResolvedValue(null);
        await request(app).get("/read").set("Authorization", "Bearer lmx_nope").expect(401);
    });

    it("rejects keys of deleted users", async () => {
        apiKeyService.findByToken.mockResolvedValue(key);
        userService.getActiveTokenVersion.mockResolvedValue(null);

        await request(app).get("/read").set("Authorization", "Bearer lmx_abc").expect(401);
    });

    it("answers 403 when the key lacks the scope", async () => {
        apiKeyService.findByToken.mockResolvedValue({ ...key, scopes: [] });

        await request(app).get("/write").set("Authorization", "Bearer lmx_abc").expect(403);
    });

    it("passes lookup failures to the error handler", async () => {
        apiKeyService.findByToken.mockRejectedValue(new Error("db down"));

        await request(app).get("/read").set("Authorization", "Bearer lmx_abc").expect(500);
    });
});
