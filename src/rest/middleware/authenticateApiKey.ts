import { Request, Response, NextFunction } from "express";
import { forbidden, unauthorized } from "../utils/responses";
import { ApiKeyService } from "../../services/db/apiKeyService";
import { UserService } from "../../services/db/UserService";
import { ApiScope } from "../../db/models/apiKey";
import { extractBearerToken } from "../../utils/bearerToken";
import logger from "../../utils/logger";

export function authenticateApiKey(apiKeyService: ApiKeyService, userService: UserService) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const token = extractBearerToken(req.headers["authorization"]);

        if (!token) {
            return unauthorized(res, "Unauthorized: No API key provided");
        }

        try {
            const key = await apiKeyService.findByToken(token);
            if (!key) {
                return unauthorized(res, "Unauthorized: Invalid API key");
            }
            if ((await userService.getActiveTokenVersion(key.userUuid)) === null) {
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
