import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody } from "./middleware/validate";
import { usageLimiter } from "./middleware/rateLimit";
import { accepted } from "./utils/responses";
import { UsageService } from "../services/db/usageService";

// guest_start is counted by the server itself, clients can't report it
export const CLIENT_USAGE_EVENTS = ["landing_view", "interest_click"] as const;

const eventSchema = defineSchema({
    event: { required: true, validator: v.isEnum(CLIENT_USAGE_EVENTS) },
});

export class RestUsage {
    constructor(private readonly usageService: Pick<UsageService, "record">) {}

    public createRouter() {
        const router = express.Router();

        router.post(
            "/",
            usageLimiter,
            validateBody(eventSchema),
            asyncHandler(async (req, res) => {
                await this.usageService.record(bodyOf(req, eventSchema).event);
                return accepted(res, {});
            })
        );

        return router;
    }
}
