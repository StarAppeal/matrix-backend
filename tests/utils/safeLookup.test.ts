import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("dns/promises", () => ({
    lookup: vi.fn(),
}));

import { lookup } from "dns/promises";
import { ipLiteralOf, isPublicIp, safeLookup } from "../../src/utils/safeLookup";

const mockLookup = vi.mocked(lookup);

describe("isPublicIp", () => {
    it("accepts public unicast addresses", () => {
        expect(isPublicIp("93.184.216.34")).toBe(true);
        expect(isPublicIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(true);
    });

    it("rejects private, loopback, link-local, CGNAT and unspecified IPv4", () => {
        for (const ip of ["10.0.0.1", "127.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255"]) {
            expect(isPublicIp(ip), ip).toBe(false);
        }
    });

    it("rejects IPv4-mapped IPv6 pointing to internal addresses", () => {
        for (const ip of ["::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:127.0.0.1", "::ffff:a00:1"]) {
            expect(isPublicIp(ip), ip).toBe(false);
        }
        expect(isPublicIp("::ffff:93.184.216.34")).toBe(true);
    });

    it("rejects internal IPv6 and transition ranges", () => {
        for (const ip of ["::", "::1", "fd00::1", "fe80::1", "64:ff9b::a00:1", "2002:a00:1::"]) {
            expect(isPublicIp(ip), ip).toBe(false);
        }
    });

    it("rejects anything that is not an IP", () => {
        expect(isPublicIp("example.com")).toBe(false);
        expect(isPublicIp("")).toBe(false);
    });
});

describe("ipLiteralOf", () => {
    it("returns the address of IPv4 and IPv6 literals", () => {
        expect(ipLiteralOf(new URL("http://127.0.0.1:8080/x"))).toBe("127.0.0.1");
        expect(ipLiteralOf(new URL("http://[::1]/x"))).toBe("::1");
        expect(ipLiteralOf(new URL("http://[::ffff:10.0.0.1]/"))).toBe("::ffff:a00:1");
    });

    it("sees through the numeric IPv4 forms URL normalizes", () => {
        expect(ipLiteralOf(new URL("http://2130706433/"))).toBe("127.0.0.1");
        expect(ipLiteralOf(new URL("http://0x7f.1/"))).toBe("127.0.0.1");
    });

    it("returns null for host names", () => {
        expect(ipLiteralOf(new URL("https://example.com/"))).toBeNull();
        expect(ipLiteralOf(new URL("http://localhost/"))).toBeNull();
    });
});

describe("safeLookup", () => {
    beforeEach(() => vi.clearAllMocks());

    it("returns all addresses when every one is public", async () => {
        mockLookup.mockResolvedValue([
            { address: "93.184.216.34", family: 4 },
            { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
        ] as any);

        await expect(safeLookup("example.com")).resolves.toEqual([
            [
                { address: "93.184.216.34", family: 4 },
                { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
            ],
        ]);
        expect(mockLookup).toHaveBeenCalledWith("example.com", { all: true });
    });

    it("refuses a host when any address is internal", async () => {
        mockLookup.mockResolvedValue([
            { address: "93.184.216.34", family: 4 },
            { address: "::ffff:10.0.0.1", family: 6 },
        ] as any);

        await expect(safeLookup("rebind.example")).rejects.toThrow(/non-public/);
    });

    it("refuses an empty answer", async () => {
        mockLookup.mockResolvedValue([] as any);

        await expect(safeLookup("empty.example")).rejects.toThrow(/non-public/);
    });
});
