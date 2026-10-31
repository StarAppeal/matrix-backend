import mongoose, { Document, Schema } from "mongoose";

export const API_SCOPES = ["display:write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export interface IApiKey extends Document {
    userUuid: string;
    name: string;
    /** Start of the token, only for telling keys apart in the UI. */
    prefix: string;
    tokenHash: string;
    scopes: ApiScope[];
    lastUsedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

const apiKeySchema = new Schema(
    {
        userUuid: { type: String, required: true, index: true },
        name: { type: String, required: true, maxlength: 64 },
        prefix: { type: String, required: true },
        tokenHash: { type: String, required: true, unique: true },
        scopes: { type: [{ type: String, enum: API_SCOPES }], default: ["display:write"] },
        lastUsedAt: { type: Date },
    },
    { timestamps: true }
);

export const ApiKeyModel = mongoose.model<IApiKey>("ApiKey", apiKeySchema);
