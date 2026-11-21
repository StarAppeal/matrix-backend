import { USAGE_EVENTS, UsageCounterModel, UsageEvent } from "../../db/models/usageCounter";
import logger from "../../utils/logger";

export const USAGE_TIMEZONE = "Europe/Berlin";
export const USAGE_SUMMARY_DAYS = 30;

export type UsageCounts = Record<UsageEvent, number>;

export interface UsageSummary {
    /** Oldest first, one entry per day including days without any event. */
    days: ({ day: string } & UsageCounts)[];
    total: UsageCounts;
}

const DAY_FORMAT = new Intl.DateTimeFormat("sv-SE", {
    timeZone: USAGE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

/** Calendar day in Berlin as YYYY-MM-DD. */
export function usageDay(date: Date): string {
    return DAY_FORMAT.format(date);
}

/** The given day and the days before it, oldest first. */
export function previousDays(lastDay: string, count: number): string[] {
    const [year, month, day] = lastDay.split("-").map(Number);
    return Array.from({ length: count }, (_, i) =>
        new Date(Date.UTC(year, month - 1, day - (count - 1 - i))).toISOString().slice(0, 10)
    );
}

const zeroCounts = (): UsageCounts => Object.fromEntries(USAGE_EVENTS.map((event) => [event, 0])) as UsageCounts;

export class UsageService {
    /** Never throws: a lost count must not fail the request that caused it. */
    public async record(event: UsageEvent, now = new Date()): Promise<void> {
        try {
            await UsageCounterModel.updateOne(
                { day: usageDay(now), event },
                { $inc: { count: 1 } },
                { upsert: true }
            ).exec();
        } catch (error) {
            logger.warn(`Could not count usage event ${event}: ${(error as Error).message}`);
        }
    }

    public async summary(dayCount = USAGE_SUMMARY_DAYS, now = new Date()): Promise<UsageSummary> {
        const days = previousDays(usageDay(now), dayCount);
        const [recent, totals] = await Promise.all([
            UsageCounterModel.find({ day: { $gte: days[0] } })
                .lean()
                .exec(),
            UsageCounterModel.aggregate<{ _id: UsageEvent; count: number }>([
                { $group: { _id: "$event", count: { $sum: "$count" } } },
            ]).exec(),
        ]);

        const byDay = new Map(days.map((day) => [day, zeroCounts()]));
        for (const { day, event, count } of recent) {
            const counts = byDay.get(day);
            if (counts && event in counts) counts[event] = count;
        }

        const total = zeroCounts();
        for (const { _id, count } of totals) {
            if (_id in total) total[_id] = count;
        }

        return { days: days.map((day) => ({ day, ...byDay.get(day)! })), total };
    }
}
