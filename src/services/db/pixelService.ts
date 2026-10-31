import sharp from "sharp";
import { PixelFrameModel } from "../../db/models/pixelFrame";
import { appEventBus, COMMAND_SEND_STATE, PIXEL_FRAME_UPDATED_EVENT } from "../../utils/eventBus";
import { ImageFitMode, PayloadType, TargetMode } from "../imageService";
import { MATRIX_HEIGHT, MATRIX_WIDTH, PIXEL_FRAME_BYTES } from "../../config/constants";
import { UserService } from "./UserService";

export function toPixelBinaryFrame(pixels: Buffer): Buffer {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(pixels.length, 0);
    header.writeUInt8(TargetMode.PixelMode, 4);
    header.writeUInt8(PayloadType.RAW_RGB, 5);
    header.writeUInt8(MATRIX_WIDTH, 6);
    header.writeUInt8(MATRIX_HEIGHT, 7);
    return Buffer.concat([header, pixels]);
}

// Rejects decompression bombs before sharp allocates the decoded image
const MAX_INPUT_PIXELS = 4096 * 4096;
const BLACK = { r: 0, g: 0, b: 0, alpha: 1 };

/**
 * Scales an image to the matrix on black, honouring EXIF orientation. Images that fit without shrinking
 * use nearest-neighbour so pixel art stays crisp; larger ones use Lanczos so photos don't turn grainy.
 * Animated images use their first frame. Throws for input sharp cannot decode.
 */
export async function imageToPixels(image: Buffer, fit: ImageFitMode = "contain"): Promise<Buffer> {
    const options = { limitInputPixels: MAX_INPUT_PIXELS };
    const { width = 0, height = 0 } = await sharp(image, options).metadata();
    const kernel = width <= MATRIX_WIDTH && height <= MATRIX_HEIGHT ? "nearest" : "lanczos3";

    const pixels = await sharp(image, options)
        .rotate()
        .resize(MATRIX_WIDTH, MATRIX_HEIGHT, { kernel, fit, background: BLACK })
        .flatten({ background: BLACK })
        .toColourspace("srgb")
        .removeAlpha()
        .raw()
        .toBuffer();
    if (pixels.length !== PIXEL_FRAME_BYTES) {
        throw new Error(`Unexpected frame size ${pixels.length} after conversion`);
    }
    return pixels;
}

export class PixelService {
    constructor(private readonly userService: UserService) {}

    /** The stored frame, or a black one if the user never sent any. */
    public async getFrame(uuid: string): Promise<Buffer> {
        const frame = await PixelFrameModel.findOne({ userUuid: uuid }).exec();
        return frame ? Buffer.from(frame.pixels) : Buffer.alloc(PIXEL_FRAME_BYTES);
    }

    /** Stores the user's drawing and shows it. Returns false if the user does not exist. */
    public async setFrame(uuid: string, pixels: Buffer): Promise<boolean> {
        return await this.display(uuid, pixels, true);
    }

    /** Shows a frame without storing it, so the stored drawing survives. Returns false if the user does not exist. */
    public async showFrame(uuid: string, pixels: Buffer): Promise<boolean> {
        return await this.display(uuid, pixels, false);
    }

    private async display(uuid: string, pixels: Buffer, persist: boolean): Promise<boolean> {
        if (pixels.length !== PIXEL_FRAME_BYTES) {
            throw new Error(`Pixel frame must be ${PIXEL_FRAME_BYTES} bytes, got ${pixels.length}`);
        }

        const user = await this.userService.getUserByUUID(uuid);
        if (!user) return false;

        if (persist) {
            await PixelFrameModel.updateOne({ userUuid: uuid }, { $set: { pixels } }, { upsert: true }).exec();
        }

        const oldState = user.lastState;
        if (oldState?.global?.mode === "pixel") {
            appEventBus.emit(PIXEL_FRAME_UPDATED_EVENT, { uuid, pixels });
            return true;
        }

        const updated = await this.userService.setMatrixModeByUUID(uuid, "pixel");
        // The listener falls back to the stored frame, which a transient frame must not be replaced by
        appEventBus.emit(COMMAND_SEND_STATE, { uuid, state: updated?.lastState, oldState, pixels });
        return true;
    }
}
