import logger from "../utils/logger";
import { UserService } from "./db/UserService";
import { DeviceService } from "./db/deviceService";
import { ApiKeyService } from "./db/apiKeyService";
import { PixelService } from "./db/pixelService";
import { TamagotchiService } from "./db/tamagotchiService";
import { S3Service } from "./s3Service";
import { MusicPollingService } from "./musicPollingService";
import { TamagotchiPollingService } from "./tamagotchiPollingService";
import { ExtendedWebSocketServer } from "../websocket/server";

export const ACCOUNT_DELETED_CLOSE_CODE = 4001;

export interface AccountDeletionDependencies {
    userService: Pick<UserService, "deleteUserByUUID">;
    deviceService: Pick<DeviceService, "deleteAllForUser">;
    apiKeyService: Pick<ApiKeyService, "deleteAllForUser">;
    pixelService: Pick<PixelService, "deleteFrame">;
    tamagotchiService: Pick<TamagotchiService, "deletePet">;
    s3Service: Pick<S3Service, "listFilesForUser" | "deleteFile">;
    musicPollingService: Pick<MusicPollingService, "stopPollingForUser">;
    tamagotchiPollingService: Pick<TamagotchiPollingService, "stopPollingForUser">;
    webSocketServer: Pick<ExtendedWebSocketServer, "closeUserConnections">;
}

export class AccountDeletionService {
    constructor(private readonly deps: AccountDeletionDependencies) {}

    /**
     * Removes the user and everything that belongs to them. Idempotent: if a file cannot be deleted from S3,
     * the user document is kept (returns false) so the next run retries the remaining files.
     */
    public async hardDeleteUser(uuid: string): Promise<boolean> {
        const { deps } = this;

        const devices = await deps.deviceService.deleteAllForUser(uuid);
        deps.webSocketServer.closeUserConnections(uuid, ACCOUNT_DELETED_CLOSE_CODE, "Account deleted");
        deps.musicPollingService.stopPollingForUser(uuid);
        deps.tamagotchiPollingService.stopPollingForUser(uuid);

        const apiKeys = await deps.apiKeyService.deleteAllForUser(uuid);
        await deps.pixelService.deleteFrame(uuid);
        await deps.tamagotchiService.deletePet(uuid);

        const files = await deps.s3Service.listFilesForUser(uuid);
        let failedFiles = 0;
        for (const file of files) {
            try {
                await deps.s3Service.deleteFile(file.key);
            } catch (error) {
                failedFiles++;
                logger.error(`Account deletion of ${uuid}: could not delete file ${file.key}:`, error);
            }
        }

        logger.info(
            `Account deletion of ${uuid}: ${devices} device(s), ${apiKeys} API key(s), ` +
                `${files.length - failedFiles}/${files.length} file(s) removed`
        );
        if (failedFiles > 0) return false;

        await deps.userService.deleteUserByUUID(uuid);
        logger.info(`Account deletion of ${uuid}: user removed`);
        return true;
    }
}
