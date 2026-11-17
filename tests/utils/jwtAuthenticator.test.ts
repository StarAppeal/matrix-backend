import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("jsonwebtoken", () => {
    return {
        default: {
            verify: vi.fn(),
            sign: vi.fn(),
        },
    };
});

vi.mock("../../src/utils/logger", () => ({
    default: {
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
    },
}));

import jwt from "jsonwebtoken";
import { JwtAuthenticator } from "../../src/utils/jwtAuthenticator";
import logger from "../../src/utils/logger";

describe("JwtAuthenticator", () => {
    const secret = "test-secret";
    let auth: JwtAuthenticator;

    beforeEach(() => {
        auth = new JwtAuthenticator(secret);
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("verifyToken returns null when no token is passed", () => {
        expect(auth.verifyToken(undefined)).toBeNull();
        expect(jwt.verify).not.toHaveBeenCalled();
    });

    it("verifyToken returns DecodedToken when verify was successful ", () => {
        const payload = { username: "alice", id: "1", uuid: "u-1" };
        (jwt.verify as any).mockReturnValue(payload);

        const res = auth.verifyToken("valid.jwt.token");
        expect(jwt.verify).toHaveBeenCalledWith("valid.jwt.token", secret, { algorithms: ["HS256"] });
        expect(res).toEqual({ ...payload, tokenVersion: 0 });
    });

    it("verifyToken keeps the token version of the token", () => {
        (jwt.verify as any).mockReturnValue({ username: "alice", id: "1", uuid: "u-1", tokenVersion: 3 });

        expect(auth.verifyToken("valid.jwt.token")?.tokenVersion).toBe(3);
    });

    it("verifyToken returns null when verify throws error", () => {
        (jwt.verify as any).mockImplementation(() => {
            throw new Error("invalid");
        });

        const res = auth.verifyToken("broken.token");
        expect(res).toBeNull();
        expect(logger.warn).toHaveBeenCalledWith("Token rejected: invalid");
        expect(logger.error).not.toHaveBeenCalled();
    });

    it("generateToken signs payload with secret", () => {
        (jwt.sign as any).mockReturnValue("signed.jwt");
        const payload = { username: "bob" } as any;

        const token = auth.generateToken(payload);
        expect(jwt.sign).toHaveBeenCalledWith(payload, secret, {});
        expect(token).toBe("signed.jwt");
    });

    it("generateToken signs payload with expiry when expiresInMs is provided", () => {
        (jwt.sign as any).mockReturnValue("signed.jwt");
        const payload = { username: "bob" } as any;
        const expiresInMs = 24 * 60 * 60 * 1000;

        const token = auth.generateToken(payload, expiresInMs);
        expect(jwt.sign).toHaveBeenCalledWith(payload, secret, { expiresIn: 86400 });
        expect(token).toBe("signed.jwt");
    });
});
