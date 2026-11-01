import express from "express";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { PasswordUtils } from "../utils/passwordUtils";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, validateBody, v } from "./middleware/validate";
import { ok, badRequest, unauthorized, created, conflict } from "./utils/responses";
import { UserService } from "../services/db/UserService";
import { createAccount } from "../services/accountService";
import { toTokenPayload } from "../utils/tokenPayload";
import { authenticateJwt } from "./middleware/authenticateJwt";
import { extractTokenFromCookie } from "./middleware/extractTokenFromCookie";
import {
    AUTH_COOKIE_NAME,
    DAY_IN_MS,
    MAX_USERNAME_LENGTH,
    MONTH_IN_MS,
    SHORT_LIVED_TOKEN_TTL_MS,
} from "../config/constants";

// Compared against when the user is unknown, so the response time doesn't reveal which names exist
const DUMMY_PASSWORD_HASH = "$2b$10$GgXH1F.anHsdFUmmpJWYRetBOte2rdY5IjWm31pxQbzutB9qR62rG";

const registerSchema = defineSchema({
    username: { required: true, validator: v.isString({ nonEmpty: true, min: 3, max: MAX_USERNAME_LENGTH }) },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    timezone: { required: true, validator: v.isString({ nonEmpty: true }) },
    location: { required: true, validator: v.isLocation() },
});

const loginSchema = defineSchema({
    username: { required: true, validator: v.isString({ nonEmpty: true }) },
    password: { required: true, validator: v.isString({ nonEmpty: true }) },
    stayLoggedIn: { required: false, validator: v.isBoolean() },
});

export class RestAuth {
    private readonly userService: UserService;
    private readonly jwtAuthenticator: JwtAuthenticator;

    constructor(userService: UserService, jwtAuthenticator: JwtAuthenticator) {
        this.userService = userService;
        this.jwtAuthenticator = jwtAuthenticator;
    }

    public createRouter() {
        const router = express.Router();

        router.post(
            "/register",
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
            validateBody(loginSchema),
            asyncHandler(async (req, res) => {
                const { username, password, stayLoggedIn } = bodyOf(req, loginSchema);
                const user = await this.userService.getUserAuthByName(username);

                if (!user) {
                    await PasswordUtils.comparePassword(password, DUMMY_PASSWORD_HASH);
                    return unauthorized(res, "Invalid credentials", undefined, "INVALID_CREDENTIALS");
                }

                const isValid = await PasswordUtils.comparePassword(password, user.password!);
                if (!isValid) {
                    return unauthorized(res, "Invalid credentials", undefined, "INVALID_CREDENTIALS");
                }

                const tokenAgeMs = stayLoggedIn ? MONTH_IN_MS : DAY_IN_MS;

                const jwtToken = this.jwtAuthenticator.generateToken(toTokenPayload(user), tokenAgeMs);

                res.cookie(AUTH_COOKIE_NAME, jwtToken, {
                    httpOnly: true,
                    secure: process.env.NODE_ENV === "production",
                    sameSite: "lax",
                    maxAge: tokenAgeMs,
                });

                return ok(res, { token: jwtToken });
            })
        );

        router.post(
            "/logout",
            asyncHandler(async (_req, res) => {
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
                    },
                    SHORT_LIVED_TOKEN_TTL_MS
                );

                return ok(res, { token: jwtToken });
            })
        );

        return router;
    }
}
