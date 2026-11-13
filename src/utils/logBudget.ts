import fs from "fs";
import path from "path";

const LOG_FILE = /\.log(\.\d+)?$/;

/**
 * Deletes the oldest log files once the directory holds more than `maxBytes`. Files in `keep`
 * (absolute paths of the streams that are open) stay. Returns the removed files.
 */
export function enforceLogBudget(dir: string, maxBytes: number, keep: ReadonlySet<string>): string[] {
    const files = fs
        .readdirSync(dir)
        .filter((name) => LOG_FILE.test(name))
        .map((name) => {
            const file = path.resolve(dir, name);
            const { size, mtimeMs } = fs.statSync(file);
            return { file, size, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const removed: string[] = [];
    let total = 0;
    for (const { file, size } of files) {
        total += size;
        if (total > maxBytes && !keep.has(file)) {
            fs.unlinkSync(file);
            removed.push(file);
        }
    }
    return removed;
}
