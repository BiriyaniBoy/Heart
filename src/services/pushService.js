import { getFcm, isFirebaseConfigured } from "../config/firebaseAdmin.js";
import { PushDevice } from "../models/PushDevice.js";

/** Android notification channel ids — must match the channels the RUDRA app creates. */
export const CHANNELS = { messages: "messages", general: "general" };

const STALE_TOKEN_CODES = ["registration-token-not-registered", "invalid-registration-token", "invalid-argument"];

const isStaleTokenError = (error) => {
  const code = String(error?.code || "");
  return STALE_TOKEN_CODES.some((c) => code.endsWith(c));
};

/**
 * Builds a data-only FCM message in the exact shape expo-notifications parses
 * on Android (see expo-notifications NotificationData.kt):
 *   data.title    -> notification title
 *   data.message  -> notification text
 *   data.body     -> JSON *string*, surfaced to JS as `notification.request.content.data`
 *   data.channelId-> Android channel
 *   data.tag      -> notification id (same tag replaces the previous one in the tray)
 *   data.subtitle -> small "sub text" next to the app name (e.g. "Portfolio message")
 *   data.categoryId -> action buttons registered by the app ("message": Open chat / Reply by email)
 *   data.threadIdentifier -> Android group key, so several messages stack together
 * Long text is shown expandable (BigTextStyle) automatically by the app.
 * Data-only + high priority means the app's own notification service always
 * handles it — foreground, background or killed — so taps/deep links behave
 * identically in every state.
 */
function buildMessage({
  title,
  message,
  data = {},
  channelId = CHANNELS.general,
  tag,
  subtitle,
  categoryId,
  group,
  color = "#8B5CF6",
}) {
  const payload = {
    title,
    message,
    body: JSON.stringify(data),
    channelId,
    color,
  };
  if (tag) payload.tag = tag;
  if (subtitle) payload.subtitle = subtitle;
  if (categoryId) payload.categoryId = categoryId;
  if (group) payload.threadIdentifier = group;
  // FCM delivers high-priority data messages immediately (also from Doze), and
  // drops them after an hour if the phone stays offline — a stale "new
  // message" alert is worse than none, the Messages screen has everything.
  return { data: payload, android: { priority: "high", ttl: 60 * 60 * 1000 } };
}

/**
 * Sends one notification to every registered RUDRA device. Never throws —
 * a push failure must never fail the request/job that triggered it.
 * Returns `{ sent, failed, pruned }` for logging/tests.
 */
export async function sendToAllDevices(notification) {
  if (!isFirebaseConfigured) return { sent: 0, failed: 0, pruned: 0, skipped: "firebase-not-configured" };

  const devices = await PushDevice.find({}, { token: 1 }).lean();
  if (devices.length === 0) return { sent: 0, failed: 0, pruned: 0 };

  const tokens = devices.map((d) => d.token);
  try {
    const result = await getFcm().sendEachForMulticast({ tokens, ...buildMessage(notification) });

    const stale = result.responses
      .map((r, i) => (!r.success && isStaleTokenError(r.error) ? tokens[i] : null))
      .filter(Boolean);
    if (stale.length) await PushDevice.deleteMany({ token: { $in: stale } });

    result.responses.forEach((r, i) => {
      if (!r.success && !stale.includes(tokens[i])) console.error("[push] send failed:", r.error?.code, r.error?.message);
    });

    return { sent: result.successCount, failed: result.failureCount, pruned: stale.length };
  } catch (err) {
    console.error("[push] multicast failed:", err.message);
    return { sent: 0, failed: tokens.length, pruned: 0 };
  }
}
