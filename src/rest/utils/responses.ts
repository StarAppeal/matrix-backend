import type { Response } from "express";

type ErrorDetails = unknown;

function respondError(res: Response, status: number, message: string, details?: ErrorDetails, code?: string) {
    return res.status(status).send({
        ok: false,
        data: {
            message,
            code,
            details,
        },
    });
}

export function ok<T>(res: Response, data: T) {
    return res.status(200).send({ ok: true, data });
}

export function created<T>(res: Response, data: T) {
    return res.status(201).send({ ok: true, data });
}

export function accepted<T>(res: Response, data: T) {
    return res.status(202).send({ ok: true, data });
}

export function badRequest(res: Response, message = "Bad Request", details?: ErrorDetails, code?: string) {
    return respondError(res, 400, message, details, code);
}

export function unauthorized(res: Response, message = "Unauthorized", details?: ErrorDetails, code?: string) {
    return respondError(res, 401, message, details, code);
}

export function forbidden(res: Response, message = "Forbidden", details?: ErrorDetails, code?: string) {
    return respondError(res, 403, message, details, code);
}

export function notFound(res: Response, message = "Not Found", details?: ErrorDetails, code?: string) {
    return respondError(res, 404, message, details, code);
}

export function conflict(res: Response, message = "Conflict", details?: ErrorDetails, code?: string) {
    return respondError(res, 409, message, details, code);
}

export function payloadTooLarge(res: Response, message = "Payload Too Large", details?: ErrorDetails, code?: string) {
    return respondError(res, 413, message, details, code);
}

export function tooManyRequests(res: Response, message = "Too Many Requests", details?: ErrorDetails, code?: string) {
    return respondError(res, 429, message, details, code);
}

export function serviceUnavailable(
    res: Response,
    message = "Service Unavailable",
    details?: ErrorDetails,
    code?: string
) {
    return respondError(res, 503, message, details, code);
}

export function internalError(res: Response, message = "Internal Server Error", details?: ErrorDetails, code?: string) {
    return respondError(res, 500, message, details, code);
}
