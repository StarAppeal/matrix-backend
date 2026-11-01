import { Request, Response, NextFunction } from "express";
import { unauthorized } from "../utils/responses";
import { DeviceService } from "../../services/db/deviceService";
import { extractBearerToken } from "../../utils/bearerToken";

export function authenticateDevice(deviceService: DeviceService) {
    return (req: Request, res: Response, next: NextFunction) => {
        const token = extractBearerToken(req.headers["authorization"]);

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
