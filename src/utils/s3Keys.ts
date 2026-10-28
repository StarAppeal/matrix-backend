export function userKeyPrefix(userUuid: string): string {
    return `user-${userUuid}/`;
}

export function isKeyOwnedByUser(key: string, userUuid: string): boolean {
    return typeof key === "string" && !!userUuid && key.startsWith(userKeyPrefix(userUuid));
}
