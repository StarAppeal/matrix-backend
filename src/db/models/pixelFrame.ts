import mongoose, { Document, Schema } from "mongoose";

// Kept out of user.lastState, so the user change stream doesn't carry 12 KB per stroke.
export interface IPixelFrame extends Document {
    userUuid: string;
    pixels: Buffer;
    updatedAt: Date;
}

const pixelFrameSchema = new Schema(
    {
        userUuid: { type: String, required: true, unique: true, index: true },
        pixels: { type: Buffer, required: true },
    },
    { timestamps: true }
);

export const PixelFrameModel = mongoose.model<IPixelFrame>("PixelFrame", pixelFrameSchema);
