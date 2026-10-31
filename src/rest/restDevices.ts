import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody, validateParams } from "./middleware/validate";
import { conflict, notFound, ok } from "./utils/responses";
import { DeviceService, MAX_DEVICES_PER_USER } from "../services/db/deviceService";
import { pairingCodeLimiter } from "./middleware/rateLimit";

const pairSchema = defineSchema({
    code: { required: true, validator: v.isString({ nonEmpty: true, max: 16 }) },
    name: { validator: v.isString({ nonEmpty: true, max: 40 }) },
});

const renameSchema = defineSchema({
    name: { required: true, validator: v.isString({ nonEmpty: true, max: 40 }) },
});

const idParams = validateParams({ id: { required: true, validator: v.isObjectId() } });

/** Device management for the logged-in user, mounted under `/api/devices`. */
export class RestDevices {
    constructor(private readonly deviceService: DeviceService) {}

    public createRouter() {
        const router = express.Router();

        router.get(
            "/",
            asyncHandler(async (req, res) => {
                const devices = await this.deviceService.listForUser(req.payload.uuid);
                return ok(res, devices.map(DeviceService.toPayload));
            })
        );

        router.post(
            "/",
            pairingCodeLimiter,
            validateBody(pairSchema),
            asyncHandler(async (req, res) => {
                const { code, name } = bodyOf(req, pairSchema);
                const result = await this.deviceService.pairWithCode(req.payload.uuid, code, name?.trim());
                if (result.status === "invalid_code") {
                    return notFound(res, "Invalid or expired pairing code");
                }
                if (result.status === "limit_reached") {
                    return conflict(res, `At most ${MAX_DEVICES_PER_USER} devices can be paired`);
                }
                return ok(res, DeviceService.toPayload(result.device));
            })
        );

        router.patch(
            "/:id",
            idParams,
            validateBody(renameSchema),
            asyncHandler(async (req, res) => {
                const { name } = bodyOf(req, renameSchema);
                const device = await this.deviceService.rename(req.payload.uuid, req.params.id, name.trim());
                if (!device) {
                    return notFound(res, "Device not found");
                }
                return ok(res, DeviceService.toPayload(device));
            })
        );

        router.delete(
            "/:id",
            idParams,
            asyncHandler(async (req, res) => {
                const removed = await this.deviceService.unpair(req.payload.uuid, req.params.id);
                if (!removed) {
                    return notFound(res, "Device not found");
                }
                return ok(res, { removed: true });
            })
        );

        router.post(
            "/:id/wifi-reset",
            idParams,
            asyncHandler(async (req, res) => {
                const result = await this.deviceService.requestAction(req.payload.uuid, req.params.id, "wifi_reset");
                if (result === "not_found") {
                    return notFound(res, "Device not found");
                }
                if (result === "offline") {
                    return conflict(res, "Device is offline");
                }
                return ok(res, { requested: true });
            })
        );

        return router;
    }
}
