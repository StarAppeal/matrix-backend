import { DecodedToken } from "../interfaces/decodedToken";
import { DEVICE_TOKEN_PREFIX, DeviceService } from "../services/db/deviceService";
import { UserService } from "../services/db/UserService";
import { toTokenPayload } from "./tokenPayload";

export class DeviceAuthenticator {
    constructor(
        private readonly deviceService: DeviceService,
        private readonly userService: UserService
    ) {}

    public static isDeviceToken(token: string): boolean {
        return token.startsWith(DEVICE_TOKEN_PREFIX);
    }

    public async verifyToken(token: string): Promise<DecodedToken | null> {
        const device = await this.deviceService.findByToken(token);
        if (!device?.userUuid) return null;

        const user = await this.userService.getUserByUUID(device.userUuid);
        if (!user) return null;
        // Until the cleanup job deletes them, an expired guest's devices still exist
        if (user.guestExpiresAt && user.guestExpiresAt.getTime() <= Date.now()) return null;

        return { ...toTokenPayload(user), deviceId: device.id, deviceTokenHash: device.tokenHash };
    }
}
