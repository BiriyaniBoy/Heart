import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * One RUDRA install that wants push notifications. `token` is the native
 * FCM registration token from the device. Registered after login, removed
 * on explicit logout from that device, and pruned automatically when FCM
 * reports it as no longer valid (app uninstalled, token rotated).
 */
const pushDeviceSchema = new Schema(
  {
    token: { type: String, required: true, unique: true },
    platform: { type: String, enum: ["android", "ios"], required: true },
    deviceName: { type: String, default: "" },
    appVersion: { type: String, default: "" },
    admin: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    lastRegisteredAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const PushDevice = mongoose.model("PushDevice", pushDeviceSchema);
