import { Request, Response, NextFunction } from "express";
import { unauthorized } from "../utils/responses";
import { JwtAuthenticator } from "../../utils/jwtAuthenticator";
import { UserService } from "../../services/db/UserService";
import logger from "../../utils/logger";

const BEARER_PREFIX = "Bearer ";

export function authenticateJwt(jwtAuthenticator: JwtAuthenticator, userService: UserService) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const authHeader = req.headers["authorization"];

        if (!authHeader) {
            return unauthorized(res, "Unauthorized: No Authorization header provided");
        }

        if (!authHeader.startsWith(BEARER_PREFIX)) {
            return unauthorized(res, "Unauthorized: Token must be a Bearer token");
        }

        const token = authHeader.slice(BEARER_PREFIX.length);

        if (!token) {
            return unauthorized(res, "Unauthorized: Token is missing");
        }

        let decodedToken;
        try {
            decodedToken = jwtAuthenticator.verifyToken(token);
        } catch (error: unknown) {
            const errorMessage = error instanceof Error ? error.message : "Unknown error";
            logger.error("JWT Verification Error:", errorMessage);
            return unauthorized(res, "Unauthorized: Token verification failed");
        }

        if (!decodedToken) {
            return unauthorized(res, "Unauthorized: Invalid token");
        }

        // Tokens outlive an account deletion or password change (up to 30 days with "stay logged in")
        if (!(await userService.isActiveUser(decodedToken.uuid, decodedToken.tokenVersion ?? 0))) {
            return unauthorized(res, "Unauthorized: Session is no longer valid");
        }

        req.payload = decodedToken;
        next();
    };
}
