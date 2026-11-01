import { describe, it, expect, vi, beforeEach } from "vitest";
import { API_KEY_PREFIX, ApiKeyService, MAX_API_KEYS_PER_USER } from "../../../src/services/db/apiKeyService";
import { sha256Hex } from "../../../src/utils/hash";
import { ApiKeyModel } from "../../../src/db/models/apiKey";

vi.mock("../../../src/db/models/apiKey", () => ({
    ApiKeyModel: {
        find: vi.fn(),
        findOne: vi.fn(),
        countDocuments: vi.fn(),
        create: vi.fn(),
        deleteOne: vi.fn(),
        updateOne: vi.fn(),
    },
}));

const exec = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });

describe("ApiKeyService", () => {
    let service: ApiKeyService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new ApiKeyService();
    });

    describe("create", () => {
        it("stores only the hash and returns the plain token once", async () => {
            vi.mocked(ApiKeyModel.countDocuments).mockReturnValue(exec(0) as any);
            vi.mocked(ApiKeyModel.create).mockImplementation(
                async (doc: any) => ({ _id: "k1", createdAt: new Date(0), ...doc }) as any
            );

            const result = await service.create("u1", "Home Assistant");

            if (!result.ok) throw new Error("expected a key");
            expect(result.token).toMatch(new RegExp(`^${API_KEY_PREFIX}[A-Za-z0-9_-]{43}$`));
            const stored = vi.mocked(ApiKeyModel.create).mock.calls[0][0] as any;
            expect(stored).toMatchObject({ userUuid: "u1", name: "Home Assistant", scopes: ["display:write"] });
            expect(stored.tokenHash).toBe(sha256Hex(result.token));
            expect(JSON.stringify(stored)).not.toContain(result.token);
            expect(result.token.startsWith(result.key.prefix)).toBe(true);
            expect(result.key).not.toHaveProperty("tokenHash");
        });

        it("refuses more than the per-user maximum", async () => {
            vi.mocked(ApiKeyModel.countDocuments).mockReturnValue(exec(MAX_API_KEYS_PER_USER) as any);

            expect(await service.create("u1", "one too many")).toEqual({ ok: false, error: "LIMIT_REACHED" });
            expect(ApiKeyModel.create).not.toHaveBeenCalled();
        });

        it("undoes its own key if concurrent requests pushed the user over the limit", async () => {
            vi.mocked(ApiKeyModel.countDocuments)
                .mockReturnValueOnce(exec(MAX_API_KEYS_PER_USER - 1) as any)
                .mockReturnValueOnce(exec(MAX_API_KEYS_PER_USER + 1) as any);
            vi.mocked(ApiKeyModel.create).mockImplementation(async (doc: any) => ({ _id: "k1", ...doc }) as any);
            vi.mocked(ApiKeyModel.deleteOne).mockReturnValue(exec({ deletedCount: 1 }) as any);

            expect(await service.create("u1", "racing")).toEqual({ ok: false, error: "LIMIT_REACHED" });
            expect(ApiKeyModel.deleteOne).toHaveBeenCalledWith({ _id: "k1" });
        });
    });

    describe("findByToken", () => {
        it("looks keys up by hash", async () => {
            const key = { _id: "k1" };
            vi.mocked(ApiKeyModel.findOne).mockReturnValue(exec(key) as any);

            expect(await service.findByToken("lmx_abc")).toBe(key);
            expect(ApiKeyModel.findOne).toHaveBeenCalledWith({ tokenHash: sha256Hex("lmx_abc") });
        });

        it("ignores tokens without the key prefix, like device tokens", async () => {
            expect(await service.findByToken("dev_abc")).toBeNull();
            expect(ApiKeyModel.findOne).not.toHaveBeenCalled();
        });
    });

    it("only removes keys of the given user", async () => {
        vi.mocked(ApiKeyModel.deleteOne).mockReturnValue(exec({ deletedCount: 0 }) as any);

        expect(await service.remove("u1", "k1")).toBe(false);
        expect(ApiKeyModel.deleteOne).toHaveBeenCalledWith({ _id: "k1", userUuid: "u1" });
    });

    describe("touch", () => {
        it("writes lastUsedAt for a key that was not used recently", async () => {
            vi.mocked(ApiKeyModel.updateOne).mockReturnValue(exec({}) as any);

            await service.touch({ _id: "k1", lastUsedAt: new Date(Date.now() - 5 * 60_000) } as any);

            expect(ApiKeyModel.updateOne).toHaveBeenCalledWith(
                { _id: "k1" },
                { $set: { lastUsedAt: expect.any(Date) } }
            );
        });

        it("skips the write within a minute of the last one", async () => {
            await service.touch({ _id: "k1", lastUsedAt: new Date(Date.now() - 10_000) } as any);

            expect(ApiKeyModel.updateOne).not.toHaveBeenCalled();
        });
    });
});
