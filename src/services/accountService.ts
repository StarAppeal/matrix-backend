import crypto from "crypto";
import { IUser, UserConfig } from "../db/models/user";
import { PasswordUtils } from "../utils/passwordUtils";
import { UserService } from "./db/UserService";
import { UsernameTakenError } from "./db/errors";
import type { PasswordErrorCode } from "../utils/passwordUtils";

export interface NewAccount {
    username: string;
    password: string;
    timezone: string;
    location: { name: string; lat: number; lon: number };
    config: UserConfig;
}

export type CreateAccountResult =
    | { ok: true; user: IUser }
    | { ok: false; error: "USERNAME_TAKEN"; message: string }
    | { ok: false; error: "INVALID_PASSWORD_FORMAT"; message: string; code?: PasswordErrorCode };

const USERNAME_TAKEN = { ok: false, error: "USERNAME_TAKEN", message: "Username already exists" } as const;

export async function createAccount(userService: UserService, account: NewAccount): Promise<CreateAccountResult> {
    if (await userService.existsUserByName(account.username)) {
        return USERNAME_TAKEN;
    }

    const passwordValidation = PasswordUtils.validatePassword(account.password);
    if (!passwordValidation.valid) {
        return {
            ok: false,
            error: "INVALID_PASSWORD_FORMAT",
            message: passwordValidation.message ?? "Invalid password",
            code: passwordValidation.code,
        };
    }

    const hashedPassword = await PasswordUtils.hashPassword(account.password);

    try {
        const user = await userService.createUser({
            name: account.username,
            password: hashedPassword,
            uuid: crypto.randomUUID(),
            config: account.config,
            timezone: account.timezone,
            location: account.location,
        });
        return { ok: true, user };
    } catch (error: unknown) {
        // The existence check above is racy; the unique index has the final say.
        if (error instanceof UsernameTakenError) {
            return USERNAME_TAKEN;
        }
        throw error;
    }
}
