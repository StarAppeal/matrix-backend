import { Request, Response, NextFunction } from "express";
import { AUTH_COOKIE_NAME } from "../../config/constants";
import { forbidden } from "../utils/responses";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Must run before extractTokenFromCookie, which copies the cookie into the Authorization header
export function requireAllowedOrigin(allowedOrigins: string[]) {
    const allowed = new Set(allowedOrigins);

    return (req: Request, res: Response, next: NextFunction) => {
        const cookieAuth = !req.headers.authorization && !!req.cookies?.[AUTH_COOKIE_NAME];
        const origin = req.headers.origin;

        // A missing Origin is not a cross-origin browser request: browsers always send it on unsafe methods
        if (!cookieAuth || SAFE_METHODS.has(req.method) || !origin || allowed.has(origin)) {
            return next();
        }

        return forbidden(res, "Origin not allowed", undefined, "ORIGIN_NOT_ALLOWED");
    };
}

/** For routes that start a session: a foreign page must not trigger them, whether a cookie exists or not. */
export function rejectForeignOrigin(allowedOrigins: string[]) {
    const allowed = new Set(allowedOrigins);

    return (req: Request, res: Response, next: NextFunction) => {
        const origin = req.headers.origin;

        if (!origin || allowed.has(origin)) {
            return next();
        }

        return forbidden(res, "Origin not allowed", undefined, "ORIGIN_NOT_ALLOWED");
    };
}
