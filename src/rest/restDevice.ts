import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody } from "./middleware/validate";
import { ok, unauthorized } from "./utils/responses";
import { authenticateDevice } from "./middleware/authenticateDevice";
import { DeviceService } from "../services/db/deviceService";

const secretValidator = v.isString({ min: 32, max: 128 });

const startSchema = defineSchema({
    deviceSecret: { required: true, validator: secretValidator },
    hardwareId: { validator: v.isString({ nonEmpty: true, max: 64 }) },
    firmwareVersion: { validator: v.isString({ nonEmpty: true, max: 32 }) },
});

const pollSchema = defineSchema({
    deviceSecret: { required: true, validator: secretValidator },
});

export class RestDevice {
    constructor(private readonly deviceService: DeviceService) {}

    public createRouter() {
        const router = express.Router();

        router.post(
            "/pairing/start",
            validateBody(startSchema),
            asyncHandler(async (req, res) => {
                const { deviceSecret, hardwareId, firmwareVersion } = bodyOf(req, startSchema);
                const pairing = await this.deviceService.startPairing(deviceSecret, { hardwareId, firmwareVersion });
                return ok(res, pairing);
            })
        );

        router.post(
            "/pairing/poll",
            validateBody(pollSchema),
            asyncHandler(async (req, res) => {
                const { deviceSecret } = bodyOf(req, pollSchema);
                return ok(res, await this.deviceService.pollPairing(deviceSecret));
            })
        );

        router.get("/me", authenticateDevice(this.deviceService), (req, res) => {
            if (!req.device) return unauthorized(res);
            return ok(res, DeviceService.toPayload(req.device));
        });

        return router;
    }
}
