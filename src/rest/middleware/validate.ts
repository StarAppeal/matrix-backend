import type { Request, Response, NextFunction } from "express";
import { badRequest } from "../utils/responses";
import { Types } from "mongoose";
import type { UserLocation } from "../../db/models/user";
import { MAX_LOCATION_NAME_LENGTH } from "../../config/constants";

/**
 * A validation function: returns `true` if the value is valid, otherwise an error message.
 * `T` is the type a valid value has; it only exists for type inference (see `InferSchema`).
 */
export type Validator<T> = ((value: unknown) => true | string) & { readonly __type?: T };

const validator = <T>(check: (value: unknown) => true | string) => check as Validator<T>;

const HEX_COLOR = /^#?[0-9a-f]{6}$/i;
const CONTROL_CHARS = /\p{Cc}/u;

/**
 * A collection of validation functions for validating various data types.
 *
 * - `isString({ nonEmpty, min, max, singleLine })`, `isNumber({ min, max, integer })`, `isBoolean()`
 * - `isEnum(values)`: one of the given string values
 * - `isObject({ nonEmpty })`: any non-null object
 * - `isStringArray({ nonEmpty })`: array of non-blank strings
 * - `isLocation()`: `{ name, lat, lon }` with a non-empty name and coordinates in range
 * - `isHexColor()`: `#rrggbb` (the `#` is optional)
 * - `isUrl()`, `isObjectId()`
 */
export const v = {
    isString: (opts?: { nonEmpty?: boolean; max?: number; min?: number; singleLine?: boolean }) =>
        validator<string>((value) => {
            if (typeof value !== "string") return "must be a string";
            if (opts?.nonEmpty && value.trim().length === 0) return "must be a non-empty string";
            if (opts?.singleLine && CONTROL_CHARS.test(value)) return "must not contain control characters";
            if (opts?.max !== undefined && value.length > opts.max) return `must be at most ${opts.max} chars`;
            if (opts?.min !== undefined && value.length < opts.min) return `must be at least ${opts.min} chars`;
            return true;
        }),
    isNumber: (opts?: { min?: number; max?: number; integer?: boolean }) =>
        validator<number>((value) => {
            if (typeof value !== "number" || Number.isNaN(value)) return "must be a number";
            if (opts?.integer && !Number.isInteger(value)) return "must be an integer";
            if (opts?.min !== undefined && value < opts.min) return `must be >= ${opts.min}`;
            if (opts?.max !== undefined && value > opts.max) return `must be <= ${opts.max}`;
            return true;
        }),
    isBoolean: () => validator<boolean>((value) => (typeof value === "boolean" ? true : "must be a boolean")),
    isEnum: <const T extends readonly string[]>(values: T) =>
        validator<T[number]>((value) =>
            typeof value === "string" && values.includes(value) ? true : `must be one of: ${values.join(", ")}`
        ),
    isObject: (opts?: { nonEmpty?: boolean }) =>
        validator<Record<string, unknown>>((value) => {
            if (typeof value !== "object" || value === null) return "must be an object";
            if (opts?.nonEmpty && Object.keys(value).length === 0) return "must be a non-empty object";
            return true;
        }),
    isStringArray: (opts?: { nonEmpty?: boolean }) =>
        validator<string[]>((value) => {
            const valid =
                Array.isArray(value) &&
                (!opts?.nonEmpty || value.length > 0) &&
                value.every((s) => typeof s === "string" && s.trim().length > 0);
            return valid ? true : `must be ${opts?.nonEmpty ? "a non-empty" : "an"} array of strings`;
        }),
    isLocation: () =>
        validator<UserLocation>((value) => {
            if (typeof value !== "object" || value === null) return "must be an object";
            const { name, lat, lon } = value as Record<string, unknown>;
            if (typeof name !== "string" || name.trim().length === 0) return "must have a non-empty name";
            if (name.length > MAX_LOCATION_NAME_LENGTH || CONTROL_CHARS.test(name)) {
                return `must have a single-line name of at most ${MAX_LOCATION_NAME_LENGTH} chars`;
            }
            if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
                return "must have a lat between -90 and 90";
            }
            if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
                return "must have a lon between -180 and 180";
            }
            return true;
        }),
    isHexColor: () =>
        validator<string>((value) =>
            typeof value === "string" && HEX_COLOR.test(value) ? true : 'must be a "#rrggbb" color'
        ),
    isUrl: () =>
        validator<string>((value) => {
            if (typeof value !== "string") return "must be a string URL";
            try {
                new URL(value);
                return true;
            } catch {
                return "must be a valid URL";
            }
        }),
    isObjectId: () =>
        validator<string>((value) =>
            typeof value === "string" && Types.ObjectId.isValid(value) ? true : "must be a valid ObjectId"
        ),
};

/**
 * Validation rules per property of the validated object.
 */
export type Schema = Record<string, { required?: boolean; validator: Validator<unknown> }>;

type ValueOf<F> = F extends { validator: Validator<infer T> } ? T : never;
type RequiredKeys<S extends Schema> = { [K in keyof S]: S[K] extends { required: true } ? K : never }[keyof S];

/**
 * The type of an object that passed validation against `S`.
 */
export type InferSchema<S extends Schema> = {
    [K in RequiredKeys<S>]: ValueOf<S[K]>;
} & {
    [K in Exclude<keyof S, RequiredKeys<S>>]?: ValueOf<S[K]>;
};

/**
 * Declares a schema while keeping `required: true` as a literal, so `InferSchema` can tell required from optional.
 */
export function defineSchema<const S extends Schema>(schema: S): S {
    return schema;
}

/**
 * Reads `req.body` typed by a schema. Only valid behind `validateBody(schema)`.
 */
export function bodyOf<S extends Schema>(req: Request, _schema: S): InferSchema<S> {
    return req.body as InferSchema<S>;
}

/**
 * Reads `req.query` typed by a schema. Only valid behind `validateQuery(schema)`.
 */
export function queryOf<S extends Schema>(req: Request, _schema: S): InferSchema<S> {
    return req.query as InferSchema<S>;
}

function validate(source: Record<string, unknown>, schema: Schema): string[] {
    const errors: string[] = [];
    for (const [key, rule] of Object.entries(schema)) {
        const value = source?.[key];
        if (value === undefined || value === null) {
            if (rule.required) errors.push(`${key} is required`);
            continue;
        }
        const res = rule.validator(value);
        if (res !== true) errors.push(`${key} ${res}`);
    }
    return errors;
}

function validateSource(pick: (req: Request) => Record<string, unknown>, schema: Schema) {
    return (req: Request, res: Response, next: NextFunction) => {
        const errs = validate(pick(req), schema);
        if (errs.length) return badRequest(res, "Validation failed", errs, "VALIDATION_FAILED");
        next();
    };
}

export const validateBody = (schema: Schema) => validateSource((req) => req.body, schema);
export const validateParams = (schema: Schema) => validateSource((req) => req.params, schema);
export const validateQuery = (schema: Schema) => validateSource((req) => req.query, schema);
