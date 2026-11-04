import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody, validateParams } from "./middleware/validate";
import { badRequest, created, notFound, ok } from "./utils/responses";
import { apiKeyManagementLimiter } from "./middleware/rateLimit";
import { ApiKeyService, MAX_API_KEYS_PER_USER } from "../services/db/apiKeyService";
import { rejectGuest } from "./middleware/rejectGuest";

const createSchema = defineSchema({
    name: { required: true, validator: v.isString({ nonEmpty: true, max: 64 }) },
});

const idParams = validateParams({ id: { required: true, validator: v.isObjectId() } });

export class RestApiKeys {
    constructor(private readonly apiKeyService: ApiKeyService) {}

    public createRouter() {
        const router = express.Router();

        router.get(
            "/",
            asyncHandler(async (req, res) => {
                const keys = await this.apiKeyService.listForUser(req.payload.uuid);
                return ok(res, keys.map(ApiKeyService.toPayload));
            })
        );

        router.post(
            "/",
            rejectGuest,
            apiKeyManagementLimiter,
            validateBody(createSchema),
            asyncHandler(async (req, res) => {
                const { name } = bodyOf(req, createSchema);
                const result = await this.apiKeyService.create(req.payload.uuid, name.trim());
                if (!result.ok) {
                    return badRequest(res, `At most ${MAX_API_KEYS_PER_USER} API keys per user`, {
                        code: "API_KEY_LIMIT_REACHED",
                    });
                }
                return created(res, { key: result.key, token: result.token });
            })
        );

        router.delete(
            "/:id",
            rejectGuest,
            idParams,
            asyncHandler(async (req, res) => {
                const removed = await this.apiKeyService.remove(req.payload.uuid, req.params.id);
                if (!removed) {
                    return notFound(res, "API key not found");
                }
                return ok(res, { removed: true });
            })
        );

        return router;
    }
}
