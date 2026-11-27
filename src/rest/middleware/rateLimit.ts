import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request, Response } from "express";
import { tooManyRequests } from "../utils/responses";
import { clientIp } from "../utils/clientIp";

const onLimitReached = (_req: Request, res: Response) => {
    return tooManyRequests(res, undefined, undefined, "TOO_MANY_REQUESTS");
};

const commonOptions = {
    standardHeaders: true,
    legacyHeaders: false,
    handler: onLimitReached,
} as const;

const byClientIp = {
    ...commonOptions,
    keyGenerator: (req: Request) => ipKeyGenerator(clientIp(req)),
};

// Upper bound for everything under /api; the limiters below are tighter where a route needs it
export const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 1000,
    ...byClientIp,
});

export const authLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    ...byClientIp,
});

// Only failed attempts count, so guessing passwords is slow while normal logins never run into it
export const loginFailureLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    ...byClientIp,
});

export const passwordChangeLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    ...byClientIp,
});

export const weatherLimiter = rateLimit({
    windowMs: 60_000,
    limit: 25,
    ...byClientIp,
});

export const previewLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    ...byClientIp,
});

// Live drawing sends one frame per finished stroke
export const pixelLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    ...byClientIp,
});

export const stateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    ...byClientIp,
});

// Every change of the location can trigger a weather request
export const locationLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    ...byClientIp,
});

// Uploads and deletions are billed object storage operations
export const storageWriteLimiter = rateLimit({
    windowMs: 10 * 60_000,
    limit: 60,
    ...byClientIp,
});

export const devicePairingLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    ...byClientIp,
});

export const pairingCodeLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    ...byClientIp,
});

// Before authentication, so unauthenticated floods don't reach the key lookup
export const devApiIpLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    ...byClientIp,
});

// Per key instead of per IP: several scripts behind one router each get their own budget
export const apiKeyLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    ...commonOptions,
    keyGenerator: (req) => String(req.apiKey?._id),
});

export const apiKeyManagementLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    ...byClientIp,
});

// A page view and a click per visit; more than that is someone inflating the numbers
export const usageLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    ...byClientIp,
});

export const guestLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    ...byClientIp,
});

// The hourly limit alone lets one IP hold 120 slots for a day
export const guestDailyLimiter = rateLimit({
    windowMs: 24 * 60 * 60_000,
    limit: 20,
    ...byClientIp,
});
