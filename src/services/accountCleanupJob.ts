import logger from "../utils/logger";
import { UserService } from "./db/UserService";
import { AccountDeletionService } from "./accountDeletion";
import { DAY_IN_MS } from "../config/constants";

export const ACCOUNT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
// Stated in the privacy policy; until then an admin can still restore the account
export const DELETED_ACCOUNT_RETENTION_MS = 30 * DAY_IN_MS;
const BATCH_SIZE = 50;

/** Hard-deletes expired guests and accounts that were soft-deleted longer than the retention period ago. */
export class AccountCleanupJob {
    private timer: NodeJS.Timeout | null = null;
    private running: Promise<void> | null = null;

    constructor(
        private readonly userService: Pick<UserService, "findAccountsToPurge">,
        private readonly accountDeletion: Pick<AccountDeletionService, "hardDeleteUser">,
        private readonly intervalMs = ACCOUNT_CLEANUP_INTERVAL_MS,
        private readonly deletedRetentionMs = DELETED_ACCOUNT_RETENTION_MS
    ) {}

    public start(): void {
        if (this.timer) return;
        void this.runOnce();
        this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
        this.timer.unref?.();
    }

    public async stop(): Promise<void> {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        await this.running;
    }

    /** Skips if the previous run is still busy. */
    public runOnce(): Promise<void> {
        if (!this.running) {
            this.running = this.cleanUp().finally(() => {
                this.running = null;
            });
        }
        return this.running;
    }

    private async cleanUp(): Promise<void> {
        const deletedBefore = new Date(Date.now() - this.deletedRetentionMs);
        // Accounts that could not be deleted completely are retried on the next run, not in this one
        const failed: string[] = [];
        let deleted = 0;
        try {
            for (;;) {
                const batch = await this.userService.findAccountsToPurge(deletedBefore, BATCH_SIZE, failed);
                for (const uuid of batch) {
                    try {
                        if (await this.accountDeletion.hardDeleteUser(uuid)) deleted++;
                        else failed.push(uuid);
                    } catch (error) {
                        failed.push(uuid);
                        logger.error(`Account cleanup: deleting ${uuid} failed:`, error);
                    }
                }
                if (batch.length < BATCH_SIZE) break;
            }
        } catch (error) {
            logger.error("Account cleanup run failed:", error);
        }
        if (deleted > 0 || failed.length > 0) {
            logger.info(`Account cleanup: ${deleted} account(s) deleted, ${failed.length} to retry`);
        }
    }
}
