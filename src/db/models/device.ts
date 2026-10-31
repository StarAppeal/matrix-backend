import mongoose, { Schema, Document } from "mongoose";

export const DEVICE_ACTIONS = ["wifi_reset"] as const;
export type DeviceAction = (typeof DEVICE_ACTIONS)[number];

export const DEVICE_KINDS = ["hardware", "virtual"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export interface PendingDeviceAction {
    action: DeviceAction;
    expiresAt: Date;
}

export interface IDevice extends Document {
    kind: DeviceKind;
    secretHash: string;
    tokenHash?: string;
    hardwareId?: string;
    name: string;
    userUuid?: string;
    pairedAt?: Date;
    pairingCode?: string;
    pairingExpiresAt?: Date;
    online: boolean;
    lastSeenAt?: Date;
    lastConnectedAt?: Date;
    firmwareVersion?: string;
    pendingAction?: PendingDeviceAction;
    createdAt: Date;
    updatedAt: Date;
}

const pendingActionSchema = new Schema(
    {
        action: { type: String, enum: DEVICE_ACTIONS, required: true },
        expiresAt: { type: Date, required: true },
    },
    { _id: false }
);

const deviceSchema = new Schema(
    {
        kind: { type: String, enum: DEVICE_KINDS, default: "hardware" },
        secretHash: { type: String, required: true, unique: true },
        tokenHash: { type: String },
        hardwareId: { type: String },
        name: { type: String, default: "LED Matrix" },
        userUuid: { type: String, index: true },
        pairedAt: { type: Date },
        pairingCode: { type: String },
        pairingExpiresAt: { type: Date },
        online: { type: Boolean, default: false },
        lastSeenAt: { type: Date },
        lastConnectedAt: { type: Date },
        firmwareVersion: { type: String },
        pendingAction: { type: pendingActionSchema, default: undefined },
    },
    { timestamps: true }
);

deviceSchema.index({ tokenHash: 1 }, { unique: true, partialFilterExpression: { tokenHash: { $type: "string" } } });
deviceSchema.index({ pairingCode: 1 }, { unique: true, partialFilterExpression: { pairingCode: { $type: "string" } } });
deviceSchema.index({ userUuid: 1, kind: 1 }, { unique: true, partialFilterExpression: { kind: "virtual" } });
deviceSchema.index({ pairingExpiresAt: 1 }, { expireAfterSeconds: 60 * 60 });

export const DeviceModel = mongoose.model<IDevice>("Device", deviceSchema);
