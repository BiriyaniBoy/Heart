import mongoose from "mongoose";

/**
 * Singleton bookkeeping for the "new contact message" push. Contact messages
 * are written straight to Firestore by the public site, so the API never sees
 * them arrive — instead it periodically asks Firestore "anything newer than
 * `messagesNotifiedUpTo`?" and advances this watermark after notifying.
 */
const notificationStateSchema = new mongoose.Schema(
  {
    key: { type: String, default: "singleton", unique: true },
    messagesNotifiedUpTo: { type: Date, default: null },
  },
  { timestamps: true }
);

export const NotificationState = mongoose.model("NotificationState", notificationStateSchema);
