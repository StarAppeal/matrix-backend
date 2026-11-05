import { isIP } from "net";
import type { IncomingHttpHeaders } from "http";

interface IpSource {
    headers: IncomingHttpHeaders;
    ip?: string;
    socket?: { remoteAddress?: string };
}

// Behind the Cloudflare Tunnel the peer is always cloudflared. Trusting CF-Connecting-IP is only safe
// while the backend has no public ports; otherwise clients could set the header themselves.
export function clientIp(req: IpSource): string {
    const cfIp = req.headers["cf-connecting-ip"];
    if (typeof cfIp === "string" && isIP(cfIp.trim()) !== 0) {
        return cfIp.trim();
    }
    return req.ip ?? req.socket?.remoteAddress ?? "";
}
