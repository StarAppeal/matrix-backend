import { randomBytes } from "crypto";
import { ApiKeyModel, ApiScope, IApiKey } from "../../db/models/apiKey";
import { sha256Hex } from "../../utils/hash";

// Not "dev_": that is the device token prefix, and verifyClient would treat the key as one
export const API_KEY_PREFIX = "lmx_";
export const MAX_API_KEYS_PER_USER = 10;
const DISPLAY_PREFIX_LENGTH = API_KEY_PREFIX.length + 6;
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export interface ApiKeyPayload {
    id: string;
    name: string;
    prefix: string;
    scopes: ApiScope[];
    lastUsedAt?: Date;
    createdAt: Date;
}

export type CreateApiKeyResult =
    | { ok: true; key: ApiKeyPayload; token: string }
    | { ok: false; error: "LIMIT_REACHED" };

export class ApiKeyService {
    public static toPayload(key: IApiKey): ApiKeyPayload {
        return {
            id: String(key._id),
            name: key.name,
            prefix: key.prefix,
            scopes: key.scopes,
            lastUsedAt: key.lastUsedAt,
            createdAt: key.createdAt,
        };
    }

    public async listForUser(userUuid: string): Promise<IApiKey[]> {
        return await ApiKeyModel.find({ userUuid }).sort({ createdAt: -1 }).exec();
    }

    /** The plain token is only returned here; only its hash is stored. */
    public async create(userUuid: string, name: string): Promise<CreateApiKeyResult> {
        if ((await ApiKeyModel.countDocuments({ userUuid }).exec()) >= MAX_API_KEYS_PER_USER) {
            return { ok: false, error: "LIMIT_REACHED" };
        }

        const token = API_KEY_PREFIX + randomBytes(32).toString("base64url");
        const key = await ApiKeyModel.create({
            userUuid,
            name,
            prefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
            tokenHash: sha256Hex(token),
            scopes: ["display:write"],
        });

        // The check above is not atomic: concurrent requests can overshoot, so undo ours if they did
        if ((await ApiKeyModel.countDocuments({ userUuid }).exec()) > MAX_API_KEYS_PER_USER) {
            await ApiKeyModel.deleteOne({ _id: key._id }).exec();
            return { ok: false, error: "LIMIT_REACHED" };
        }
        return { ok: true, key: ApiKeyService.toPayload(key), token };
    }

    public async remove(userUuid: string, id: string): Promise<boolean> {
        const result = await ApiKeyModel.deleteOne({ _id: id, userUuid }).exec();
        return result.deletedCount > 0;
    }

    public async deleteAllForUser(userUuid: string): Promise<number> {
        const result = await ApiKeyModel.deleteMany({ userUuid }).exec();
        return result.deletedCount;
    }

    public async findByToken(token: string): Promise<IApiKey | null> {
        if (!token.startsWith(API_KEY_PREFIX)) return null;
        return await ApiKeyModel.findOne({ tokenHash: sha256Hex(token) }).exec();
    }

    /** Throttled, so a busy key doesn't cost a write per request. */
    public async touch(key: IApiKey): Promise<void> {
        const now = Date.now();
        if (key.lastUsedAt && now - key.lastUsedAt.getTime() < LAST_USED_WRITE_INTERVAL_MS) return;
        await ApiKeyModel.updateOne({ _id: key._id }, { $set: { lastUsedAt: new Date(now) } }).exec();
    }
}
