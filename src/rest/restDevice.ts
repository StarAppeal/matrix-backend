import express, { NextFunction, Request, Response } from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody } from "./middleware/validate";
import { ok, unauthorized } from "./utils/responses";
import { DeviceService } from "../services/db/deviceService";
import { IDevice } from "../db/models/device";

const secretValidator = v.isString({ min: 32, max: 128 });

const startSchema = defineSchema({
    deviceSecret: { required: true, validator: secretValidator },
    hardwareId: { validator: v.isString({ nonEmpty: true, max: 64 }) },
    firmwareVersion: { validator: v.isString({ nonEmpty: true, max: 32 }) },
});

const pollSchema = defineSchema({
    deviceSecret: { required: true, validator: secretValidator },
});

const BEARER_PREFIX = "Bearer ";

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

        router.get("/me", asyncHandler(this._authenticateDevice.bind(this)), (_req: Request, res: Response) =>
            ok(res, DeviceService.toPayload(res.locals.device as IDevice))
        );

        return router;
    }

    private async _authenticateDevice(req: Request, res: Response, next?: NextFunction) {
        const authHeader = req.headers["authorization"];
        const token = authHeader?.startsWith(BEARER_PREFIX) ? authHeader.slice(BEARER_PREFIX.length) : undefined;
        const device = token ? await this.deviceService.findByToken(token) : null;
        if (!device) {
            return unauthorized(res, "Unauthorized: Invalid device token");
        }
        res.locals.device = device;
        next?.();
    }
}
