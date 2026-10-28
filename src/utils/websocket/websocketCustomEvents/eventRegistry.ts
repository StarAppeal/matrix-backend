import { ExtendedWebSocket } from "../../../interfaces/extendedWebsocket";

import { GetSettingsEvent } from "./getSettingsEvent";
import { GetStateEvent } from "./getStateEvent";
import { ErrorEvent } from "./errorEvent";
import { SubscribeEvent } from "./subscribeEvent";
import { UnsubscribeEvent } from "./unsubscribeEvent";

export const eventRegistry = [
    { factory: (ws: ExtendedWebSocket) => new GetStateEvent(ws) },
    { factory: (ws: ExtendedWebSocket) => new GetSettingsEvent(ws) },
    { factory: (ws: ExtendedWebSocket) => new SubscribeEvent(ws) },
    { factory: (ws: ExtendedWebSocket) => new UnsubscribeEvent(ws) },
    { factory: (ws: ExtendedWebSocket) => new ErrorEvent(ws) },
];

export type WebsocketEvent = ReturnType<(typeof eventRegistry)[number]["factory"]>;
