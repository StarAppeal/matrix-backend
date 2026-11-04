import { randomBytes, randomInt } from "crypto";
import { sha256Hex } from "../../utils/hash";
import { isValidObjectId } from "mongoose";
import { DeviceAction, DeviceKind, DeviceModel, IDevice } from "../../db/models/device";

export const DEVICE_TOKEN_PREFIX = "dev_";
export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
export const DEVICE_ACTION_TTL_MS = 2 * 60 * 1000;
export const MAX_DEVICES_PER_USER = 10;
export const VIRTUAL_DEVICE_NAME = "Virtuelle Matrix";

// No 0/O/1/I, so codes read off the matrix can't be mistyped.
export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const PAIRING_CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 5;

export type PairingPollResult =
    | { status: "unknown" }
    | { status: "expired" }
    | { status: "pending"; expiresIn: number }
    | { status: "paired"; token: string };

export type DeviceActionResult = "requested" | "not_found" | "offline";

export type PairWithCodeResult =
    | { status: "paired"; device: IDevice }
    | { status: "invalid_code" }
    | { status: "limit_reached" };

export type CreateVirtualResult = { status: "created" | "existing"; device: IDevice } | { status: "limit_reached" };

export interface DevicePayload {
    id: string;
    kind: DeviceKind;
    name: string;
    hardwareId?: string;
    online: boolean;
    lastSeenAt?: Date;
    firmwareVersion?: string;
    pairedAt?: Date;
}

const UNPAIR = { userUuid: "", tokenHash: "", pairedAt: "", pendingAction: "" };

export function generatePairingCode(): string {
    let code = "";
    for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
        code += PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)];
    }
    return code;
}

export const formatPairingCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export const normalizePairingCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");

const isDuplicateKey = (error: unknown, key: string) => {
    const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
    return mongoError?.code === 11000 && !!mongoError.keyPattern?.[key];
};

const generateDeviceToken = () => DEVICE_TOKEN_PREFIX + randomBytes(32).toString("base64url");

export class DeviceService {
    public static toPayload(device: IDevice): DevicePayload {
        return {
            id: device.id,
            kind: device.kind,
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
        const secretHash = sha256Hex(secret);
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
                if (!isDuplicateKey(error, "pairingCode")) throw error;
            }
        }
        throw new Error("Could not allocate a unique pairing code");
    }

    public async pollPairing(secret: string): Promise<PairingPollResult> {
        const device = await DeviceModel.findOne({ secretHash: sha256Hex(secret) }).exec();
        if (!device) return { status: "unknown" };

        if (device.userUuid) {
            const connectedSincePairing =
                !!device.lastConnectedAt && !!device.pairedAt && device.lastConnectedAt >= device.pairedAt;
            if (connectedSincePairing) return { status: "expired" };

            const token = generateDeviceToken();
            await DeviceModel.updateOne(
                { _id: device._id, userUuid: device.userUuid },
                { $set: { tokenHash: sha256Hex(token) } }
            ).exec();
            return { status: "paired", token };
        }

        const remainingMs = (device.pairingExpiresAt?.getTime() ?? 0) - Date.now();
        if (!device.pairingCode || remainingMs <= 0) return { status: "expired" };
        return { status: "pending", expiresIn: Math.ceil(remainingMs / 1000) };
    }

    public async pairWithCode(userUuid: string, code: string, name?: string): Promise<PairWithCodeResult> {
        const normalized = normalizePairingCode(code);
        if (normalized.length !== PAIRING_CODE_LENGTH) return { status: "invalid_code" };

        // Concurrent pairings can pass this check together; the limit only guards against runaway counts.
        const pairedCount = await DeviceModel.countDocuments({ userUuid }).exec();
        if (pairedCount >= MAX_DEVICES_PER_USER) return { status: "limit_reached" };

        const device = await DeviceModel.findOneAndUpdate(
            { pairingCode: normalized, pairingExpiresAt: { $gt: new Date() }, userUuid: null },
            {
                $set: { userUuid, pairedAt: new Date(), ...(name && { name }) },
                $unset: { pairingCode: "", pairingExpiresAt: "" },
            },
            { new: true }
        ).exec();
        return device ? { status: "paired", device } : { status: "invalid_code" };
    }

    public async createVirtual(userUuid: string, name = VIRTUAL_DEVICE_NAME): Promise<CreateVirtualResult> {
        const existing = await DeviceModel.findOne({ userUuid, kind: "virtual" }).exec();
        if (existing) return { status: "existing", device: existing };

        const pairedCount = await DeviceModel.countDocuments({ userUuid }).exec();
        if (pairedCount >= MAX_DEVICES_PER_USER) return { status: "limit_reached" };

        try {
            const device = await DeviceModel.create({
                kind: "virtual",
                // Virtual devices never pair, but secretHash is required and unique.
                secretHash: sha256Hex(randomBytes(32).toString("base64url")),
                userUuid,
                name,
                pairedAt: new Date(),
            });
            return { status: "created", device };
        } catch (error) {
            if (!isDuplicateKey(error, "kind")) throw error;
            const device = await DeviceModel.findOne({ userUuid, kind: "virtual" }).exec();
            if (!device) throw error;
            return { status: "existing", device };
        }
    }

    /** Rotates the token, which closes the connection of a running session (see deviceWatch). */
    public async startVirtualSession(userUuid: string, id: string): Promise<string | null> {
        if (!isValidObjectId(id)) return null;
        const token = generateDeviceToken();
        const result = await DeviceModel.updateOne(
            { _id: id, userUuid, kind: "virtual" },
            { $set: { tokenHash: sha256Hex(token) } }
        ).exec();
        return result.matchedCount > 0 ? token : null;
    }

    public async findByToken(token: string): Promise<IDevice | null> {
        if (!token.startsWith(DEVICE_TOKEN_PREFIX)) return null;
        return await DeviceModel.findOne({ tokenHash: sha256Hex(token), userUuid: { $ne: null } }).exec();
    }

    public async listForUser(userUuid: string): Promise<IDevice[]> {
        return await DeviceModel.find({ userUuid }).sort({ pairedAt: -1 }).exec();
    }

    public async hasOnlineDevice(userUuid: string): Promise<boolean> {
        return (await DeviceModel.exists({ userUuid, online: true }).exec()) !== null;
    }

    public async rename(userUuid: string, id: string, name: string): Promise<IDevice | null> {
        if (!isValidObjectId(id)) return null;
        return await DeviceModel.findOneAndUpdate({ _id: id, userUuid }, { $set: { name } }, { new: true }).exec();
    }

    /** Virtual devices are deleted instead, an unpaired one could never be claimed again. */
    public async unpair(userUuid: string, id: string): Promise<boolean> {
        if (!isValidObjectId(id)) return false;
        const deleted = await DeviceModel.deleteOne({ _id: id, userUuid, kind: "virtual" }).exec();
        if (deleted.deletedCount > 0) return true;

        const result = await DeviceModel.updateOne(
            { _id: id, userUuid, kind: { $ne: "virtual" } },
            { $unset: UNPAIR, $set: { online: false } }
        ).exec();
        return result.matchedCount > 0;
    }

    /** Deleting the documents also closes their sockets (see deviceWatch). */
    public async deleteAllForUser(userUuid: string): Promise<number> {
        const result = await DeviceModel.deleteMany({ userUuid }).exec();
        return result.deletedCount;
    }

    public async requestAction(userUuid: string, id: string, action: DeviceAction): Promise<DeviceActionResult> {
        if (!isValidObjectId(id)) return "not_found";
        const device = await DeviceModel.findOne({ _id: id, userUuid, kind: { $ne: "virtual" } }).exec();
        if (!device) return "not_found";
        // Queued actions expire quickly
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
        const now = new Date();
        return await DeviceModel.findByIdAndUpdate(
            id,
            { $set: { online: true, lastSeenAt: now, lastConnectedAt: now } },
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
