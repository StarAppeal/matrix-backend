import rateLimit from "express-rate-limit";
import type { Request, Response } from "express";
import { tooManyRequests } from "../utils/responses";

const onLimitReached = (_req: Request, res: Response) => {
    return tooManyRequests(res, undefined, undefined, "TOO_MANY_REQUESTS");
};

export const authLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const passwordChangeLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const weatherLimiter = rateLimit({
    windowMs: 60_000,
    limit: 25,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const previewLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

// Live drawing sends one frame per finished stroke
export const pixelLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const devicePairingLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const pairingCodeLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

// Before authentication, so unauthenticated floods don't reach the key lookup
export const devApiIpLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

// Per key instead of per IP: several scripts behind one router each get their own budget
export const apiKeyLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.apiKey?._id),
    handler: onLimitReached,
});

export const apiKeyManagementLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

export const guestLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});

// The hourly limit alone lets one IP hold 120 slots for a day
export const guestDailyLimiter = rateLimit({
    windowMs: 24 * 60 * 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
});
