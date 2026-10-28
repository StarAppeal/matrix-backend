import { describe, it, expect } from "vitest";
import { UserModel } from "../../../src/db/models/user";

describe("User indexes", () => {
    it("enforces case-insensitive name uniqueness among non-deleted users", () => {
        const uniqueNameIndex = UserModel.schema
            .indexes()
            .find(([fields, options]) => fields.name === 1 && options.unique === true);

        expect(uniqueNameIndex).toBeDefined();
        const [, options] = uniqueNameIndex!;
        expect(options.collation).toEqual({ locale: "en", strength: 2 });
        expect(options.partialFilterExpression).toEqual({ isDeleted: false });
    });
});
