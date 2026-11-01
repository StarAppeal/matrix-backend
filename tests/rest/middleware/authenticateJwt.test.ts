import { describe, it, expect, vi, beforeEach, afterEach, type Mocked } from "vitest";
import { Request, Response, NextFunction } from "express";

import { authenticateJwt } from "../../../src/rest/middleware/authenticateJwt";
import { createMockJwtAuthenticator, createMockUserService } from "../../helpers/testSetup";

vi.mock("../../../src/utils/jwtAuthenticator");

describe("authenticateJwt middleware", () => {
    let mockJwtInstance: ReturnType<typeof createMockJwtAuthenticator>;
    let mockUserService: ReturnType<typeof createMockUserService>;
    let req: Mocked<Request>;
    let res: Mocked<Response>;
    let next: Mocked<NextFunction>;
    let _authenticateJwt: any;

    beforeEach(() => {
        vi.clearAllMocks();

        mockJwtInstance = createMockJwtAuthenticator();
        mockUserService = createMockUserService();
        mockUserService.getActiveTokenVersion.mockResolvedValue(0);

        // @ts-expect-error -- partial mocks instead of a full JwtAuthenticator/UserService
        _authenticateJwt = authenticateJwt(mockJwtInstance, mockUserService);

        req = { headers: {} } as Mocked<Request>;
        res = {
            status: vi.fn().mockReturnThis(),
            send: vi.fn().mockReturnThis(),
        } as unknown as Mocked<Response>;
        next = vi.fn();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    describe("Success Scenarios", () => {
        it("should authenticate a valid token, set req.payload, and call next", async () => {
            const mockPayload = { uuid: "test-uuid-123", tokenVersion: 0 };
            req.headers.authorization = "Bearer valid-jwt-token";
            mockJwtInstance.verifyToken.mockReturnValue(mockPayload);

            await _authenticateJwt(req, res, next);

            expect(mockJwtInstance.verifyToken).toHaveBeenCalledWith("valid-jwt-token");
            expect(mockUserService.getActiveTokenVersion).toHaveBeenCalledWith("test-uuid-123");
            expect(req.payload).toEqual(mockPayload);
            expect(next).toHaveBeenCalledOnce();
            expect(res.status).not.toHaveBeenCalled();
        });
    });

    describe("Failure Scenarios", () => {
        it.each([
            {
                description: "no authorization header",
                authHeader: undefined,
                errorMessage: "Unauthorized: No Authorization header provided",
            },
            {
                description: "empty authorization header",
                authHeader: "",
                errorMessage: "Unauthorized: No Authorization header provided",
            },
            {
                description: "header with only 'Bearer '",
                authHeader: "Bearer ",
                errorMessage: "Unauthorized: Token must be a Bearer token",
            },
            {
                description: "an invalid/expired token",
                authHeader: "Bearer invalid-token",
                errorMessage: "Unauthorized: Invalid token",
                callVerifyToken: true,
            },
        ])(
            "should return 401 Unauthorized when there is $description",
            async ({ authHeader, errorMessage, callVerifyToken }) => {
                req.headers.authorization = authHeader;
                mockJwtInstance.verifyToken.mockReturnValue(null);

                await _authenticateJwt(req, res, next);

                const expected = { ok: false, data: { details: undefined, message: errorMessage } };

                if (!callVerifyToken) {
                    expect(mockJwtInstance.verifyToken).not.toHaveBeenCalled();
                } else {
                    expect(mockJwtInstance.verifyToken).toHaveBeenCalled();
                }
                expect(res.status).toHaveBeenCalledWith(401);
                expect(res.send).toHaveBeenCalledWith(expected);
                expect(next).not.toHaveBeenCalled();
            }
        );

        it("should return 401 for a valid token of a deleted user", async () => {
            req.headers.authorization = "Bearer valid-jwt-token";
            mockJwtInstance.verifyToken.mockReturnValue({ uuid: "deleted-uuid", tokenVersion: 0 });
            mockUserService.getActiveTokenVersion.mockResolvedValue(null);

            await _authenticateJwt(req, res, next);

            expect(mockUserService.getActiveTokenVersion).toHaveBeenCalledWith("deleted-uuid");
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.send).toHaveBeenCalledWith({
                ok: false,
                data: { details: undefined, message: "Unauthorized: Session is no longer valid" },
            });
            expect(next).not.toHaveBeenCalled();
        });

        it("should return 401 for a token issued before the last password change", async () => {
            req.headers.authorization = "Bearer old-jwt-token";
            mockJwtInstance.verifyToken.mockReturnValue({ uuid: "test-uuid-123", tokenVersion: 1 });
            mockUserService.getActiveTokenVersion.mockResolvedValue(2);

            await _authenticateJwt(req, res, next);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(next).not.toHaveBeenCalled();
        });
    });
});
