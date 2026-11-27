import { Server } from "./server";
import { config as baseConfig, loadRuntimeConfig } from "./config/config";
import { S3Service } from "./services/s3Service";
import { UserService } from "./services/db/UserService";
import { connectToDatabase } from "./services/db/database.service";
import { LastFmApiService } from "./services/lastFmApiService";
import { MusicPollingService } from "./services/musicPollingService";
import { WeatherPollingService } from "./services/weatherPollingService";
import { JwtAuthenticator } from "./utils/jwtAuthenticator";
import { FileService } from "./services/db/fileService";
import logger from "./utils/logger";
import { TamagotchiPollingService } from "./services/tamagotchiPollingService";
import { TamagotchiService } from "./services/db/tamagotchiService";
import { HttpClient } from "./utils/httpClient";
import { OwmApiService } from "./services/owmApiService";
import { ImageServiceFactory } from "./services/imageService";
import { CacheService } from "./services/cacheService";
import { DeviceService } from "./services/db/deviceService";
import { PixelService } from "./services/db/pixelService";
import { ApiKeyService } from "./services/db/apiKeyService";
import { UsageService } from "./services/db/usageService";
import { safeLookup } from "./utils/safeLookup";
import { MAX_IMAGE_BYTES } from "./config/constants";
import { restrictImageDecoders } from "./utils/imageDecoders";
import { GuestService } from "./services/guestService";
import { HealthService, pingMongo, sidecarPreviewStatus } from "./services/healthService";

// A monitor polling every few minutes still sees a full demo before the window ends
const GUEST_LIMIT_ALERT_WINDOW_MS = 10 * 60 * 1000;

async function bootstrap() {
    restrictImageDecoders();
    const runtimeConfig = loadRuntimeConfig();

    await connectToDatabase(runtimeConfig.db.name, runtimeConfig.db.connString);

    const fileService = new FileService();
    const s3Service = new S3Service(runtimeConfig.s3, fileService);
    const userService = new UserService();

    const imageHttpClient = new HttpClient({
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: MAX_IMAGE_BYTES,
        maxBodyLength: MAX_IMAGE_BYTES,
        lookup: safeLookup,
    });

    const cacheService = new CacheService();

    const imageServiceFactory = new ImageServiceFactory(imageHttpClient, cacheService);

    const lastFmApiService = new LastFmApiService(
        runtimeConfig.lastFmApiKey,
        new HttpClient({
            baseURL: "https://ws.audioscrobbler.com/2.0/",
            timeout: 5000,
        })
    );
    const owmApiService = new OwmApiService(runtimeConfig.owmApiKey);
    const musicPollingService = new MusicPollingService(userService, lastFmApiService);
    const weatherPollingService = new WeatherPollingService(owmApiService);
    const tamagotchiService = new TamagotchiService();
    const tamagotchiPollingService = new TamagotchiPollingService(tamagotchiService);

    const jwtAuthenticator = new JwtAuthenticator(runtimeConfig.secretKey);
    const deviceService = new DeviceService();
    const apiKeyService = new ApiKeyService();
    const usageService = new UsageService();
    const guestService = new GuestService(runtimeConfig.guest, userService, deviceService, apiKeyService, usageService);
    const healthService = new HealthService({
        pingDatabase: pingMongo,
        previewStatus: sidecarPreviewStatus(runtimeConfig.previewSidecarUrl),
        guestLimitReachedRecently: () => guestService.limitReachedWithin(GUEST_LIMIT_ALERT_WINDOW_MS),
    });

    const server = new Server(
        {
            port: baseConfig.port,
            jwtSecret: runtimeConfig.secretKey,
            cors: baseConfig.cors,
            allowedOrigins: baseConfig.allowedOrigins,
            adminApiHosts: baseConfig.adminApiHosts,
        },
        {
            s3Service,
            userService,
            musicPollingService,
            weatherPollingService,
            tamagotchiService,
            tamagotchiPollingService,
            jwtAuthenticator,
            lastFmApiService,
            owmApiService,
            imageServiceFactory,
            deviceService,
            pixelService: new PixelService(userService),
            apiKeyService,
            usageService,
            guestService,
            healthService,
            registrationEnabled: runtimeConfig.registrationEnabled,
        }
    );

    await server.start();
}

if (process.env.NODE_ENV !== "test") {
    bootstrap().catch((error) => {
        logger.error("Fatal error during server startup:", error);
        process.exit(1);
    });
}
