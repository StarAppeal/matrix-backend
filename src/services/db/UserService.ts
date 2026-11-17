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
// Expired guests stay in the collection until the cleanup job removes them, but must not authenticate.
const notExpiredGuest = () => ({ $or: [{ guestExpiresAt: null }, { guestExpiresAt: { $gt: new Date() } }] });
const activeGuest = () => ({ "config.isGuest": true, guestExpiresAt: { $gt: new Date() }, ...active() });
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

    /** Sets the password and revokes all issued tokens in one write. */
    public async changePassword(uuid: string, passwordHash: string): Promise<IUser | null> {
        return await UserModel.findOneAndUpdate(
            { uuid, ...active() },
            { $set: { password: passwordHash }, $inc: { tokenVersion: 1 } },
            { new: true }
        ).exec();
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

    public async getAllUsersIncludingDeleted(): Promise<IUser[]> {
        return await UserModel.find({}).exec();
    }

    public async getUserById(id: string): Promise<IUser | null> {
        return await UserModel.findById(id).exec();
    }

    public async getUserByUUID(uuid: string): Promise<IUser | null> {
        return await UserModel.findOne({ uuid, ...active() }).exec();
    }

    /** The current token version of an active user; null if the user doesn't exist, is deleted or an expired guest. */
    /** Lets a guest run out now: tokens stop working, the slot is free and the cleanup job removes it. */
    public async expireGuest(uuid: string): Promise<void> {
        await UserModel.updateOne(
            { uuid, "config.isGuest": true, guestExpiresAt: { $gt: new Date() } },
            { $set: { guestExpiresAt: new Date() } }
        ).exec();
    }

    public async getActiveTokenVersion(uuid: string): Promise<number | null> {
        const user = await UserModel.findOne({ uuid, ...active(), ...notExpiredGuest() })
            .select("tokenVersion")
            .lean<{ tokenVersion?: number }>()
            .exec();
        return user ? (user.tokenVersion ?? 0) : null;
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

    public async getDeletedUserById(id: string): Promise<IUser | null> {
        return await UserModel.findOne({ _id: id, isDeleted: true }).exec();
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

    /** Hard delete, only used by the account deletion path once everything else of the user is gone. */
    public async deleteUserByUUID(uuid: string): Promise<boolean> {
        const result = await UserModel.deleteOne({ uuid }).exec();
        return result.deletedCount > 0;
    }

    /** Expired guests and accounts soft-deleted at or before `deletedBefore`. */
    public async findAccountsToPurge(
        deletedBefore: Date,
        limit: number,
        excludeUuids: string[] = []
    ): Promise<string[]> {
        const users = await UserModel.find({
            $or: [
                { "config.isGuest": true, guestExpiresAt: { $lte: new Date() } },
                { isDeleted: true, deletedAt: { $lte: deletedBefore } },
            ],
            ...(excludeUuids.length > 0 && { uuid: { $nin: excludeUuids } }),
        })
            .select("uuid")
            .limit(limit)
            .lean<{ uuid: string }[]>()
            .exec();
        return users.map((user) => user.uuid);
    }

    public async countActiveGuests(): Promise<number> {
        return await UserModel.countDocuments(activeGuest()).exec();
    }

    public async countUsers(): Promise<number> {
        return await UserModel.countDocuments({ ...active(), "config.isGuest": { $ne: true } }).exec();
    }

    public async countDeletedUsers(): Promise<number> {
        return await UserModel.countDocuments({ isDeleted: true }).exec();
    }

    public async countAdmins(): Promise<number> {
        return await UserModel.countDocuments({ "config.isAdmin": true, ...active() }).exec();
    }
}
