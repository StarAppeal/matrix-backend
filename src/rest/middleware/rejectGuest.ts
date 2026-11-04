import type { NextFunction, Request, Response } from "express";
import { forbidden } from "../utils/responses";

export const GUEST_FORBIDDEN = "GUEST_FORBIDDEN";

/** For routes a guest account must not use (pairing hardware, credentials, API key management). */
export function rejectGuest(req: Request, res: Response, next: NextFunction) {
    if (req.payload?.isGuest) {
        return forbidden(res, "Not available for guest accounts", undefined, GUEST_FORBIDDEN);
    }
    next();
}
