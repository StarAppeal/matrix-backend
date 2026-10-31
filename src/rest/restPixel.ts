import express from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { pixelLimiter } from "./middleware/rateLimit";
import { badRequest, notFound, ok } from "./utils/responses";
import { PixelService } from "../services/db/pixelService";
import { PIXEL_FRAME_BYTES } from "../config/constants";

export class RestPixel {
    constructor(private readonly pixelService: PixelService) {}

    public createRouter() {
        const router = express.Router();

        router.get(
            "/",
            asyncHandler(async (req, res) => {
                const pixels = await this.pixelService.getFrame(req.payload.uuid);
                res.type("application/octet-stream").send(pixels);
            })
        );

        router.put(
            "/",
            pixelLimiter,
            express.raw({ type: "application/octet-stream", limit: "16kb" }),
            asyncHandler(async (req, res) => {
                const pixels: unknown = req.body;
                if (!Buffer.isBuffer(pixels) || pixels.length !== PIXEL_FRAME_BYTES) {
                    return badRequest(
                        res,
                        `Expected ${PIXEL_FRAME_BYTES} bytes of RGB data as application/octet-stream`
                    );
                }

                const found = await this.pixelService.setFrame(req.payload.uuid, pixels, "canvas");
                if (!found) {
                    return notFound(res, "User not found");
                }
                return ok(res, { message: "Frame updated" });
            })
        );

        return router;
    }
}
