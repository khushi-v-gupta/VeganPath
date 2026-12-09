const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },

    password: {
      type: String,
      required: true
    },

    isEmailVerified: {
      type: Boolean,
      default: false
    },

    emailOTP: {
      type: String,
      default: null
    },

    emailOTPExpiry: {
      type: Date,
      default: null
    },

    otpAttempts: {
      type: Number,
      default: 0
    },
    otpSentAt: {
  type: Date,
  default: null
}
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("User", userSchema);
