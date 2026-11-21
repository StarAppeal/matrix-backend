import { describe, it, expect, vi, beforeEach } from "vitest";
import { GuestService, generateGuestName, isValidTimezone, GUEST_NAME_PREFIX } from "../../src/services/guestService";
import { UsernameTakenError } from "../../src/services/db/errors";
import { PasswordUtils } from "../../src/utils/passwordUtils";

vi.mock("../../src/utils/passwordUtils", () => ({
    PasswordUtils: { hashPassword: vi.fn().mockResolvedValue("$2b$10$hash") },
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const config = { enabled: true, maxActiveGuests: 2, ttlMs: DAY_MS };

describe("GuestService", () => {
    let userService: any;
    let deviceService: any;
    let apiKeyService: any;
    let service: GuestService;

    beforeEach(() => {
        vi.clearAllMocks();
        userService = {
            countActiveGuests: vi.fn().mockResolvedValue(0),
            createUser: vi.fn(async (payload: any) => ({ ...payload })),
            getUserByUUID: vi.fn(async (uuid: string) => ({ uuid, id: "id-1", name: "Guest-AB12" })),
            expireGuest: vi.fn().mockResolvedValue(undefined),
        };
        deviceService = { createVirtual: vi.fn().mockResolvedValue({ status: "created", device: { id: "dev-1" } }) };
        apiKeyService = { create: vi.fn().mockResolvedValue({ ok: true, key: {}, token: "lmx_demo" }) };
        service = new GuestService(config, userService, deviceService, apiKeyService);
    });

    it("refuses new guests once the limit of active guests is reached", async () => {
        userService.countActiveGuests.mockResolvedValue(2);

        expect(await service.createGuest()).toEqual({ ok: false, error: "GUEST_LIMIT_REACHED" });
        expect(userService.createUser).not.toHaveBeenCalled();
    });

    it("counts successful guest starts, not refused or failed ones", async () => {
        const usageService = { record: vi.fn().mockResolvedValue(undefined) };
        service = new GuestService(config, userService, deviceService, apiKeyService, usageService);

        await service.createGuest();
        expect(usageService.record).toHaveBeenCalledExactlyOnceWith("guest_start");

        userService.countActiveGuests.mockResolvedValueOnce(2);
        await service.createGuest();
        deviceService.createVirtual.mockRejectedValueOnce(new Error("db down"));
        await expect(service.createGuest()).rejects.toThrow("db down");
        expect(usageService.record).toHaveBeenCalledTimes(1);
    });

    it("remembers when the limit was last reached, for the health check", async () => {
        expect(service.limitReachedWithin(60_000)).toBe(false);

        userService.countActiveGuests.mockResolvedValue(2);
        await service.createGuest();

        expect(service.limitReachedWithin(60_000)).toBe(true);
        expect(service.limitReachedWithin(60_000, Date.now() + 61_000)).toBe(false);
    });

    it("creates a seeded guest with a virtual matrix and a demo key", async () => {
        const before = Date.now();
        const result = await service.createGuest({ timezone: "America/New_York" });

        if (!result.ok) throw new Error("expected a guest");
        const payload = userService.createUser.mock.calls[0][0];
        expect(payload.name).toMatch(new RegExp(`^${GUEST_NAME_PREFIX}[2-9A-HJ-NP-Z]{4}$`));
        expect(payload).toMatchObject({
            password: "$2b$10$hash",
            config: { isVisible: false, isAdmin: false, isGuest: true },
            timezone: "America/New_York",
            location: { name: "New York", lat: 40.7128, lon: -74.006 },
            lastState: { global: { mode: "tamagotchi" } },
        });
        expect(payload.lastFmUsername).toBe("ledmatrix-demo");
        expect(payload.guestExpiresAt.getTime()).toBeGreaterThanOrEqual(before + DAY_MS);
        expect(result.expiresAt).toEqual(payload.guestExpiresAt);
        // A random password nobody ever sees
        expect(vi.mocked(PasswordUtils.hashPassword).mock.calls[0][0]).toMatch(/^[A-Za-z0-9_-]{43}$/);

        expect(deviceService.createVirtual).toHaveBeenCalledWith(payload.uuid);
        expect(apiKeyService.create).toHaveBeenCalledWith(payload.uuid, "Demo");
        expect(result).toMatchObject({ apiKey: "lmx_demo", virtualDeviceId: "dev-1", user: { id: "id-1" } });
    });

    it("falls back to New York for an invalid timezone", async () => {
        await service.createGuest({ timezone: "Mars/Olympus_Mons" });
        expect(userService.createUser.mock.calls[0][0]).toMatchObject({
            timezone: "America/New_York",
            location: { name: "New York" },
        });
    });

    it("picks the location from the browser timezone", async () => {
        await service.createGuest({ timezone: "Europe/Berlin" });
        expect(userService.createUser.mock.calls[0][0]).toMatchObject({
            timezone: "Europe/Berlin",
            location: { name: "Berlin" },
        });
    });

    it("keeps a valid but unlisted timezone and uses New York for the weather", async () => {
        await service.createGuest({ timezone: "Europe/Prague" });
        expect(userService.createUser.mock.calls[0][0]).toMatchObject({
            timezone: "Europe/Prague",
            location: { name: "New York" },
        });
    });

    it("uses a real Last.fm account instead when configured", async () => {
        service = new GuestService({ ...config, lastFmUser: "demo" }, userService, deviceService, apiKeyService);
        await service.createGuest();
        expect(userService.createUser.mock.calls[0][0].lastFmUsername).toBe("demo");
    });

    it.each([
        ["the virtual matrix", () => deviceService.createVirtual.mockRejectedValue(new Error("db down"))],
        ["the demo key", () => apiKeyService.create.mockResolvedValue({ ok: false })],
    ])("frees the slot of a half-made guest when %s fails", async (_step, fail) => {
        fail();

        await expect(service.createGuest()).rejects.toThrow();
        expect(userService.expireGuest).toHaveBeenCalledWith(userService.createUser.mock.calls[0][0].uuid);
    });

    it("retries with a new name when the name is taken", async () => {
        userService.createUser.mockRejectedValueOnce(new UsernameTakenError());

        const result = await service.createGuest();

        expect(result.ok).toBe(true);
        expect(userService.createUser).toHaveBeenCalledTimes(2);
    });

    it("gives up after a few name collisions", async () => {
        userService.createUser.mockRejectedValue(new UsernameTakenError());

        await expect(service.createGuest()).rejects.toBeInstanceOf(UsernameTakenError);
        expect(userService.createUser).toHaveBeenCalledTimes(5);
    });

    it("exposes the enabled flag", () => {
        expect(service.enabled).toBe(true);
        expect(new GuestService({ ...config, enabled: false }, userService, deviceService, apiKeyService).enabled).toBe(
            false
        );
    });
});

describe("helpers", () => {
    it("validates IANA timezones", () => {
        expect(isValidTimezone("Europe/Berlin")).toBe(true);
        expect(isValidTimezone("Not/AZone")).toBe(false);
    });

    it("generates guest names", () => {
        expect(generateGuestName()).toMatch(/^Guest-[2-9A-HJ-NP-Z]{4}$/);
    });
});
