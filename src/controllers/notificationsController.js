import { PushDevice } from "../models/PushDevice.js";
import { ApiError } from "../utils/ApiError.js";
import { sendToAllDevices } from "../services/pushService.js";

/** Registers (or refreshes) this device's FCM token for push notifications. */
export async function registerDevice(req, res) {
  const { token, platform, deviceName = "", appVersion = "" } = req.body || {};
  if (typeof token !== "string" || token.length < 20) throw new ApiError(400, "`token` is required");
  if (!["android", "ios"].includes(platform)) throw new ApiError(400, '`platform` must be "android" or "ios"');

  const device = await PushDevice.findOneAndUpdate(
    { token },
    {
      $set: {
        platform,
        deviceName: String(deviceName).slice(0, 120),
        appVersion: String(appVersion).slice(0, 40),
        admin: req.admin._id,
        lastRegisteredAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  res.status(201).json({ success: true, data: { id: device._id, platform: device.platform } });
}

/** Stops push notifications to this device (called on explicit logout). */
export async function unregisterDevice(req, res) {
  const { token } = req.body || {};
  if (typeof token !== "string" || !token) throw new ApiError(400, "`token` is required");
  await PushDevice.deleteOne({ token });
  res.json({ success: true, data: null });
}

/** Sends a test notification to every registered device — lets the admin verify setup from the app. */
export async function sendTestNotification(req, res) {
  const result = await sendToAllDevices({
    title: "RUDRA notifications are working",
    message: "You'll be notified here when someone messages you through your portfolio.",
    data: { type: "test" },
    tag: "test",
  });
  res.json({ success: true, data: result });
}
