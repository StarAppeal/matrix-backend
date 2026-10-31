import { EventEmitter } from "events";
import type { CurrentWeather } from "openweather-api-node";
import type { IUser, MatrixState } from "../db/models/user";
import type { MusicState } from "../interfaces/MusicState";
import type { TamagotchiPayload } from "../services/db/tamagotchiService";
import type { DeviceAction } from "../db/models/device";

export const USER_UPDATED_EVENT = "user:updated";
export const MUSIC_STATE_UPDATED_EVENT = "music:updated";
export const WEATHER_STATE_UPDATED_EVENT = "weather:updated";
export const TAMAGOTCHI_STATE_UPDATED_EVENT = "tamagotchi:updated";
export const PIXEL_FRAME_UPDATED_EVENT = "pixel:updated";
export const COMMAND_SEND_STATE = "command:send_state";
export const COMMAND_SEND_SETTINGS = "command:send_settings";

export const WEBSOCKET_CLIENT_DISCONNECTED = "websocket:client_disconnected";
export const WEBSOCKET_SUBSCRIBE_REQUEST = "websocket:subscribe_request";
export const WEBSOCKET_UNSUBSCRIBE_REQUEST = "websocket:unsubscribe_request";

export const DEVICE_CONNECTED = "device:connected";
export const DEVICE_DISCONNECTED = "device:disconnected";
export const DEVICE_CREDENTIALS_CHANGED = "device:credentials_changed";
export const DEVICE_ACTION_REQUESTED = "device:action_requested";

export interface SubscriptionRequest {
    uuid: string;
    topic: string;
    user: IUser;
    connectionId: number;
}

export interface SendStateCommand {
    uuid: string;
    state: MatrixState | undefined;
    oldState?: MatrixState;
    // Only this connection of the user, e.g. the initial state of a newly connected device.
    connectionId?: number;
    // Frame to send after a switch to pixel mode instead of the stored one.
    pixels?: Buffer;
}

export type AppEvents = {
    [USER_UPDATED_EVENT]: [user: IUser];
    [MUSIC_STATE_UPDATED_EVENT]: [event: { uuid: string; state: MusicState; connectionId?: number }];
    // connectionId narrows the update to one connection of each subscriber, used for single-subscriber resends.
    [WEATHER_STATE_UPDATED_EVENT]: [
        event: { weatherData: CurrentWeather | null; subscribers: string[]; connectionId?: number },
    ];
    [TAMAGOTCHI_STATE_UPDATED_EVENT]: [event: { uuid: string; payload: TamagotchiPayload; connectionId?: number }];
    [PIXEL_FRAME_UPDATED_EVENT]: [event: { uuid: string; pixels: Buffer }];
    [COMMAND_SEND_STATE]: [command: SendStateCommand];
    [COMMAND_SEND_SETTINGS]: [command: { uuid: string; connectionId?: number }];
    [WEBSOCKET_CLIENT_DISCONNECTED]: [event: { uuid: string; user: IUser; connectionId: number }];
    [WEBSOCKET_SUBSCRIBE_REQUEST]: [request: SubscriptionRequest];
    [WEBSOCKET_UNSUBSCRIBE_REQUEST]: [request: SubscriptionRequest];
    [DEVICE_CONNECTED]: [event: { deviceId: string }];
    [DEVICE_DISCONNECTED]: [event: { deviceId: string }];
    [DEVICE_CREDENTIALS_CHANGED]: [event: { deviceId: string; tokenHash?: string }];
    [DEVICE_ACTION_REQUESTED]: [event: { deviceId: string; action: DeviceAction; expiresAt: Date }];
};

export type AppEventName = keyof AppEvents;
export type AppEventPayload<K extends AppEventName> = AppEvents[K][0];

export const appEventBus = new EventEmitter<AppEvents>();
