import { isIP } from "net";
import type { IncomingHttpHeaders } from "http";

interface IpSource {
    headers: IncomingHttpHeaders;
    ip?: string;
    socket?: { remoteAddress?: string };
}

// CF-Connecting-IP is trusted from any peer, so only cloudflared and our own services may reach the
// backend port (no published ports, no foreign containers on its networks). Anyone else could spoof it.
export function clientIp(req: IpSource): string {
    const cfIp = req.headers["cf-connecting-ip"];
    if (typeof cfIp === "string" && isIP(cfIp.trim()) !== 0) {
        return cfIp.trim();
    }
    return req.ip ?? req.socket?.remoteAddress ?? "";
}
