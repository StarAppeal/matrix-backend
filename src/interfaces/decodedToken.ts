export interface DecodedToken {
    username: string;
    id: string;
    uuid: string;
    /** Set when the connection authenticated with a device token instead of a user JWT. */
    deviceId?: string;
}
