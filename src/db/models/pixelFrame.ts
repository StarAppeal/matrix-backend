import mongoose, { Document, Schema } from "mongoose";

export const PIXEL_SOURCES = ["canvas", "api"] as const;
export type PixelSource = (typeof PIXEL_SOURCES)[number];

// Kept out of user.lastState, so the user change stream doesn't carry 12 KB per stroke.
export interface IPixelFrame extends Document {
    userUuid: string;
    pixels: Buffer;
    source: PixelSource;
    updatedAt: Date;
}

const pixelFrameSchema = new Schema(
    {
        userUuid: { type: String, required: true, unique: true, index: true },
        pixels: { type: Buffer, required: true },
        source: { type: String, enum: PIXEL_SOURCES, required: true },
    },
    { timestamps: true }
);

export const PixelFrameModel = mongoose.model<IPixelFrame>("PixelFrame", pixelFrameSchema);
