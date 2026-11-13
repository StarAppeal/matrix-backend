import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { enforceLogBudget } from "../../src/utils/logBudget";

describe("enforceLogBudget", () => {
    let dir: string;

    const write = (name: string, bytes: number, ageMinutes: number) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, Buffer.alloc(bytes));
        const time = new Date(Date.now() - ageMinutes * 60_000);
        fs.utimesSync(file, time, time);
        return file;
    };
    const remaining = () => fs.readdirSync(dir).sort();

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "log-budget-"));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("keeps everything while the directory is within the budget", () => {
        write("combined-2026-11-11.log", 400, 60);
        write("combined-2026-11-12.log", 400, 1);

        expect(enforceLogBudget(dir, 1000, new Set())).toEqual([]);
        expect(remaining()).toHaveLength(2);
    });

    it("removes the oldest files first once the budget is exceeded", () => {
        const oldest = write("combined-2026-11-10.log", 400, 120);
        const older = write("combined-2026-11-11.log.1", 400, 60);
        write("combined-2026-11-12.log", 400, 2);
        write("error-2026-11-12.log", 400, 1);

        expect(enforceLogBudget(dir, 900, new Set()).sort()).toEqual([oldest, older].sort());
        expect(remaining()).toEqual(["combined-2026-11-12.log", "error-2026-11-12.log"]);
    });

    it("never removes a file that is still open", () => {
        const open = write("error-2026-11-12.log", 400, 600);
        write("combined-2026-11-12.log", 400, 2);
        write("combined-2026-11-12.log.1", 400, 1);

        enforceLogBudget(dir, 500, new Set([open]));

        expect(remaining()).toEqual(["combined-2026-11-12.log.1", "error-2026-11-12.log"]);
    });

    it("leaves files that are not logs alone", () => {
        write(".a1b2c3-audit.json", 5000, 600);
        write("combined-2026-11-12.log", 100, 1);

        expect(enforceLogBudget(dir, 1000, new Set())).toEqual([]);
        expect(remaining()).toHaveLength(2);
    });
});
