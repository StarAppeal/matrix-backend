import { PixelFrameModel, PixelSource } from "../../db/models/pixelFrame";
import { appEventBus, COMMAND_SEND_STATE, PIXEL_FRAME_UPDATED_EVENT } from "../../utils/eventBus";
import { PayloadType, TargetMode } from "../imageService";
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

export class PixelService {
    constructor(private readonly userService: UserService) {}

    /** The stored frame, or a black one if the user never sent any. */
    public async getFrame(uuid: string): Promise<Buffer> {
        const frame = await PixelFrameModel.findOne({ userUuid: uuid }).exec();
        return frame ? Buffer.from(frame.pixels) : Buffer.alloc(PIXEL_FRAME_BYTES);
    }

    /**
     * Stores the frame and shows it: sent directly if the matrix is already in pixel mode, otherwise
     * the mode switches and the state listener sends the frame after the new state.
     * Returns false if the user does not exist.
     */
    public async setFrame(uuid: string, pixels: Buffer, source: PixelSource): Promise<boolean> {
        if (pixels.length !== PIXEL_FRAME_BYTES) {
            throw new Error(`Pixel frame must be ${PIXEL_FRAME_BYTES} bytes, got ${pixels.length}`);
        }

        const user = await this.userService.getUserByUUID(uuid);
        if (!user) return false;

        await PixelFrameModel.updateOne({ userUuid: uuid }, { $set: { pixels, source } }, { upsert: true }).exec();

        const oldState = user.lastState;
        if (oldState?.global?.mode === "pixel") {
            appEventBus.emit(PIXEL_FRAME_UPDATED_EVENT, { uuid, pixels });
            return true;
        }

        const updated = await this.userService.setMatrixModeByUUID(uuid, "pixel");
        appEventBus.emit(COMMAND_SEND_STATE, { uuid, state: updated?.lastState, oldState });
        return true;
    }
}
