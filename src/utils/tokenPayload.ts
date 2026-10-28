import { DecodedToken } from "../interfaces/decodedToken";
import { IUser } from "../db/models/user";

export function toTokenPayload(user: Pick<IUser, "name" | "id" | "uuid">): DecodedToken {
    return {
        username: user.name,
        id: user.id,
        uuid: user.uuid,
    };
}
