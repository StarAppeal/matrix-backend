export function isS3NotFoundError(error: unknown): boolean {
    return !!error && typeof error === "object" && "name" in error && error.name === "NoSuchKey";
}
