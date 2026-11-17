import { Request, Response, NextFunction } from "express";
import { notFound } from "../utils/responses";

/** Hides a router from requests that arrive under another hostname. An empty list allows every host. */
export function requireHost(allowedHosts: string[]) {
    const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()));

    return (req: Request, res: Response, next: NextFunction) => {
        if (allowed.size === 0) {
            return next();
        }

        // The raw header: req.hostname prefers X-Forwarded-Host, which the client controls
        const host = req.headers.host?.toLowerCase().replace(/:\d+$/, "");
        if (host && allowed.has(host)) {
            return next();
        }

        return notFound(res);
    };
}
