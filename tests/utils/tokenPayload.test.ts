import { describe, it, expect } from "vitest";
import { UserModel } from "../../src/db/models/user";
import { toTokenPayload } from "../../src/utils/tokenPayload";

describe("toTokenPayload", () => {
    it("uses the hex string of the document id", () => {
        const user = new UserModel({ name: "alice", uuid: "uuid-1" });

        expect(toTokenPayload(user)).toEqual({
            username: "alice",
            id: (user._id as any).toHexString(),
            uuid: "uuid-1",
            tokenVersion: 0,
        });
    });
});
