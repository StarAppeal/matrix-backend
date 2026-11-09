import { BaseEventListener } from "./baseEventListener";
import { AppEventPayload, MUSIC_STATE_UPDATED_EVENT } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { ImageService, ImageServiceFactory, TargetMode } from "../../services/imageService";
import { demoCoverFor } from "../../services/demoMusic";
import { MusicState } from "../../interfaces/MusicState";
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

        try {
            const imageService = await this.loadCover(uuid, state);
            if (!imageService) return;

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

    private async loadCover(uuid: string, state: MusicState): Promise<ImageService | null> {
        const demoCover = demoCoverFor(state);
        if (demoCover) {
            return this.imageServiceFactory.fromBuffer(await demoCover, `demo-cover:${state.artist}:${state.title}`);
        }
        if (!state.imageUrl) return null;

        logger.info(`Fetching cover art from URL for user ${uuid}: ${state.imageUrl}`);
        return this.imageServiceFactory.fromUrl(state.imageUrl);
    }
}
