import {
    DEVICE_ACTION_REQUESTED,
    DEVICE_CONNECTED,
    DEVICE_CREDENTIALS_CHANGED,
    DEVICE_DISCONNECTED,
} from "../../utils/eventBus";
import { ExtendedWebSocketServer } from "../server";
import { WebsocketOutboundType } from "../events/websocketOutboundType";
import { DeviceService } from "../../services/db/deviceService";
import { DeviceAction } from "../../db/models/device";
import logger from "../../utils/logger";
import { Disposable, EventSubscriptions } from "./eventSubscriptions";

export const DEVICE_UNPAIRED_CLOSE_CODE = 4001;

const OUTBOUND_TYPE: Record<DeviceAction, WebsocketOutboundType> = {
    wifi_reset: WebsocketOutboundType.WIFI_RESET,
};

export class DeviceEventListener implements Disposable {
    private readonly subscriptions = new EventSubscriptions();

    constructor(
        private readonly wss: ExtendedWebSocketServer,
        private readonly deviceService: DeviceService
    ) {}

    public dispose(): void {
        this.subscriptions.dispose();
    }

    public register(): this {
        this.subscriptions.on(DEVICE_CONNECTED, ({ deviceId }) => {
            this._run(`mark device ${deviceId} online`, async () => {
                const device = await this.deviceService.markOnline(deviceId);
                if (device?.pendingAction) {
                    await this._deliver(deviceId, device.pendingAction.action, device.pendingAction.expiresAt);
                }
            });
        });

        this.subscriptions.on(DEVICE_DISCONNECTED, ({ deviceId }) => {
            this._run(`mark device ${deviceId} offline`, () => this.deviceService.markOffline(deviceId));
        });

        this.subscriptions.on(DEVICE_CREDENTIALS_CHANGED, ({ deviceId, tokenHash }) => {
            this.wss.closeDeviceConnections(
                deviceId,
                DEVICE_UNPAIRED_CLOSE_CODE,
                "Device credentials changed",
                tokenHash
            );
        });

        this.subscriptions.on(DEVICE_ACTION_REQUESTED, ({ deviceId, action, expiresAt }) => {
            this._run(`deliver ${action} to device ${deviceId}`, () => this._deliver(deviceId, action, expiresAt));
        });

        return this;
    }

    private async _deliver(deviceId: string, action: DeviceAction, expiresAt: Date): Promise<void> {
        if (new Date(expiresAt).getTime() <= Date.now()) {
            logger.info(`Dropping expired ${action} for device ${deviceId}`);
            await this.deviceService.clearPendingAction(deviceId);
            return;
        }
        if (this.wss.sendToDevice(deviceId, OUTBOUND_TYPE[action], {})) {
            await this.deviceService.clearPendingAction(deviceId);
        }
    }

    private _run(description: string, task: () => Promise<void>): void {
        task().catch((error: unknown) => logger.error(`Failed to ${description}:`, error));
    }
}
