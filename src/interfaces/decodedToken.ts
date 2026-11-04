export interface DecodedToken {
    username: string;
    id: string;
    uuid: string;
    /** Version of the user's credentials when the token was issued; tokens predating it decode as 0. */
    tokenVersion: number;
    /** Guest status never changes without a new token version, so the claim can be trusted. */
    isGuest?: boolean;
    /** Expiry (seconds since epoch) set by the JWT library. */
    exp?: number;
    /** Set when the connection authenticated with a device token instead of a user JWT. */
    deviceId?: string;
    /** Hash of the device token this connection used, to tell it from a rotated one. */
    deviceTokenHash?: string;
}
