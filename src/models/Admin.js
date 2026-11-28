import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const adminSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true, select: false },
    // Single active session across every client (admin website + RUDRA
    // mobile app). Each login replaces this, and `protect` rejects any
    // token whose `sid` claim doesn't match — so logging in on one
    // platform invalidates the other one server-side, not just in the UI.
    // Absent = nobody is signed in (after logout).
    activeSession: {
      type: new mongoose.Schema(
        {
          sid: { type: String, required: true },
          platform: { type: String, enum: ["web", "mobile"], default: "web" },
          startedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

adminSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.passwordHash);
};

adminSchema.statics.hashPassword = function hashPassword(plain) {
  return bcrypt.hash(plain, 12);
};

export const Admin = mongoose.model("Admin", adminSchema);
