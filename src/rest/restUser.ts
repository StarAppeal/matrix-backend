import express from "express";
import { PasswordUtils } from "../utils/passwordUtils";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody, validateParams } from "./middleware/validate";
import { badRequest, notFound, ok } from "./utils/responses";
import { isAdmin } from "./middleware/isAdmin";
import { passwordChangeLimiter } from "./middleware/rateLimit";
import { UserService } from "../services/db/UserService";
import { parseMatrixState } from "../db/models/user";
import logger from "../utils/logger";
import { LastFmApiService } from "../services/lastFmApiService";
import { OwmApiService } from "../services/owmApiService";
import { appEventBus, COMMAND_SEND_STATE } from "../utils/eventBus";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { AUTH_COOKIE_NAME, DAY_IN_MS } from "../config/constants";

const locationSchema = defineSchema({
    name: { required: true, validator: v.isString({ nonEmpty: true }) },
    lat: { required: true, validator: v.isNumber({ min: -90, max: 90 }) },
    lon: { required: true, validator: v.isNumber({ min: -180, max: 180 }) },
});

const lastFmUsernameSchema = defineSchema({
    username: { required: true, validator: v.isString({ nonEmpty: true }) },
});

const stateSchema = defineSchema({
    lastState: { required: true, validator: v.isObject({ nonEmpty: true }) },
});

const passwordSchema = defineSchema({
    currentPassword: { required: true, validator: v.isString({ nonEmpty: true }) },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    passwordConfirmation: { required: true, validator: v.isString({ nonEmpty: true }) },
});

export class RestUser {
    private readonly userService: UserService;
    private readonly lastFmApiService: LastFmApiService;
    private readonly owmApiService: OwmApiService;

    constructor(
        userService: UserService,
        lastFmApiService: LastFmApiService,
        owmApiService: OwmApiService,
        private readonly jwtAuthenticator: JwtAuthenticator
    ) {
        this.userService = userService;
        this.lastFmApiService = lastFmApiService;
        this.owmApiService = owmApiService;
    }

    public createRouter() {
        const router = express.Router();

        router.get(
            "/",
            isAdmin(this.userService),
            asyncHandler(async (_req, res) => {
                const users = await this.userService.getAllUsers();
                return ok(res, { users });
            })
        );

        router.get(
            "/me",
            asyncHandler(async (req, res) => {
                const user = await this.userService.getUserByUUID(req.payload.uuid);
                if (!user) {
                    return notFound(res, "User not found");
                }
                return ok(res, user);
            })
        );

        router.put(
            "/me/location",
            validateBody(locationSchema),
            asyncHandler(async (req, res) => {
                const { name, lat, lon } = bodyOf(req, locationSchema);

                //TODO: probably not saving timezone in database anymore, refactor it to determine it when needed (I guess?)
                const timezone = this.owmApiService.getTimezoneName(lat, lon);
                logger.info(`Determined timezone for coordinates (${lat}, ${lon}): ${timezone}`);

                const user = await this.userService.updateUserByUUID(req.payload.uuid, {
                    location: { name, lat, lon },
                    timezone,
                });

                return ok(res, user);
            })
        );

        router.put(
            "/me/lastFmUsername",
            validateBody(lastFmUsernameSchema),
            asyncHandler(async (req, res) => {
                const { username } = bodyOf(req, lastFmUsernameSchema);

                const isValid = await this.lastFmApiService.validateUsername(username);
                if (!isValid) {
                    return badRequest(res, "Invalid Last.fm username");
                }

                const user = await this.userService.updateUserByUUID(req.payload.uuid, {
                    lastFmUsername: username,
                });

                return ok(res, user);
            })
        );

        router.delete(
            "/me/lastFmUsername",
            asyncHandler(async (req, res) => {
                const updated = await this.userService.clearLastFmUsernameByUUID(req.payload.uuid);
                return ok(res, { user: updated });
            })
        );

        router.put(
            "/me/state",
            validateBody(stateSchema),
            asyncHandler(async (req, res) => {
                const parsed = parseMatrixState(bodyOf(req, stateSchema).lastState);
                if ("error" in parsed) {
                    return badRequest(res, `Invalid state: ${parsed.error}`, {
                        field: "lastState",
                        code: "INVALID_STATE",
                    });
                }
                const lastState = parsed.state;

                const user = await this.userService.getUserByUUID(req.payload.uuid);
                if (!user) {
                    return notFound(res, "User not found");
                }

                const oldState = user.lastState;
                const updated = await this.userService.updateUserByUUID(req.payload.uuid, { lastState });

                appEventBus.emit(COMMAND_SEND_STATE, {
                    uuid: req.payload.uuid,
                    state: updated?.lastState,
                    oldState,
                });

                return ok(res, { message: "State updated successfully." });
            })
        );

        router.put(
            "/me/password",
            passwordChangeLimiter,
            validateBody(passwordSchema),
            asyncHandler(async (req, res) => {
                const { currentPassword, password, passwordConfirmation } = bodyOf(req, passwordSchema);

                if (password !== passwordConfirmation) {
                    return badRequest(res, "Passwords do not match", undefined, "PASSWORD_MISMATCH");
                }

                const passwordValidation = PasswordUtils.validatePassword(password);
                if (!passwordValidation.valid) {
                    return badRequest(
                        res,
                        passwordValidation.message ?? "Invalid password",
                        undefined,
                        passwordValidation.code
                    );
                }

                const user = await this.userService.getUserAuthByUUID(req.payload.uuid);
                if (!user?.password) {
                    return notFound(res, "User not found");
                }

                const currentPasswordValid = await PasswordUtils.comparePassword(currentPassword, user.password);
                if (!currentPasswordValid) {
                    return badRequest(
                        res,
                        "Current password is incorrect",
                        { field: "currentPassword", code: "INVALID_CURRENT_PASSWORD" },
                        "INVALID_CURRENT_PASSWORD"
                    );
                }

                const newPassword = await PasswordUtils.hashPassword(password);

                // Other devices are logged out; this one gets a fresh token with the remaining lifetime
                const tokenVersion = await this.userService.changePassword(req.payload.uuid, newPassword);
                if (tokenVersion === null) {
                    return notFound(res, "User not found");
                }
                const remainingMs = req.payload.exp ? Math.max(req.payload.exp * 1000 - Date.now(), 0) : DAY_IN_MS;
                const token = this.jwtAuthenticator.generateToken(
                    {
                        uuid: req.payload.uuid,
                        username: req.payload.username,
                        id: req.payload.id,
                        tokenVersion,
                    },
                    remainingMs
                );
                res.cookie(AUTH_COOKIE_NAME, token, {
                    httpOnly: true,
                    secure: process.env.NODE_ENV === "production",
                    sameSite: "lax",
                    maxAge: remainingMs,
                });
                return ok(res, { message: "Password changed successfully", token });
            })
        );

        router.get(
            "/:id",
            isAdmin(this.userService),
            validateParams({
                id: { required: true, validator: v.isObjectId() },
            }),
            asyncHandler(async (req, res) => {
                const id = req.params.id;
                const user = await this.userService.getUserById(id);

                if (!user) {
                    return notFound(res, `Unable to find matching document with id: ${id}`);
                }
                return ok(res, user);
            })
        );

        return router;
    }
}
