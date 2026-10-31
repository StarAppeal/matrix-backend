import { Request, Response, NextFunction } from "express";
import { forbidden, unauthorized } from "../utils/responses";
import { ApiKeyService } from "../../services/db/apiKeyService";
import { UserService } from "../../services/db/UserService";
import { ApiScope } from "../../db/models/apiKey";
import logger from "../../utils/logger";

// The auth scheme is case-insensitive (RFC 7235)
const BEARER_PATTERN = /^Bearer +(\S+)$/i;

export function authenticateApiKey(apiKeyService: ApiKeyService, userService: UserService) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const authHeader = req.headers["authorization"];
        const token = authHeader?.match(BEARER_PATTERN)?.[1];

        if (!token) {
            return unauthorized(res, "Unauthorized: No API key provided");
        }

        try {
            const key = await apiKeyService.findByToken(token);
            if (!key) {
                return unauthorized(res, "Unauthorized: Invalid API key");
            }
            if (!(await userService.isActiveUser(key.userUuid))) {
                return unauthorized(res, "Unauthorized: User no longer exists");
            }

            req.apiKey = key;
            apiKeyService.touch(key).catch((error) => logger.warn(`Failed to update lastUsedAt of API key: ${error}`));
            next();
        } catch (error) {
            next(error);
        }
    };
}

export function requireApiScope(scope: ApiScope) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.apiKey?.scopes.includes(scope)) {
            return forbidden(res, `API key lacks the "${scope}" scope`);
        }
        next();
    };
}
