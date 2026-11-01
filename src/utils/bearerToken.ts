// The auth scheme is case-insensitive (RFC 7235)
const BEARER_PATTERN = /^Bearer +(\S+)$/i;

/** The token of an `Authorization: Bearer <token>` header; undefined for a missing or differently shaped header. */
export function extractBearerToken(header: string | undefined): string | undefined {
    return header?.match(BEARER_PATTERN)?.[1];
}
