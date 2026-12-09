import express, { NextFunction, Request, Response } from "express";
import { asyncHandler } from "./middleware/asyncHandler";
import { badRequest, ok } from "./utils/responses";
import { TamagotchiService } from "../services/db/tamagotchiService";
import { TamagotchiState } from "../db/models/tamagotchi";

const PET_ACTIONS = ["feed", "play", "clean", "awake", "sleep"] as const;

export class RestTamagotchi {
    constructor(private readonly tamagotchiService: TamagotchiService) {}

    public createRouter() {
        const router = express.Router();

        const rejectIfBusy = (req: Request, res: Response, next: NextFunction) => {
            if (this.tamagotchiService.isBusy(req.payload.uuid)) {
                return badRequest(res, "Pet is currently busy", undefined, "PET_BUSY");
            }
            next();
        };

        router.get(
            "/",
            asyncHandler(async (req, res) => {
                const uuid = req.payload.uuid;
                const pet = await this.tamagotchiService.getOrEvaluatePet(uuid);
                return ok(res, TamagotchiService.toPayload(pet, this.tamagotchiService.activeStatus(uuid)));
            })
        );

        for (const action of PET_ACTIONS) {
            router.post(
                `/${action}`,
                rejectIfBusy,
                asyncHandler(async (req, res) => {
                    const payload = await this.tamagotchiService[action](req.payload.uuid);
                    return ok(res, payload);
                })
            );
        }

        router.post(
            "/revive",
            asyncHandler(async (req, res) => {
                //TODO: fix number of database queries here (and in total in tamagotchiService)
                const uuid = req.payload.uuid;

                const pet = await this.tamagotchiService.getOrEvaluatePet(uuid);

                if (pet.status !== TamagotchiState.DEAD) {
                    return badRequest(res, "Pet is not dead!");
                }

                const payload = await this.tamagotchiService.revive(uuid);
                return ok(res, payload);
            })
        );

        return router;
    }
}
