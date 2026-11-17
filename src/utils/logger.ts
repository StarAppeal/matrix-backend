import winston from "winston";
import DailyRotateFile from "winston-daily-rotate-file";
import fs from "fs";
import path from "path";
import { enforceLogBudget } from "./logBudget";

const logLevels = {
    error: 0,
    warn: 1,
    info: 2,
    http: 3,
    debug: 4,
};

const logFormat = winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.printf(({ level, message, timestamp, stack }) => {
        return `${timestamp} [${level.toUpperCase()}]: ${message} ${stack || ""}`;
    })
);

const colorizedFormat = winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),

    winston.format((info) => {
        info.level = info.level.toUpperCase();
        return info;
    })(),

    winston.format.colorize({ all: true }),

    winston.format.printf(({ level, message, timestamp, stack }) => {
        return `${timestamp} [${level}]: ${message} ${stack || ""}`;
    })
);

const LOG_DIR = "logs";
// Stated in the privacy policy: log files older than this are deleted
const LOG_RETENTION = "14d";
// maxFiles only limits the age, so without a size limit a flood of log lines would fill the disk
const MAX_TOTAL_LOG_BYTES = 1024 ** 3;

const openLogFiles = new Set<string>();

function rotatingFile(name: string, level?: string): DailyRotateFile {
    const transport = new DailyRotateFile({
        dirname: LOG_DIR,
        filename: `${name}-%DATE%.log`,
        maxFiles: LOG_RETENTION,
        maxSize: "20m",
        ...(level && { level }),
    });
    // Without a listener the rotator rethrows write errors (e.g. a read-only log dir) as uncaught exceptions
    let reported = false;
    transport.logStream.on("error", (error: Error) => {
        if (reported) return;
        reported = true;
        console.error(`Cannot write log file "${name}": ${error.message}`);
    });

    let current: string | undefined;
    transport.on("new", (file: string) => {
        if (current) openLogFiles.delete(current);
        current = path.resolve(file);
        openLogFiles.add(current);
        try {
            enforceLogBudget(LOG_DIR, MAX_TOTAL_LOG_BYTES, openLogFiles);
        } catch (error) {
            console.error(`Cannot enforce the log size limit: ${(error as Error).message}`);
        }
    });
    return transport;
}

const logger = winston.createLogger({
    levels: logLevels,
    level: process.env.NODE_ENV === "production" ? "info" : "debug",
    format: logFormat,
    transports: [
        rotatingFile("combined"),
        rotatingFile("error", "error"),
        new winston.transports.Console({
            format: colorizedFormat,
        }),
    ],
    exceptionHandlers: [rotatingFile("exceptions")],
    rejectionHandlers: [rotatingFile("rejections")],
});

fs.mkdirSync(LOG_DIR, { recursive: true });

export default logger;
