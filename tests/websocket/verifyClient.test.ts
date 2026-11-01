import { describe, it, expect, vi, beforeEach, Mocked } from "vitest";

import type { IncomingMessage } from "node:http";
import { verifyClient } from "../../src/websocket/verifyClient";
import { JwtAuthenticator } from "../../src/utils/jwtAuthenticator";
import { createMockJwtAuthenticator } from "../helpers/testSetup";
import logger from "../../src/utils/logger";
import { DeviceAuthenticator } from "../../src/utils/deviceAuthenticator";

vi.mock("../../src/utils/logger", () => ({
    default: {
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
    },
}));

describe("verifyClient", () => {
    const payload = { id: "user-1", username: "hi", uuid: "1234", tokenVersion: 0 };
    const cb = vi.fn();
    const sessionCurrent = async () => true;

    let mockJwtAuthenticator: Mocked<JwtAuthenticator>;

    function makeReq(authHeader?: string) {
        const headers: Record<string, string> = {};
        if (authHeader) headers["authorization"] = authHeader;

        const socket: any = { remoteAddress: "127.0.0.1", remotePort: 12345 };
        return { headers, socket } as unknown as IncomingMessage & { [k: string]: any };
    }

    beforeEach(() => {
        cb.mockReset();
        mockJwtAuthenticator = createMockJwtAuthenticator() as any;
    });

    it("accepts connections with valid token and sets payload", async () => {
        const req = makeReq("Bearer valid.jwt");
        mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

        verifyClient(req, mockJwtAuthenticator, cb, sessionCurrent);

        expect(mockJwtAuthenticator.verifyToken).toHaveBeenCalledWith("valid.jwt");
        await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(true));
        expect((req as any).payload).toEqual(payload);
    });

    it("Rejects connection if no Authorization header is set", () => {
        const req = makeReq(undefined);
        mockJwtAuthenticator.verifyToken.mockReturnValue(null);

        verifyClient(req, mockJwtAuthenticator, cb, sessionCurrent);

        expect(cb).toHaveBeenCalledWith(false, 401, "Unauthorized");
        expect(logger.warn).toHaveBeenCalled();
    });

    it("rejects connection, if token is invalid", () => {
        const req = makeReq("Bearer bad.jwt");
        mockJwtAuthenticator.verifyToken.mockReturnValue(null);

        verifyClient(req, mockJwtAuthenticator, cb, sessionCurrent);

        expect(mockJwtAuthenticator.verifyToken).toHaveBeenCalledWith("bad.jwt");
        expect(cb).toHaveBeenCalledWith(false, 401, "Unauthorized");
    });

    it("ignores a token passed in the query string", () => {
        const req = makeReq(undefined);
        (req as any).url = "/api/ws?token=valid.jwt";
        mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

        verifyClient(req, mockJwtAuthenticator, cb, sessionCurrent);

        expect(cb).toHaveBeenCalledWith(false, 401, "Unauthorized");
    });

    it("rejects a JWT whose session was revoked", async () => {
        mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

        verifyClient(makeReq("Bearer old.jwt"), mockJwtAuthenticator, cb, async () => false);

        await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(false, 401, "Unauthorized"));
    });

    it("accepts a JWT whose session is current", async () => {
        mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

        verifyClient(makeReq("Bearer ok.jwt"), mockJwtAuthenticator, cb, sessionCurrent);

        await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(true));
    });

    it("extracts token correctly after 'Bearer ' prefix", async () => {
        const expectedToken = "   fancy.token.with.spaces  ";
        const req = makeReq(`Bearer ${expectedToken}`);
        mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

        verifyClient(req, mockJwtAuthenticator, cb, sessionCurrent);

        expect(mockJwtAuthenticator.verifyToken).toHaveBeenCalledWith(expectedToken);
        await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(true));
    });
    describe("device tokens", () => {
        const devicePayload = { ...payload, deviceId: "dev-1" };
        let deviceAuthenticator: { verifyToken: ReturnType<typeof vi.fn> };

        beforeEach(() => {
            deviceAuthenticator = { verifyToken: vi.fn() };
        });

        const verify = (req: IncomingMessage) =>
            verifyClient(
                req,
                mockJwtAuthenticator,
                cb,
                sessionCurrent,
                deviceAuthenticator as unknown as DeviceAuthenticator
            );

        it("accepts a valid device token and sets the resolved payload", async () => {
            const req = makeReq("Bearer dev_abc");
            deviceAuthenticator.verifyToken.mockResolvedValue(devicePayload);

            verify(req);

            await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(true));
            expect(deviceAuthenticator.verifyToken).toHaveBeenCalledWith("dev_abc");
            expect(mockJwtAuthenticator.verifyToken).not.toHaveBeenCalled();
            expect((req as any).payload).toEqual(devicePayload);
        });

        it("rejects an unknown or unpaired device token with 401", async () => {
            deviceAuthenticator.verifyToken.mockResolvedValue(null);

            verify(makeReq("Bearer dev_revoked"));

            await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(false, 401, "Unauthorized"));
        });

        it("answers lookup failures with 503 instead of 401, so devices keep their token", async () => {
            deviceAuthenticator.verifyToken.mockRejectedValue(new Error("db down"));

            verify(makeReq("Bearer dev_abc"));

            await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(false, 503, "Service Unavailable"));
        });

        it("still verifies JWTs through the JWT authenticator", async () => {
            mockJwtAuthenticator.verifyToken.mockReturnValue(payload);

            verify(makeReq("Bearer valid.jwt"));

            await vi.waitFor(() => expect(cb).toHaveBeenCalledWith(true));
            expect(deviceAuthenticator.verifyToken).not.toHaveBeenCalled();
        });
    });
});
