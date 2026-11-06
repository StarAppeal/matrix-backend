import { DeviceModel, IDevice } from "./device";
import { appEventBus, DEVICE_ACTION_REQUESTED, DEVICE_CREDENTIALS_CHANGED } from "../../utils/eventBus";
import logger from "../../utils/logger";
import type { ChangeStream, ChangeStreamDocument } from "mongodb";

const RESTART_DELAY_MS = 5000;

const PIPELINE = [{ $project: { "fullDocument.secretHash": 0, "fullDocument.tokenHash": 0 } }];

export function watchDeviceChanges(): { close: () => Promise<void> } {
    let changeStream: ChangeStream<IDevice> | null = null;
    let restartTimer: NodeJS.Timeout | null = null;
    let closed = false;

    const handleChange = (change: ChangeStreamDocument<IDevice>) => {
        switch (change.operationType) {
            case "update": {
                const deviceId = String(change.documentKey._id);
                const updatedKeys = Object.keys(change.updateDescription?.updatedFields || {});
                const removedKeys = change.updateDescription?.removedFields || [];

                if (updatedKeys.includes("tokenHash") || removedKeys.includes("tokenHash")) {
                    const tokenHash = change.updateDescription?.updatedFields?.tokenHash;
                    appEventBus.emit(DEVICE_CREDENTIALS_CHANGED, {
                        deviceId,
                        tokenHash: typeof tokenHash === "string" ? tokenHash : undefined,
                    });
                }

                const pending = change.fullDocument?.pendingAction;
                if (pending && updatedKeys.some((key) => key.startsWith("pendingAction"))) {
                    appEventBus.emit(DEVICE_ACTION_REQUESTED, {
                        deviceId,
                        action: pending.action,
                        expiresAt: pending.expiresAt,
                    });
                }
                break;
            }
            case "delete":
                appEventBus.emit(DEVICE_CREDENTIALS_CHANGED, { deviceId: String(change.documentKey._id) });
                break;
        }
    };

    const scheduleRestart = () => {
        if (closed || restartTimer) return;
        restartTimer = setTimeout(() => {
            restartTimer = null;
            start();
        }, RESTART_DELAY_MS);
    };

    const start = () => {
        if (closed) return;

        const stream = DeviceModel.watch<IDevice>(PIPELINE, { fullDocument: "updateLookup" });
        changeStream = stream;

        stream.on("change", handleChange);
        stream.on("error", (error: Error) => {
            logger.error(`Device change stream error, restarting in ${RESTART_DELAY_MS}ms: ${error.message}`);
            stream.close().catch(() => undefined);
            scheduleRestart();
        });

        logger.info("Device collection change stream initialized");
    };

    start();

    return {
        close: async () => {
            closed = true;
            if (restartTimer) {
                clearTimeout(restartTimer);
                restartTimer = null;
            }
            await changeStream?.close().catch(() => undefined);
        },
    };
}
