import express from "express";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { PasswordUtils } from "../utils/passwordUtils";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, validateBody, v } from "./middleware/validate";
import { ok, badRequest, unauthorized, created, conflict, notFound, serviceUnavailable } from "./utils/responses";
import { UserService } from "../services/db/UserService";
import { createAccount } from "../services/accountService";
import { toTokenPayload } from "../utils/tokenPayload";
import { authenticateJwt } from "./middleware/authenticateJwt";
import { extractTokenFromCookie } from "./middleware/extractTokenFromCookie";
import { setAuthCookie } from "./utils/authCookie";
import { extractBearerToken } from "../utils/bearerToken";
import { guestDailyLimiter, guestLimiter, loginFailureLimiter } from "./middleware/rateLimit";
import { GuestService } from "../services/guestService";
import {
    AUTH_COOKIE_NAME,
    DAY_IN_MS,
    MAX_TIMEZONE_LENGTH,
    MAX_USERNAME_LENGTH,
    MONTH_IN_MS,
    SHORT_LIVED_TOKEN_TTL_MS,
} from "../config/constants";

// Compared against when the user is unknown, so the response time doesn't reveal which names exist
const DUMMY_PASSWORD_HASH = "$2b$10$GgXH1F.anHsdFUmmpJWYRetBOte2rdY5IjWm31pxQbzutB9qR62rG";

const registerSchema = defineSchema({
    username: {
        required: true,
        validator: v.isString({ nonEmpty: true, min: 3, max: MAX_USERNAME_LENGTH, singleLine: true }),
    },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    timezone: { required: true, validator: v.isString({ nonEmpty: true, max: MAX_TIMEZONE_LENGTH }) },
    location: { required: true, validator: v.isLocation() },
});

const guestSchema = defineSchema({
    timezone: { required: false, validator: v.isString({ nonEmpty: true, max: MAX_TIMEZONE_LENGTH }) },
});

const loginSchema = defineSchema({
    username: { required: true, validator: v.isString({ nonEmpty: true }) },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    stayLoggedIn: { required: false, validator: v.isBoolean() },
});

export class RestAuth {
    private readonly userService: UserService;
    private readonly jwtAuthenticator: JwtAuthenticator;

    constructor(
        userService: UserService,
        jwtAuthenticator: JwtAuthenticator,
        private readonly guestService?: GuestService,
        private readonly registrationEnabled = false
    ) {
        this.userService = userService;
        this.jwtAuthenticator = jwtAuthenticator;
    }

    public createRouter() {
        const router = express.Router();

        router.post(
            "/register",
            (_req, res, next) => (this.registrationEnabled ? next() : notFound(res)),
            validateBody(registerSchema),
            asyncHandler(async (req, res) => {
                const { username, password, timezone, location } = bodyOf(req, registerSchema);

                const result = await createAccount(this.userService, {
                    username,
                    password,
                    timezone,
                    location,
                    config: { isVisible: false, isAdmin: false },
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

        router.post(
            "/login",
            loginFailureLimiter,
            validateBody(loginSchema),
            asyncHandler(async (req, res) => {
                const { username, password, stayLoggedIn } = bodyOf(req, loginSchema);
                const user = await this.userService.getUserAuthByName(username);

                if (!user) {
                    await PasswordUtils.comparePassword(password, DUMMY_PASSWORD_HASH);
                    return unauthorized(res, "Invalid credentials", undefined, "INVALID_CREDENTIALS");
                }

                const isValid = await PasswordUtils.comparePassword(password, user.password!);
                // Guests have a random password nobody knows; refuse them explicitly anyway
                if (!isValid || user.config?.isGuest) {
                    return unauthorized(res, "Invalid credentials", undefined, "INVALID_CREDENTIALS");
                }

                const tokenAgeMs = stayLoggedIn ? MONTH_IN_MS : DAY_IN_MS;

                const jwtToken = this.jwtAuthenticator.generateToken(toTokenPayload(user), tokenAgeMs);

                setAuthCookie(res, jwtToken, tokenAgeMs);

                return ok(res, { token: jwtToken });
            })
        );

        router.post(
            "/guest",
            guestLimiter,
            guestDailyLimiter,
            validateBody(guestSchema),
            asyncHandler(async (req, res) => {
                const guestService = this.guestService;
                if (!guestService?.enabled) {
                    return notFound(res);
                }

                // The body is optional, Express 5 leaves req.body undefined without one.
                const timezone = bodyOf(req, guestSchema)?.timezone;
                const result = await guestService.createGuest({ timezone });
                if (!result.ok) {
                    return serviceUnavailable(
                        res,
                        "Too many active guests, please try again later",
                        undefined,
                        result.error
                    );
                }

                const ttlMs = result.expiresAt.getTime() - Date.now();
                const token = this.jwtAuthenticator.generateToken(toTokenPayload(result.user), ttlMs);
                setAuthCookie(res, token, ttlMs);

                return created(res, { token, expiresAt: result.expiresAt, apiKey: result.apiKey });
            })
        );

        router.post(
            "/logout",
            extractTokenFromCookie,
            asyncHandler(async (req, res) => {
                // Ending a demo frees its slot right away instead of after the TTL
                const decoded = this.jwtAuthenticator.verifyToken(extractBearerToken(req.headers.authorization));
                if (decoded?.isGuest) {
                    await this.userService.expireGuest(decoded.uuid);
                }
                res.clearCookie(AUTH_COOKIE_NAME);
                return ok(res, { message: "Successfully logged out" });
            })
        );

        router.get(
            "/token",
            extractTokenFromCookie,
            authenticateJwt(this.jwtAuthenticator, this.userService),
            asyncHandler(async (req, res) => {
                const payload = req.payload;

                const jwtToken = this.jwtAuthenticator.generateToken(
                    {
                        uuid: payload.uuid,
                        username: payload.username,
                        id: payload.id,
                        tokenVersion: payload.tokenVersion,
                        ...(payload.isGuest && { isGuest: true }),
                    },
                    SHORT_LIVED_TOKEN_TTL_MS
                );

                return ok(res, { token: jwtToken });
            })
        );

        return router;
    }
}
