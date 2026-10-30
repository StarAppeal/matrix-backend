import { describe, it, expect } from "vitest";
import { DeviceModel } from "../../../src/db/models/device";

describe("Device indexes", () => {
    const indexes = DeviceModel.schema.indexes();

    it("keeps token hashes and pairing codes unique only where set", () => {
        for (const field of ["tokenHash", "pairingCode"]) {
            const index = indexes.find(([fields]) => fields[field] === 1);
            expect(index?.[1]).toMatchObject({
                unique: true,
                partialFilterExpression: { [field]: { $type: "string" } },
            });
        }
    });

    it("expires devices that never completed pairing", () => {
        const ttl = indexes.find(([fields]) => fields.pairingExpiresAt === 1);
        expect(ttl?.[1].expireAfterSeconds).toBe(3600);
    });
});
