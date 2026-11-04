import { FileModel, File } from "../../db/models/file";
import logger from "../../utils/logger";

export class FileService {
    async createFileRecord(
        userId: string,
        objectKey: string,
        originalName: string,
        mimeType: string,
        size: number,
        sha256: string
    ): Promise<File> {
        const fileRecord = new FileModel({
            userId,
            objectKey,
            originalName,
            mimeType,
            size,
            sha256,
            uploadedAt: new Date(),
        });

        return await fileRecord.save();
    }

    async getFilesByUserId(userId: string): Promise<File[]> {
        return FileModel.find({ userId }).sort({ uploadedAt: -1 }).exec();
    }

    async countFilesByUserId(userId: string): Promise<number> {
        return FileModel.countDocuments({ userId }).exec();
    }

    async deleteFileRecord(objectKey: string): Promise<boolean> {
        const result = await FileModel.deleteOne({ objectKey });
        return result.deletedCount > 0;
    }

    async isFileDuplicate(sha256: string, userId: string): Promise<boolean> {
        try {
            const count = await FileModel.countDocuments({
                userId,
                sha256,
            });

            return count > 0;
        } catch (error) {
            logger.error(`Error checking file duplicate: ${error}`);
            return false;
        }
    }
}
