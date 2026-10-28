import express, { Router, Request, Response } from "express";
import { ExtendedWebSocketServer } from "../websocket/server";
import { asyncHandler } from "./middleware/asyncHandler";
import { bodyOf, defineSchema, v, validateBody } from "./middleware/validate";
import { ok } from "./utils/responses";
import { ExtendedWebSocket } from "../interfaces/extendedWebsocket";

const broadcastSchema = defineSchema({
    payload: { required: true, validator: v.isObject({ nonEmpty: true }) },
});

const sendMessageSchema = defineSchema({
    payload: { required: true, validator: v.isObject({ nonEmpty: true }) },
    users: { required: true, validator: v.isStringArray({ nonEmpty: true }) },
});

export class RestWebSocket {
    constructor(private webSocketServer: ExtendedWebSocketServer) {}

    public createRouter(): Router {
        const router = express.Router();

        router.post(
            "/broadcast",
            validateBody(broadcastSchema),
            asyncHandler(async (req: Request, res: Response) => {
                const payload = JSON.stringify(bodyOf(req, broadcastSchema).payload);
                this.webSocketServer.broadcast(payload);
                return ok(res, { status: "OK" });
            })
        );

        router.post(
            "/send-message",
            validateBody(sendMessageSchema),
            asyncHandler(async (req: Request, res: Response) => {
                const body = bodyOf(req, sendMessageSchema);
                const payload = JSON.stringify(body.payload);
                const users = body.users;

                users.forEach((user) => this.webSocketServer.sendMessageToUser(user, payload));

                return ok(res, { status: "OK" });
            })
        );

        router.get(
            "/all-clients",
            asyncHandler(async (_req: Request, res: Response) => {
                const connectedClients = this.webSocketServer.getConnectedClients();
                const result = Array.from(connectedClients).map((client: ExtendedWebSocket) => client.payload);
                return ok(res, { result });
            })
        );

        return router;
    }
}
