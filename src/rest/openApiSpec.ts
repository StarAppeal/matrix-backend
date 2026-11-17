import { readFileSync } from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";

export const OPENAPI_SPEC_PATH = path.join(__dirname, "../../docs/openapi.yaml");

// Read on the first request, so a missing file answers 500 instead of keeping the server from starting
export function serveOpenApiSpec(specPath = OPENAPI_SPEC_PATH) {
    let spec: string | undefined;
    return (_req: Request, res: Response) => {
        spec ??= readFileSync(specPath, "utf8");
        res.type("application/yaml").send(spec);
    };
}
