import { createHash, randomBytes, randomInt } from "crypto";
import { isValidObjectId } from "mongoose";
import { DeviceAction, DeviceModel, IDevice } from "../../db/models/device";

export const DEVICE_TOKEN_PREFIX = "dev_";
export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
export const DEVICE_ACTION_TTL_MS = 2 * 60 * 1000;

// No 0/O/1/I, so codes read off the matrix can't be mistyped.
const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const PAIRING_CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 5;

export type PairingPollResult =
    | { status: "unknown" }
    | { status: "expired" }
    | { status: "pending"; expiresIn: number }
    | { status: "paired"; token: string };

export type DeviceActionResult = "requested" | "not_found" | "offline";

export interface DevicePayload {
    id: string;
    name: string;
    hardwareId?: string;
    online: boolean;
    lastSeenAt?: Date;
    firmwareVersion?: string;
    pairedAt?: Date;
}

const UNPAIR = { userUuid: "", tokenHash: "", pairedAt: "", pendingAction: "" };

export const hashSecret = (value: string) => createHash("sha256").update(value).digest("hex");

export function generatePairingCode(): string {
    let code = "";
    for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
        code += PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)];
    }
    return code;
}

export const formatPairingCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export const normalizePairingCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");

const isDuplicatePairingCode = (error: unknown) => {
    const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
    return mongoError?.code === 11000 && !!mongoError.keyPattern?.pairingCode;
};

export class DeviceService {
    public static toPayload(device: IDevice): DevicePayload {
        return {
            id: device.id,
            name: device.name,
            hardwareId: device.hardwareId,
            online: device.online,
            lastSeenAt: device.lastSeenAt,
            firmwareVersion: device.firmwareVersion,
            pairedAt: device.pairedAt,
        };
    }

    public async startPairing(
        secret: string,
        info: { hardwareId?: string; firmwareVersion?: string } = {}
    ): Promise<{ code: string; expiresIn: number }> {
        const secretHash = hashSecret(secret);
        const details = {
            ...(info.hardwareId !== undefined && { hardwareId: info.hardwareId }),
            ...(info.firmwareVersion !== undefined && { firmwareVersion: info.firmwareVersion }),
        };

        for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
            const code = generatePairingCode();
            try {
                await DeviceModel.findOneAndUpdate(
                    { secretHash },
                    {
                        $set: {
                            pairingCode: code,
                            pairingExpiresAt: new Date(Date.now() + PAIRING_CODE_TTL_MS),
                            ...details,
                        },
                        $unset: UNPAIR,
                    },
                    { upsert: true, new: true }
                ).exec();
                return { code: formatPairingCode(code), expiresIn: PAIRING_CODE_TTL_MS / 1000 };
            } catch (error) {
                if (!isDuplicatePairingCode(error)) throw error;
            }
        }
        throw new Error("Could not allocate a unique pairing code");
    }

    public async pollPairing(secret: string): Promise<PairingPollResult> {
        const device = await DeviceModel.findOne({ secretHash: hashSecret(secret) }).exec();
        if (!device) return { status: "unknown" };

        if (device.userUuid) {
            // A token is handed out until the device first connects with one; that keeps a lost poll
            // response retryable. Afterwards a poll would rotate the token and kick the live connection.
            const connectedSincePairing =
                !!device.lastSeenAt && !!device.pairedAt && device.lastSeenAt >= device.pairedAt;
            if (connectedSincePairing) return { status: "expired" };

            const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
            await DeviceModel.updateOne(
                { _id: device._id, userUuid: device.userUuid },
                { $set: { tokenHash: hashSecret(token) } }
            ).exec();
            return { status: "paired", token };
        }

        const remainingMs = (device.pairingExpiresAt?.getTime() ?? 0) - Date.now();
        if (!device.pairingCode || remainingMs <= 0) return { status: "expired" };
        return { status: "pending", expiresIn: Math.ceil(remainingMs / 1000) };
    }

    public async pairWithCode(userUuid: string, code: string, name?: string): Promise<IDevice | null> {
        const normalized = normalizePairingCode(code);
        if (normalized.length !== PAIRING_CODE_LENGTH) return null;

        const device = await DeviceModel.findOneAndUpdate(
            { pairingCode: normalized, pairingExpiresAt: { $gt: new Date() }, userUuid: null },
            {
                $set: { userUuid, pairedAt: new Date(), ...(name && { name }) },
                $unset: { pairingCode: "", pairingExpiresAt: "" },
            },
            { new: true }
        ).exec();
        if (!device) return null;

        await DeviceModel.updateMany({ userUuid, _id: { $ne: device._id } }, { $unset: UNPAIR }).exec();
        return device;
    }

    public async findByToken(token: string): Promise<IDevice | null> {
        if (!token.startsWith(DEVICE_TOKEN_PREFIX)) return null;
        return await DeviceModel.findOne({ tokenHash: hashSecret(token), userUuid: { $ne: null } }).exec();
    }

    public async listForUser(userUuid: string): Promise<IDevice[]> {
        return await DeviceModel.find({ userUuid }).sort({ pairedAt: -1 }).exec();
    }

    public async rename(userUuid: string, id: string, name: string): Promise<IDevice | null> {
        if (!isValidObjectId(id)) return null;
        return await DeviceModel.findOneAndUpdate({ _id: id, userUuid }, { $set: { name } }, { new: true }).exec();
    }

    public async unpair(userUuid: string, id: string): Promise<boolean> {
        if (!isValidObjectId(id)) return false;
        // The close of its websocket marks it offline too; this keeps the document right even if that never runs
        const result = await DeviceModel.updateOne(
            { _id: id, userUuid },
            { $unset: UNPAIR, $set: { online: false } }
        ).exec();
        return result.matchedCount > 0;
    }

    public async requestAction(userUuid: string, id: string, action: DeviceAction): Promise<DeviceActionResult> {
        if (!isValidObjectId(id)) return "not_found";
        const device = await DeviceModel.findOne({ _id: id, userUuid }).exec();
        if (!device) return "not_found";
        // Queued actions expire quickly; an offline device must not wipe its WiFi days later.
        if (!device.online) return "offline";

        await DeviceModel.updateOne(
            { _id: id },
            { $set: { pendingAction: { action, expiresAt: new Date(Date.now() + DEVICE_ACTION_TTL_MS) } } }
        ).exec();
        return "requested";
    }

    public async clearPendingAction(id: string): Promise<void> {
        await DeviceModel.updateOne({ _id: id }, { $unset: { pendingAction: "" } }).exec();
    }

    public async markOnline(id: string): Promise<IDevice | null> {
        return await DeviceModel.findByIdAndUpdate(
            id,
            { $set: { online: true, lastSeenAt: new Date() } },
            { new: true }
        ).exec();
    }

    public async markOffline(id: string): Promise<void> {
        await DeviceModel.updateOne({ _id: id }, { $set: { online: false, lastSeenAt: new Date() } }).exec();
    }

    public async markAllOffline(): Promise<void> {
        await DeviceModel.updateMany({ online: true }, { $set: { online: false } }).exec();
    }
}
