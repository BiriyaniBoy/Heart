import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import routes from "./routes/index.js";
import { notFound } from "./middleware/notFound.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { pingNewMessages } from "./controllers/engagementController.js";

const app = express();

const allowedOrigins = (process.env.CLIENT_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  helmet({
    // Cross-origin images/PDFs from Cloudinary + our own API being embedded cross-site.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
// Public "a contact message was just submitted, go look" ping from the
// portfolio's contact form (in the visitor's browser). Mounted before the
// origin allow-list on purpose: any origin may call it, it takes no input,
// and all it can do is make the server check Firestore sooner — so it's
// open CORS plus its own tight rate limit instead of an allow-list entry.
app.post(
  "/api/engagement/messages/check",
  cors(),
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }),
  pingNewMessages
);

app.use(
  cors({
    origin(origin, callback) {
      // Same-origin tools / curl / server-to-server calls send no Origin header.
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error(`Origin ${origin} is not allowed`));
    },
    credentials: true,
  })
);
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

if (process.env.NODE_ENV !== "test") {
  app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
}

// Generous general limiter — the login route has its own stricter one.
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.get("/health", (req, res) => res.json({ success: true, data: { status: "ok" } }));

app.use("/api", routes);

app.use(notFound);
app.use(errorHandler);

export default app;
