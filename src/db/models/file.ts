import mongoose from "mongoose";

export interface File {
    _id: mongoose.Types.ObjectId;
    userId: string;
    objectKey: string;
    originalName: string;
    mimeType: string;
    size: number;
    // SHA-256 of the content; missing on files uploaded before duplicate checks used it
    sha256?: string;
    uploadedAt: Date;
}

const fileSchema = new mongoose.Schema<File>(
    {
        userId: {
            type: String,
            required: true,
        },
        objectKey: {
            type: String,
            required: true,
            unique: true,
        },
        originalName: {
            type: String,
            required: true,
        },
        mimeType: {
            type: String,
            required: true,
        },
        size: {
            type: Number,
            required: true,
        },
        sha256: {
            type: String,
        },
        uploadedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

fileSchema.index({ userId: 1 });
fileSchema.index({ userId: 1, sha256: 1 });

export const FileModel = mongoose.model<File>("File", fileSchema);
