import type { Response } from "express";
import { AUTH_COOKIE_NAME } from "../../config/constants";

export function setAuthCookie(res: Response, token: string, maxAgeMs: number): void {
    res.cookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: maxAgeMs,
    });
}
