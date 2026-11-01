import { Request, Response, NextFunction } from "express";
import logger from "../../utils/logger";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Logs who changed what: every request that isn't a read, once its response is sent, with the status. */
export function auditLog(req: Request, res: Response, next: NextFunction) {
    if (READ_METHODS.has(req.method)) return next();

    res.on("finish", () => {
        logger.info(
            `AUDIT admin=${req.payload.uuid} (${req.payload.username}) ${req.method} ${req.originalUrl} status=${res.statusCode}`
        );
    });
    next();
}
