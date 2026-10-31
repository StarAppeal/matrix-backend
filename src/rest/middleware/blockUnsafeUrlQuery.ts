import type { Request, Response, NextFunction } from "express";
import net from "net";
import { lookup } from "dns/promises";
import { badRequest } from "../utils/responses";
import { isPublicIp } from "../../utils/safeLookup";

const getBlockedUrlReason = async (url: string): Promise<string | null> => {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return "Invalid URL";
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return "Unsupported URL protocol";
    }

    // IPv6 literals keep their brackets in URL.hostname
    const host = parsed.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
    if (host === "localhost") return "Localhost is not allowed";
    if (net.isIP(host)) return isPublicIp(host) ? null : "Private IPs are not allowed";

    // Early, friendly rejection only: the image client re-checks every address it connects to
    // (safeLookup), which is what actually stops DNS rebinding

    try {
        const resolved = await lookup(host, { all: true, verbatim: true });
        if (!resolved.length) return "Failed to resolve host";
        if (resolved.some((entry) => !isPublicIp(entry.address))) {
            return "Private IPs are not allowed";
        }
    } catch {
        return "Failed to resolve host";
    }

    return null;
};

export function blockUnsafeUrlQuery(paramName: string) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const value = req.query[paramName];
        if (typeof value !== "string") {
            return badRequest(res, "URL not allowed", "URL must be a string");
        }

        const blockedReason = await getBlockedUrlReason(value);
        if (blockedReason) {
            return badRequest(res, "URL not allowed", blockedReason);
        }

        next();
    };
}
