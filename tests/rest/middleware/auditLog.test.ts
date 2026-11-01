import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { auditLog } from "../../../src/rest/middleware/auditLog";
import logger from "../../../src/utils/logger";

vi.mock("../../../src/utils/logger", () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe("auditLog middleware", () => {
    let app: express.Application;

    beforeEach(() => {
        vi.clearAllMocks();
        app = express();
        app.use((req, _res, next) => {
            req.payload = { uuid: "admin-uuid", username: "admin", id: "admin-id", tokenVersion: 0 };
            next();
        });
        app.use(auditLog);
        app.get("/users", (_req, res) => res.sendStatus(200));
        app.post("/users/:id/reset-password", (_req, res) => res.sendStatus(200));
        app.delete("/users/:id", (_req, res) => res.sendStatus(404));
    });

    it("logs changing requests with the admin, the target and the status", async () => {
        await request(app).post("/users/42/reset-password").expect(200);

        expect(logger.info).toHaveBeenCalledWith(
            "AUDIT admin=admin-uuid (admin) POST /users/42/reset-password status=200"
        );
    });

    it("logs failed attempts too", async () => {
        await request(app).delete("/users/42").expect(404);

        expect(logger.info).toHaveBeenCalledWith("AUDIT admin=admin-uuid (admin) DELETE /users/42 status=404");
    });

    it("does not log reads", async () => {
        await request(app).get("/users").expect(200);

        expect(logger.info).not.toHaveBeenCalled();
    });
});
