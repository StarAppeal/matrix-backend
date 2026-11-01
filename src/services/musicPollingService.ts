import { appEventBus, MUSIC_STATE_UPDATED_EVENT } from "../utils/eventBus";
import { UserService } from "./db/UserService";
import { LastFmApiService } from "./lastFmApiService";
import { MusicState } from "../interfaces/MusicState";
import logger from "../utils/logger";

import { IUserPollingService } from "./IUserPollingService";

export class MusicPollingService implements IUserPollingService {
    private readonly userStateCache = new Map<string, MusicState>();
    private readonly activePolls = new Map<string, NodeJS.Timeout | null>();
    // One token per start; a poll still awaiting Last.fm after stop/start belongs to a stale run and must end
    private readonly runs = new Map<string, object>();

    constructor(
        private readonly userService: UserService,
        private readonly musicApiService: LastFmApiService
    ) {}

    public startPollingForUser(uuid: string, connectionId?: number): void {
        if (this.activePolls.has(uuid)) {
            // Another connection of the user joined; it needs the current track right away.
            const cachedState = this.userStateCache.get(uuid);
            if (cachedState) appEventBus.emit(MUSIC_STATE_UPDATED_EVENT, { uuid, state: cachedState, connectionId });
            return;
        }

        logger.info(`Starting Music polling service for user ${uuid}`);

        // Invalidate cache on new subscription so the current track is immediately emitted
        this.userStateCache.delete(uuid);

        const run = {};
        this.runs.set(uuid, run);
        const isCurrent = () => this.runs.get(uuid) === run;

        const poll = async () => {
            if (!isCurrent()) return;

            try {
                await this._pollUser(uuid, isCurrent);
            } catch (error) {
                logger.error(`Music polling failed for user ${uuid}, retrying on next tick:`, error);
            }

            if (isCurrent()) {
                const timeoutId = setTimeout(poll, 4000);
                this.activePolls.set(uuid, timeoutId);
            }
        };

        this.activePolls.set(uuid, null);
        poll();
    }

    public stopPollingForUser(uuid: string): void {
        if (this.activePolls.has(uuid)) {
            logger.info(`Stopping Music polling service for user ${uuid}`);
            const timeoutId = this.activePolls.get(uuid);
            if (timeoutId !== null && timeoutId !== undefined) {
                clearTimeout(timeoutId);
            }
            this.activePolls.delete(uuid);
            this.runs.delete(uuid);
            this.userStateCache.delete(uuid);
        }
    }

    public stopAll(): void {
        for (const uuid of [...this.activePolls.keys()]) {
            this.stopPollingForUser(uuid);
        }
    }

    private async _pollUser(uuid: string, isCurrent: () => boolean = () => this.activePolls.has(uuid)): Promise<void> {
        const user = await this.userService.getUserByUUID(uuid);
        if (!isCurrent()) return;

        if (!user || !user.lastFmUsername) {
            logger.warn(`User ${uuid} has no lastFmUsername. Stopping polling service.`);
            this.stopPollingForUser(uuid);
            return;
        }

        const currentState = await this.musicApiService.getCurrentlyPlaying(user.lastFmUsername);

        // Check if polling was cancelled while awaiting Last.fm
        if (!isCurrent()) return;

        const lastState = this.userStateCache.get(uuid);

        if (this._hasStateChanged(lastState, currentState)) {
            logger.debug(`Music state changed for user ${uuid} - emitting update`);
            this.userStateCache.set(uuid, currentState);
            appEventBus.emit(MUSIC_STATE_UPDATED_EVENT, { uuid, state: currentState });
        }
    }

    private _hasStateChanged(last: MusicState | undefined, current: MusicState): boolean {
        if (!last) return true;
        if (last.isPlaying !== current.isPlaying) return true;
        if (!current.isPlaying) return false;

        return last.title !== current.title || last.artist !== current.artist;
    }
}
