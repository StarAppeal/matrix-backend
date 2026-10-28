import express from "express";
import { CreateUserPayload } from "../db/models/user";
import { JwtAuthenticator } from "../utils/jwtAuthenticator";
import crypto from "crypto";
import { PasswordUtils } from "../utils/passwordUtils";
import { asyncHandler } from "./middleware/asyncHandler";
import { validateBody, v } from "./middleware/validate";
import { ok, badRequest, unauthorized, created, conflict, notFound } from "./utils/responses";
import { UserService } from "../services/db/UserService";
import { UsernameTakenError } from "../services/db/errors";
import { authenticateJwt } from "./middleware/authenticateJwt";
import { extractTokenFromCookie } from "./middleware/extractTokenFromCookie";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const MONTH_IN_MS = 30 * 24 * 60 * 60 * 1000;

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

                if (await this.userService.existsUserByName(username)) {
                    return conflict(res, "Username already exists", { field: "username", code: "USERNAME_TAKEN" });
                }

                const passwordValidation = PasswordUtils.validatePassword(password);
                if (!passwordValidation.valid) {
                    return badRequest(res, passwordValidation.message ?? "Invalid password", {
                        field: "password",
                        code: "INVALID_PASSWORD_FORMAT",
                    });
                }

                const hashedPassword = await PasswordUtils.hashPassword(password);
                const newUser: CreateUserPayload = {
                    name: username,
                    password: hashedPassword,
                    uuid: crypto.randomUUID(),
                    config: {
                        isVisible: false,
                        isAdmin: false,
                        canBeModified: false,
                    },
                    timezone,
                    location,
                };

                try {
                    const result = await this.userService.createUser(newUser);
                    return created(res, { user: result });
                } catch (error: unknown) {
                    if (error instanceof UsernameTakenError) {
                        return conflict(res, "Username already exists", { field: "username", code: "USERNAME_TAKEN" });
                    }
                    throw error;
                }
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

                const jwtToken = this.jwtAuthenticator.generateToken(
                    {
                        username: user.name,
                        id: user.id,
                        uuid: user.uuid,
                    },
                    tokenAgeMs
                );

                res.cookie("auth-token", jwtToken, {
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
            asyncHandler(async (req, res) => {
                res.clearCookie("auth-token");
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
                    10 * 1000
                );

                return ok(res, { token: jwtToken });
            })
        );

        return router;
    }
}
