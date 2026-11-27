import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { RestAdmin } from "../../src/rest/restAdmin";
import { TamagotchiState } from "../../src/db/models/tamagotchi";
import { PasswordUtils } from "../../src/utils/passwordUtils";
import { UsernameTakenError } from "../../src/services/db/errors";

// The audit log writes after the response is sent, when the real logger may already be closed
vi.mock("../../src/utils/logger", () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../src/rest/middleware/isAdmin", () => ({
    isAdmin: vi.fn().mockReturnValue((_req: any, _res: any, next: any) => next()),
}));

describe("RestAdmin Tamagotchi Routes", () => {
    let app: express.Express;
    let mockUserService: any;
    let mockJwtAuth: any;
    let mockTamagotchiService: any;
    let mockWsServer: any;

    beforeEach(() => {
        mockUserService = {
            countUsers: vi.fn().mockResolvedValue(10),
            countDeletedUsers: vi.fn().mockResolvedValue(1),
            countAdmins: vi.fn().mockResolvedValue(2),
            countActiveGuests: vi.fn().mockResolvedValue(3),
            getAllUsersIncludingDeleted: vi.fn().mockResolvedValue([]),
        };
        mockJwtAuth = {};
        mockTamagotchiService = {
            getAllTamagotchis: vi.fn().mockResolvedValue([{ uuid: "uuid-1", status: TamagotchiState.IDLE_HAPPY }]),
            revive: vi.fn().mockResolvedValue({ status: TamagotchiState.IDLE_HAPPY }),
            updateStats: vi.fn().mockResolvedValue({ status: TamagotchiState.SLEEPING, energy: 0 }),
        };
        mockWsServer = {
            getConnectedClients: vi.fn().mockReturnValue(new Set()),
        };

        const restAdmin = new RestAdmin(
            mockUserService,
            mockJwtAuth,
            mockTamagotchiService,
            mockWsServer,
            {} as any,
            {} as any
        );

        app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.payload = { uuid: "admin-uuid", username: "admin", id: "admin-id", tokenVersion: 0 };
            next();
        });
        app.use("/api/admin", restAdmin.createRouter());
    });

    it("GET /api/admin/tamagotchis should return all tamagotchis", async () => {
        const response = await request(app).get("/api/admin/tamagotchis");
        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(response.body.data.tamagotchis).toHaveLength(1);
        expect(mockTamagotchiService.getAllTamagotchis).toHaveBeenCalled();
    });

    it("POST /api/admin/tamagotchis/:uuid/revive should call revive", async () => {
        const response = await request(app).post("/api/admin/tamagotchis/uuid-1/revive");
        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(mockTamagotchiService.revive).toHaveBeenCalledWith("uuid-1");
    });

    it("PUT /api/admin/tamagotchis/:uuid should update stats", async () => {
        const response = await request(app).put("/api/admin/tamagotchis/uuid-1").send({ hunger: 100, energy: 0 });

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(mockTamagotchiService.updateStats).toHaveBeenCalledWith("uuid-1", { hunger: 100, energy: 0 });
    });
});

vi.mock("../../src/utils/passwordUtils", () => ({
    PasswordUtils: {
        validatePassword: vi.fn(),
        hashPassword: vi.fn(),
        comparePassword: vi.fn(),
    },
}));

describe("RestAdmin User Routes", () => {
    const validId = "507f1f77bcf86cd799439011";
    const validCreateBody = {
        username: "newuser",
        password: "Password123!",
        timezone: "Europe/Berlin",
        location: { name: "Berlin", lat: 52.5, lon: 13.4 },
    };

    let app: express.Express;
    let mockUserService: any;
    let mockJwtAuth: any;
    let mockPasswordUtils: any;
    let mockAccountDeletion: { hardDeleteUser: ReturnType<typeof vi.fn> };
    let mockUsageService: { summary: ReturnType<typeof vi.fn> };
    const usageSummary = {
        days: [{ day: "2026-11-21", landing_view: 4, guest_start: 1, interest_click: 1 }],
        total: { landing_view: 9, guest_start: 2, interest_click: 1 },
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockUserService = {
            countUsers: vi.fn().mockResolvedValue(10),
            countDeletedUsers: vi.fn().mockResolvedValue(1),
            countAdmins: vi.fn().mockResolvedValue(2),
            countActiveGuests: vi.fn().mockResolvedValue(3),
            getAllUsersIncludingDeleted: vi.fn().mockResolvedValue([]),
            existsUserByName: vi.fn().mockResolvedValue(false),
            createUser: vi.fn(),
            getUserById: vi.fn(),
            changePassword: vi.fn(),
            updateUserById: vi.fn(),
            softDeleteUser: vi.fn(),
            restoreUser: vi.fn(),
            getDeletedUserById: vi.fn(),
        };
        mockAccountDeletion = { hardDeleteUser: vi.fn().mockResolvedValue(true) };
        mockJwtAuth = { generateToken: vi.fn().mockReturnValue("admin-issued-token") };
        mockPasswordUtils = vi.mocked(PasswordUtils);
        mockPasswordUtils.validatePassword.mockReturnValue({ valid: true });
        mockPasswordUtils.hashPassword.mockResolvedValue("hashed");

        const connectedClients = new Set([
            { payload: { uuid: "uuid-a" } },
            { payload: { uuid: "uuid-b", deviceId: "dev-1", deviceTokenHash: "hash-of-the-device-token" } },
        ]);
        const mockWsServer = { getConnectedClients: vi.fn().mockReturnValue(connectedClients) };
        mockUsageService = { summary: vi.fn().mockResolvedValue(usageSummary) };

        const restAdmin = new RestAdmin(
            mockUserService,
            mockJwtAuth,
            {} as any,
            mockWsServer as any,
            mockAccountDeletion,
            mockUsageService
        );
        app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.payload = { uuid: "admin-uuid", username: "admin", id: "admin-id", tokenVersion: 0 };
            next();
        });
        app.use("/api/admin", restAdmin.createRouter());
    });

    describe("GET /usage", () => {
        it("returns the daily counters of the last days and the totals", async () => {
            const response = await request(app).get("/api/admin/usage").expect(200);

            expect(response.body).toEqual({ ok: true, data: usageSummary });
            expect(mockUsageService.summary).toHaveBeenCalledWith();
        });
    });

    describe("GET /stats", () => {
        it("reports user counts and active websocket connections", async () => {
            const response = await request(app).get("/api/admin/stats").expect(200);
            expect(response.body).toEqual({
                ok: true,
                data: { totalUsers: 10, deletedUsers: 1, admins: 2, activeGuests: 3, activeConnections: 2 },
            });
        });
    });

    describe("POST /users", () => {
        it("creates a user with config defaults and returns 201", async () => {
            mockUserService.createUser.mockResolvedValue({ name: "newuser" });

            const response = await request(app).post("/api/admin/users").send(validCreateBody).expect(201);

            expect(response.body).toEqual({ ok: true, data: { user: { name: "newuser" } } });
            expect(mockUserService.createUser).toHaveBeenCalledWith({
                name: "newuser",
                password: "hashed",
                uuid: expect.any(String),
                config: { isAdmin: false, isVisible: false },
                timezone: "Europe/Berlin",
                location: { name: "Berlin", lat: 52.5, lon: 13.4 },
            });
        });

        it("passes explicit config flags through", async () => {
            mockUserService.createUser.mockResolvedValue({});

            await request(app)
                .post("/api/admin/users")
                .send({ ...validCreateBody, isAdmin: true, isVisible: true })
                .expect(201);

            expect(mockUserService.createUser.mock.calls[0][0].config).toEqual({
                isAdmin: true,
                isVisible: true,
            });
        });

        it("returns 409 USERNAME_TAKEN when the name exists", async () => {
            mockUserService.existsUserByName.mockResolvedValue(true);

            const response = await request(app).post("/api/admin/users").send(validCreateBody).expect(409);

            expect(response.body).toEqual({
                ok: false,
                data: {
                    message: "Username already exists",
                    code: "USERNAME_TAKEN",
                    details: { field: "username", code: "USERNAME_TAKEN" },
                },
            });
            expect(mockUserService.createUser).not.toHaveBeenCalled();
        });

        it("returns 409 USERNAME_TAKEN when the unique index race is lost", async () => {
            mockUserService.createUser.mockRejectedValue(new UsernameTakenError());

            const response = await request(app).post("/api/admin/users").send(validCreateBody).expect(409);

            expect(response.body.data.details.code).toBe("USERNAME_TAKEN");
        });

        it("rejects a location without valid coordinates before creating anything", async () => {
            const response = await request(app)
                .post("/api/admin/users")
                .send({ ...validCreateBody, location: { name: "Berlin", lat: "52.5", lon: 13.4 } })
                .expect(400);

            expect(response.body.data).toEqual({
                message: "Validation failed",
                code: "VALIDATION_FAILED",
                details: ["location must have a lat between -90 and 90"],
            });
            expect(mockUserService.existsUserByName).not.toHaveBeenCalled();
        });

        it("returns 400 INVALID_PASSWORD_FORMAT for a weak password", async () => {
            mockPasswordUtils.validatePassword.mockReturnValue({ valid: false, message: "too weak" });

            const response = await request(app).post("/api/admin/users").send(validCreateBody).expect(400);

            expect(response.body.data).toEqual({
                message: "too weak",
                code: "INVALID_PASSWORD_FORMAT",
                details: { field: "password", code: "INVALID_PASSWORD_FORMAT" },
            });
        });
    });

    describe("GET /users/:id", () => {
        it("returns 404 when the user does not exist", async () => {
            mockUserService.getUserById.mockResolvedValue(null);
            const response = await request(app).get(`/api/admin/users/${validId}`).expect(404);
            expect(response.body.data.message).toBe("User not found");
        });

        it("rejects an invalid ObjectId with the shared error shape", async () => {
            const response = await request(app).get("/api/admin/users/not-an-id").expect(400);
            expect(response.body).toEqual({
                ok: false,
                data: {
                    message: "Validation failed",
                    code: "VALIDATION_FAILED",
                    details: ["id must be a valid ObjectId"],
                },
            });
        });
    });

    describe("PUT /users/:id", () => {
        it("only forwards provided fields", async () => {
            mockUserService.updateUserById.mockResolvedValue({ name: "renamed" });

            await request(app).put(`/api/admin/users/${validId}`).send({ name: "renamed" }).expect(200);

            expect(mockUserService.updateUserById).toHaveBeenCalledWith(validId, { name: "renamed" });
        });

        it("returns 404 when the user does not exist", async () => {
            mockUserService.updateUserById.mockResolvedValue(null);
            await request(app).put(`/api/admin/users/${validId}`).send({ name: "renamed" }).expect(404);
        });
    });

    describe("PUT /users/:id/config", () => {
        it("merges the provided flags with the existing config", async () => {
            mockUserService.getUserById.mockResolvedValue({
                config: { isAdmin: false, isVisible: true },
            });
            mockUserService.updateUserById.mockResolvedValue({ name: "u" });

            await request(app).put(`/api/admin/users/${validId}/config`).send({ isAdmin: true }).expect(200);

            expect(mockUserService.updateUserById).toHaveBeenCalledWith(validId, {
                config: { isAdmin: true, isVisible: true },
            });
        });

        it("returns 404 when the user does not exist", async () => {
            mockUserService.getUserById.mockResolvedValue(null);
            await request(app).put(`/api/admin/users/${validId}/config`).send({ isAdmin: true }).expect(404);
            expect(mockUserService.updateUserById).not.toHaveBeenCalled();
        });
    });

    describe("POST /users/:id/reset-password", () => {
        it("stores the hashed temp password and returns the plain one", async () => {
            mockUserService.getUserById.mockResolvedValue({ name: "u", uuid: "uuid-1" });
            mockUserService.changePassword.mockResolvedValue({ name: "u", uuid: "uuid-1" });

            const response = await request(app).post(`/api/admin/users/${validId}/reset-password`).expect(200);

            expect(response.body.data.tempPassword).toHaveLength(12);
            expect(mockPasswordUtils.hashPassword).toHaveBeenCalledWith(response.body.data.tempPassword);
            // One write sets the password and revokes the existing sessions
            expect(mockUserService.changePassword).toHaveBeenCalledWith("uuid-1", "hashed");
        });
    });

    describe("POST /users/:id/token", () => {
        it("issues a 30 day token with the hex id", async () => {
            // Real documents expose the hex id via the `id` virtual (see db/models/user.ts).
            mockUserService.getUserById.mockResolvedValue({ name: "u", uuid: "uuid-1", id: validId });

            const response = await request(app).post(`/api/admin/users/${validId}/token`).expect(200);

            expect(response.body).toEqual({ ok: true, data: { token: "admin-issued-token" } });
            expect(mockJwtAuth.generateToken).toHaveBeenCalledWith(
                { username: "u", id: validId, uuid: "uuid-1", tokenVersion: 0 },
                30 * 24 * 60 * 60 * 1000
            );
        });
    });

    describe("DELETE /users/:id and POST /users/:id/restore", () => {
        it("soft deletes an existing user", async () => {
            mockUserService.getUserById.mockResolvedValue({ name: "u" });
            mockUserService.softDeleteUser.mockResolvedValue({ name: "u", isDeleted: true });

            const response = await request(app).delete(`/api/admin/users/${validId}`).expect(200);

            expect(response.body.data.user.isDeleted).toBe(true);
        });

        it("returns 404 when deleting a missing user", async () => {
            mockUserService.getUserById.mockResolvedValue(null);
            await request(app).delete(`/api/admin/users/${validId}`).expect(404);
            expect(mockUserService.softDeleteUser).not.toHaveBeenCalled();
        });

        it("returns 404 when restoring a missing user", async () => {
            mockUserService.restoreUser.mockResolvedValue(null);
            await request(app).post(`/api/admin/users/${validId}/restore`).expect(404);
        });
    });

    describe("POST /users/:id/purge", () => {
        it("hard deletes a soft-deleted user", async () => {
            mockUserService.getDeletedUserById.mockResolvedValue({ uuid: "uuid-1", isDeleted: true });

            const response = await request(app).post(`/api/admin/users/${validId}/purge`).expect(200);

            expect(mockAccountDeletion.hardDeleteUser).toHaveBeenCalledWith("uuid-1");
            expect(response.body.data.uuid).toBe("uuid-1");
        });

        it("refuses users that are not soft-deleted", async () => {
            mockUserService.getDeletedUserById.mockResolvedValue(null);

            await request(app).post(`/api/admin/users/${validId}/purge`).expect(404);

            expect(mockAccountDeletion.hardDeleteUser).not.toHaveBeenCalled();
        });

        it("reports a partial deletion so the admin can retry", async () => {
            mockUserService.getDeletedUserById.mockResolvedValue({ uuid: "uuid-1", isDeleted: true });
            mockAccountDeletion.hardDeleteUser.mockResolvedValue(false);

            await request(app).post(`/api/admin/users/${validId}/purge`).expect(500);
        });
    });

    describe("GET /websocket/clients", () => {
        it("lists the token payloads of connected clients without the device token hash", async () => {
            const response = await request(app).get("/api/admin/websocket/clients").expect(200);
            expect(response.body.data).toEqual({
                clients: [{ uuid: "uuid-a" }, { uuid: "uuid-b", deviceId: "dev-1" }],
            });
        });
    });
});
