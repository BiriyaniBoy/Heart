import { PushDevice } from "../models/PushDevice.js";
import { ApiError } from "../utils/ApiError.js";
import { sendToAllDevices, CHANNELS } from "../services/pushService.js";

/**
 * Registers (or refreshes) this device's FCM token for push notifications.
 *
 * Only ONE phone receives notifications: the most recently signed-in one.
 * Registering removes every other device, so signing in on phone B stops
 * phone A's notifications (A's session is also ended by the single-session
 * rule). Only the phone holding the active session can reach this endpoint
 * (`protect` rejects replaced sessions), so an old phone can never take
 * notifications back. Website logins don't touch this list — the phone
 * keeps getting notified while the admin works on the website.
 */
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

  // Latest phone wins: drop every other device (other phones, and this
  // phone's own previous token if FCM rotated it).
  const { deletedCount } = await PushDevice.deleteMany({ token: { $ne: token } });

  res.status(201).json({ success: true, data: { id: device._id, platform: device.platform, replacedDevices: deletedCount } });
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
  // Sent exactly like a real contact-message notification (same channel:
  // heads-up, sound, vibration, lock-screen preview) so the test shows the real thing.
  const result = await sendToAllDevices({
    title: "RUDRA",
    message: "Notifications are working ✅ You'll get one like this whenever someone messages you through your portfolio.",
    data: { type: "test" },
    channelId: CHANNELS.messages,
    tag: "test",
    subtitle: "Test notification",
    group: "rudra-messages",
  });
  res.json({ success: true, data: result });
}
