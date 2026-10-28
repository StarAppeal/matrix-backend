import express from "express";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import { PasswordUtils } from "../utils/passwordUtils";
import { asyncHandler } from "./middleware/asyncHandler";
import { validateBody, v } from "./middleware/validate";
import { ok, badRequest, unauthorized, created, conflict } from "./utils/responses";
import { UserService } from "../services/db/UserService";
import { createAccount } from "../services/accountService";
import { toTokenPayload } from "../utils/tokenPayload";
import { authenticateJwt } from "./middleware/authenticateJwt";
import { extractTokenFromCookie } from "./middleware/extractTokenFromCookie";
import { AUTH_COOKIE_NAME, DAY_IN_MS, MONTH_IN_MS, SHORT_LIVED_TOKEN_TTL_MS } from "../config/constants";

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
            validateBody({
                username: { required: true, validator: v.isString({ nonEmpty: true, min: 3 }) },
                password: { required: true, validator: v.isString({ nonEmpty: true, min: 8 }) },
                timezone: { required: true, validator: v.isString({ nonEmpty: true }) },
                location: { required: true, validator: v.isObject({ nonEmpty: true }) },
            }),
            asyncHandler(async (req, res) => {
                const { username, password, timezone, location } = req.body as {
                    username: string;
                    password: string;
                    timezone: string;
                    location: {
                        name: string;
                        lat: number;
                        lon: number;
                    };
                };

                const result = await createAccount(this.userService, {
                    username,
                    password,
                    timezone,
                    location,
                    config: { isVisible: false, isAdmin: false, canBeModified: false },
                });

                if (result.ok) {
                    return created(res, { user: result.user });
                }
                if (result.error === "USERNAME_TAKEN") {
                    return conflict(res, result.message, { field: "username", code: result.error });
                }
                return badRequest(res, result.message, { field: "password", code: result.error });
            })
        );

        router.post(
            "/login",
            validateBody({
                username: { required: true, validator: v.isString({ nonEmpty: true }) },
                password: { required: true, validator: v.isString({ nonEmpty: true }) },
                stayLoggedIn: { required: false, validator: v.isBoolean() },
            }),
            asyncHandler(async (req, res) => {
                const { username, password, stayLoggedIn } = req.body as {
                    username: string;
                    password: string;
                    stayLoggedIn: boolean;
                };
                const user = await this.userService.getUserAuthByName(username);

                if (!user) {
                    return unauthorized(res, "Invalid credentials");
                }

                const isValid = await PasswordUtils.comparePassword(password, user.password!);
                if (!isValid) {
                    return unauthorized(res, "Invalid credentials");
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
            authenticateJwt(this.jwtAuthenticator),
            asyncHandler(async (req, res) => {
                const payload = req.payload;

                const jwtToken = this.jwtAuthenticator.generateToken(
                    {
                        uuid: payload.uuid,
                        username: payload.username,
                        id: payload.id,
                    },
                    SHORT_LIVED_TOKEN_TTL_MS
                );

                return ok(res, { token: jwtToken });
            })
        );

        return router;
    }
}
