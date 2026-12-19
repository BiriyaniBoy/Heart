import { getDb, isFirebaseConfigured } from "../config/firebaseAdmin.js";
import { NotificationState } from "../models/NotificationState.js";
import { sendToAllDevices, CHANNELS } from "./pushService.js";
import { meterFirestore, queryReads } from "./firestoreUsage.js";

/** On the very first run there's no watermark yet — look back this far instead of notifying all history. */
const INITIAL_LOOKBACK_MS = 10 * 60 * 1000;
/** More new threads than this in one check → one summary push instead of a burst. */
const MAX_INDIVIDUAL_PUSHES = 3;
/** All message notifications share one Android group so they stack like a chat app's. */
const MESSAGE_GROUP = "rudra-messages";

const truncate = (text = "", max = 180) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

let inFlight = null;

/**
 * Finds contact-form threads (`messages/{email}` in Firestore) whose
 * `lastMessageAt` is newer than the stored watermark, pushes a notification
 * for them, and advances the watermark.
 *
 * Safe to call as often as you like, from anywhere:
 *  - concurrent calls in this process share one run (`inFlight`);
 *  - across processes, the watermark is advanced with a compare-and-set
 *    *before* sending, so only the caller that wins the claim notifies.
 * Takes no input — the public "check" endpoint can't be used to inject
 * notification content, only to make the server look sooner.
 */
export function checkForNewMessages() {
  if (!isFirebaseConfigured) return Promise.resolve({ skipped: "firebase-not-configured" });
  if (!inFlight) {
    inFlight = runCheck().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function runCheck() {
  const state = await NotificationState.findOneAndUpdate(
    { key: "singleton" },
    { $setOnInsert: { messagesNotifiedUpTo: new Date(Date.now() - INITIAL_LOOKBACK_MS) } },
    { upsert: true, returnDocument: "after" }
  );
  const since = state.messagesNotifiedUpTo || new Date(Date.now() - INITIAL_LOOKBACK_MS);

  const snap = await getDb()
    .collection("messages")
    .where("lastMessageAt", ">", since)
    .orderBy("lastMessageAt", "asc")
    .limit(50)
    .get();
  meterFirestore({ reads: queryReads(snap) });

  if (snap.empty) return { threads: 0 };

  const threads = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const newest = threads.reduce((max, t) => {
    const at = t.lastMessageAt?.toDate?.();
    return at && at > max ? at : max;
  }, since);

  // Claim this batch before sending so a parallel instance can't double-notify.
  const claim = await NotificationState.updateOne(
    { key: "singleton", messagesNotifiedUpTo: since },
    { $set: { messagesNotifiedUpTo: newest } }
  );
  if (claim.modifiedCount === 0) return { threads: 0, skipped: "claimed-elsewhere" };

  if (threads.length > MAX_INDIVIDUAL_PUSHES) {
    await sendToAllDevices({
      title: "New portfolio messages",
      message: `${threads.length} new conversations: ${threads.map((t) => t.name || t.email || t.id).join(", ")}`,
      data: { type: "messages" },
      channelId: CHANNELS.messages,
      tag: "messages-summary",
      subtitle: "Portfolio messages",
      group: MESSAGE_GROUP,
    });
    return { threads: threads.length };
  }

  for (const thread of threads) {
    const entries = Array.isArray(thread.messages) ? thread.messages : [];
    // `sentAt` is the visitor's own clock (ISO string) — good enough to count
    // "how many are new", never trusted for the watermark itself.
    const newCount = Math.max(1, entries.filter((m) => new Date(m.sentAt) > since).length);
    const latest = entries[entries.length - 1];
    const sender = thread.name || thread.email || thread.id;
    const topic = latest?.engagementType ? ` · ${latest.engagementType}` : "";

    // WhatsApp-style: sender as the title, their words as the text (expands
    // to the full message), one notification per sender that updates in
    // place as more arrive, all stacked in one group.
    await sendToAllDevices({
      title: newCount > 1 ? `${sender} (${newCount} messages)` : sender,
      message: truncate(latest?.text || "Open RUDRA to read it.", 600),
      data: { type: "message", threadId: thread.id, email: thread.email || thread.id },
      channelId: CHANNELS.messages,
      tag: `message-${thread.id}`,
      subtitle: `Portfolio message${topic}`,
      categoryId: "message",
      group: MESSAGE_GROUP,
    });
  }

  return { threads: threads.length };
}

/**
 * Background safety net: while the API process is awake, check every 10
 * minutes so a message whose "check" ping was lost still gets notified.
 * New messages normally notify instantly — the contact form pings
 * /api/engagement/messages/check right after sending (which also wakes a
 * sleeping free-tier instance). Each check is one Firestore read, so this
 * runs every 10 minutes rather than every minute (144 reads a day, not 1,440).
 */
export function startMessageWatcher(intervalMs = 10 * 60 * 1000) {
  if (!isFirebaseConfigured) {
    console.log("[push] Firebase not configured — new-message notifications disabled");
    return null;
  }
  const tick = () =>
    checkForNewMessages().catch((err) => console.error("[push] new-message check failed:", err.message));
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return timer;
}
