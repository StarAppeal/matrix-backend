import winston from "winston";
import DailyRotateFile from "winston-daily-rotate-file";
import fs from "fs";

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

// Stated in the privacy policy: log files older than this are deleted
const LOG_RETENTION = "14d";

function rotatingFile(name: string, level?: string): DailyRotateFile {
    const transport = new DailyRotateFile({
        dirname: "logs",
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

fs.mkdirSync("logs", { recursive: true });

export default logger;
