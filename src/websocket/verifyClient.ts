import { IncomingMessage } from "node:http";
import { ExtendedIncomingMessage } from "../interfaces/extendedIncomingMessage";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { DeviceAuthenticator } from "../utils/deviceAuthenticator";
import { DecodedToken } from "../interfaces/decodedToken";
import { extractBearerToken } from "../utils/bearerToken";
import logger from "../utils/logger";
import { clientIp } from "../rest/utils/clientIp";

type VerifyCallback = (res: boolean, code?: number, message?: string) => void;

export function verifyClient(
    request: IncomingMessage,
    jwtAuthenticator: JwtAuthenticator,
    callback: VerifyCallback,
    isSessionCurrent: (payload: DecodedToken) => Promise<boolean>,
    deviceAuthenticator?: DeviceAuthenticator
) {
    const tokenStr = extractBearerToken(request.headers["authorization"]);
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

    isSessionCurrent(decodedPayload)
        .then((current) => {
            if (!current) return reject(request, callback);
            (request as ExtendedIncomingMessage).payload = decodedPayload;
            callback(true);
        })
        .catch((error: unknown) => {
            logger.error("Failed to verify session:", error);
            callback(false, 503, "Service Unavailable");
        });
}

const reject = (request: IncomingMessage, callback: VerifyCallback) => {
    logger.warn(`Connection refused from ${clientIp(request)} (Unauthorized)`);
    callback(false, 401, "Unauthorized");
};
