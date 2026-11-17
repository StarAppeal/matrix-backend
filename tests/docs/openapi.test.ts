import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { parse } from "yaml";
import { IMAGE_TYPES, MAX_TEXT_LENGTH, RestDevApi } from "../../src/rest/restDevApi";
import { OPENAPI_SPEC_PATH, serveOpenApiSpec } from "../../src/rest/openApiSpec";
import { IMAGE_FIT_MODES, MATRIX_MODES, TEXT_ALIGNS } from "../../src/db/models/user";
import { MATRIX_HEIGHT, MATRIX_WIDTH } from "../../src/config/constants";
import type { PixelService } from "../../src/services/db/pixelService";
import type { UserService } from "../../src/services/db/UserService";
import type { DeviceService } from "../../src/services/db/deviceService";

const specText = readFileSync(OPENAPI_SPEC_PATH, "utf8");
const spec = parse(specText);
const schemas = spec.components.schemas;

const HTTP_METHODS = new Set(["get", "put", "post", "delete", "patch", "options", "head"]);

function routerOperations(): string[] {
    const router = new RestDevApi(
        {} as PixelService,
        {} as UserService,
        {} as DeviceService
    ).createRouter();
    return router.stack.flatMap((layer) => {
        const route = layer.route;
        if (!route) return [];
        const methods = new Set(route.stack.map((handler) => handler.method));
        return [...methods].map((method) => `${method.toUpperCase()} ${route.path}`);
    });
}

function specOperations(): string[] {
    return Object.entries(spec.paths as Record<string, Record<string, unknown>>).flatMap(([path, item]) =>
        Object.keys(item)
            .filter((key) => HTTP_METHODS.has(key))
            .map((method) => `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`)
    );
}

function collectRefs(node: unknown): string[] {
    if (Array.isArray(node)) return node.flatMap(collectRefs);
    if (node && typeof node === "object") {
        return Object.entries(node).flatMap(([key, value]) =>
            key === "$ref" && typeof value === "string" ? [value] : collectRefs(value)
        );
    }
    return [];
}

const resolveRef = (ref: string): unknown =>
    ref
        .slice(2)
        .split("/")
        .reduce<any>((node, key) => node?.[key], spec);

describe("OpenAPI spec of the developer API", () => {
    it("documents exactly the routes of the router", () => {
        expect(specOperations().sort()).toEqual(routerOperations().sort());
    });

    it("only references components that exist", () => {
        const refs = collectRefs(spec);
        expect(refs.length).toBeGreaterThan(0);
        for (const ref of refs) {
            expect(resolveRef(ref), ref).toBeDefined();
        }
    });

    it("uses the same enums and limits as the code", () => {
        expect(schemas.Mode.enum).toEqual([...MATRIX_MODES]);
        expect(schemas.TextRequest.properties.align.enum).toEqual([...TEXT_ALIGNS]);
        expect(schemas.TextRequest.properties.text.maxLength).toBe(MAX_TEXT_LENGTH);
        expect(schemas.PixelsRequest.properties.pixels.minItems).toBe(MATRIX_WIDTH * MATRIX_HEIGHT);
        expect(schemas.PixelsRequest.properties.pixels.maxItems).toBe(MATRIX_WIDTH * MATRIX_HEIGHT);

        const image = spec.paths["/display/image"].post;
        expect(image.parameters.find((p: { name: string }) => p.name === "fit").schema.enum).toEqual([
            ...IMAGE_FIT_MODES,
        ]);
        expect(Object.keys(image.requestBody.content)).toEqual(IMAGE_TYPES);
    });
});

describe("serveOpenApiSpec", () => {
    it("serves the spec as YAML", async () => {
        const app = express();
        app.get("/openapi.yaml", serveOpenApiSpec());

        const res = await request(app).get("/openapi.yaml").buffer(true).expect(200);

        expect(res.headers["content-type"]).toMatch(/^application\/yaml/);
        expect(res.text).toBe(specText);
    });

    it("answers 500 instead of crashing when the file is missing", async () => {
        const app = express();
        app.get("/openapi.yaml", serveOpenApiSpec("/does/not/exist.yaml"));

        await request(app).get("/openapi.yaml").expect(500);
    });
});
