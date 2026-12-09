import { describe, it, expect, vi, beforeEach, afterEach, Mocked } from "vitest";
import { TamagotchiPollingService } from "../../src/services/tamagotchiPollingService";
import { TamagotchiService } from "../../src/services/db/tamagotchiService";
import { appEventBus, TAMAGOTCHI_STATE_UPDATED_EVENT } from "../../src/utils/eventBus";
import { TamagotchiState, TICK_INTERVAL_MS } from "../../src/db/models/tamagotchi";

vi.mock("../../src/utils/eventBus", () => ({
    appEventBus: {
        emit: vi.fn(),
    },
    TAMAGOTCHI_STATE_UPDATED_EVENT: "TAMAGOTCHI_STATE_UPDATED_EVENT",
}));

describe("TamagotchiPollingService", () => {
    let tamagotchiPollingService: TamagotchiPollingService;
    let mockTamagotchiService: Mocked<TamagotchiService>;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();

        mockTamagotchiService = {
            getOrEvaluatePet: vi.fn(),
            processTick: vi.fn(),
            feed: vi.fn(),
            evaluateStatus: vi.fn(),
            isBusy: vi.fn(),
            activeStatus: vi.fn(),
        } as unknown as Mocked<TamagotchiService>;

        TamagotchiService.toPayload = vi.fn().mockReturnValue({
            hunger: 80,
            happiness: 80,
            hygiene: 100,
            energy: 100,
            status: TamagotchiState.IDLE_HAPPY,
        });

        tamagotchiPollingService = new TamagotchiPollingService(mockTamagotchiService);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("should start polling and emit initial update", async () => {
        const mockPet = { uuid: "test-uuid" } as any;
        mockTamagotchiService.getOrEvaluatePet.mockResolvedValue(mockPet);

        await tamagotchiPollingService.startPollingForUser("test-uuid");

        expect(mockTamagotchiService.getOrEvaluatePet).toHaveBeenCalledWith("test-uuid");
        expect(appEventBus.emit).toHaveBeenCalledWith(TAMAGOTCHI_STATE_UPDATED_EVENT, {
            uuid: "test-uuid",
            payload: expect.any(Object),
        });
    });

    it("resends the pet when already active without starting a second loop", async () => {
        const mockPet = { uuid: "test-uuid" } as any;
        mockTamagotchiService.getOrEvaluatePet.mockResolvedValue(mockPet);
        mockTamagotchiService.processTick.mockResolvedValue(null);

        await tamagotchiPollingService.startPollingForUser("test-uuid");
        const timers = vi.getTimerCount();
        await tamagotchiPollingService.startPollingForUser("test-uuid", 2);

        expect(appEventBus.emit).toHaveBeenCalledTimes(2);
        expect(appEventBus.emit).toHaveBeenLastCalledWith(TAMAGOTCHI_STATE_UPDATED_EVENT, {
            uuid: "test-uuid",
            payload: expect.any(Object),
            connectionId: 2,
        });
        expect(vi.getTimerCount()).toBe(timers);
    });

    it("does not keep ticking for a user stopped while the pet was loading", async () => {
        let resolvePet: (pet: any) => void = () => {};
        mockTamagotchiService.getOrEvaluatePet.mockReturnValue(new Promise((resolve) => (resolvePet = resolve)));

        const starting = tamagotchiPollingService.startPollingForUser("test-uuid");
        tamagotchiPollingService.stopPollingForUser("test-uuid");
        resolvePet({ uuid: "test-uuid" });
        await starting;

        await vi.advanceTimersByTimeAsync(TICK_INTERVAL_MS);

        expect(mockTamagotchiService.processTick).not.toHaveBeenCalled();
        expect(appEventBus.emit).not.toHaveBeenCalled();
    });

    it("stops again when loading the pet fails on the first start", async () => {
        mockTamagotchiService.getOrEvaluatePet.mockRejectedValue(new Error("db down"));

        await expect(tamagotchiPollingService.startPollingForUser("test-uuid")).rejects.toThrow("db down");
        await vi.advanceTimersByTimeAsync(TICK_INTERVAL_MS);

        expect(mockTamagotchiService.processTick).not.toHaveBeenCalled();
    });

    it("should tick on interval", async () => {
        const mockPet = { uuid: "test-uuid" } as any;
        mockTamagotchiService.getOrEvaluatePet.mockResolvedValue(mockPet);
        mockTamagotchiService.processTick.mockResolvedValue(mockPet);

        mockTamagotchiService.isBusy.mockReturnValue(false);

        await tamagotchiPollingService.startPollingForUser("test-uuid");

        await vi.advanceTimersByTimeAsync(TICK_INTERVAL_MS);

        expect(mockTamagotchiService.processTick).toHaveBeenCalledWith("test-uuid");

        // Initial emit + 1 tick emit
        expect(appEventBus.emit).toHaveBeenCalledTimes(2);
    });

    it("keeps a running action in the initial and the tick update", async () => {
        const mockPet = { uuid: "test-uuid" } as any;
        mockTamagotchiService.getOrEvaluatePet.mockResolvedValue(mockPet);
        mockTamagotchiService.processTick.mockResolvedValue(mockPet);
        mockTamagotchiService.activeStatus.mockReturnValue(TamagotchiState.EATING);

        await tamagotchiPollingService.startPollingForUser("test-uuid");
        await vi.advanceTimersByTimeAsync(TICK_INTERVAL_MS);

        expect(mockTamagotchiService.activeStatus).toHaveBeenCalledWith("test-uuid");
        expect(TamagotchiService.toPayload).toHaveBeenCalledTimes(2);
        expect(TamagotchiService.toPayload).toHaveBeenNthCalledWith(1, mockPet, TamagotchiState.EATING);
        expect(TamagotchiService.toPayload).toHaveBeenNthCalledWith(2, mockPet, TamagotchiState.EATING);
    });

    it("should stop polling", async () => {
        const mockPet = { uuid: "test-uuid" } as any;
        mockTamagotchiService.getOrEvaluatePet.mockResolvedValue(mockPet);

        await tamagotchiPollingService.startPollingForUser("test-uuid");

        tamagotchiPollingService.stopPollingForUser("test-uuid");
        vi.advanceTimersByTime(TICK_INTERVAL_MS);

        expect(mockTamagotchiService.processTick).not.toHaveBeenCalled();
    });
});
