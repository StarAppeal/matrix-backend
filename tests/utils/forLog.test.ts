import { describe, it, expect } from "vitest";
import { forLog } from "../../src/utils/forLog";

describe("forLog", () => {
    it("keeps short strings as they are", () => {
        expect(forLog("music")).toBe("music");
    });

    it("serializes non-strings", () => {
        expect(forLog({ a: 1 })).toBe('{"a":1}');
        expect(forLog(undefined)).toBe("undefined");
        expect(forLog(null)).toBe("null");
    });

    it("replaces line breaks and other control characters", () => {
        expect(forLog("a\r\nb\u0000c\u001b[31m")).toBe("a b c [31m");
    });

    it("shortens long values and states the original length", () => {
        expect(forLog("x".repeat(500), 10)).toBe(`${"x".repeat(10)}… (500 chars)`);
    });

    it("never throws", () => {
        const cyclic: Record<string, unknown> = {};
        cyclic.self = cyclic;
        expect(forLog(cyclic)).toBe("[unprintable]");
        expect(forLog(10n)).toBe("[unprintable]");
    });
});
