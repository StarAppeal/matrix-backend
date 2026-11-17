import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserModel } from "../../../src/db/models/user";
import { UserService } from "../../../src/services/db/UserService";
import { UsernameTakenError } from "../../../src/services/db/errors";
import { connectToDatabase } from "../../../src/services/db/database.service";

vi.mock("../../../src/services/db/database.service", () => ({
    connectToDatabase: vi.fn(),
}));

vi.mock("../../../src/db/models/user");

const mockedUserModel = vi.mocked(UserModel);
const mockedConnectToDatabase = vi.mocked(connectToDatabase);

const createMockMongooseQuery = (resolveValue: any) => {
    const exec = vi.fn().mockResolvedValue(resolveValue);
    const select = vi.fn().mockReturnValue({ exec });
    const collation = vi.fn().mockReturnValue({ select, exec });
    return { exec, select, collation };
};

describe("UserService", () => {
    let userService: UserService;

    beforeEach(async () => {
        vi.clearAllMocks();
        mockedConnectToDatabase.mockResolvedValue(undefined);

        userService = new UserService();
    });

    describe("updateUserById", () => {
        it("should update user by id and return updated user without password", async () => {
            const userId = "507f1f77bcf86cd799439011";
            const updateData = { name: "Updated Name" };
            const updatedUser = { _id: userId, name: "Updated Name", email: "test@example.com" };

            mockedUserModel.findByIdAndUpdate.mockReturnValue(createMockMongooseQuery(updatedUser) as any);

            const result = await userService.updateUserById(userId, updateData);

            expect(mockedUserModel.findByIdAndUpdate).toHaveBeenCalledWith(userId, updateData, { new: true });
            expect(result).toEqual(updatedUser);
        });

        it("should return null if user not found", async () => {
            mockedUserModel.findByIdAndUpdate.mockReturnValue(createMockMongooseQuery(null) as any);

            const result = await userService.updateUserById("some-id", { name: "Updated Name" });

            expect(result).toBeNull();
        });
    });

    describe("getUserById", () => {
        it("should return user by id", async () => {
            const user = { _id: "user1", name: "Test User" };
            mockedUserModel.findById.mockReturnValue(createMockMongooseQuery(user) as any);

            const result = await userService.getUserById("user1");

            expect(mockedUserModel.findById).toHaveBeenCalledWith("user1");
            expect(result).toEqual(user);
        });

        it("should return null if user not found", async () => {
            mockedUserModel.findById.mockReturnValue(createMockMongooseQuery(null) as any);

            const result = await userService.getUserById("non-existent-id");

            expect(result).toBeNull();
        });
    });

    describe("getUserByUUID", () => {
        it("should return user by UUID", async () => {
            const user = { uuid: "uuid-123", name: "Test User" };
            mockedUserModel.findOne.mockReturnValue(createMockMongooseQuery(user) as any);

            const result = await userService.getUserByUUID("uuid-123");

            expect(mockedUserModel.findOne).toHaveBeenCalledWith({ isDeleted: { $ne: true }, uuid: "uuid-123" });
            expect(result).toEqual(user);
        });
    });

    describe("getUserAuthByName", () => {
        it("should return user with password for authentication", async () => {
            const user = { name: "TestUser", password: "hashedPassword" };
            const mockQuery = createMockMongooseQuery(user);
            mockedUserModel.findOne.mockReturnValue(mockQuery as any);

            const result = await userService.getUserAuthByName("TestUser");

            expect(mockedUserModel.findOne).toHaveBeenCalledWith({ isDeleted: { $ne: true }, name: "TestUser" });
            expect(mockQuery.collation).toHaveBeenCalledWith({ locale: "en", strength: 2 });
            expect(mockQuery.select).toHaveBeenCalledWith("+password");
            expect(result).toEqual(user);
        });
    });

    describe("createUser", () => {
        it("should create user and return without password", async () => {
            const userData = { name: "New User", password: "hashedPassword", uuid: "new-uuid" };
            const createdUserWithPassword = { ...userData, _id: "newUser1" };
            const createdUserDocument = {
                ...createdUserWithPassword,
                toObject: () => createdUserWithPassword,
            };
            mockedUserModel.create.mockResolvedValue(createdUserDocument as any);

            const result = await userService.createUser(userData as any);

            expect(mockedUserModel.create).toHaveBeenCalledWith(userData);
            expect(result).not.toHaveProperty("password");
            expect(result.name).toBe("New User");
            expect(result._id).toBe("newUser1");
        });
    });

    describe("duplicate user names", () => {
        const duplicateNameError = Object.assign(new Error("E11000 duplicate key"), {
            code: 11000,
            keyPattern: { name: 1 },
        });

        it("createUser should throw UsernameTakenError on a duplicate name", async () => {
            mockedUserModel.create.mockRejectedValue(duplicateNameError);

            await expect(userService.createUser({ name: "Alice" } as any)).rejects.toBeInstanceOf(UsernameTakenError);
        });

        it("updateUserById should throw UsernameTakenError on a duplicate name", async () => {
            const exec = vi.fn().mockRejectedValue(duplicateNameError);
            mockedUserModel.findByIdAndUpdate.mockReturnValue({ exec } as any);

            await expect(userService.updateUserById("id", { name: "Alice" })).rejects.toBeInstanceOf(
                UsernameTakenError
            );
        });

        it("restoreUser should throw UsernameTakenError if the name was taken meanwhile", async () => {
            const exec = vi.fn().mockRejectedValue(duplicateNameError);
            mockedUserModel.findByIdAndUpdate.mockReturnValue({ exec } as any);

            await expect(userService.restoreUser("id")).rejects.toBeInstanceOf(UsernameTakenError);
        });

        it("should not translate unrelated errors", async () => {
            const exec = vi.fn().mockRejectedValue(new Error("boom"));
            mockedUserModel.findByIdAndUpdate.mockReturnValue({ exec } as any);

            await expect(userService.restoreUser("id")).rejects.toThrow("boom");
        });
    });

    describe("existsUserByName", () => {
        it("should return true if user exists", async () => {
            const collation = vi.fn().mockResolvedValue(1);
            // @ts-expect-error -- countDocuments is mocked as a query exposing only collation()
            mockedUserModel.countDocuments.mockReturnValue({ collation });

            const result = await userService.existsUserByName("ExistingUser");

            expect(collation).toHaveBeenCalledWith({ locale: "en", strength: 2 });

            expect(mockedUserModel.countDocuments).toHaveBeenCalledWith({
                isDeleted: { $ne: true },
                name: "ExistingUser",
            });
            expect(result).toBe(true);
        });

        it("should return false if user does not exist", async () => {
            // @ts-expect-error -- countDocuments is mocked as a query exposing only collation()
            mockedUserModel.countDocuments.mockReturnValue({ collation: vi.fn().mockResolvedValue(0) });

            const result = await userService.existsUserByName("NonExistentUser");

            expect(result).toBe(false);
        });
    });

    describe("updateUserByUUID", () => {
        it("only updates users that are not deleted", async () => {
            const updatedUser = { uuid: "uuid-123", timezone: "Europe/Berlin" };
            mockedUserModel.findOneAndUpdate.mockReturnValue(createMockMongooseQuery(updatedUser) as any);

            const result = await userService.updateUserByUUID("uuid-123", { timezone: "Europe/Berlin" });

            expect(mockedUserModel.findOneAndUpdate).toHaveBeenCalledWith(
                { uuid: "uuid-123", isDeleted: { $ne: true } },
                { $set: { timezone: "Europe/Berlin" } },
                { new: true }
            );
            expect(result).toEqual(updatedUser);
        });
    });

    describe("getActiveTokenVersion", () => {
        const mockLeanQuery = (value: unknown) => {
            const exec = vi.fn().mockResolvedValue(value);
            const lean = vi.fn().mockReturnValue({ exec });
            const select = vi.fn().mockReturnValue({ lean });
            return { select };
        };

        it("returns the token version of a non-deleted user", async () => {
            mockedUserModel.findOne.mockReturnValue(mockLeanQuery({ tokenVersion: 3 }) as any);

            await expect(userService.getActiveTokenVersion("uuid-123")).resolves.toBe(3);
            expect(mockedUserModel.findOne).toHaveBeenCalledWith({
                uuid: "uuid-123",
                isDeleted: { $ne: true },
                $or: [{ guestExpiresAt: null }, { guestExpiresAt: { $gt: expect.any(Date) } }],
            });
        });

        it("treats users without a stored version as version 0", async () => {
            mockedUserModel.findOne.mockReturnValue(mockLeanQuery({}) as any);

            await expect(userService.getActiveTokenVersion("uuid-123")).resolves.toBe(0);
        });

        it("is null for deleted or unknown users", async () => {
            mockedUserModel.findOne.mockReturnValue(mockLeanQuery(null) as any);

            await expect(userService.getActiveTokenVersion("uuid-123")).resolves.toBeNull();
        });
    });

    describe("guest queries", () => {
        it("finds expired guests and long soft-deleted accounts, skipping the excluded ones", async () => {
            const exec = vi.fn().mockResolvedValue([{ uuid: "g1" }, { uuid: "u2" }]);
            const lean = vi.fn().mockReturnValue({ exec });
            const limit = vi.fn().mockReturnValue({ lean });
            const select = vi.fn().mockReturnValue({ limit });
            mockedUserModel.find.mockReturnValue({ select } as any);
            const deletedBefore = new Date("2026-10-10T00:00:00Z");

            await expect(userService.findAccountsToPurge(deletedBefore, 50, ["g0"])).resolves.toEqual(["g1", "u2"]);
            expect(mockedUserModel.find).toHaveBeenCalledWith({
                $or: [
                    { "config.isGuest": true, guestExpiresAt: { $lte: expect.any(Date) } },
                    { isDeleted: true, deletedAt: { $lte: deletedBefore } },
                ],
                uuid: { $nin: ["g0"] },
            });
            expect(limit).toHaveBeenCalledWith(50);
        });

        it("looks up only soft-deleted users for purging", async () => {
            mockedUserModel.findOne.mockReturnValue(createMockMongooseQuery({ uuid: "u1" }) as any);

            await expect(userService.getDeletedUserById("id1")).resolves.toEqual({ uuid: "u1" });
            expect(mockedUserModel.findOne).toHaveBeenCalledWith({ _id: "id1", isDeleted: true });
        });

        it("lets an active guest expire now and leaves other users alone", async () => {
            mockedUserModel.updateOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({}) } as any);

            await userService.expireGuest("g1");

            expect(mockedUserModel.updateOne).toHaveBeenCalledWith(
                { uuid: "g1", "config.isGuest": true, guestExpiresAt: { $gt: expect.any(Date) } },
                { $set: { guestExpiresAt: expect.any(Date) } }
            );
        });

        it("counts only guests that have not expired", async () => {
            mockedUserModel.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(4) } as any);

            await expect(userService.countActiveGuests()).resolves.toBe(4);
            expect(mockedUserModel.countDocuments).toHaveBeenCalledWith({
                "config.isGuest": true,
                guestExpiresAt: { $gt: expect.any(Date) },
                isDeleted: { $ne: true },
            });
        });

        it("leaves guests out of the user count", async () => {
            mockedUserModel.countDocuments.mockReturnValue({ exec: vi.fn().mockResolvedValue(7) } as any);

            await expect(userService.countUsers()).resolves.toBe(7);
            expect(mockedUserModel.countDocuments).toHaveBeenCalledWith({
                isDeleted: { $ne: true },
                "config.isGuest": { $ne: true },
            });
        });

        it("hard-deletes by uuid", async () => {
            mockedUserModel.deleteOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 1 }) } as any);

            await expect(userService.deleteUserByUUID("g1")).resolves.toBe(true);
            expect(mockedUserModel.deleteOne).toHaveBeenCalledWith({ uuid: "g1" });
        });
    });

    describe("clearLastFmUsernameByUUID", () => {
        it("should clear lastFmUsername config and return updated user", async () => {
            const updatedUser = { uuid: "uuid-123", name: "Test User" };
            mockedUserModel.findOneAndUpdate.mockReturnValue(createMockMongooseQuery(updatedUser) as any);

            const result = await userService.clearLastFmUsernameByUUID("uuid-123");

            expect(mockedUserModel.findOneAndUpdate).toHaveBeenCalledWith(
                { uuid: "uuid-123", isDeleted: { $ne: true } },
                { $unset: { lastFmUsername: 1 } },
                { new: true }
            );
            expect(result).toEqual(updatedUser);
        });

        it("should return null if user not found", async () => {
            mockedUserModel.findOneAndUpdate.mockReturnValue(createMockMongooseQuery(null) as any);

            const result = await userService.clearLastFmUsernameByUUID("non-existent-uuid");

            expect(result).toBeNull();
        });
    });

    describe("setMatrixModeByUUID", () => {
        it("only sets the mode, leaving the rest of the state untouched", async () => {
            const updatedUser = { uuid: "uuid-123", lastState: { global: { mode: "pixel" } } };
            mockedUserModel.findOneAndUpdate.mockReturnValue(createMockMongooseQuery(updatedUser) as any);

            const result = await userService.setMatrixModeByUUID("uuid-123", "pixel");

            expect(mockedUserModel.findOneAndUpdate).toHaveBeenCalledWith(
                { uuid: "uuid-123", isDeleted: { $ne: true } },
                { $set: { "lastState.global.mode": "pixel" } },
                { new: true }
            );
            expect(result).toEqual(updatedUser);
        });
    });

    describe("setMatrixTextByUUID", () => {
        it("sets text mode and only the given text fields", async () => {
            const updatedUser = { uuid: "uuid-123" };
            mockedUserModel.findOneAndUpdate.mockReturnValue(createMockMongooseQuery(updatedUser) as any);

            const result = await userService.setMatrixTextByUUID("uuid-123", {
                text: "Hi",
                size: 2,
                align: undefined,
            });

            expect(mockedUserModel.findOneAndUpdate).toHaveBeenCalledWith(
                { uuid: "uuid-123", isDeleted: { $ne: true } },
                { $set: { "lastState.global.mode": "text", "lastState.text.text": "Hi", "lastState.text.size": 2 } },
                { new: true }
            );
            expect(result).toEqual(updatedUser);
        });
    });
});
