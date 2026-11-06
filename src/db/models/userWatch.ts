import { IUser, UserModel } from "./user";
import { appEventBus, USER_UPDATED_EVENT } from "../../utils/eventBus";
import logger from "../../utils/logger";
import type { ChangeStream, ChangeStreamDocument } from "mongodb";

const RESTART_DELAY_MS = 5000;

// Never let the password hash leave the DB layer via the event bus.
const PIPELINE = [{ $project: { "fullDocument.password": 0, "updateDescription.updatedFields.password": 0 } }];

export function watchUserChanges(): { close: () => Promise<void> } {
    let changeStream: ChangeStream<IUser> | null = null;
    let restartTimer: NodeJS.Timeout | null = null;
    let closed = false;

    const handleChange = (change: ChangeStreamDocument<IUser>) => {
        switch (change.operationType) {
            case "update": {
                const updatedFields = change.updateDescription?.updatedFields || {};

                const updatedKeys = Object.keys(updatedFields);
                const onlyStateChanged =
                    updatedKeys.length > 0 && updatedKeys.every((key) => key.startsWith("lastState"));

                if (onlyStateChanged) {
                    return;
                }

                if (change.fullDocument) {
                    appEventBus.emit(USER_UPDATED_EVENT, change.fullDocument);
                }
                break;
            }
            case "replace":
                if (change.fullDocument) {
                    appEventBus.emit(USER_UPDATED_EVENT, change.fullDocument);
                }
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

        const stream = UserModel.watch<IUser>(PIPELINE, { fullDocument: "updateLookup" });
        changeStream = stream;

        stream.on("change", handleChange);
        stream.on("error", (error: Error) => {
            logger.error(`User change stream error, restarting in ${RESTART_DELAY_MS}ms: ${error.message}`);
            stream.close().catch(() => undefined);
            scheduleRestart();
        });

        logger.info("User collection change stream initialized - watching for database updates");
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
