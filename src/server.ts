import express, { Express, Request, Response, NextFunction } from "express";
import { createServer, Server as HttpServer } from "http";
import cors from "cors";
import cookieParser from "cookie-parser";
import { randomUUID } from "crypto";
import { MulterError } from "multer";

import { ExtendedWebSocketServer } from "./websocket/server";
import { PollingCoordinator } from "./websocket/coordinators/pollingCoordinator";
import { WebsocketEventForwarder } from "./websocket/listeners/websocketEventForwarder";
import { MusicEventListener } from "./websocket/listeners/musicEventListener";
import { MatrixStateEventListener } from "./websocket/listeners/matrixStateEventListener";
import { PixelFrameEventListener } from "./websocket/listeners/pixelFrameEventListener";
import { RestUser } from "./rest/restUser";
import { RestAuth } from "./rest/auth";
import {
    apiLimiter,
    authLimiter,
    weatherLimiter,
    previewLimiter,
    devicePairingLimiter,
    devApiIpLimiter,
} from "./rest/middleware/rateLimit";
import { extractTokenFromCookie } from "./rest/middleware/extractTokenFromCookie";
import { rejectForeignOrigin, requireAllowedOrigin } from "./rest/middleware/requireAllowedOrigin";
import { requireHost } from "./rest/middleware/requireHost";
import { JwtAuthenticator } from "./utils/jwtAuthenticator";
import { authenticateJwt } from "./rest/middleware/authenticateJwt";
import { watchUserChanges } from "./db/models/userWatch";
import { watchDeviceChanges } from "./db/models/deviceWatch";
import { UserService } from "./services/db/UserService";
import { disconnectFromDatabase } from "./services/db/database.service";
import { WeatherPollingService } from "./services/weatherPollingService";
import { S3Service } from "./services/s3Service";
import { RestStorage } from "./rest/restStorage";
import logger from "./utils/logger";
import { RestLocation } from "./rest/restLocation";
import { MusicPollingService } from "./services/musicPollingService";
import { LastFmApiService } from "./services/lastFmApiService";
import { TamagotchiPollingService } from "./services/tamagotchiPollingService";
import { OwmApiService } from "./services/owmApiService";
import { TamagotchiService } from "./services/db/tamagotchiService";
import { RestTamagotchi } from "./rest/restTamagotchi";
import { RestAdmin } from "./rest/restAdmin";
import { ImageServiceFactory } from "./services/imageService";
import { RestPreview } from "./rest/restPreview";
import { Disposable } from "./websocket/listeners/eventSubscriptions";
import { notFound } from "./rest/utils/responses";
import { DeviceService } from "./services/db/deviceService";
import { DeviceAuthenticator } from "./utils/deviceAuthenticator";
import { DeviceEventListener } from "./websocket/listeners/deviceEventListener";
import { RestDevice } from "./rest/restDevice";
import { RestDevices } from "./rest/restDevices";
import { RestPixel } from "./rest/restPixel";
import { PixelService } from "./services/db/pixelService";
import { ApiKeyService } from "./services/db/apiKeyService";
import { RestApiKeys } from "./rest/restApiKeys";
import { RestDevApi } from "./rest/restDevApi";
import { RestUsage } from "./rest/restUsage";
import { UsageService } from "./services/db/usageService";
import { authenticateApiKey } from "./rest/middleware/authenticateApiKey";
import { serveOpenApiSpec } from "./rest/openApiSpec";
import { GuestService } from "./services/guestService";
import { HealthService } from "./services/healthService";
import { AccountDeletionService } from "./services/accountDeletion";
import { AccountCleanupJob } from "./services/accountCleanupJob";

interface ServerDependencies {
    userService: UserService;
    s3Service: S3Service;
    musicPollingService: MusicPollingService;
    weatherPollingService: WeatherPollingService;
    tamagotchiService: TamagotchiService;
    tamagotchiPollingService: TamagotchiPollingService;
    jwtAuthenticator: JwtAuthenticator;
    lastFmApiService: LastFmApiService;
    owmApiService: OwmApiService;
    imageServiceFactory: ImageServiceFactory;
    deviceService: DeviceService;
    pixelService: PixelService;
    apiKeyService: ApiKeyService;
    usageService: UsageService;
    guestService?: GuestService;
    healthService?: HealthService;
    registrationEnabled?: boolean;
}

interface ServerConfig {
    port: number;
    jwtSecret: string;
    cors: {
        origin: string | string[];
        credentials: boolean;
    };
    allowedOrigins: string[];
    /** Hostnames /api/admin answers under; empty or missing means all. */
    adminApiHosts?: string[];
}

const HTTP_CLOSE_TIMEOUT_MS = 5000;
const DEV_API_PATH = "/api/v1";
// Authenticated by header only, never by cookie, so any origin may call it without CSRF risk
const DEV_API_CORS = { origin: "*", credentials: false };

const multerStatus = (err: MulterError) => (err.code === "LIMIT_FILE_SIZE" ? 413 : 400);
const SHUTDOWN_TIMEOUT_MS = 15000;

export class Server {
    public readonly app: Express;
    private httpServer: HttpServer | null = null;
    private signalHandlers: [NodeJS.Signals, () => void][] = [];
    private userWatch: { close: () => Promise<void> } | null = null;
    private deviceWatch: { close: () => Promise<void> } | null = null;
    private webSocketServer: ExtendedWebSocketServer | null = null;
    private eventListeners: Disposable[] = [];
    private accountCleanupJob: AccountCleanupJob | null = null;

    constructor(
        private readonly config: ServerConfig,
        private readonly dependencies: ServerDependencies
    ) {
        this.app = express();
    }

    public async start(): Promise<HttpServer> {
        const {
            userService,
            s3Service,
            musicPollingService,
            weatherPollingService,
            tamagotchiPollingService,
            jwtAuthenticator,
            imageServiceFactory,
            deviceService,
            pixelService,
            tamagotchiService,
            apiKeyService,
        } = this.dependencies;

        await s3Service.ensureBucketExists();
        await deviceService.markAllOffline();

        this.userWatch = watchUserChanges();
        this.deviceWatch = watchDeviceChanges();

        const httpServer = createServer(this.app);
        const deviceAuthenticator = new DeviceAuthenticator(deviceService, userService);
        const webSocketServer = new ExtendedWebSocketServer(
            httpServer,
            userService,
            jwtAuthenticator,
            deviceAuthenticator
        );
        this.httpServer = httpServer;
        this.webSocketServer = webSocketServer;

        const accountDeletion = new AccountDeletionService({
            userService,
            deviceService,
            apiKeyService,
            pixelService,
            tamagotchiService,
            s3Service,
            musicPollingService,
            tamagotchiPollingService,
            webSocketServer,
        });

        this._setupMiddleware();
        this._setupRoutes(webSocketServer, accountDeletion);
        this._setupErrorHandling();

        this.eventListeners = [
            new PollingCoordinator(musicPollingService, weatherPollingService, tamagotchiPollingService).register(),
            new WebsocketEventForwarder(webSocketServer).register(),
            new MusicEventListener(webSocketServer, imageServiceFactory).register(),
            new MatrixStateEventListener(webSocketServer, s3Service, imageServiceFactory, pixelService).register(),
            new PixelFrameEventListener(webSocketServer).register(),
            new DeviceEventListener(webSocketServer, deviceService).register(),
        ];

        // Without a port the process is useless; exit so the container restart policy kicks in.
        httpServer.once("error", (error) => {
            logger.error("HTTP server failed to listen:", error);
            process.exit(1);
        });
        httpServer.listen(this.config.port, () => {
            logger.info(`Server started and listening on port ${this.config.port}`);
        });

        // Runs even with guest access disabled, so guests from before the switch still get removed
        this.accountCleanupJob = new AccountCleanupJob(userService, accountDeletion);
        this.accountCleanupJob.start();

        this._setupGracefulShutdown();

        return httpServer;
    }

    public async stop(): Promise<void> {
        logger.info("Shutting down server gracefully...");
        this._removeSignalHandlers();

        const { musicPollingService, weatherPollingService, tamagotchiPollingService } = this.dependencies;
        const errors: unknown[] = [];
        const step = async (name: string, action: () => void | Promise<void>) => {
            try {
                await action();
            } catch (error) {
                logger.error(`Shutdown step "${name}" failed:`, error);
                errors.push(error);
            }
        };

        // Order matters: stop accepting/serving clients first, then background work, DB last.
        await step("websocket", () => this.webSocketServer?.closeServer());
        await step("http", () => this._closeHttpServer());
        await step("event listeners", () => this._disposeEventListeners());
        await step("account cleanup", () => this.accountCleanupJob?.stop());
        await step("music polling", () => musicPollingService.stopAll());
        await step("weather polling", () => weatherPollingService.stopAll());
        await step("tamagotchi polling", () => tamagotchiPollingService.stopAll());
        await step("change stream", () => this.userWatch?.close());
        await step("device change stream", () => this.deviceWatch?.close());
        await step("database", () => disconnectFromDatabase());

        if (errors.length > 0) {
            throw errors[0];
        }
        logger.info("Server shutdown complete.");
    }

    private _disposeEventListeners(): void {
        this.eventListeners.splice(0).forEach((listener) => listener.dispose());
    }

    private _closeHttpServer(): Promise<void> {
        const server = this.httpServer;
        if (!server) return Promise.resolve();

        return new Promise<void>((resolve) => {
            const forceTimer = setTimeout(() => {
                logger.warn("HTTP server did not close in time, closing remaining connections.");
                server.closeAllConnections?.();
                resolve();
            }, HTTP_CLOSE_TIMEOUT_MS);

            server.close(() => {
                clearTimeout(forceTimer);
                resolve();
            });
            server.closeIdleConnections?.();
        });
    }

    private _setupMiddleware(): void {
        this.app.set("trust proxy", 1);
        this.app.disable("x-powered-by");
        this.app.use(cookieParser());
        const appCors = { origin: this.config.cors.origin, credentials: this.config.cors.credentials };
        this.app.use(
            cors<Request>((req, callback) =>
                callback(null, req.path.toLowerCase().startsWith(`${DEV_API_PATH}/`) ? DEV_API_CORS : appCors)
            )
        );
        this.app.use(this._securityHeaders);
        this.app.use(express.json({ limit: "2mb" }));
    }

    private _setupRoutes(webSocketServer: ExtendedWebSocketServer, accountDeletion: AccountDeletionService): void {
        const {
            userService,
            jwtAuthenticator,
            s3Service,
            lastFmApiService,
            owmApiService,
            tamagotchiService,
            imageServiceFactory,
            deviceService,
            pixelService,
            apiKeyService,
            usageService,
            guestService,
            registrationEnabled,
        } = this.dependencies;
        const _authenticateJwt = authenticateJwt(jwtAuthenticator, userService);

        const restAuth = new RestAuth(userService, jwtAuthenticator, guestService, registrationEnabled);
        const restUser = new RestUser(userService, lastFmApiService, owmApiService, jwtAuthenticator);
        const storage = new RestStorage(s3Service);
        const restLocation = new RestLocation(owmApiService);
        const restTamagotchi = new RestTamagotchi(tamagotchiService);
        const restAdmin = new RestAdmin(
            userService,
            jwtAuthenticator,
            tamagotchiService,
            webSocketServer,
            accountDeletion,
            usageService
        );
        const restPreview = new RestPreview(s3Service, imageServiceFactory);
        const restDevice = new RestDevice(deviceService);
        const restDevices = new RestDevices(deviceService);
        const restPixel = new RestPixel(pixelService);
        const restApiKeys = new RestApiKeys(apiKeyService);
        const restDevApi = new RestDevApi(pixelService, userService, deviceService);
        const restUsage = new RestUsage(usageService);

        // Plain for Docker; ?deep=1 for an external monitor (database, preview service, capacity)
        this.app.get("/api/healthz", async (req, res) => {
            const healthService = this.dependencies.healthService;
            const deep = req.query.deep === "1" || req.query.deep === "true";
            if (!deep || !healthService) {
                return res.status(200).send({ status: "ok" });
            }
            const report = await healthService.report();
            return res.status(report.status === "down" ? 503 : 200).send(report);
        });

        // After the health check, which Docker probes from inside the container
        this.app.use("/api", apiLimiter);

        // Before /api/auth: logout reads the session cookie too
        this.app.use(requireAllowedOrigin(this.config.allowedOrigins));
        // Both set the session cookie, so a form on a foreign page could swap the visitor's session
        this.app.post(["/api/auth/login", "/api/auth/guest"], rejectForeignOrigin(this.config.allowedOrigins));
        this.app.use("/api/auth", authLimiter, restAuth.createRouter());
        this.app.use("/api/device", devicePairingLimiter, restDevice.createRouter());
        this.app.use("/api/usage", rejectForeignOrigin(this.config.allowedOrigins), restUsage.createRouter());
        this.app.get(`${DEV_API_PATH}/openapi.yaml`, serveOpenApiSpec());
        // Before extractTokenFromCookie: the developer API must not accept the session cookie
        this.app.use(
            DEV_API_PATH,
            devApiIpLimiter,
            authenticateApiKey(apiKeyService, userService),
            restDevApi.createRouter()
        );

        this.app.use(extractTokenFromCookie);
        this.app.use("/api/user", _authenticateJwt, restUser.createRouter());
        this.app.use("/api/storage", _authenticateJwt, storage.createRouter());
        this.app.use("/api/location", _authenticateJwt, weatherLimiter, restLocation.createRouter());
        this.app.use("/api/tamagotchi", _authenticateJwt, restTamagotchi.createRouter());
        this.app.use(
            "/api/admin",
            requireHost(this.config.adminApiHosts ?? []),
            _authenticateJwt,
            restAdmin.createRouter()
        );
        this.app.use("/api/preview", _authenticateJwt, previewLimiter, restPreview.createRouter());
        this.app.use("/api/devices", _authenticateJwt, restDevices.createRouter());
        this.app.use("/api/pixel", _authenticateJwt, restPixel.createRouter());
        this.app.use("/api/api-keys", _authenticateJwt, restApiKeys.createRouter());

        this.app.use("/api", (_req, res) => notFound(res));
    }

    private _securityHeaders(_req: Request, res: Response, next: NextFunction): void {
        res.set({
            "X-DNS-Prefetch-Control": "off",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Permissions-Policy": "geolocation=()",
            // Browsers ignore it over plain HTTP, so it is harmless in local development
            "Strict-Transport-Security": "max-age=31536000",
        });
        next();
    }

    private _setupErrorHandling(): void {
        this.app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
            const errorId = randomUUID();
            const statusCode = err instanceof MulterError ? multerStatus(err) : err?.status || 500;

            logger.error(`Error ID: ${errorId} | Status: ${statusCode} | Message: ${err?.message}`);
            if (err.stack) {
                logger.error(`Stack Trace [${errorId}]:`, err.stack);
            }

            let errorMessage = err?.message || "Internal Server Error";
            if (statusCode >= 500) {
                errorMessage = "An unexpected error occurred on the server.";
            }

            res.status(statusCode).send({
                ok: false,
                data: {
                    message: errorMessage,
                    ...(statusCode >= 500 && { errorId: errorId }),
                },
            });
        });
    }

    private _setupGracefulShutdown(): void {
        let shuttingDown = false;

        const shutdown = async (signal: NodeJS.Signals) => {
            if (shuttingDown) return;
            shuttingDown = true;
            logger.info(`${signal} signal received. Closing server gracefully.`);

            setTimeout(() => {
                logger.error("Graceful shutdown timed out, forcing exit.");
                process.exit(1);
            }, SHUTDOWN_TIMEOUT_MS).unref();

            let exitCode = 0;
            try {
                await this.stop();
            } catch (error) {
                logger.error("Error during shutdown:", error);
                exitCode = 1;
            }
            process.exit(exitCode);
        };

        for (const signal of ["SIGTERM", "SIGINT"] as const) {
            const handler = () => void shutdown(signal);
            this.signalHandlers.push([signal, handler]);
            process.on(signal, handler);
        }
    }

    private _removeSignalHandlers(): void {
        for (const [signal, handler] of this.signalHandlers) {
            process.off(signal, handler);
        }
        this.signalHandlers = [];
    }
}
