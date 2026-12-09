const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const crypto = require("crypto");

const User = require("../models/User");

const router = express.Router();

// Email validation
const validateEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
};

// Generate secure 6-digit OTP
const generateOTP = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

// Hash OTP before storing
const hashOTP = (otp) => {
  return crypto.createHash("sha256").update(otp).digest("hex");
};

// Email transporter
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

transporter.verify((error, success) => {
  if (error) {
    console.log("GMAIL CONNECTION ERROR:", error);
  } else {
    console.log("GMAIL SERVER READY:", success);
  }
});

// Send OTP email
const sendOTPEmail = async (email, otp) => {
  await transporter.sendMail({
    from: process.env.EMAIL_USER,
    to: email,
    subject: "Vegan Path - Email Verification",
    text: `Your Vegan Path verification OTP is ${otp}. It expires in 5 minutes.`,
    html: `
      <div style="font-family: Arial; padding: 20px;">
        <h2>🌱 Welcome to Vegan Path!</h2>
        <p>Your email verification OTP is:</p>
        <h1 style="letter-spacing: 8px;">${otp}</h1>
        <p>This OTP expires in 5 minutes.</p>
        <p>Please do not share this OTP with anyone.</p>
      </div>
    `
  });
};


// REGISTER
router.post("/register", async (req, res) => {
  try {
    const name = req.body.name?.trim();
    const email = req.body.email?.trim().toLowerCase();
    const password = req.body.password;

    if (!name || !email || !password) {
      return res.status(400).json({
        message: "Name, email and password are required"
      });
    }

    if (!validateEmail(email)) {
      return res.status(400).json({
        message: "Please enter a valid email address"
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: "Password must contain at least 6 characters"
      });
    }

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return res.status(400).json({
        message: existingUser.isEmailVerified
          ? "Email already registered. Please login."
          : "Account already exists but email is not verified. Please request a new OTP."
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const otp = generateOTP();

    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      isEmailVerified: false,
      emailOTP: hashOTP(otp),
      emailOTPExpiry: new Date(Date.now() + 5 * 60 * 1000),
      otpAttempts: 0,
      otpSentAt: new Date()
    });

    try {
      await sendOTPEmail(email, otp);
    } catch (emailError) {
      console.error("OTP EMAIL ERROR:", emailError);

      return res.status(503).json({
        message: "Account created, but OTP email could not be sent. Please request a new OTP."
      });
    }

    res.status(201).json({
      message: "Registration successful! OTP sent to your email.",
      email: user.email,
      requiresVerification: true
    });

  } catch (error) {
    console.error("REGISTER ERROR:", error);

    res.status(500).json({
      message: "Server error"
    });
  }
});


// VERIFY OTP
router.post("/verify-otp", async (req, res) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    const { otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        message: "Email and OTP are required"
      });
    }

    if (!/^\d{6}$/.test(String(otp))) {
      return res.status(400).json({
        message: "Please enter a valid 6-digit OTP"
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({
        message: "Account not found"
      });
    }

    if (user.isEmailVerified) {
      return res.json({
        message: "Email already verified"
      });
    }

    if (!user.emailOTP || !user.emailOTPExpiry) {
      return res.status(400).json({
        message: "OTP unavailable. Please request a new OTP."
      });
    }

    if (user.emailOTPExpiry < new Date()) {
      return res.status(400).json({
        message: "OTP expired. Please request a new OTP."
      });
    }

    if (user.otpAttempts >= 5) {
      return res.status(429).json({
        message: "Maximum attempts reached. Please request a new OTP."
      });
    }

    const submittedHash = hashOTP(String(otp));

    const otpMatches = crypto.timingSafeEqual(
      Buffer.from(submittedHash, "hex"),
      Buffer.from(user.emailOTP, "hex")
    );

    if (!otpMatches) {
      user.otpAttempts += 1;

      if (user.otpAttempts >= 5) {
        user.emailOTP = null;
        user.emailOTPExpiry = null;
      }

      await user.save();

      return res.status(400).json({
        message: user.otpAttempts >= 5
          ? "Maximum attempts reached. Please request a new OTP."
          : `Incorrect OTP. ${5 - user.otpAttempts} attempts remaining.`
      });
    }

    user.isEmailVerified = true;
    user.emailOTP = null;
    user.emailOTPExpiry = null;
    user.otpAttempts = 0;

    await user.save();

    res.json({
      message: "Email verified successfully! You can now login."
    });

  } catch (error) {
    console.error("OTP VERIFICATION ERROR:", error);

    res.status(500).json({
      message: "Server error"
    });
  }
});


// RESEND OTP
router.post("/resend-otp", async (req, res) => {
  try {
    const email = req.body.email?.trim().toLowerCase();

    if (!email || !validateEmail(email)) {
      return res.status(400).json({
        message: "Please enter a valid email address"
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({
        message: "Account not found"
      });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({
        message: "Email is already verified"
      });
    }

    // 60-second resend cooldown
    if (
      user.otpSentAt &&
      Date.now() - user.otpSentAt.getTime() < 60000
    ) {
      return res.status(429).json({
        message: "Please wait 60 seconds before requesting another OTP."
      });
    }

    const otp = generateOTP();

    user.emailOTP = hashOTP(otp);
    user.emailOTPExpiry = new Date(Date.now() + 5 * 60 * 1000);
    user.otpAttempts = 0;
    user.otpSentAt = new Date();

    await user.save();

    await sendOTPEmail(email, otp);

    res.json({
      message: "A new OTP has been sent to your email."
    });

  } catch (error) {
    console.error("RESEND OTP ERROR:", error);

    res.status(500).json({
      message: "Unable to send OTP. Please try again later."
    });
  }
});


// LOGIN
router.post("/login", async (req, res) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    const { password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: "Email and password are required"
      });
    }

    if (!validateEmail(email)) {
      return res.status(400).json({
        message: "Please enter a valid email address"
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(401).json({
        message: "Invalid email or password"
      });
    }

    if (!user.isEmailVerified) {
      return res.status(403).json({
        message: "Please verify your email before logging in."
      });
    }

    const passwordMatch = await bcrypt.compare(
      password,
      user.password
    );

    if (!passwordMatch) {
      return res.status(401).json({
        message: "Invalid email or password"
      });
    }

    const token = jwt.sign(
      {
        userId: user._id,
        email: user.email
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "7d"
      }
    );

    res.json({
      message: "Login successful",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email
      }
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error);

    res.status(500).json({
      message: "Server error"
    });
  }
});

module.exports = router;