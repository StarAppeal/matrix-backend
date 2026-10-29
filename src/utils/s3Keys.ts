export function userKeyPrefix(userUuid: string): string {
    return `user-${userUuid}/`;
}

export function toKeySegment(name: string): string {
    return name.replace(/[/\\]/g, "_");
}

export function isKeyOwnedByUser(key: string, userUuid: string): boolean {
    if (typeof key !== "string" || !userUuid) return false;
    const prefix = userKeyPrefix(userUuid);
    if (!key.startsWith(prefix)) return false;
    return key
        .slice(prefix.length)
        .split("/")
        .every((segment) => segment !== "." && segment !== "..");
}
