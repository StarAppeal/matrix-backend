import { DecodedToken } from "../interfaces/decodedToken";
import { IUser, UserConfig } from "../db/models/user";

type TokenUser = Pick<IUser, "name" | "id" | "uuid" | "tokenVersion"> & { config?: Pick<UserConfig, "isGuest"> };

export function toTokenPayload(user: TokenUser): DecodedToken {
    return {
        username: user.name,
        id: user.id,
        uuid: user.uuid,
        tokenVersion: user.tokenVersion ?? 0,
        ...(user.config?.isGuest && { isGuest: true }),
    };
}
