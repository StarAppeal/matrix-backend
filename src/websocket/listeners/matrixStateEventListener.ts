import { BaseEventListener } from "./baseEventListener";
import { COMMAND_SEND_STATE, SendStateCommand } from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { S3Service } from "../../services/s3Service";
import { ImageServiceFactory, TargetMode } from "../../services/imageService";
import { WebsocketOutboundType } from "../events/websocketOutboundType";
import logger from "../../utils/logger";
import { isKeyOwnedByUser } from "../../utils/s3Keys";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../../config/constants";
import { PixelService, toPixelBinaryFrame } from "../../services/db/pixelService";

export class MatrixStateEventListener extends BaseEventListener<typeof COMMAND_SEND_STATE> {
    constructor(
        wss: ExtendedWebSocketServer,
        private readonly s3Service: S3Service,
        private readonly imageServiceFactory: ImageServiceFactory,
        private readonly pixelService: PixelService
    ) {
        super(wss, COMMAND_SEND_STATE);
    }

    protected async handleEvent({ uuid, state, oldState, connectionId, pixels }: SendStateCommand): Promise<void> {
        logger.debug(`Received state update for user ${uuid}`);

        const sent = this.wss.sendPayload(uuid, WebsocketOutboundType.STATE, state, connectionId);
        if (!sent) return;

        // The controller drops binary data for an inactive mode, so the frame has to follow the state
        if (state?.global?.mode === "pixel" && oldState?.global?.mode !== "pixel") {
            const frame = pixels ?? (await this.pixelService.getFrame(uuid));
            this.wss.sendBinary(uuid, toPixelBinaryFrame(frame), connectionId);
            return;
        }

        if (state?.global?.mode === "image" && state.image?.s3_key) {
            if (oldState) {
                const isSameMode = oldState.global?.mode === state.global.mode;
                const isSameImage = oldState.image?.s3_key === state.image.s3_key;
                const isSameFit = oldState.image?.fit === state.image.fit;

                if (isSameMode && isSameImage && isSameFit) {
                    logger.debug(`Image state hasn't changed for user ${uuid}, skipping S3 fetch and binary payload.`);
                    return;
                }
            }

            if (!isKeyOwnedByUser(state.image.s3_key, uuid)) {
                logger.warn(`Rejected S3 key not owned by user ${uuid}: ${state.image.s3_key}`);
                return;
            }

            try {
                logger.info(`Fetching image from S3 for user ${uuid} (Key: ${state.image.s3_key})`);
                const imageBuffer = await this.s3Service.downloadToBuffer(state.image.s3_key);
                const imageService = this.imageServiceFactory.fromBuffer(imageBuffer, state.image.s3_key);
                const fitMode = state.image.fit ?? "contain";
                const binaryFrame = await imageService.toMatrixBinaryFrame(
                    TargetMode.ImageMode,
                    MATRIX_WIDTH,
                    MATRIX_HEIGHT,
                    fitMode
                );

                this.wss.sendBinary(uuid, binaryFrame, connectionId);
            } catch (error) {
                logger.error(`Failed to process and send S3 image for user ${uuid}:`, error);
            }
        }
    }
}
