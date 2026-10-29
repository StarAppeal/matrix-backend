import { describe, expect, it } from "vitest";
import { isKeyOwnedByUser, toKeySegment } from "../../src/utils/s3Keys";

describe("isKeyOwnedByUser", () => {
    it("accepts keys under the user's prefix", () => {
        expect(isKeyOwnedByUser("user-abc/123_image.png", "abc")).toBe(true);
        expect(isKeyOwnedByUser("user-abc/123_..png", "abc")).toBe(true);
    });

    it("rejects keys of other users and missing input", () => {
        expect(isKeyOwnedByUser("user-other/123_image.png", "abc")).toBe(false);
        expect(isKeyOwnedByUser("user-abc/x", "")).toBe(false);
        expect(isKeyOwnedByUser(undefined as never, "abc")).toBe(false);
    });

    it("rejects dot segments that could escape the prefix", () => {
        expect(isKeyOwnedByUser("user-abc/../user-other/x.png", "abc")).toBe(false);
        expect(isKeyOwnedByUser("user-abc/./x.png", "abc")).toBe(false);
        expect(isKeyOwnedByUser("user-abc/a/..", "abc")).toBe(false);
    });
});

describe("toKeySegment", () => {
    it("replaces path separators", () => {
        expect(toKeySegment("a/b\\c.png")).toBe("a_b_c.png");
    });
});
