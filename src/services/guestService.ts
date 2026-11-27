import crypto from "crypto";
import { GuestConfig } from "../config/config";
import { IUser, MatrixState } from "../db/models/user";
import { PasswordUtils } from "../utils/passwordUtils";
import { UserService } from "./db/UserService";
import { UsernameTakenError } from "./db/errors";
import { DeviceService, PAIRING_CODE_ALPHABET } from "./db/deviceService";
import { ApiKeyService } from "./db/apiKeyService";
import { UsageService } from "./db/usageService";
import { DEMO_LASTFM_USER } from "./demoMusic";
import { FALLBACK_GUEST_TIMEZONE, guestLocationFor } from "./guestLocation";
import logger from "../utils/logger";

export const GUEST_NAME_PREFIX = "Guest-";
export const DEMO_API_KEY_NAME = "Demo";
const GUEST_NAME_SUFFIX_LENGTH = 4;
const MAX_NAME_ATTEMPTS = 5;
const SEED_STATE: Partial<MatrixState> = {
    global: { mode: "tamagotchi", brightness: 50 },
    text: { text: "Hello!", align: "center", speed: 3, size: 3, color: [255, 255, 255] },
};

export type CreateGuestResult =
    | { ok: true; user: IUser; expiresAt: Date; apiKey: string; virtualDeviceId: string }
    | { ok: false; error: "GUEST_LIMIT_REACHED" };

export function isValidTimezone(timezone: string): boolean {
    try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
        return true;
    } catch {
        return false;
    }
}

export function generateGuestName(): string {
    let suffix = "";
    for (let i = 0; i < GUEST_NAME_SUFFIX_LENGTH; i++) {
        suffix += PAIRING_CODE_ALPHABET[crypto.randomInt(PAIRING_CODE_ALPHABET.length)];
    }
    return GUEST_NAME_PREFIX + suffix;
}

export class GuestService {
    private lastLimitReachedAt: number | null = null;

    constructor(
        private readonly config: GuestConfig,
        private readonly userService: UserService,
        private readonly deviceService: DeviceService,
        private readonly apiKeyService: ApiKeyService,
        private readonly usageService?: Pick<UsageService, "record">
    ) {}

    public get enabled(): boolean {
        return this.config.enabled;
    }

    public get ttlMs(): number {
        return this.config.ttlMs;
    }

    public limitReachedWithin(ms: number, now = Date.now()): boolean {
        return this.lastLimitReachedAt !== null && now - this.lastLimitReachedAt <= ms;
    }

    /** Creates a throwaway account with a virtual matrix and a demo API key. */
    public async createGuest(options: { timezone?: string } = {}): Promise<CreateGuestResult> {
        // Not atomic: concurrent requests can overshoot the limit slightly, which is fine for a soft cap
        if ((await this.userService.countActiveGuests()) >= this.config.maxActiveGuests) {
            this.lastLimitReachedAt = Date.now();
            logger.warn(`Guest limit of ${this.config.maxActiveGuests} active guests reached`);
            return { ok: false, error: "GUEST_LIMIT_REACHED" };
        }

        const timezone =
            options.timezone && isValidTimezone(options.timezone) ? options.timezone : FALLBACK_GUEST_TIMEZONE;
        const expiresAt = new Date(Date.now() + this.config.ttlMs);
        // Nobody ever logs in with it; it only satisfies the required field
        const password = await PasswordUtils.hashPassword(crypto.randomBytes(32).toString("base64url"));

        const created = await this.createWithFreeName({
            password,
            uuid: crypto.randomUUID(),
            config: { isVisible: false, isAdmin: false, isGuest: true },
            timezone,
            location: guestLocationFor(timezone),
            lastState: SEED_STATE,
            guestExpiresAt: expiresAt,
            lastFmUsername: this.config.lastFmUser ?? DEMO_LASTFM_USER,
        });

        let result: CreateGuestResult;
        try {
            result = await this.finishGuest(created.uuid, expiresAt);
        } catch (error) {
            // A half-made guest would hold a slot for the whole TTL; the cleanup job removes it
            await this.userService.expireGuest(created.uuid).catch(() => {});
            throw error;
        }

        await this.usageService?.record("guest_start");
        return result;
    }

    private async finishGuest(uuid: string, expiresAt: Date): Promise<CreateGuestResult> {
        // createUser returns a plain object without the `id` virtual that the token needs
        const user = await this.userService.getUserByUUID(uuid);
        if (!user) {
            throw new Error(`Guest ${uuid} vanished right after creation`);
        }

        const virtual = await this.deviceService.createVirtual(user.uuid);
        if (virtual.status === "limit_reached") {
            throw new Error(`Fresh guest ${user.uuid} already has the maximum number of devices`);
        }
        const key = await this.apiKeyService.create(user.uuid, DEMO_API_KEY_NAME);
        if (!key.ok) {
            throw new Error(`Could not create the demo API key for guest ${user.uuid}`);
        }

        return { ok: true, user, expiresAt, apiKey: key.token, virtualDeviceId: virtual.device.id };
    }

    private async createWithFreeName(payload: Omit<Parameters<UserService["createUser"]>[0], "name">) {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.userService.createUser({ ...payload, name: generateGuestName() });
            } catch (error) {
                if (!(error instanceof UsernameTakenError) || attempt >= MAX_NAME_ATTEMPTS) throw error;
            }
        }
    }
}
