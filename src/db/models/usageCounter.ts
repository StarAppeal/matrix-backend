import mongoose, { Schema } from "mongoose";

export const USAGE_EVENTS = ["landing_view", "guest_start", "interest_click"] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];

/** One document per day and event: only daily totals, nothing about who caused them. */
export interface IUsageCounter {
    day: string;
    event: UsageEvent;
    count: number;
}

const usageCounterSchema = new Schema<IUsageCounter>(
    {
        day: { type: String, required: true },
        event: { type: String, required: true, enum: USAGE_EVENTS },
        count: { type: Number, required: true, default: 0 },
    },
    { versionKey: false }
);

usageCounterSchema.index({ day: 1, event: 1 }, { unique: true });

export const UsageCounterModel = mongoose.model<IUsageCounter>("UsageCounter", usageCounterSchema);
