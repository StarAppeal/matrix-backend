import {
    AWAKE_DECAY_RATES,
    ITamagotchi,
    SLEEPING_DECAY_RATES,
    STAT_THRESHOLDS,
    TamagotchiModel,
    TamagotchiState,
    TICK_INTERVAL_MS,
} from "../../db/models/tamagotchi";
import logger from "../../utils/logger";
import { appEventBus, TAMAGOTCHI_STATE_UPDATED_EVENT } from "../../utils/eventBus";

export interface TamagotchiVisuals {
    has_glasses: boolean;
    dirt_intensity: number;
    stink_intensity: number;
}

export interface TamagotchiPayload {
    hunger: number;
    happiness: number;
    hygiene: number;
    energy: number;
    status: TamagotchiState;
    visuals?: TamagotchiVisuals;
}

const STATS = ["hunger", "happiness", "hygiene", "energy"] as const;
type Stat = (typeof STATS)[number];
type StatValues = Partial<Record<Stat, number>>;

const ANIMATION_DURATION_MS = 4000;

const clampStat = (value: number) => Math.min(100, Math.max(0, value));

export function computeStatus(pet: Pick<ITamagotchi, Stat | "status">): TamagotchiState {
    if (pet.hunger === 0 && pet.happiness === 0) return TamagotchiState.DEAD;
    if (pet.status === TamagotchiState.SLEEPING) {
        return pet.energy >= 100 ? TamagotchiState.AWAKING : TamagotchiState.SLEEPING;
    }
    if (pet.energy <= 0) return TamagotchiState.SLEEPING;
    if (pet.hunger < STAT_THRESHOLDS.SAD || pet.hygiene < STAT_THRESHOLDS.SAD) return TamagotchiState.IDLE_SAD;
    if (pet.energy < STAT_THRESHOLDS.TIRED) return TamagotchiState.IDLE_TIRED;
    return TamagotchiState.IDLE_HAPPY;
}

type SimulatedPet = Pick<ITamagotchi, Stat | "status">;

const ticksUntil = (distance: number, ratePerTick: number) =>
    ratePerTick > 0 ? Math.max(1, Math.ceil(distance / ratePerTick - 1e-9)) : Infinity;

export function simulateTicks(pet: SimulatedPet, ticks: number): void {
    let remaining = ticks;
    while (remaining > 0 && pet.status !== TamagotchiState.DEAD) {
        const sleeping = pet.status === TamagotchiState.SLEEPING;
        const rates = sleeping ? SLEEPING_DECAY_RATES : AWAKE_DECAY_RATES;

        const untilEnergyFlip = sleeping
            ? ticksUntil(100 - pet.energy, -rates.energy)
            : ticksUntil(pet.energy, rates.energy);
        const untilDeath = Math.max(ticksUntil(pet.hunger, rates.hunger), ticksUntil(pet.happiness, rates.happiness));
        const segment = Math.min(remaining, untilEnergyFlip, untilDeath);

        for (const stat of STATS) pet[stat] = clampStat(pet[stat] - segment * rates[stat]);
        pet.status = computeStatus(pet);
        // Waking up is a 4 second animation online; nobody watched it, so settle right away
        if (pet.status === TamagotchiState.AWAKING) pet.status = computeStatus(pet);

        remaining -= segment;
    }
}

export class TamagotchiService {
    // The action states (EATING, ...) are never stored, so the running one is only known here
    private readonly _activeAnimations = new Map<string, { timer: NodeJS.Timeout; status: TamagotchiState }>();

    public isBusy(uuid: string): boolean {
        return this._activeAnimations.has(uuid);
    }

    public activeStatus(uuid: string): TamagotchiState | undefined {
        return this._activeAnimations.get(uuid)?.status;
    }

    public static toPayload(pet: ITamagotchi, overrideStatus?: TamagotchiState): TamagotchiPayload {
        const activeStatus = overrideStatus || pet.status;
        const isDead = activeStatus === TamagotchiState.DEAD;

        let dirt_intensity = 0;
        if (!isDead && pet.hygiene < STAT_THRESHOLDS.DIRT) {
            dirt_intensity = (STAT_THRESHOLDS.DIRT - pet.hygiene) / STAT_THRESHOLDS.DIRT;
        }

        let stink_intensity = 0;
        if (!isDead && pet.hygiene < STAT_THRESHOLDS.STINK) {
            stink_intensity = (STAT_THRESHOLDS.STINK - pet.hygiene) / STAT_THRESHOLDS.STINK;
        }

        const has_glasses =
            !isDead && pet.happiness > STAT_THRESHOLDS.GLASSES && activeStatus === TamagotchiState.IDLE_HAPPY;

        return {
            hunger: pet.hunger,
            happiness: pet.happiness,
            hygiene: pet.hygiene,
            energy: pet.energy,
            status: activeStatus,
            visuals: {
                has_glasses,
                dirt_intensity: Math.max(0, Math.min(1, dirt_intensity)),
                stink_intensity: Math.max(0, Math.min(1, stink_intensity)),
            },
        };
    }

    public async deletePet(uuid: string): Promise<void> {
        this._clearAnimationTimer(uuid);
        await TamagotchiModel.deleteOne({ uuid }).exec();
    }

    public async getAllTamagotchis(): Promise<ITamagotchi[]> {
        return await TamagotchiModel.find({}).exec();
    }

    public async revive(uuid: string): Promise<TamagotchiPayload> {
        this._clearAnimationTimer(uuid);
        const pet = await this.getOrEvaluatePet(uuid);
        for (const stat of STATS) pet[stat] = 100;
        pet.status = TamagotchiState.IDLE_HAPPY;
        pet.lastCalculatedAt = new Date();
        await pet.save();

        return this._publish(uuid, pet);
    }

    public async updateStats(uuid: string, stats: StatValues): Promise<TamagotchiPayload> {
        this._clearAnimationTimer(uuid);
        const pet = await this.getOrEvaluatePet(uuid);

        for (const stat of STATS) {
            const value = stats[stat];
            if (value !== undefined) pet[stat] = clampStat(value);
        }
        this.evaluateStatus(pet);
        await pet.save();

        return this._publish(uuid, pet);
    }

    public async getOrEvaluatePet(uuid: string): Promise<ITamagotchi> {
        const pet = await TamagotchiModel.findOne({ uuid });
        if (!pet) {
            return await TamagotchiModel.create({ uuid });
        }

        const diffMs = Date.now() - pet.lastCalculatedAt.getTime();
        const missedTicks = Math.floor(diffMs / TICK_INTERVAL_MS);

        if (missedTicks > 0) {
            logger.info(`Evaluating pet ${uuid} for ${missedTicks} missed ticks (${diffMs} ms)`);
            simulateTicks(pet, missedTicks);

            pet.lastCalculatedAt = new Date(pet.lastCalculatedAt.getTime() + missedTicks * TICK_INTERVAL_MS);
            await pet.save();
        }
        return pet;
    }

    public async processTick(uuid: string): Promise<ITamagotchi | null> {
        const pet = await TamagotchiModel.findOne({ uuid });
        if (!pet || pet.status === TamagotchiState.DEAD) return pet;

        this._applyStatChanges(pet, this._decay(pet, 1));

        pet.lastCalculatedAt = new Date();
        await pet.save();
        return pet;
    }

    public async feed(uuid: string): Promise<TamagotchiPayload> {
        return this._executeAction(uuid, TamagotchiState.EATING, { hunger: 25 });
    }

    public async play(uuid: string): Promise<TamagotchiPayload> {
        return this._executeAction(uuid, TamagotchiState.PLAYING, { happiness: 35, energy: -15 });
    }

    public async clean(uuid: string): Promise<TamagotchiPayload> {
        return this._executeAction(uuid, TamagotchiState.CLEANING, { hygiene: 100, happiness: 5 });
    }

    public async sleep(uuid: string): Promise<TamagotchiPayload> {
        this._clearAnimationTimer(uuid);
        const pet = await this.getOrEvaluatePet(uuid);
        if (pet.status === TamagotchiState.DEAD) return TamagotchiService.toPayload(pet);

        pet.status = TamagotchiState.SLEEPING;
        await pet.save();

        return this._publish(uuid, pet);
    }

    public async awake(uuid: string): Promise<TamagotchiPayload> {
        const pet = await this.getOrEvaluatePet(uuid);

        if (pet.status !== TamagotchiState.SLEEPING) {
            return TamagotchiService.toPayload(pet);
        }

        // Leave SLEEPING first, otherwise the evaluation keeps the pet asleep below 100 energy.
        pet.status = TamagotchiState.AWAKING;
        this.evaluateStatus(pet);
        await pet.save();

        this._emitTransientAction(uuid, pet, TamagotchiState.AWAKING);

        return { ...TamagotchiService.toPayload(pet), status: TamagotchiState.AWAKING };
    }

    public evaluateStatus(pet: ITamagotchi) {
        const wasSleeping = pet.status === TamagotchiState.SLEEPING;
        pet.status = computeStatus(pet);

        if (wasSleeping && pet.status === TamagotchiState.AWAKING) {
            this._emitTransientAction(pet.uuid, pet, TamagotchiState.AWAKING);
        }
    }

    private _publish(uuid: string, pet: ITamagotchi): TamagotchiPayload {
        const payload = TamagotchiService.toPayload(pet);
        appEventBus.emit(TAMAGOTCHI_STATE_UPDATED_EVENT, { uuid, payload });
        return payload;
    }

    private _clearAnimationTimer(uuid: string) {
        const existing = this._activeAnimations.get(uuid);
        if (existing) {
            clearTimeout(existing.timer);
            this._activeAnimations.delete(uuid);
        }
    }

    private _emitTransientAction(uuid: string, pet: ITamagotchi, transientStatus: TamagotchiState) {
        this._clearAnimationTimer(uuid);

        appEventBus.emit(TAMAGOTCHI_STATE_UPDATED_EVENT, {
            uuid,
            payload: TamagotchiService.toPayload(pet, transientStatus),
        });

        const timer = setTimeout(async () => {
            this._activeAnimations.delete(uuid);
            try {
                const freshPet = await TamagotchiModel.findOne({ uuid });
                if (freshPet && freshPet.status !== TamagotchiState.DEAD) {
                    this.evaluateStatus(freshPet);
                    // Otherwise a transient AWAKING stays in the database until the next tick
                    await freshPet.save();
                    this._publish(uuid, freshPet);
                }
            } catch (err) {
                logger.error("Error while resetting tamagotchi state:", err);
            }
        }, ANIMATION_DURATION_MS);

        this._activeAnimations.set(uuid, { timer, status: transientStatus });
    }

    private async _executeAction(
        uuid: string,
        transientState: TamagotchiState,
        statChanges: StatValues
    ): Promise<TamagotchiPayload> {
        const pet = await this.getOrEvaluatePet(uuid);

        if (pet.status === TamagotchiState.DEAD) {
            return TamagotchiService.toPayload(pet);
        }

        this._applyStatChanges(pet, statChanges);
        await pet.save();

        this._emitTransientAction(uuid, pet, transientState);

        return { ...TamagotchiService.toPayload(pet), status: transientState };
    }

    private _applyStatChanges(pet: ITamagotchi, changes: StatValues) {
        for (const stat of STATS) {
            const delta = changes[stat];
            if (delta !== undefined) pet[stat] = clampStat(pet[stat] + delta);
        }
        this.evaluateStatus(pet);
    }

    private _decay(pet: ITamagotchi, ticks: number): StatValues {
        const rates = pet.status === TamagotchiState.SLEEPING ? SLEEPING_DECAY_RATES : AWAKE_DECAY_RATES;
        return Object.fromEntries(STATS.map((stat) => [stat, -(ticks * rates[stat])]));
    }
}
