import { describe, it, expect, vi, beforeEach } from "vitest";
import { UsageService, previousDays, usageDay } from "../../../src/services/db/usageService";
import { UsageCounterModel } from "../../../src/db/models/usageCounter";

vi.mock("../../../src/db/models/usageCounter", () => ({
    USAGE_EVENTS: ["landing_view", "guest_start", "interest_click"],
    UsageCounterModel: { updateOne: vi.fn(), find: vi.fn(), aggregate: vi.fn() },
}));

vi.mock("../../../src/utils/logger", () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const exec = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });

describe("usageDay", () => {
    it("uses the calendar day in Berlin, in winter and in summer time", () => {
        expect(usageDay(new Date("2026-11-21T22:59:00Z"))).toBe("2026-11-21");
        expect(usageDay(new Date("2026-11-21T23:00:00Z"))).toBe("2026-11-22");
        expect(usageDay(new Date("2026-07-01T21:59:00Z"))).toBe("2026-07-01");
        expect(usageDay(new Date("2026-07-01T22:00:00Z"))).toBe("2026-07-02");
    });
});

describe("previousDays", () => {
    it("lists consecutive days across month ends and the switch to summer time", () => {
        expect(previousDays("2026-03-30", 4)).toEqual(["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30"]);
        expect(previousDays("2026-01-01", 2)).toEqual(["2025-12-31", "2026-01-01"]);
    });
});

describe("UsageService", () => {
    let service: UsageService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new UsageService();
    });

    it("increments the counter of the day, creating it on the first event", async () => {
        vi.mocked(UsageCounterModel.updateOne).mockReturnValue(exec({}) as any);

        await service.record("landing_view", new Date("2026-11-21T12:00:00Z"));

        expect(UsageCounterModel.updateOne).toHaveBeenCalledWith(
            { day: "2026-11-21", event: "landing_view" },
            { $inc: { count: 1 } },
            { upsert: true }
        );
    });

    it("swallows database errors, a lost count must not fail the request", async () => {
        vi.mocked(UsageCounterModel.updateOne).mockReturnValue({
            exec: vi.fn().mockRejectedValue(new Error("db down")),
        } as any);

        await expect(service.record("interest_click")).resolves.toBeUndefined();
    });

    it("fills days without events with zeros and sums all-time totals", async () => {
        vi.mocked(UsageCounterModel.find).mockReturnValue({
            lean: () =>
                exec([
                    { day: "2026-11-21", event: "landing_view", count: 5 },
                    { day: "2026-11-21", event: "interest_click", count: 1 },
                    { day: "2026-11-19", event: "guest_start", count: 2 },
                ]),
        } as any);
        vi.mocked(UsageCounterModel.aggregate).mockReturnValue(
            exec([
                { _id: "landing_view", count: 40 },
                { _id: "guest_start", count: 7 },
            ]) as any
        );

        const summary = await service.summary(3, new Date("2026-11-21T12:00:00Z"));

        expect(UsageCounterModel.find).toHaveBeenCalledWith({ day: { $gte: "2026-11-19" } });
        expect(summary).toEqual({
            days: [
                { day: "2026-11-19", landing_view: 0, guest_start: 2, interest_click: 0 },
                { day: "2026-11-20", landing_view: 0, guest_start: 0, interest_click: 0 },
                { day: "2026-11-21", landing_view: 5, guest_start: 0, interest_click: 1 },
            ],
            total: { landing_view: 40, guest_start: 7, interest_click: 0 },
        });
    });
});
