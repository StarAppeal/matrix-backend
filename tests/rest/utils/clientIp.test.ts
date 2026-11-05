import { describe, it, expect } from "vitest";
import { clientIp } from "../../../src/rest/utils/clientIp";

describe("clientIp", () => {
    it.each(["203.0.113.7", "2001:db8::1", " 203.0.113.7 "])("uses a valid CF-Connecting-IP (%s)", (header) => {
        expect(clientIp({ headers: { "cf-connecting-ip": header }, ip: "172.18.0.5" })).toBe(header.trim());
    });

    it.each(["evil", "", "203.0.113.7, 10.0.0.1"])("falls back to req.ip for an invalid header (%j)", (header) => {
        expect(clientIp({ headers: { "cf-connecting-ip": header }, ip: "172.18.0.5" })).toBe("172.18.0.5");
    });

    it("falls back to req.ip without the header", () => {
        expect(clientIp({ headers: {}, ip: "172.18.0.5" })).toBe("172.18.0.5");
    });

    it("falls back to the socket address when there is no req.ip", () => {
        expect(clientIp({ headers: {}, socket: { remoteAddress: "10.0.0.2" } })).toBe("10.0.0.2");
    });

    it("returns an empty string when nothing is known", () => {
        expect(clientIp({ headers: {} })).toBe("");
    });
});
