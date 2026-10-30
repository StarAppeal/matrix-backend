import { IncomingMessage } from "node:http";
import { ExtendedIncomingMessage } from "../interfaces/extendedIncomingMessage";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { DeviceAuthenticator } from "../utils/deviceAuthenticator";
import logger from "../utils/logger";

type VerifyCallback = (res: boolean, code?: number, message?: string) => void;

export function verifyClient(
    request: IncomingMessage,
    jwtAuthenticator: JwtAuthenticator,
    callback: VerifyCallback,
    deviceAuthenticator?: DeviceAuthenticator
) {
    let tokenStr: string | undefined;

    const authHeader = request.headers["authorization"];
    if (authHeader && authHeader.startsWith("Bearer ")) {
        tokenStr = authHeader.slice("Bearer ".length);
    } else if (request.url) {
        try {
            const url = new URL(request.url, "http://localhost");
            tokenStr = url.searchParams.get("token") || undefined;
        } catch (_) {
            logger.debug("Failed to parse WebSocket URL for token");
        }
    }

    if (!tokenStr) {
        return reject(request, callback);
    }

    if (deviceAuthenticator && DeviceAuthenticator.isDeviceToken(tokenStr)) {
        deviceAuthenticator
            .verifyToken(tokenStr)
            .then((payload) => {
                if (!payload) return reject(request, callback);
                (request as ExtendedIncomingMessage).payload = payload;
                callback(true);
            })
            .catch((error: unknown) => {
                logger.error("Failed to verify device token:", error);
                callback(false, 503, "Service Unavailable");
            });
        return;
    }

    const decodedPayload = jwtAuthenticator.verifyToken(tokenStr);

    if (!decodedPayload) {
        return reject(request, callback);
    }

    (request as ExtendedIncomingMessage).payload = decodedPayload;
    callback(true);
}

const reject = (request: IncomingMessage, callback: VerifyCallback) => {
    logger.warn(`Connection refused from ${request.socket.remoteAddress}:${request.socket.remotePort} (Unauthorized)`);
    callback(false, 401, "Unauthorized");
};
