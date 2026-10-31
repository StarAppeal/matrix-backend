import { BaseEventListener } from "./baseEventListener";
import { AppEventPayload, PIXEL_FRAME_UPDATED_EVENT } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { toPixelBinaryFrame } from "../../services/db/pixelService";

export class PixelFrameEventListener extends BaseEventListener<typeof PIXEL_FRAME_UPDATED_EVENT> {
    constructor(wss: ExtendedWebSocketServer) {
        super(wss, PIXEL_FRAME_UPDATED_EVENT);
    }

    protected handleEvent({ uuid, pixels }: AppEventPayload<typeof PIXEL_FRAME_UPDATED_EVENT>): void {
        this.wss.sendBinary(uuid, toPixelBinaryFrame(pixels));
    }
}
