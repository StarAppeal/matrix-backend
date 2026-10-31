import express, { Request } from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { requireApiScope } from "./middleware/authenticateApiKey";
import { apiKeyLimiter } from "./middleware/rateLimit";
import { bodyOf, defineSchema, queryOf, v, validateBody, validateQuery, Validator } from "./middleware/validate";
import { accepted, badRequest, notFound, ok } from "./utils/responses";
import { imageToPixels, PixelService } from "../services/db/pixelService";
import { DeviceService } from "../services/db/deviceService";
import { UserService } from "../services/db/UserService";
import { IMAGE_FIT_MODES, TEXT_ALIGNS } from "../db/models/user";
import { appEventBus, COMMAND_SEND_STATE } from "../utils/eventBus";
import { MATRIX_HEIGHT, MATRIX_WIDTH, PIXEL_FRAME_BYTES } from "../config/constants";
import logger from "../utils/logger";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const HEX_COLOR = /^#?[0-9a-f]{6}$/i;
const MAX_TEXT_LENGTH = 1000;
const PIXEL_COUNT = MATRIX_WIDTH * MATRIX_HEIGHT;

const imageQuerySchema = defineSchema({
    fit: { validator: v.isEnum(IMAGE_FIT_MODES) },
});

const isHexColor: Validator<string> = (value) =>
    typeof value === "string" && HEX_COLOR.test(value) ? true : 'must be a "#rrggbb" color';

// Unset fields keep the values the user last had in the app
const textBodySchema = defineSchema({
    text: { required: true, validator: v.isString({ nonEmpty: true, max: MAX_TEXT_LENGTH }) },
    color: { validator: isHexColor },
    align: { validator: v.isEnum(TEXT_ALIGNS) },
    size: { validator: v.isNumber({ min: 1, max: 5, integer: true }) },
    speed: { validator: v.isNumber({ min: 0, max: 10 }) },
});

const hexToRgb = (hex: string): [number, number, number] => {
    const value = parseInt(hex.replace("#", ""), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** Raw RGB bytes, or JSON `{ pixels: ["#rrggbb", ...] }` with one color per LED, row by row. */
function parsePixels(body: unknown): Buffer | string {
    if (Buffer.isBuffer(body)) {
        return body.length === PIXEL_FRAME_BYTES ? body : `Expected ${PIXEL_FRAME_BYTES} bytes of RGB data`;
    }

    const pixels = (body as { pixels?: unknown } | undefined)?.pixels;
    if (!Array.isArray(pixels) || pixels.length !== PIXEL_COUNT) {
        return `Expected ${PIXEL_FRAME_BYTES} bytes as application/octet-stream or JSON { pixels } with ${PIXEL_COUNT} "#rrggbb" colors`;
    }

    const frame = Buffer.alloc(PIXEL_FRAME_BYTES);
    for (let i = 0; i < PIXEL_COUNT; i++) {
        const color = pixels[i];
        if (typeof color !== "string" || !HEX_COLOR.test(color)) {
            return `pixels[${i}] must be a "#rrggbb" color`;
        }
        frame.writeUIntBE(parseInt(color.replace("#", ""), 16), i * 3, 3);
    }
    return frame;
}

/** The public developer API, mounted under `/api/v1` behind `authenticateApiKey`. */
export class RestDevApi {
    constructor(
        private readonly pixelService: PixelService,
        private readonly userService: UserService,
        private readonly deviceService: DeviceService
    ) {}

    private async isOnline(uuid: string): Promise<boolean> {
        return await this.deviceService.hasOnlineDevice(uuid);
    }

    private async show(req: Request, pixels: Buffer): Promise<{ delivered: boolean } | null> {
        const key = req.apiKey!;
        const found = await this.pixelService.setFrame(key.userUuid, pixels, "api");
        if (!found) return null;
        logger.info(`Dev API ${req.method} ${req.baseUrl}${req.path} by API key ${key._id}`);
        return { delivered: await this.isOnline(key.userUuid) };
    }

    private async showText(
        req: Request,
        text: Parameters<UserService["setMatrixTextByUUID"]>[1]
    ): Promise<{ delivered: boolean } | null> {
        const key = req.apiKey!;
        const user = await this.userService.getUserByUUID(key.userUuid);
        if (!user) return null;

        const updated = await this.userService.setMatrixTextByUUID(key.userUuid, text);
        if (!updated) return null;
        appEventBus.emit(COMMAND_SEND_STATE, { uuid: key.userUuid, state: updated.lastState, oldState: user.lastState });
        logger.info(`Dev API ${req.method} ${req.baseUrl}${req.path} by API key ${key._id}`);
        return { delivered: await this.isOnline(key.userUuid) };
    }

    public createRouter() {
        const router = express.Router();

        router.use(apiKeyLimiter);

        router.get(
            "/display",
            asyncHandler(async (req, res) => {
                const uuid = req.apiKey!.userUuid;
                const user = await this.userService.getUserByUUID(uuid);
                if (!user) {
                    return notFound(res, "User not found");
                }
                return ok(res, {
                    mode: user.lastState?.global?.mode ?? "idle",
                    online: await this.isOnline(uuid),
                    width: MATRIX_WIDTH,
                    height: MATRIX_HEIGHT,
                });
            })
        );

        router.post(
            "/display/pixels",
            requireApiScope("display:write"),
            express.raw({ type: "application/octet-stream", limit: "16kb" }),
            asyncHandler(async (req, res) => {
                const pixels = parsePixels(req.body);
                if (typeof pixels === "string") {
                    return badRequest(res, pixels);
                }

                const result = await this.show(req, pixels);
                if (!result) {
                    return notFound(res, "User not found");
                }
                return accepted(res, result);
            })
        );

        router.post(
            "/display/image",
            requireApiScope("display:write"),
            validateQuery(imageQuerySchema),
            express.raw({ type: IMAGE_TYPES, limit: "2mb" }),
            asyncHandler(async (req, res) => {
                const image: unknown = req.body;
                if (!Buffer.isBuffer(image) || image.length === 0) {
                    return badRequest(res, `Send the image as raw body with Content-Type ${IMAGE_TYPES.join(", ")}`);
                }

                let pixels: Buffer;
                try {
                    pixels = await imageToPixels(image, queryOf(req, imageQuerySchema).fit);
                } catch (error) {
                    logger.debug(`Dev API image conversion failed: ${error}`);
                    return badRequest(res, "Unsupported or corrupt image");
                }

                const result = await this.show(req, pixels);
                if (!result) {
                    return notFound(res, "User not found");
                }
                return accepted(res, result);
            })
        );

        router.post(
            "/display/text",
            requireApiScope("display:write"),
            validateBody(textBodySchema),
            asyncHandler(async (req, res) => {
                const { text, color, align, size, speed } = bodyOf(req, textBodySchema);

                const result = await this.showText(req, {
                    text,
                    align,
                    size,
                    speed,
                    color: color ? hexToRgb(color) : undefined,
                });
                if (!result) {
                    return notFound(res, "User not found");
                }
                return accepted(res, result);
            })
        );

        return router;
    }
}
