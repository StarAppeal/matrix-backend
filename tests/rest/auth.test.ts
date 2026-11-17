import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { RestAuth } from "../../src/rest/auth";
import { JwtAuthenticator } from "../../src/utils/jwtAuthenticator";
import { PasswordUtils } from "../../src/utils/passwordUtils";
import { createMockJwtAuthenticator, createMockUserService, createPublicTestApp } from "../helpers/testSetup";
import { UsernameTakenError } from "../../src/services/db/errors";
import crypto from "crypto";

vi.mock("../../src/utils/passwordUtils", () => ({
    PasswordUtils: {
        validatePassword: vi.fn(),
        hashPassword: vi.fn(),
        comparePassword: vi.fn(),
    },
}));

vi.mock("../../src/utils/jwtAuthenticator");
vi.mock("crypto", () => ({
    default: {
        randomUUID: vi.fn(),
    },
}));

describe("RestAuth", () => {
    let app: express.Application;
    let mockUserService: any;
    let mockPasswordUtils: any;
    let mockJwtAuthenticator: any;
    let mockCrypto: any;

    beforeEach(() => {
        vi.clearAllMocks();

        mockUserService = createMockUserService();
        mockUserService.getActiveTokenVersion.mockResolvedValue(0);

        mockPasswordUtils = vi.mocked(PasswordUtils);
        mockCrypto = vi.mocked(crypto);

        mockJwtAuthenticator = createMockJwtAuthenticator();
        vi.mocked(JwtAuthenticator).mockImplementation(() => mockJwtAuthenticator);

        const restAuth = new RestAuth(mockUserService, mockJwtAuthenticator, undefined, true);
        app = createPublicTestApp(restAuth.createRouter(), "/auth");

        process.env.SECRET_KEY = "test-secret-key";
    });

    afterEach(() => {
        vi.resetAllMocks();
        delete process.env.SECRET_KEY;
    });

    describe("POST /register", () => {
        const validRegistrationData = {
            username: "testuser",
            password: "TestPassword123!",
            timezone: "Europe/Berlin",
            location: {
                name: "Berlin",
                lat: 52.52,
                lon: 13.405,
            },
        };

        it("answers 404 and creates nothing while registration is closed", async () => {
            const closedApp = createPublicTestApp(
                new RestAuth(mockUserService, mockJwtAuthenticator).createRouter(),
                "/auth"
            );

            await request(closedApp).post("/auth/register").send(validRegistrationData).expect(404);
            await request(closedApp).post("/auth/register").send({}).expect(404);

            expect(mockUserService.createUser).not.toHaveBeenCalled();
        });

        it("should register a new user successfully", async () => {
            const mockUUID = "test-uuid-123";
            const hashedPassword = "hashed-password-123";
            const createdUser = {
                name: "testuser",
                uuid: mockUUID,
                timezone: "Europe/Berlin",
                location: {
                    name: "Berlin",
                    lat: 52.52,
                    lon: 13.405,
                },
                config: { isVisible: false, isAdmin: false },
            };

            mockUserService.existsUserByName.mockResolvedValue(false);
            mockPasswordUtils.validatePassword.mockReturnValue({ valid: true });
            mockPasswordUtils.hashPassword.mockResolvedValue(hashedPassword);
            mockCrypto.randomUUID.mockReturnValue(mockUUID);
            mockUserService.createUser.mockResolvedValue(createdUser);

            const response = await request(app).post("/auth/register").send(validRegistrationData).expect(201);

            expect(response.body.ok).toBe(true);
            expect(response.body.data.user).toEqual(createdUser);
            expect(mockUserService.createUser).toHaveBeenCalledWith({
                name: "testuser",
                password: hashedPassword,
                uuid: mockUUID,
                config: { isVisible: false, isAdmin: false },
                timezone: "Europe/Berlin",
                location: {
                    name: "Berlin",
                    lat: 52.52,
                    lon: 13.405,
                },
            });
        });

        it("should return conflict when username already exists", async () => {
            mockUserService.existsUserByName.mockResolvedValue(true);
            const response = await request(app).post("/auth/register").send(validRegistrationData).expect(409);
            expect(response.body.ok).toBe(false);
            expect(response.body.data.message).toBe("Username already exists");
            expect(response.body.data.details.field).toBe("username");
            expect(response.body.data.details.code).toBe("USERNAME_TAKEN");
        });

        it("should return conflict when a parallel registration wins the unique index race", async () => {
            mockUserService.existsUserByName.mockResolvedValue(false);
            mockPasswordUtils.validatePassword.mockReturnValue({ valid: true });
            mockPasswordUtils.hashPassword.mockResolvedValue("hashed");
            mockCrypto.randomUUID.mockReturnValue("uuid-1");
            mockUserService.createUser.mockRejectedValue(new UsernameTakenError());

            const response = await request(app).post("/auth/register").send(validRegistrationData).expect(409);

            expect(response.body.data.details.code).toBe("USERNAME_TAKEN");
        });

        it("should return bad request for invalid password", async () => {
            mockUserService.existsUserByName.mockResolvedValue(false);
            mockPasswordUtils.validatePassword.mockReturnValue({
                valid: false,
                message: "Password is not valid.",
            });
            const response = await request(app).post("/auth/register").send(validRegistrationData).expect(400);
            expect(response.body.ok).toBe(false);
            expect(response.body.data.message).toBe("Password is not valid.");
            expect(mockPasswordUtils.hashPassword).not.toHaveBeenCalled();
            expect(response.body.data.details.field).toBe("password");
            expect(response.body.data.details.code).toBe("INVALID_PASSWORD_FORMAT");
        });

        it.each([{ field: "username" }, { field: "password" }, { field: "timezone" }, { field: "location" }])(
            "should return bad request when $field is missing",
            async ({ field }) => {
                const invalidData = { ...validRegistrationData };
                delete (invalidData as any)[field];

                const response = await request(app).post("/auth/register").send(invalidData).expect(400);
                expect(response.body.ok).toBe(false);
                expect(response.body.data.details[0]).toContain(field);
            }
        );

        it.each([
            { field: "username", value: "", message: "username" },
            { field: "username", value: "ab", message: "username" },
            { field: "username", value: "a".repeat(33), message: "username must be at most 32 chars" },
            { field: "password", value: "", message: "password" },
            { field: "timezone", value: "", message: "timezone" },
            { field: "location", value: "", message: "location" },
            { field: "location", value: { name: "Berlin" }, message: "location must have a lat" },
            { field: "location", value: { name: "", lat: 1, lon: 1 }, message: "location must have a non-empty name" },
            { field: "location", value: { name: "x", lat: 1, lon: 200 }, message: "location must have a lon" },
        ])("should return bad request for invalid value in $field", async ({ field, value, message }) => {
            const response = await request(app)
                .post("/auth/register")
                .send({ ...validRegistrationData, [field]: value })
                .expect(400);
            expect(response.body.ok).toBe(false);
            expect(response.body.data.details[0]).toContain(message);
        });
    });

    describe("POST /login", () => {
        const validLoginData = { username: "testuser", password: "TestPassword123!" };

        it("should login successfully with valid credentials", async () => {
            const mockUser = { name: "testuser", password: "hashed", uuid: "uuid-123", id: "user-id-123" };
            const mockToken = "jwt-token-123";

            mockUserService.getUserAuthByName.mockResolvedValue(mockUser);
            mockPasswordUtils.comparePassword.mockResolvedValue(true);
            mockJwtAuthenticator.generateToken.mockReturnValue(mockToken);

            const response = await request(app).post("/auth/login").send(validLoginData).expect(200);

            expect(response.body.ok).toBe(true);
            expect(response.body.data.token).toBe(mockToken);
            expect(mockJwtAuthenticator.generateToken).toHaveBeenCalledWith(
                {
                    username: "testuser",
                    id: "user-id-123",
                    uuid: "uuid-123",
                    tokenVersion: 0,
                },
                24 * 60 * 60 * 1000
            );

            const cookieHeader = response.headers["set-cookie"];
            expect(cookieHeader).toBeDefined();

            const cookies = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader!];

            const authTokenCookie = cookies.find((cookie: string) => cookie.startsWith("auth-token="));
            expect(authTokenCookie).toBeDefined();
            expect(authTokenCookie).toContain(`auth-token=${mockToken}`);
            expect(authTokenCookie).toContain("HttpOnly");
            expect(authTokenCookie).toContain("Path=/");
            expect(authTokenCookie).toContain("SameSite=Lax");
        });

        it("should login with longer token validity when stayLoggedIn is true", async () => {
            const mockUser = { name: "testuser", password: "hashed", uuid: "uuid-123", id: "user-id-123" };
            const mockToken = "jwt-token-123";
            const loginDataWithStayLoggedIn = { ...validLoginData, stayLoggedIn: true };

            mockUserService.getUserAuthByName.mockResolvedValue(mockUser);
            mockPasswordUtils.comparePassword.mockResolvedValue(true);
            mockJwtAuthenticator.generateToken.mockReturnValue(mockToken);

            const response = await request(app).post("/auth/login").send(loginDataWithStayLoggedIn).expect(200);

            expect(response.body.ok).toBe(true);
            expect(response.body.data.token).toBe(mockToken);
            expect(mockJwtAuthenticator.generateToken).toHaveBeenCalledWith(
                {
                    username: "testuser",
                    id: "user-id-123",
                    uuid: "uuid-123",
                    tokenVersion: 0,
                },
                30 * 24 * 60 * 60 * 1000
            );

            const cookieHeader = response.headers["set-cookie"];
            expect(cookieHeader).toBeDefined();

            const cookies = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader!];
            const authTokenCookie = cookies.find((cookie: string) => cookie.startsWith("auth-token="));
            expect(authTokenCookie).toBeDefined();
            expect(authTokenCookie).toContain(`auth-token=${mockToken}`);
        });

        describe("POST /logout", () => {
            it("should clear the auth-token cookie and return a success message", async () => {
                const response = await request(app).post("/auth/logout").send().expect(200);

                expect(response.body.ok).toBe(true);
                expect(response.body.data.message).toBe("Successfully logged out");

                const cookieHeader = response.headers["set-cookie"];
                expect(cookieHeader).toBeDefined();
                const cookies = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader!];

                const authTokenCookie = cookies.find((cookie: string) => cookie.startsWith("auth-token="));
                expect(authTokenCookie).toBeDefined();
                expect(authTokenCookie).toContain("auth-token=;");
                expect(authTokenCookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
            });

            it("should return not found when user does not exist", async () => {
                mockUserService.getUserAuthByName.mockResolvedValue(null);
                const response = await request(app).post("/auth/login").send(validLoginData).expect(401);
                expect(mockPasswordUtils.comparePassword).toHaveBeenCalledTimes(1);
                expect(response.body.ok).toBe(false);
                expect(response.body.data.message).toBe("Invalid credentials");
            });

            it("should return unauthorized for invalid password", async () => {
                const mockUser = { name: "testuser", password: "hashed" };
                mockUserService.getUserAuthByName.mockResolvedValue(mockUser);
                mockPasswordUtils.comparePassword.mockResolvedValue(false);
                const response = await request(app).post("/auth/login").send(validLoginData).expect(401);
                expect(response.body.ok).toBe(false);
                expect(response.body.data.message).toBe("Invalid credentials");
            });

            it.each([
                { field: "username", value: "" },
                { field: "password", value: "" },
                { field: "username", value: undefined },
                { field: "password", value: undefined },
            ])("should return bad request if $field is '$value'", async ({ field, value }) => {
                const invalidData = { ...validLoginData };
                if (value === undefined) {
                    delete (invalidData as any)[field];
                } else {
                    (invalidData as any)[field] = value;
                }

                const response = await request(app).post("/auth/login").send(invalidData).expect(400);

                expect(response.body.ok).toBe(false);
                expect(response.body.data.details[0]).toContain(field);
            });
        });
    });

    describe("GET /token", () => {
        it("issues a 10 second token from the verified payload", async () => {
            mockJwtAuthenticator.verifyToken.mockReturnValue({
                uuid: "uuid-123",
                username: "testuser",
                id: "id-1",
                tokenVersion: 0,
            });
            mockJwtAuthenticator.generateToken.mockReturnValue("short-lived-token");

            const response = await request(app)
                .get("/auth/token")
                .set("Authorization", "Bearer valid-token")
                .expect(200);

            expect(response.body).toEqual({ ok: true, data: { token: "short-lived-token" } });
            expect(mockJwtAuthenticator.verifyToken).toHaveBeenCalledWith("valid-token");
            expect(mockJwtAuthenticator.generateToken).toHaveBeenCalledWith(
                { uuid: "uuid-123", username: "testuser", id: "id-1", tokenVersion: 0 },
                10 * 1000
            );
        });

        // server.ts mounts cookie-parser globally; extractTokenFromCookie relies on it.
        const appWithCookies = () => {
            const cookieApp = express();
            cookieApp.use(cookieParser());
            cookieApp.use("/auth", new RestAuth(mockUserService, mockJwtAuthenticator).createRouter());
            return cookieApp;
        };

        it("reads the token from the auth-token cookie", async () => {
            mockJwtAuthenticator.verifyToken.mockReturnValue({
                uuid: "uuid-123",
                username: "testuser",
                id: "id-1",
                tokenVersion: 0,
            });
            mockJwtAuthenticator.generateToken.mockReturnValue("short-lived-token");

            await request(appWithCookies()).get("/auth/token").set("Cookie", "auth-token=cookie-token").expect(200);

            expect(mockJwtAuthenticator.verifyToken).toHaveBeenCalledWith("cookie-token");
        });

        it("returns 401 for a deleted user", async () => {
            mockJwtAuthenticator.verifyToken.mockReturnValue({
                uuid: "uuid-123",
                username: "testuser",
                id: "id-1",
                tokenVersion: 0,
            });
            mockUserService.getActiveTokenVersion.mockResolvedValue(null);

            await request(app).get("/auth/token").set("Authorization", "Bearer valid-token").expect(401);

            expect(mockJwtAuthenticator.generateToken).not.toHaveBeenCalled();
        });

        it("returns 401 without a token", async () => {
            const response = await request(appWithCookies()).get("/auth/token").expect(401);
            expect(response.body.ok).toBe(false);
            expect(mockJwtAuthenticator.generateToken).not.toHaveBeenCalled();
        });
    });
});
