export interface IUserPollingService {
    startPollingForUser(uuid: string, connectionId?: number): void | Promise<void>;
    stopPollingForUser(uuid: string): void;
}
