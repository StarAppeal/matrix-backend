import { describe, it, expect, expectTypeOf, vi } from "vitest";
import {
    bodyOf,
    defineSchema,
    v,
    validateBody,
    validateParams,
    validateQuery,
} from "../../../src/rest/middleware/validate";
import { Types } from "mongoose";

describe("v.isString", () => {
    it("accepts a simple string", () => {
        const res = v.isString()("abc");
        expect(res).toBe(true);
    });

    it("rejects non strings", () => {
        const res = v.isString()(123 as any);
        expect(res).toBe("must be a string");
    });

    it("forces nonEmpty", () => {
        const res = v.isString({ nonEmpty: true })("   ");
        expect(res).toBe("must be a non-empty string");
    });

    it("checks min/max length", () => {
        expect(v.isString({ min: 3 })("ab")).toBe("must be at least 3 chars");
        expect(v.isString({ max: 3 })("abcd")).toBe("must be at most 3 chars");
        expect(v.isString({ min: 2, max: 4 })("abc")).toBe(true);
    });

    it("rejects control characters when singleLine is set", () => {
        expect(v.isString({ singleLine: true })("a\nb")).toBe("must not contain control characters");
        expect(v.isString({ singleLine: true })("a\u0000b")).toBe("must not contain control characters");
        expect(v.isString({ singleLine: true })("Jörg O'Neil 😀")).toBe(true);
        expect(v.isString()("a\nb")).toBe(true);
    });
});

describe("v.isNumber", () => {
    it("accepts numbers, rejects NaN", () => {
        expect(v.isNumber()(10)).toBe(true);
        expect(v.isNumber()(Number.NaN)).toBe("must be a number");
        expect(v.isNumber()("10")).toBe("must be a number");
    });

    it("checks integer min/max", () => {
        expect(v.isNumber({ integer: true })(1.2)).toBe("must be an integer");
        expect(v.isNumber({ min: 5 })(4)).toBe("must be >= 5");
        expect(v.isNumber({ max: 5 })(6)).toBe("must be <= 5");
        expect(v.isNumber({ integer: true, min: 0, max: 10 })(10)).toBe(true);
    });
});

describe("v.isBoolean", () => {
    it("accepts true/false", () => {
        expect(v.isBoolean()(true)).toBe(true);
        expect(v.isBoolean()(false)).toBe(true);
    });

    it("rejects other types", () => {
        expect(v.isBoolean()("true")).toBe("must be a boolean");
        expect(v.isBoolean()(0)).toBe("must be a boolean");
    });
});

describe("v.isEnum", () => {
    it("accepts only correct values", () => {
        const validator = v.isEnum(["A", "B", "C"] as const);
        expect(validator("A")).toBe(true);
        expect(validator("D")).toBe("must be one of: A, B, C");
    });
});

describe("v.isStringArray", () => {
    it("accepts arrays of non-blank strings", () => {
        expect(v.isStringArray()([])).toBe(true);
        expect(v.isStringArray({ nonEmpty: true })(["a", "b"])).toBe(true);
    });

    it("rejects empty arrays when nonEmpty, blank strings and non-arrays", () => {
        expect(v.isStringArray({ nonEmpty: true })([])).toBe("must be a non-empty array of strings");
        expect(v.isStringArray()(["a", " "])).toBe("must be an array of strings");
        expect(v.isStringArray()(["a", 1])).toBe("must be an array of strings");
        expect(v.isStringArray()("a")).toBe("must be an array of strings");
    });
});

describe("v.isLocation", () => {
    it("accepts a location, including coordinates of 0", () => {
        expect(v.isLocation()({ name: "Berlin", lat: 52.5, lon: 13.4 })).toBe(true);
        expect(v.isLocation()({ name: "Null Island", lat: 0, lon: 0 })).toBe(true);
    });

    it("rejects names that are too long or span several lines", () => {
        const message = "must have a single-line name of at most 100 chars";
        expect(v.isLocation()({ name: "x".repeat(101), lat: 0, lon: 0 })).toBe(message);
        expect(v.isLocation()({ name: "Ber\nlin", lat: 0, lon: 0 })).toBe(message);
        expect(v.isLocation()({ name: "x".repeat(100), lat: 0, lon: 0 })).toBe(true);
    });

    it.each([
        ["not an object", "Berlin", "must be an object"],
        ["missing name", { lat: 1, lon: 1 }, "must have a non-empty name"],
        ["blank name", { name: " ", lat: 1, lon: 1 }, "must have a non-empty name"],
        ["string lat", { name: "x", lat: "1", lon: 1 }, "must have a lat between -90 and 90"],
        ["NaN lat", { name: "x", lat: Number.NaN, lon: 1 }, "must have a lat between -90 and 90"],
        ["lat out of range", { name: "x", lat: 91, lon: 1 }, "must have a lat between -90 and 90"],
        ["lon out of range", { name: "x", lat: 1, lon: -181 }, "must have a lon between -180 and 180"],
    ])("rejects %s", (_name, value, message) => {
        expect(v.isLocation()(value)).toBe(message);
    });
});

describe("schema typing", () => {
    it("infers required and optional fields from defineSchema", () => {
        const schema = defineSchema({
            name: { required: true, validator: v.isString() },
            age: { required: false, validator: v.isNumber() },
            mode: { required: true, validator: v.isEnum(["a", "b"]) },
            location: { validator: v.isLocation() },
        });
        const req = { body: { name: "x", mode: "a" } } as any;

        expectTypeOf(bodyOf(req, schema)).toEqualTypeOf<
            { name: string; mode: "a" | "b" } & { age?: number; location?: { name: string; lat: number; lon: number } }
        >();
        expect(bodyOf(req, schema)).toBe(req.body);
    });
});

describe("v.isObject", () => {
    it("accepts objects", () => {
        expect(v.isObject()({})).toBe(true);
        expect(v.isObject()({ a: 1 })).toBe(true);
        expect(v.isObject()("not object")).toBe("must be an object");
    });

    it("forces nonEmpty", () => {
        expect(v.isObject({ nonEmpty: true })({})).toBe("must be a non-empty object");
        expect(v.isObject({ nonEmpty: true })({ a: 1 })).toBe(true);
    });
});

describe("v.isUrl", () => {
    it("accepts valid urls", () => {
        expect(v.isUrl()("https://example.com")).toBe(true);
    });

    it("rejects invalid URLs and nom-strings", () => {
        expect(v.isUrl()("notaurl")).toBe("must be a valid URL");
        expect(v.isUrl()(123 as any)).toBe("must be a string URL");
    });
});

describe("v.isHexColor", () => {
    it("accepts six hex digits with an optional #", () => {
        expect(v.isHexColor()("#ff8000")).toBe(true);
        expect(v.isHexColor()("0A0b0C")).toBe(true);
    });

    it("rejects everything else", () => {
        const message = 'must be a "#rrggbb" color';
        expect(v.isHexColor()("#fff")).toBe(message);
        expect(v.isHexColor()("#gggggg")).toBe(message);
        expect(v.isHexColor()("red")).toBe(message);
        expect(v.isHexColor()(0xff8000 as any)).toBe(message);
    });
});

describe("v.isObjectId", () => {
    it("accepts valid ObjectIds", () => {
        expect(v.isObjectId()(new Types.ObjectId().toString())).toBe(true);
    });

    it("rejects invalid ObjectIds and non-strings", () => {
        expect(v.isObjectId()("invalidobjectid")).toBe("must be a valid ObjectId");
        expect(v.isObjectId()(123 as any)).toBe("must be a valid ObjectId");
    });
});

describe("validateBody Middleware", () => {
    const schema = {
        name: { required: true, validator: v.isString({ nonEmpty: true }) },
        age: { required: false, validator: v.isNumber({ min: 0, integer: true }) },
    };

    function makeRes() {
        const res: any = {};
        res.status = vi.fn().mockReturnValue(res);
        res.send = vi.fn().mockReturnValue(res);
        return res;
    }

    it("calls next(), when valid", async () => {
        const req: any = { body: { name: "Alice", age: 30 } };
        const res = makeRes();
        const next = vi.fn();

        const mw = validateBody(schema);
        mw(req, res, next);

        expect(next).toHaveBeenCalledOnce();
        expect(res.status).not.toHaveBeenCalled();
        expect(res.send).not.toHaveBeenCalled();
    });

    it("sends 400 with missing/incorrect fields", async () => {
        const req: any = { body: { name: "   ", age: -1 } };
        const res = makeRes();
        const next = vi.fn();

        const mw = validateBody(schema);
        mw(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalledWith(
            expect.objectContaining({
                ok: false,
                data: {
                    message: "Validation failed",
                    code: "VALIDATION_FAILED",
                    details: expect.arrayContaining(["name must be a non-empty string", "age must be >= 0"]),
                },
            })
        );
    });

    it("correctly checks missing fields", async () => {
        const req: any = {
            body: {
                /* no name */
            },
        };
        const res = makeRes();
        const next = vi.fn();

        const mw = validateBody(schema);
        mw(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalledWith(
            expect.objectContaining({
                ok: false,
                data: {
                    message: "Validation failed",
                    code: "VALIDATION_FAILED",
                    details: expect.arrayContaining(["name is required"]),
                },
            })
        );
    });
});

describe("validateParams and validateQuery middleware", () => {
    const paramSchema = {
        id: { required: true, validator: v.isString({ nonEmpty: true }) },
    };
    const querySchema = {
        limit: { required: false, validator: v.isNumber({ integer: true, min: 1, max: 100 }) },
    };

    function makeRes() {
        const res: any = {};
        res.status = vi.fn().mockReturnValue(res);
        res.send = vi.fn().mockReturnValue(res);
        return res;
    }

    it("validateParams: ok -> next()", () => {
        const req: any = { params: { id: "abc" } };
        const res = makeRes();
        const next = vi.fn();

        validateParams(paramSchema)(req, res, next);
        expect(next).toHaveBeenCalledOnce();
    });

    it("validateParams: error -> 400", () => {
        const req: any = { params: { id: "   " } };
        const res = makeRes();
        const next = vi.fn();

        validateParams(paramSchema)(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalled();
    });

    it("validateQuery: ok without limit", () => {
        const req: any = { query: {} };
        const res = makeRes();
        const next = vi.fn();

        validateQuery(querySchema)(req, res, next);
        expect(next).toHaveBeenCalledOnce();
    });

    it("validateQuery: error on limit outside range", () => {
        const req: any = { query: { limit: 101 } };
        const res = makeRes();
        const next = vi.fn();

        validateQuery(querySchema)(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalledWith({
            ok: false,
            data: { message: "Validation failed", code: "VALIDATION_FAILED", details: ["limit must be <= 100"] },
        });
    });

    it("validateParams: uses the shared error shape", () => {
        const req: any = { params: { id: "   " } };
        const res = makeRes();

        validateParams(paramSchema)(req, res, vi.fn());

        expect(res.send).toHaveBeenCalledWith({
            ok: false,
            data: { message: "Validation failed", code: "VALIDATION_FAILED", details: ["id must be a non-empty string"] },
        });
    });

    it("validateQuery: uses the shared error shape", () => {
        const req: any = { query: { limit: 0 } };
        const res = makeRes();

        validateQuery(querySchema)(req, res, vi.fn());

        expect(res.send).toHaveBeenCalledWith({
            ok: false,
            data: { message: "Validation failed", code: "VALIDATION_FAILED", details: ["limit must be >= 1"] },
        });
    });
});

describe("validateBody response contract", () => {
    it("sends exactly { ok: false, data: { message, details } }", () => {
        const res: any = {};
        res.status = vi.fn().mockReturnValue(res);
        res.send = vi.fn().mockReturnValue(res);

        validateBody({ name: { required: true, validator: v.isString() } })({ body: {} } as any, res, vi.fn());

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.send).toHaveBeenCalledWith({
            ok: false,
            data: { message: "Validation failed", code: "VALIDATION_FAILED", details: ["name is required"] },
        });
    });
});
