import { BaseEventListener } from "./baseEventListener";
import { AppEventPayload, MUSIC_STATE_UPDATED_EVENT } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { ImageServiceFactory, TargetMode } from "../../services/imageService";
import { WebsocketOutboundType } from "../events/websocketOutboundType";
import logger from "../../utils/logger";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../../config/constants";

export class MusicEventListener extends BaseEventListener<typeof MUSIC_STATE_UPDATED_EVENT> {
    constructor(
        wss: ExtendedWebSocketServer,
        private readonly imageServiceFactory: ImageServiceFactory
    ) {
        super(wss, MUSIC_STATE_UPDATED_EVENT);
    }

    protected async handleEvent({
        uuid,
        state,
        connectionId,
    }: AppEventPayload<typeof MUSIC_STATE_UPDATED_EVENT>): Promise<void> {
        logger.debug(`Received music update for user ${uuid}`);

        const sent = this.wss.sendPayload(uuid, WebsocketOutboundType.MUSIC_UPDATE, state, connectionId);
        if (!sent) return;

        if (state.imageUrl) {
            try {
                logger.info(`Fetching cover art from URL for user ${uuid}: ${state.imageUrl}`);
                const imageService = await this.imageServiceFactory.fromUrl(state.imageUrl);
                const binaryFrame = await imageService.toMatrixBinaryFrame(
                    TargetMode.MusicMode,
                    MATRIX_WIDTH,
                    MATRIX_HEIGHT
                );
                this.wss.sendBinary(uuid, binaryFrame, connectionId);
            } catch (error) {
                logger.error(`Failed to process and send music cover for user ${uuid}:`, error);
            }
        }
    }
}
