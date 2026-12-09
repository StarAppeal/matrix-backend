import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeStatus, simulateTicks, TamagotchiService } from "../../../src/services/db/tamagotchiService";
import {
    AWAKE_DECAY_RATES,
    SLEEPING_DECAY_RATES,
    TamagotchiModel,
    TamagotchiState,
    TICK_INTERVAL_MS,
} from "../../../src/db/models/tamagotchi";
import { appEventBus, TAMAGOTCHI_STATE_UPDATED_EVENT } from "../../../src/utils/eventBus";

vi.mock("../../../src/db/models/tamagotchi", async () => {
    const actual = await vi.importActual<any>("../../../src/db/models/tamagotchi");
    return {
        ...actual,
        TamagotchiModel: {
            findOne: vi.fn(),
            create: vi.fn(),
        },
    };
});

describe("TamagotchiService", () => {
    let tamagotchiService: TamagotchiService;

    beforeEach(() => {
        vi.clearAllMocks();
        // Animation timers of earlier tests would otherwise fire into this test's mocks
        vi.clearAllTimers();
        vi.useFakeTimers();
        tamagotchiService = new TamagotchiService();
    });

    const createMockPet = (overrides: Partial<any> = {}) => ({
        uuid: "test-uuid",
        hunger: 80,
        happiness: 80,
        hygiene: 100,
        energy: 100,
        status: TamagotchiState.IDLE_HAPPY,
        lastCalculatedAt: new Date(),
        save: vi.fn().mockResolvedValue(true),
        ...overrides,
    });

    it("should toPayload correctly", () => {
        const pet = createMockPet();
        const payload = TamagotchiService.toPayload(pet as any);
        expect(payload).toEqual({
            hunger: 80,
            happiness: 80,
            hygiene: 100,
            energy: 100,
            status: TamagotchiState.IDLE_HAPPY,
            visuals: {
                dirt_intensity: 0,
                has_glasses: false,
                stink_intensity: 0,
            },
        });
    });

    describe("getOrEvaluatePet", () => {
        it("should create pet if not found", async () => {
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(null);
            const mockPet = createMockPet();
            vi.mocked(TamagotchiModel.create).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.getOrEvaluatePet("test-uuid");

            expect(TamagotchiModel.create).toHaveBeenCalledWith({ uuid: "test-uuid" });
            expect(pet).toBe(mockPet);
        });

        it("should apply missed ticks decay when awake", async () => {
            const tenTicksAgo = new Date(Date.now() - 10 * TICK_INTERVAL_MS);
            const mockPet = createMockPet({ lastCalculatedAt: tenTicksAgo });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.getOrEvaluatePet("test-uuid");

            expect(pet.hunger).toBe(80 - 10 * AWAKE_DECAY_RATES.hunger);
            expect(pet.happiness).toBe(80 - 10 * AWAKE_DECAY_RATES.happiness);
            expect(pet.hygiene).toBe(100 - 10 * AWAKE_DECAY_RATES.hygiene);
            expect(pet.save).toHaveBeenCalled();
        });

        it("falls asleep offline instead of starving at the awake rate", async () => {
            // Energy 5 lasts 50 awake ticks; the rest of the 5 hours is spent asleep
            const fiveHoursAgo = new Date(Date.now() - 300 * TICK_INTERVAL_MS);
            const mockPet = createMockPet({ lastCalculatedAt: fiveHoursAgo, energy: 5 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.getOrEvaluatePet("test-uuid");

            expect(pet.status).toBe(TamagotchiState.SLEEPING);
            expect(pet.hunger).toBeCloseTo(80 - 50 * AWAKE_DECAY_RATES.hunger - 250 * SLEEPING_DECAY_RATES.hunger);
            expect(pet.energy).toBeCloseTo(250 * -SLEEPING_DECAY_RATES.energy);
        });

        it("should apply missed ticks decay when asleep", async () => {
            const tenTicksAgo = new Date(Date.now() - 10 * TICK_INTERVAL_MS);
            const mockPet = createMockPet({
                lastCalculatedAt: tenTicksAgo,
                status: TamagotchiState.SLEEPING,
                energy: 50,
            });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.getOrEvaluatePet("test-uuid");

            expect(pet.hunger).toBe(80 - 10 * SLEEPING_DECAY_RATES.hunger);
            expect(pet.happiness).toBe(80 - 10 * SLEEPING_DECAY_RATES.happiness);
            expect(pet.hygiene).toBe(100 - 10 * SLEEPING_DECAY_RATES.hygiene);
            expect(pet.save).toHaveBeenCalled();
        });
    });

    describe("processTick", () => {
        it("should do nothing if dead", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.DEAD });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.processTick("test-uuid");

            expect(pet?.hunger).toBe(80);
            expect(mockPet.save).not.toHaveBeenCalled();
        });

        it("should decay values awake", async () => {
            const mockPet = createMockPet();
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.processTick("test-uuid");

            expect(pet?.hunger).toBe(80 - AWAKE_DECAY_RATES.hunger);
            expect(pet?.happiness).toBe(80 - AWAKE_DECAY_RATES.happiness);
            expect(pet?.hygiene).toBe(100 - AWAKE_DECAY_RATES.hygiene);
            expect(mockPet.save).toHaveBeenCalled();
        });

        it("should decay values when asleep", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.SLEEPING });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.processTick("test-uuid");

            expect(pet?.hunger).toBe(80 - SLEEPING_DECAY_RATES.hunger);
            expect(pet?.happiness).toBe(80 - SLEEPING_DECAY_RATES.happiness);
            expect(pet?.hygiene).toBe(100 - SLEEPING_DECAY_RATES.hygiene);
            expect(mockPet.save).toHaveBeenCalled();
        });
    });

    describe("feed", () => {
        it("should increase hunger and set state to EATING", async () => {
            const mockPet = createMockPet({ hunger: 50 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.feed("test-uuid");

            expect(pet?.hunger).toBe(75);
            expect(pet?.status).toBe(TamagotchiState.EATING);
            expect(mockPet.save).toHaveBeenCalled();
        });

        it("should not exceed 100 hunger", async () => {
            const mockPet = createMockPet({ hunger: 90 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.feed("test-uuid");

            expect(pet?.hunger).toBe(100);
        });
    });

    describe("clean", () => {
        it("should increase hygiene and happiness and set state to CLEANING", async () => {
            const mockPet = createMockPet({ hygiene: 0, happiness: 50 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.clean("test-uuid");

            expect(pet?.hygiene).toBe(100);
            expect(pet?.happiness).toBe(55);
            expect(pet?.status).toBe(TamagotchiState.CLEANING);
            expect(mockPet.save).toHaveBeenCalled();
        });
    });

    describe("sleep", () => {
        it("should set state to SLEEPING if awake", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.IDLE_HAPPY });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const pet = await tamagotchiService.sleep("test-uuid");

            expect(pet?.status).toBe(TamagotchiState.SLEEPING);
            expect(mockPet.save).toHaveBeenCalled();
        });
    });

    describe("awake", () => {
        it("should set state to AWAKING immediately and resolve to real state after 4 seconds", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.SLEEPING, energy: 80 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const emitSpy = vi.spyOn(appEventBus, "emit");
            const pet = await tamagotchiService.awake("test-uuid");

            expect(pet?.status).toBe(TamagotchiState.AWAKING);

            expect(mockPet.status).toBe(TamagotchiState.IDLE_HAPPY);
            expect(mockPet.save).toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(4000);

            const lastEmitCall = emitSpy.mock.calls[emitSpy.mock.calls.length - 1];
            const emittedData = lastEmitCall[1] as { payload: { status: TamagotchiState } };

            expect(emittedData.payload.status).toBe(TamagotchiState.IDLE_HAPPY);
        });
    });

    describe("evaluateStatus", () => {
        it("should die if hunger and happiness are 0", () => {
            const pet = createMockPet({ hunger: 0, happiness: 0 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.DEAD);
        });

        it("should be sad if hunger < 30", () => {
            const pet = createMockPet({ hunger: 20 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.IDLE_SAD);
        });

        it("should be sad if hygiene < 30", () => {
            const pet = createMockPet({ hygiene: 20 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.IDLE_SAD);
        });

        it("should preserve SLEEPING state unless DEAD", () => {
            const pet = createMockPet({ status: TamagotchiState.SLEEPING, hunger: 20, energy: 15 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.SLEEPING);
        });

        it("should preserve SLEEPING state unless dead", () => {
            const pet = createMockPet({ status: TamagotchiState.SLEEPING, hunger: 20, energy: 15 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.SLEEPING);
        });

        it("should automatically wake up when energy reaches 100", () => {
            const pet = createMockPet({ status: TamagotchiState.SLEEPING, energy: 100 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.AWAKING);
        });

        it("should be tired when energy below threshhold", () => {
            const pet = createMockPet({ status: TamagotchiState.IDLE_HAPPY, energy: 15 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.IDLE_TIRED);
        });

        it("should be asleep when energy is zero", () => {
            const pet = createMockPet({ status: TamagotchiState.IDLE_HAPPY, energy: 0 });
            tamagotchiService.evaluateStatus(pet as any);
            expect(pet.status).toBe(TamagotchiState.SLEEPING);
        });
    });

    describe("Admin operations", () => {
        it("should get all tamagotchis", async () => {
            const mockPets = [createMockPet(), createMockPet()];
            TamagotchiModel.find = vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(mockPets) });

            const pets = await tamagotchiService.getAllTamagotchis();
            expect(pets).toEqual(mockPets);
        });

        it("should revive a dead tamagotchi", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.DEAD, hunger: 0, happiness: 0 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await tamagotchiService.revive("test-uuid");

            expect(mockPet.hunger).toBe(100);
            expect(mockPet.happiness).toBe(100);
            expect(mockPet.hygiene).toBe(100);
            expect(mockPet.energy).toBe(100);
            expect(mockPet.status).toBe(TamagotchiState.IDLE_HAPPY);
            expect(mockPet.save).toHaveBeenCalled();
            expect(emitSpy).toHaveBeenCalled();
            expect(result.status).toBe(TamagotchiState.IDLE_HAPPY);
        });

        it("should update stats manually and clamp constraints", async () => {
            const mockPet = createMockPet({ hunger: 50, energy: 50 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await tamagotchiService.updateStats("test-uuid", { hunger: 150, energy: -10 });

            expect(mockPet.hunger).toBe(100);
            expect(mockPet.energy).toBe(0);
            expect(mockPet.status).toBe(TamagotchiState.SLEEPING);
            expect(mockPet.save).toHaveBeenCalled();
            expect(emitSpy).toHaveBeenCalled();
            expect(result.energy).toBe(0);
        });
    });

    describe("transient actions", () => {
        const tamagotchiEmits = (spy: { mock: { calls: unknown[][] } }) =>
            spy.mock.calls.filter((call) => call[0] === TAMAGOTCHI_STATE_UPDATED_EVENT).map((call) => call[1] as any);

        it("play changes happiness and energy, then settles back after 4 seconds", async () => {
            const mockPet = createMockPet({ happiness: 50, energy: 50 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await tamagotchiService.play("test-uuid");

            expect(result).toMatchObject({ happiness: 85, energy: 35, status: TamagotchiState.PLAYING });
            expect(mockPet.status).toBe(TamagotchiState.IDLE_HAPPY);
            expect(tamagotchiEmits(emitSpy)).toEqual([
                { uuid: "test-uuid", payload: expect.objectContaining({ status: TamagotchiState.PLAYING }) },
            ]);
            expect(tamagotchiService.isBusy("test-uuid")).toBe(true);
            expect(tamagotchiService.activeStatus("test-uuid")).toBe(TamagotchiState.PLAYING);

            expect(mockPet.save).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(4000);

            expect(tamagotchiService.isBusy("test-uuid")).toBe(false);
            expect(tamagotchiService.activeStatus("test-uuid")).toBeUndefined();
            expect(tamagotchiEmits(emitSpy).at(-1).payload.status).toBe(TamagotchiState.IDLE_HAPPY);
            // The settled status is persisted, not only broadcast
            expect(mockPet.save).toHaveBeenCalledTimes(2);
        });

        it("a second action restarts the 4 second animation timer", async () => {
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(createMockPet({ hunger: 10 }) as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            await tamagotchiService.feed("test-uuid");
            await vi.advanceTimersByTimeAsync(2000);
            await tamagotchiService.feed("test-uuid");
            await vi.advanceTimersByTimeAsync(2500);

            const settled = () => tamagotchiEmits(emitSpy).filter((e) => e.payload.status !== TamagotchiState.EATING);
            expect(settled()).toHaveLength(0);

            await vi.advanceTimersByTimeAsync(1500);
            expect(settled()).toHaveLength(1);
        });

        it.each(["feed", "play", "clean"] as const)("%s does nothing for a dead pet", async (action) => {
            const mockPet = createMockPet({ status: TamagotchiState.DEAD, hunger: 0, happiness: 0 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await tamagotchiService[action]("test-uuid");

            expect(result.status).toBe(TamagotchiState.DEAD);
            expect(mockPet.save).not.toHaveBeenCalled();
            expect(tamagotchiEmits(emitSpy)).toHaveLength(0);
            expect(tamagotchiService.isBusy("test-uuid")).toBe(false);
        });

        it("sleep does nothing for a dead pet", async () => {
            const mockPet = createMockPet({ status: TamagotchiState.DEAD, hunger: 0, happiness: 0 });
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

            const result = await tamagotchiService.sleep("test-uuid");

            expect(result.status).toBe(TamagotchiState.DEAD);
            expect(mockPet.save).not.toHaveBeenCalled();
        });

        it("sleep cancels a running animation and emits the sleeping payload", async () => {
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(createMockPet() as any);
            await tamagotchiService.feed("test-uuid");
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await tamagotchiService.sleep("test-uuid");

            expect(tamagotchiService.isBusy("test-uuid")).toBe(false);
            expect(tamagotchiService.activeStatus("test-uuid")).toBeUndefined();
            expect(tamagotchiEmits(emitSpy)).toEqual([{ uuid: "test-uuid", payload: result }]);
        });

        it.each([TamagotchiState.IDLE_HAPPY, TamagotchiState.DEAD])(
            "awake leaves a %s pet untouched",
            async (status) => {
                const mockPet = createMockPet({ status });
                vi.mocked(TamagotchiModel.findOne).mockResolvedValue(mockPet as any);

                const result = await tamagotchiService.awake("test-uuid");

                expect(result.status).toBe(status);
                expect(mockPet.save).not.toHaveBeenCalled();
            }
        );

        it("waking up automatically emits a transient AWAKING update", () => {
            const pet = createMockPet({ status: TamagotchiState.SLEEPING, energy: 100 });
            const emitSpy = vi.spyOn(appEventBus, "emit");

            tamagotchiService.evaluateStatus(pet as any);

            expect(tamagotchiEmits(emitSpy)).toEqual([
                { uuid: "test-uuid", payload: expect.objectContaining({ status: TamagotchiState.AWAKING }) },
            ]);
            expect(tamagotchiService.isBusy("test-uuid")).toBe(true);
        });

        it("a sleeping pet with energy below 100 keeps sleeping without emitting", () => {
            const pet = createMockPet({ status: TamagotchiState.SLEEPING, energy: 99 });
            const emitSpy = vi.spyOn(appEventBus, "emit");

            tamagotchiService.evaluateStatus(pet as any);

            expect(pet.status).toBe(TamagotchiState.SLEEPING);
            expect(tamagotchiEmits(emitSpy)).toHaveLength(0);
        });

        it.each([
            ["revive", (service: TamagotchiService) => service.revive("test-uuid")],
            ["updateStats", (service: TamagotchiService) => service.updateStats("test-uuid", { hunger: 10 })],
        ])("%s emits the same payload it returns", async (_name, run) => {
            vi.mocked(TamagotchiModel.findOne).mockResolvedValue(createMockPet() as any);
            const emitSpy = vi.spyOn(appEventBus, "emit");

            const result = await run(tamagotchiService);

            expect(tamagotchiEmits(emitSpy)).toEqual([{ uuid: "test-uuid", payload: result }]);
        });
    });
});

describe("simulateTicks", () => {
    // What processTick does when it runs once per tick
    const tickByTick = (pet: any, ticks: number) => {
        for (let i = 0; i < ticks && pet.status !== TamagotchiState.DEAD; i++) {
            const rates = pet.status === TamagotchiState.SLEEPING ? SLEEPING_DECAY_RATES : AWAKE_DECAY_RATES;
            for (const stat of ["hunger", "happiness", "hygiene", "energy"] as const) {
                // Rounded so float drift doesn't add a tick (5 - 50 * 0.1 summed up is not exactly 0)
                const next = Math.min(100, Math.max(0, pet[stat] - (rates as any)[stat]));
                pet[stat] = Math.round(next * 1e9) / 1e9;
            }
            pet.status = computeStatus(pet);
            if (pet.status === TamagotchiState.AWAKING) pet.status = computeStatus(pet);
        }
        return pet;
    };

    it.each([
        ["awake, low energy, 10 hours", { hunger: 80, happiness: 80, hygiene: 100, energy: 5 }, TamagotchiState.IDLE_HAPPY, 600],
        ["asleep for 3 days", { hunger: 100, happiness: 100, hygiene: 100, energy: 0 }, TamagotchiState.SLEEPING, 3 * 1440],
        ["awake for 2 weeks", { hunger: 100, happiness: 100, hygiene: 100, energy: 100 }, TamagotchiState.IDLE_HAPPY, 14 * 1440],
        ["one tick", { hunger: 50, happiness: 50, hygiene: 50, energy: 50 }, TamagotchiState.IDLE_HAPPY, 1],
    ])("matches tick-by-tick evaluation: %s", (_name, stats, status, ticks) => {
        const expected = tickByTick({ ...stats, status }, ticks);
        const actual: any = { ...stats, status };

        simulateTicks(actual, ticks);

        expect(actual.status).toBe(expected.status);
        for (const stat of ["hunger", "happiness", "hygiene", "energy"]) {
            expect(actual[stat]).toBeCloseTo(expected[stat], 6);
        }
    });

    it("wakes up during a long sleep and continues at the awake rate", () => {
        const pet: any = { hunger: 100, happiness: 100, hygiene: 100, energy: 0, status: TamagotchiState.SLEEPING };

        simulateTicks(pet, 3 * 1440);

        expect(pet.status).not.toBe(TamagotchiState.SLEEPING);
        expect(pet.status).not.toBe(TamagotchiState.AWAKING);
    });

    it("leaves a dead pet untouched", () => {
        const pet: any = { hunger: 0, happiness: 0, hygiene: 40, energy: 50, status: TamagotchiState.DEAD };

        simulateTicks(pet, 1000);

        expect(pet).toMatchObject({ hygiene: 40, energy: 50, status: TamagotchiState.DEAD });
    });
});

describe("computeStatus", () => {
    const S = TamagotchiState;
    const pet = (overrides: Partial<Record<string, unknown>>) =>
        ({ hunger: 80, happiness: 80, hygiene: 100, energy: 80, status: S.IDLE_HAPPY, ...overrides }) as any;

    it.each([
        ["dead when hunger and happiness are 0", pet({ hunger: 0, happiness: 0, status: S.SLEEPING }), S.DEAD],
        ["wakes a sleeping pet at full energy", pet({ status: S.SLEEPING, energy: 100 }), S.AWAKING],
        [
            "keeps a sleeping pet asleep below full energy",
            pet({ status: S.SLEEPING, energy: 99, hunger: 5 }),
            S.SLEEPING,
        ],
        ["falls asleep without energy", pet({ energy: 0, hunger: 5 }), S.SLEEPING],
        ["sad when hungry", pet({ hunger: 29 }), S.IDLE_SAD],
        ["sad when dirty", pet({ hygiene: 29 }), S.IDLE_SAD],
        ["sad wins over tired", pet({ hunger: 10, energy: 10 }), S.IDLE_SAD],
        ["tired with low energy", pet({ energy: 29 }), S.IDLE_TIRED],
        ["happy at the thresholds", pet({ hunger: 30, hygiene: 30, energy: 30 }), S.IDLE_HAPPY],
        ["leaves a transient state", pet({ status: S.EATING }), S.IDLE_HAPPY],
    ])("%s", (_name, input, expected) => {
        expect(computeStatus(input)).toBe(expected);
    });
});
