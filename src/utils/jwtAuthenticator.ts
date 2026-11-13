import jwt from "jsonwebtoken";
import { DecodedToken } from "../interfaces/decodedToken";
import logger from "./logger";

export class JwtAuthenticator {
    constructor(private secret: string) {}

    public verifyToken(token: string | undefined): DecodedToken | null {
        if (!token) {
            return null;
        }

        try {
            const decoded = jwt.verify(token, this.secret, { algorithms: ["HS256"] }) as Partial<DecodedToken>;
            return { ...decoded, tokenVersion: decoded.tokenVersion ?? 0 } as DecodedToken;
        } catch (error) {
            // Expected for expired or forged tokens, so one short line without a stack trace
            logger.warn(`Token rejected: ${error instanceof Error ? error.message : "unknown error"}`);
        }

        return null;
    }

    public generateToken(payload: DecodedToken, expiresInMs?: number): string {
        const options: jwt.SignOptions = {};
        if (expiresInMs !== undefined) {
            options.expiresIn = Math.floor(expiresInMs / 1000);
        }
        return jwt.sign(payload, this.secret, options);
    }
}
