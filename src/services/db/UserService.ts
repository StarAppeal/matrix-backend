import { CreateUserPayload, IUser, MatrixMode, MatrixState, UserModel } from "../../db/models/user";
import logger from "../../utils/logger";
import { UsernameTakenError } from "./errors";

interface MongooseError extends Error {
    code?: number;
    keyPattern?: { [key: string]: number | boolean | string };
    name: string;
}

function isDuplicateNameError(error: unknown): boolean {
    const mongoError = error as MongooseError;
    return mongoError?.code === 11000 && !!mongoError.keyPattern?.name;
}

async function translateDuplicateName<T>(operation: () => Promise<T>): Promise<T> {
    try {
        return await operation();
    } catch (error: unknown) {
        if (isDuplicateNameError(error)) {
            throw new UsernameTakenError();
        }
        throw error;
    }
}

// Soft-deleted users are invisible to everything except the admin listing/counts.
// A fresh object per query, since Mongoose may mutate filters while casting them.
const active = () => ({ isDeleted: { $ne: true } });
// Same collation as the unique name index, so lookups are case-insensitive.
const NAME_COLLATION = { locale: "en", strength: 2 };

export class UserService {
    public async updateUserById(id: string, user: Partial<IUser>): Promise<IUser | null> {
        return await translateDuplicateName(() =>
            UserModel.findByIdAndUpdate(id, user, {
                new: true,
            }).exec()
        );
    }

    public async updateUserByUUID(uuid: string, updates: Partial<IUser>): Promise<IUser | null> {
        return await UserModel.findOneAndUpdate({ uuid, ...active() }, { $set: updates }, { new: true }).exec();
    }

    /** Sets the password and revokes all issued tokens in one write. Returns the new token version. */
    public async changePassword(uuid: string, passwordHash: string): Promise<number | null> {
        const user = await UserModel.findOneAndUpdate(
            { uuid, ...active() },
            { $set: { password: passwordHash }, $inc: { tokenVersion: 1 } },
            { new: true }
        ).exec();
        return user ? (user.tokenVersion ?? 0) : null;
    }

    public async setMatrixModeByUUID(uuid: string, mode: MatrixMode): Promise<IUser | null> {
        return await UserModel.findOneAndUpdate(
            { uuid, ...active() },
            { $set: { "lastState.global.mode": mode } },
            { new: true }
        ).exec();
    }

    /** Merges the given text settings into the stored ones and switches the matrix to text mode. */
    public async setMatrixTextByUUID(uuid: string, text: Partial<MatrixState["text"]>): Promise<IUser | null> {
        const set: Record<string, unknown> = { "lastState.global.mode": "text" };
        for (const [key, value] of Object.entries(text)) {
            if (value !== undefined) set[`lastState.text.${key}`] = value;
        }
        return await UserModel.findOneAndUpdate({ uuid, ...active() }, { $set: set }, { new: true }).exec();
    }

    public async getAllUsers(): Promise<IUser[]> {
        return await UserModel.find(active()).exec();
    }

    public async getAllUsersIncludingDeleted(): Promise<IUser[]> {
        return await UserModel.find({}).exec();
    }

    public async getUserById(id: string): Promise<IUser | null> {
        return await UserModel.findById(id).exec();
    }

    public async getUserByUUID(uuid: string): Promise<IUser | null> {
        return await UserModel.findOne({ uuid, ...active() }).exec();
    }

    /** With `tokenVersion`, only a token issued for the user's current credentials counts as active. */
    public async isActiveUser(uuid: string, tokenVersion?: number): Promise<boolean> {
        if (tokenVersion === undefined) {
            return (await UserModel.exists({ uuid, ...active() })) !== null;
        }
        const user = await UserModel.findOne({ uuid, ...active() })
            .select("tokenVersion")
            .lean<{ tokenVersion?: number }>()
            .exec();
        return user !== null && (user.tokenVersion ?? 0) === tokenVersion;
    }

    /** Invalidates every token issued so far, e.g. after a password change. Returns the new version. */
    public async revokeSessions(uuid: string): Promise<number> {
        const user = await UserModel.findOneAndUpdate(
            { uuid, ...active() },
            { $inc: { tokenVersion: 1 } },
            { new: true }
        ).exec();
        return user?.tokenVersion ?? 0;
    }

    public async getUserAuthByUUID(uuid: string): Promise<IUser | null> {
        return await UserModel.findOne({ uuid, ...active() })
            .select("+password")
            .exec();
    }

    public async getUserAuthByName(name: string): Promise<IUser | null> {
        return await UserModel.findOne({ name, ...active() })
            .collation(NAME_COLLATION)
            .select("+password")
            .exec();
    }

    public async createUser(userData: CreateUserPayload): Promise<IUser> {
        try {
            const newUser = await UserModel.create(userData);

            const userObject = newUser.toObject();
            delete userObject.password;

            return userObject as IUser;
        } catch (error: unknown) {
            const mongoError = error as MongooseError;

            if (isDuplicateNameError(error)) {
                throw new UsernameTakenError();
            }

            if (mongoError.code === 11000 && mongoError.keyPattern?.uuid) {
                throw new Error("User with that uuid already exists");
            }

            if (mongoError.name === "ValidationError") {
                throw new Error(`ValidationError: ${mongoError.message}`);
            }

            logger.error("Error creating user:", error);
            throw new Error("User could not be created.");
        }
    }

    public async existsUserByName(name: string): Promise<boolean> {
        return (await UserModel.countDocuments({ name, ...active() }).collation(NAME_COLLATION)) > 0;
    }

    public async clearLastFmUsernameByUUID(uuid: string): Promise<IUser | null> {
        return await UserModel.findOneAndUpdate(
            { uuid, ...active() },
            { $unset: { lastFmUsername: 1 } },
            { new: true }
        ).exec();
    }

    public async softDeleteUser(id: string): Promise<IUser | null> {
        return await UserModel.findByIdAndUpdate(
            id,
            { $set: { isDeleted: true, deletedAt: new Date() } },
            { new: true }
        ).exec();
    }

    public async restoreUser(id: string): Promise<IUser | null> {
        return await translateDuplicateName(() =>
            UserModel.findByIdAndUpdate(
                id,
                { $set: { isDeleted: false }, $unset: { deletedAt: 1 } },
                { new: true }
            ).exec()
        );
    }

    public async countUsers(): Promise<number> {
        return await UserModel.countDocuments(active()).exec();
    }

    public async countDeletedUsers(): Promise<number> {
        return await UserModel.countDocuments({ isDeleted: true }).exec();
    }

    public async countAdmins(): Promise<number> {
        return await UserModel.countDocuments({ "config.isAdmin": true, ...active() }).exec();
    }
}
