import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { OwmApiService } from "../services/owmApiService";
import { defineSchema, queryOf, v, validateQuery } from "./middleware/validate";
import { ok } from "./utils/responses";

const searchSchema = defineSchema({
    q: { required: true, validator: v.isString({ nonEmpty: true }) },
});

export class RestLocation {
    constructor(private readonly owmApiService: OwmApiService) {}

    public createRouter() {
        const router = express.Router();

        router.get(
            "/search",
            validateQuery(searchSchema),
            asyncHandler(async (req, res) => {
                const locations = await this.owmApiService.validateLocation(queryOf(req, searchSchema).q);
                return ok(res, { locations });
            })
        );

        return router;
    }
}
