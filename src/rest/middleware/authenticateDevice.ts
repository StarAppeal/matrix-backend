import { Request, Response, NextFunction } from "express";
import { unauthorized } from "../utils/responses";
import { DeviceService } from "../../services/db/deviceService";

const BEARER_PREFIX = "Bearer ";

export function authenticateDevice(deviceService: DeviceService) {
    return (req: Request, res: Response, next: NextFunction) => {
        const authHeader = req.headers["authorization"];
        const token = authHeader?.startsWith(BEARER_PREFIX) ? authHeader.slice(BEARER_PREFIX.length) : undefined;

        if (!token) {
            return unauthorized(res, "Unauthorized: No device token provided");
        }

        deviceService
            .findByToken(token)
            .then((device) => {
                if (!device) {
                    return unauthorized(res, "Unauthorized: Invalid device token");
                }
                req.device = device;
                next();
            })
            .catch(next);
    };
}
