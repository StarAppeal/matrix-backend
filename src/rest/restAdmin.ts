import express from "express";
import crypto from "crypto";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody, validateParams } from "./middleware/validate";
import { badRequest, conflict, created, internalError, notFound, ok } from "./utils/responses";
import { isAdmin } from "./middleware/isAdmin";
import { UserService } from "../services/db/UserService";
import { ExtendedWebSocketServer } from "../websocket/server";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { PasswordUtils } from "../utils/passwordUtils";
import { createAccount } from "../services/accountService";
import { IUser } from "../db/models/user";
import { toTokenPayload } from "../utils/tokenPayload";
import { TamagotchiService } from "../services/db/tamagotchiService";
import { AccountDeletionService } from "../services/accountDeletion";
import { UsageService } from "../services/db/usageService";
import { auditLog } from "./middleware/auditLog";
import { MAX_LASTFM_USERNAME_LENGTH, MAX_TIMEZONE_LENGTH, MAX_USERNAME_LENGTH, MONTH_IN_MS } from "../config/constants";

function generateRandomPassword(length = 12): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%&";
    return Array.from(crypto.randomBytes(length))
        .map((b) => chars[b % chars.length])
        .join("");
}

const createUserSchema = defineSchema({
    username: {
        required: true,
        validator: v.isString({ nonEmpty: true, min: 3, max: MAX_USERNAME_LENGTH, singleLine: true }),
    },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    timezone: { required: true, validator: v.isString({ nonEmpty: true, max: MAX_TIMEZONE_LENGTH }) },
    location: { required: true, validator: v.isLocation() },
    isAdmin: { required: false, validator: v.isBoolean() },
    isVisible: { required: false, validator: v.isBoolean() },
});

const updateUserSchema = defineSchema({
    name: {
        required: false,
        validator: v.isString({ nonEmpty: true, min: 3, max: MAX_USERNAME_LENGTH, singleLine: true }),
    },
    timezone: { required: false, validator: v.isString({ nonEmpty: true, max: MAX_TIMEZONE_LENGTH }) },
    location: { required: false, validator: v.isLocation() },
    lastFmUsername: {
        required: false,
        validator: v.isString({ nonEmpty: true, max: MAX_LASTFM_USERNAME_LENGTH, singleLine: true }),
    },
});

const updateConfigSchema = defineSchema({
    isAdmin: { required: false, validator: v.isBoolean() },
    isVisible: { required: false, validator: v.isBoolean() },
});

const updateStatsSchema = defineSchema({
    hunger: { required: false, validator: v.isNumber() },
    happiness: { required: false, validator: v.isNumber() },
    hygiene: { required: false, validator: v.isNumber() },
    energy: { required: false, validator: v.isNumber() },
});

export class RestAdmin {
    constructor(
        private readonly userService: UserService,
        private readonly jwtAuthenticator: JwtAuthenticator,
        private readonly tamagotchiService: TamagotchiService,
        private readonly webSocketServer: ExtendedWebSocketServer,
        private readonly accountDeletion: Pick<AccountDeletionService, "hardDeleteUser">,
        private readonly usageService: Pick<UsageService, "summary">
    ) {}

    public createRouter() {
        const router = express.Router();

        //TODO: evaluate if its better to have it in server.ts
        router.use(isAdmin(this.userService));
        router.use(auditLog);

        router.get(
            "/stats",
            asyncHandler(async (_req, res) => {
                const [totalUsers, deletedUsers, admins, activeGuests] = await Promise.all([
                    this.userService.countUsers(),
                    this.userService.countDeletedUsers(),
                    this.userService.countAdmins(),
                    this.userService.countActiveGuests(),
                ]);

                const activeConnections = this.webSocketServer.getConnectedClients().size;

                return ok(res, {
                    totalUsers,
                    deletedUsers,
                    admins,
                    activeGuests,
                    activeConnections,
                });
            })
        );

        router.get(
            "/usage",
            asyncHandler(async (_req, res) => {
                return ok(res, await this.usageService.summary());
            })
        );

        router.get(
            "/users",
            asyncHandler(async (_req, res) => {
                const users = await this.userService.getAllUsersIncludingDeleted();
                return ok(res, { users });
            })
        );

        router.post(
            "/users",
            validateBody(createUserSchema),
            asyncHandler(async (req, res) => {
                const {
                    username,
                    password,
                    timezone,
                    location,
                    isAdmin: admin,
                    isVisible,
                } = bodyOf(req, createUserSchema);

                const result = await createAccount(this.userService, {
                    username,
                    password,
                    timezone,
                    location,
                    config: {
                        isAdmin: admin ?? false,
                        isVisible: isVisible ?? false,
                    },
                });

                if (result.ok) {
                    return created(res, { user: result.user });
                }
                if (result.error === "USERNAME_TAKEN") {
                    return conflict(res, result.message, { field: "username", code: result.error }, result.error);
                }
                return badRequest(
                    res,
                    result.message,
                    { field: "password", code: result.error },
                    result.code ?? result.error
                );
            })
        );

        router.get(
            "/users/:id",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const user = await this.userService.getUserById(req.params.id);
                if (!user) return notFound(res, "User not found");
                return ok(res, { user });
            })
        );

        router.put(
            "/users/:id",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            validateBody(updateUserSchema),
            asyncHandler(async (req, res) => {
                const { name, timezone, location, lastFmUsername } = bodyOf(req, updateUserSchema);

                const updates: Partial<IUser> = {
                    ...(name !== undefined && { name }),
                    ...(timezone !== undefined && { timezone }),
                    ...(location !== undefined && { location }),
                    ...(lastFmUsername !== undefined && { lastFmUsername }),
                };

                const user = await this.userService.updateUserById(req.params.id, updates);
                if (!user) return notFound(res, "User not found");
                return ok(res, { user });
            })
        );

        router.put(
            "/users/:id/config",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            validateBody(updateConfigSchema),
            asyncHandler(async (req, res) => {
                const existing = await this.userService.getUserById(req.params.id);
                if (!existing) return notFound(res, "User not found");

                const { isAdmin: admin, isVisible } = bodyOf(req, updateConfigSchema);

                const config = {
                    isAdmin: admin ?? existing.config.isAdmin,
                    isVisible: isVisible ?? existing.config.isVisible,
                };

                const user = await this.userService.updateUserById(req.params.id, { config });
                return ok(res, { user });
            })
        );

        router.post(
            "/users/:id/reset-password",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const existing = await this.userService.getUserById(req.params.id);
                if (!existing) return notFound(res, "User not found");

                const tempPassword = generateRandomPassword();
                const hashedPassword = await PasswordUtils.hashPassword(tempPassword);

                if (!(await this.userService.changePassword(existing.uuid, hashedPassword))) {
                    return notFound(res, "User not found");
                }

                return ok(res, { tempPassword });
            })
        );

        router.post(
            "/users/:id/token",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const user = await this.userService.getUserById(req.params.id);
                if (!user) return notFound(res, "User not found");

                const token = this.jwtAuthenticator.generateToken(toTokenPayload(user), MONTH_IN_MS);

                return ok(res, { token });
            })
        );

        router.delete(
            "/users/:id",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const existing = await this.userService.getUserById(req.params.id);
                if (!existing) return notFound(res, "User not found");

                const user = await this.userService.softDeleteUser(req.params.id);
                return ok(res, { user });
            })
        );

        router.post(
            "/users/:id/restore",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const user = await this.userService.restoreUser(req.params.id);
                if (!user) return notFound(res, "User not found");
                return ok(res, { user });
            })
        );

        // Only soft-deleted users, so a slip in the dashboard can't wipe an active account
        router.post(
            "/users/:id/purge",
            validateParams({ id: { required: true, validator: v.isObjectId() } }),
            asyncHandler(async (req, res) => {
                const user = await this.userService.getDeletedUserById(req.params.id);
                if (!user) return notFound(res, "Deleted user not found");

                const purged = await this.accountDeletion.hardDeleteUser(user.uuid);
                if (!purged) return internalError(res, "Some files could not be deleted, try again");
                return ok(res, { uuid: user.uuid });
            })
        );

        router.get(
            "/websocket/clients",
            asyncHandler(async (_req, res) => {
                const clients = Array.from(this.webSocketServer.getConnectedClients()).map(
                    ({ payload: { deviceTokenHash: _deviceTokenHash, ...payload } }) => payload
                );
                return ok(res, { clients });
            })
        );

        router.get(
            "/tamagotchis",
            asyncHandler(async (_req, res) => {
                const tamagotchis = await this.tamagotchiService.getAllTamagotchis();
                return ok(res, { tamagotchis });
            })
        );

        router.post(
            "/tamagotchis/:uuid/revive",
            validateParams({ uuid: { required: true, validator: v.isString() } }),
            asyncHandler(async (req, res) => {
                const tamagotchi = await this.tamagotchiService.revive(req.params.uuid);
                return ok(res, { tamagotchi });
            })
        );

        router.put(
            "/tamagotchis/:uuid",
            validateParams({ uuid: { required: true, validator: v.isString() } }),
            validateBody(updateStatsSchema),
            asyncHandler(async (req, res) => {
                const stats = bodyOf(req, updateStatsSchema);
                const tamagotchi = await this.tamagotchiService.updateStats(req.params.uuid, stats);
                return ok(res, { tamagotchi });
            })
        );

        return router;
    }
}
