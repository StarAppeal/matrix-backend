import { describe, it, expect } from "vitest";
import { FALLBACK_GUEST_LOCATION, guestLocationFor } from "../../src/services/guestLocation";
import { isValidTimezone } from "../../src/services/guestService";

describe("guestLocationFor", () => {
    it("maps known timezones to their city", () => {
        expect(guestLocationFor("America/Los_Angeles").name).toBe("Los Angeles");
        expect(guestLocationFor("Asia/Tokyo")).toEqual({ name: "Tokyo", lat: 35.6762, lon: 139.6503 });
    });

    it("falls back to New York", () => {
        expect(guestLocationFor("Europe/Prague")).toBe(FALLBACK_GUEST_LOCATION);
        expect(FALLBACK_GUEST_LOCATION.name).toBe("New York");
    });

    it.each(["America/New_York", "Europe/Berlin", "Asia/Kolkata", "Australia/Sydney", "America/Sao_Paulo"])(
        "only lists valid IANA zones (%s)",
        (timezone) => {
            expect(isValidTimezone(timezone)).toBe(true);
        }
    );
});
