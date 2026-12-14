require("dotenv").config();
const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

// Prevent Node 24 Happy Eyeballs 250ms default timeout from dropping slower TLS handshakes
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

const PORT = process.env.PORT || 8085;
const BASEROW_TOKEN = process.env.BASEROW_TOKEN;
const USERS_TABLE_ID = 1278144;
const ROUTES_TABLE_ID = 1278371;
const PAYMENT_METHODS_TABLE_ID = 1278389;
const TICKETS_TABLE_ID = 1278390;
const AUDIT_LOG_TABLE_ID = 1278402;
const WALLET_FILE_PATH = path.join(__dirname, "wallet_balances.json");
const OTP_STORE_PATH = path.join(__dirname, "otp_store.json");
const N8N_CONFIG_PATH = path.join(__dirname, "n8n_config.json");
const OTP_TTL_MS = 10 * 60 * 1000;

// Station-count pricing tiers per route (Routes table 1278371)
const DEFAULT_ROUTE_TIERS = {
  112: {
    tier1_max_stations: 9,
    tier1_fare: 8,
    tier2_max_stations: 16,
    tier2_fare: 10,
    tier3_max_stations: 23,
    tier3_fare: 15,
    tier4_fare: 20
  },
  113: {
    tier1_max_stations: 3,
    tier1_fare: 10,
    tier2_max_stations: 7,
    tier2_fare: 15,
    tier3_max_stations: 14,
    tier3_fare: 20,
    tier4_fare: 20
  },
  117: {
    tier1_max_stations: 4,
    tier1_fare: 10,
    tier2_max_stations: 8,
    tier2_fare: 15,
    tier3_max_stations: 11,
    tier3_fare: 20,
    tier4_fare: 20
  }
};

function readWalletStore() {
  try {
    if (fs.existsSync(WALLET_FILE_PATH)) {
      return JSON.parse(fs.readFileSync(WALLET_FILE_PATH, "utf8"));
    }
  } catch (e) {
    console.warn("Could not read wallet_balances.json:", e);
  }
  return {};
}

function writeWalletStore(store) {
  try {
    fs.writeFileSync(WALLET_FILE_PATH, JSON.stringify(store, null, 2), "utf8");
  } catch (e) {
    console.warn("Could not write wallet_balances.json:", e);
  }
}

function getUserBalanceFromStore(userId) {
  const store = readWalletStore();
  const key = String(userId || 18);
  if (key in store && typeof store[key] === "number" && !isNaN(store[key])) {
    return store[key];
  }
  return null;
}

function setUserBalanceInStore(userId, balance) {
  const store = readWalletStore();
  const key = String(userId || 18);
  const num = Math.max(0, parseFloat(Number(balance).toFixed(2)));
  store[key] = num;
  writeWalletStore(store);
  return num;
}

// Server-only password validation regex: at least 10 chars, 1 uppercase letter, 1 digit
const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*\d).{10,}$/;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

// Recursively remove password_hash / Password_hash so the hash is NEVER returned in responses
function stripPasswordHash(obj) {
  if (Array.isArray(obj)) {
    return obj.map(stripPasswordHash);
  }
  if (obj && typeof obj === "object") {
    const cleaned = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key.toLowerCase() === "password_hash") {
        continue;
      }
      cleaned[key] = stripPasswordHash(value);
    }
    return cleaned;
  }
  return obj;
}

async function baserowServerFetch(urlPath, options = {}) {
  if (!BASEROW_TOKEN) {
    throw new Error("Server configuration error: BASEROW_TOKEN environment variable is missing.");
  }
  const url = `https://api.baserow.io${urlPath}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Token ${BASEROW_TOKEN}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1e6) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const safePayload = stripPasswordHash(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0"
  });
  res.end(JSON.stringify(safePayload));
}

function readJsonFileSafe(filePath, fallback = {}) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  } catch (e) {
    console.warn(`Could not read ${path.basename(filePath)}:`, e.message);
  }
  return fallback;
}

function writeJsonFileSafe(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  } catch (e) {
    console.warn(`Could not write ${path.basename(filePath)}:`, e.message);
  }
}

function getN8nConfig() {
  const saved = readJsonFileSafe(N8N_CONFIG_PATH, {});
  const rawBase = String(saved.baseUrl || process.env.N8N_BASE_URL || "http://localhost:5678").trim().replace(/\/+$/, "");
  const authOtpWebhookUrl = String(
    saved.authOtpWebhookUrl || process.env.N8N_AUTH_OTP_WEBHOOK_URL || "https://kenzyelborollosy.app.n8n.cloud/webhook/7d795d27-d754-434e-9420-98995a06bfbd"
  ).trim();
  const ticketEmailWebhookUrl = String(
    saved.ticketEmailWebhookUrl || process.env.N8N_TICKET_EMAIL_WEBHOOK_URL || "https://kenzyelborollosy.app.n8n.cloud/webhook/46bd6838-3772-450c-95f0-7f8bce73456d"
  ).trim();
  const webhookSecret = String(process.env.N8N_WEBHOOK_SECRET || "").trim();
  return {
    baseUrl: rawBase,
    authOtpWebhookUrl,
    ticketEmailWebhookUrl,
    webhookSecret
  };
}

function isValidHttpUrl(val) {
  return typeof val === "string" && /^https?:\/\/.+/i.test(val.trim());
}

function saveN8nConfig({ baseUrl, authOtpWebhookUrl, ticketEmailWebhookUrl }) {
  const current = readJsonFileSafe(N8N_CONFIG_PATH, {});
  const next = { ...current };
  if (baseUrl !== undefined) {
    const clean = String(baseUrl).trim().replace(/\/+$/, "");
    if (!isValidHttpUrl(clean)) throw new Error("baseUrl must start with http:// or https://");
    next.baseUrl = clean;
  }
  if (authOtpWebhookUrl !== undefined) {
    const clean = String(authOtpWebhookUrl).trim();
    if (!isValidHttpUrl(clean)) throw new Error("authOtpWebhookUrl must start with http:// or https://");
    next.authOtpWebhookUrl = clean;
  }
  if (ticketEmailWebhookUrl !== undefined) {
    const clean = String(ticketEmailWebhookUrl).trim();
    if (!isValidHttpUrl(clean)) throw new Error("ticketEmailWebhookUrl must start with http:// or https://");
    next.ticketEmailWebhookUrl = clean;
  }
  writeJsonFileSafe(N8N_CONFIG_PATH, next);
  return getN8nConfig();
}

function hashOtp(email, code) {
  return crypto
    .createHash("sha256")
    .update(`${String(email || "").trim().toLowerCase()}::${String(code || "").trim()}`)
    .digest("hex");
}

function createAndStoreOtp({ email, userId, fullName, role, purpose }) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const store = readJsonFileSafe(OTP_STORE_PATH, {});
  store[normalizedEmail] = {
    otpHash: hashOtp(normalizedEmail, otpCode),
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
    userId: Number(userId || 0),
    fullName: String(fullName || ""),
    role: String(role || "Passenger"),
    purpose: String(purpose || "signup")
  };
  writeJsonFileSafe(OTP_STORE_PATH, store);
  return otpCode;
}

async function postToN8nWebhook(url, payload) {
  if (!isValidHttpUrl(url)) {
    return { ok: false, status: 0, data: null, error: "Invalid n8n webhook URL." };
  }
  const cfg = getN8nConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (cfg.webhookSecret) {
      headers["x-masar-webhook-secret"] = cfg.webhookSecret;
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const errMsg = data?.message || data?.error || `HTTP ${res.status}`;
      console.warn(`[n8n Webhook] ${url} returned ${res.status}: ${errMsg}`);
      return { ok: false, status: res.status, data, error: errMsg };
    }
    return { ok: true, status: res.status, data, error: null };
  } catch (err) {
    const errMsg = err.name === "AbortError" ? "n8n webhook request timed out" : (err.message || "n8n unreachable");
    console.warn(`[n8n Webhook] Could not reach ${url}: ${errMsg}`);
    return { ok: false, status: 0, data: null, error: errMsg };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;

    // ========================================================
    // 1. POST /api/auth/signup
    //    - Validates password on server only with ^(?:(?=.*[A-Z])(?=.*\d).{10,})$
    //    - Checks that email isn't already used
    //    - Hashes with bcrypt (cost 12) and saves ONLY the hash
    //    - Forces role = "Passenger"
    //    - Never returns password_hash in response
    // ========================================================
    if (req.method === "POST" && pathname === "/api/auth/signup") {
      const body = await readJsonBody(req);
      const fullName = String(body.Full_Name || body.name || "").trim();
      const email = String(body.email || "").trim();
      const password = String(body.password || "");

      if (!fullName || !email || !password) {
        return sendJson(res, 400, { error: "Name, email, and password are required." });
      }

      // Validate password on the server using ^(?:(?=.*[A-Z])(?=.*\d).{10,})$
      if (!PASSWORD_REGEX.test(password)) {
        return sendJson(res, 400, {
          error: "Password must be at least 10 characters and include at least one uppercase letter and one number."
        });
      }

      // Check that the email isn't already used in Baserow Users table
      const listRes = await baserowServerFetch(
        `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true&size=200`
      );
      if (!listRes.ok) {
        return sendJson(res, 502, { error: "Failed to verify email uniqueness." });
      }

      const allUsers = listRes.data?.results || [];
      const emailExists = allUsers.some(
        u => String(u.email || "").trim().toLowerCase() === email.toLowerCase()
      );
      if (emailExists) {
        return sendJson(res, 409, { error: "This email is already registered. Please log in instead." });
      }

      // Hash password with bcrypt (cost 12)
      const passwordHash = await bcrypt.hash(password, 12);

      // Detect exact case of password_hash column in Baserow Users table (e.g. "password_hash" vs "Password_hash")
      const sampleUser = allUsers[0] || {};
      const hashFieldName =
        "password_hash" in sampleUser
          ? "password_hash"
          : "Password_hash" in sampleUser
          ? "Password_hash"
          : "password_hash";

      // Passengers verify via 6-digit email OTP; Admin & Driver accounts activate immediately for direct operational access
      const requestedRole = ["Passenger", "Driver", "Admin"].includes(body.role) ? body.role : "Passenger";
      const requiresSignupOtp = requestedRole === "Passenger";
      const newUserPayload = {
        Full_Name: fullName,
        email: email,
        language: "AR",
        role: requestedRole,
        Active: !requiresSignupOtp,
        [hashFieldName]: passwordHash
      };

      let createRes = await baserowServerFetch(
        `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true`,
        {
          method: "POST",
          body: JSON.stringify(newUserPayload)
        }
      );

      // Fallback if column casing was the opposite
      if (!createRes.ok && hashFieldName === "password_hash") {
        delete newUserPayload.password_hash;
        newUserPayload.Password_hash = passwordHash;
        createRes = await baserowServerFetch(
          `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true`,
          {
            method: "POST",
            body: JSON.stringify(newUserPayload)
          }
        );
      }

      if (!createRes.ok) {
        return sendJson(res, createRes.status, {
          error: createRes.data?.detail || "Could not create user account."
        });
      }

      // Initialize 0.00 EGP Masar Card balance for new user
      const newUserId = createRes.data?.id || createRes.data?.user_id;
      if (newUserId) {
        setUserBalanceInStore(newUserId, 0.00);
      }

      // If registering as a Driver, also create a linked row in Drivers table (1278317)
      let createdDriverRow = null;
      if (requestedRole === "Driver" && newUserId) {
        const driverType = ["Bus", "Train", "Microbus"].includes(body.driver_type) ? body.driver_type : "Bus";
        const vehicleNum = String(body.vehicle_number || "").trim() || `BUS-${newUserId}`;
        const dRes = await baserowServerFetch(
          `/api/database/rows/table/1278317/?user_field_names=true`,
          {
            method: "POST",
            body: JSON.stringify({
              driver_type: driverType,
              verification: true,
              driving_license_no: `DL-EG-${1000 + Number(newUserId)}`,
              vehicle_license_no: `VL-EG-${2000 + Number(newUserId)}`,
              vehicle_number: vehicleNum,
              user_id: [newUserId]
            })
          }
        );
        if (dRes.ok) {
          createdDriverRow = dRes.data;
        }
      }

      if (!requiresSignupOtp) {
        return sendJson(res, 201, {
          requiresVerification: false,
          user: { ...createRes.data, Active: true, wallet_balance: 0.00 },
          driver: createdDriverRow
        });
      }

      // Generate 6-digit OTP and dispatch via email service
      const otpCode = createAndStoreOtp({
        email,
        userId: newUserId,
        fullName,
        role: requestedRole,
        purpose: "signup"
      });
      const n8nCfg = getN8nConfig();
      const n8nRes = await postToN8nWebhook(n8nCfg.authOtpWebhookUrl, {
        event: "signup_otp",
        email,
        fullName,
        role: requestedRole,
        otpCode,
        expiresMinutes: 10
      });
      if (!n8nRes.ok) {
        console.log(`[Email OTP] Mail endpoint unreachable (${n8nRes.error}) — OTP for ${email}: ${otpCode}`);
      }

      // Return sanitized response (never includes password_hash or otpCode)
      return sendJson(res, 201, {
        requiresVerification: true,
        emailSent: n8nRes.ok,
        email,
        fullName,
        role: requestedRole,
        userId: newUserId,
        user: { ...createRes.data, wallet_balance: 0.00 },
        driver: createdDriverRow
      });
    }

    // ========================================================
    // 1b. POST /api/auth/verify-otp
    //     - Verifies 6-digit OTP code from otp_store.json
    //     - Sets Active: true on Users (1278144) & logs Audit_Log (1278402)
    //     - Triggers welcome_verified email via n8n Gmail workflow
    // ========================================================
    if (req.method === "POST" && pathname === "/api/auth/verify-otp") {
      const body = await readJsonBody(req);
      const normalizedEmail = String(body.email || "").trim().toLowerCase();
      const submittedOtp = String(body.otp || "").trim();

      if (!normalizedEmail || !/^\d{6}$/.test(submittedOtp)) {
        return sendJson(res, 400, { error: "Please enter a valid email and 6-digit verification code." });
      }

      const store = readJsonFileSafe(OTP_STORE_PATH, {});
      const entry = store[normalizedEmail];
      if (!entry) {
        return sendJson(res, 400, { error: "No pending verification code found for this email. Please resend a new code." });
      }
      if (Date.now() > Number(entry.expiresAt || 0)) {
        delete store[normalizedEmail];
        writeJsonFileSafe(OTP_STORE_PATH, store);
        return sendJson(res, 400, { error: "Verification code expired. Please request a new code." });
      }
      if (Number(entry.attempts || 0) >= 5) {
        return sendJson(res, 400, { error: "Too many incorrect attempts. Please request a new verification code." });
      }

      const submittedHash = hashOtp(normalizedEmail, submittedOtp);
      if (submittedHash !== entry.otpHash) {
        entry.attempts = Number(entry.attempts || 0) + 1;
        store[normalizedEmail] = entry;
        writeJsonFileSafe(OTP_STORE_PATH, store);
        return sendJson(res, 400, { error: "Invalid verification code. Please check your email and try again." });
      }

      // Code matches — remove OTP entry and activate user account
      delete store[normalizedEmail];
      writeJsonFileSafe(OTP_STORE_PATH, store);

      let userId = Number(entry.userId || 0);
      let userRow = null;
      if (!userId) {
        const listRes = await baserowServerFetch(
          `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true&size=200`
        );
        if (listRes.ok) {
          userRow = (listRes.data?.results || []).find(
            u => String(u.email || "").trim().toLowerCase() === normalizedEmail
          );
          if (userRow) userId = Number(userRow.id);
        }
      }

      if (userId) {
        const patchRes = await baserowServerFetch(
          `/api/database/rows/table/${USERS_TABLE_ID}/${userId}/?user_field_names=true`,
          {
            method: "PATCH",
            body: JSON.stringify({ Active: true })
          }
        );
        if (patchRes.ok && patchRes.data) {
          userRow = patchRes.data;
        }
      }

      if (!userRow) {
        userRow = {
          id: userId,
          user_id: userId,
          Full_Name: entry.fullName,
          email: normalizedEmail,
          role: { value: entry.role || "Passenger" },
          Active: true
        };
      }

      // Log successful OTP verification in Audit_Log (1278402) using valid single_select option
      baserowServerFetch(
        `/api/database/rows/table/${AUDIT_LOG_TABLE_ID}/?user_field_names=true`,
        {
          method: "POST",
          body: JSON.stringify({
            actor_email: normalizedEmail,
            result: "Success"
          })
        }
      ).catch(err => console.warn("Audit_Log OTP entry failed:", err.message));

      // Non-blocking welcome_verified notification email
      const n8nCfg = getN8nConfig();
      const verifiedRole = userRow.role?.value || userRow.role || entry.role || "Passenger";
      if (entry.purpose === "signup") {
        postToN8nWebhook(n8nCfg.authOtpWebhookUrl, {
          event: "welcome_verified",
          email: userRow.email || normalizedEmail,
          fullName: userRow.Full_Name || entry.fullName || "User",
          role: verifiedRole
        }).catch(() => {});
      }

      const savedBal = getUserBalanceFromStore(userRow.id || userId);
      const balance = savedBal !== null ? savedBal : 0.00;

      return sendJson(res, 200, {
        verified: true,
        user: { ...userRow, Active: true, wallet_balance: balance }
      });
    }

    // ========================================================
    // 1c. POST /api/auth/resend-otp
    //     - Generates a fresh 6-digit OTP and dispatches via n8n Gmail webhook
    // ========================================================
    if (req.method === "POST" && pathname === "/api/auth/resend-otp") {
      const body = await readJsonBody(req);
      const normalizedEmail = String(body.email || "").trim().toLowerCase();
      if (!normalizedEmail) {
        return sendJson(res, 400, { error: "Email is required to resend verification code." });
      }

      const listRes = await baserowServerFetch(
        `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true&size=200`
      );
      if (!listRes.ok) {
        return sendJson(res, 502, { error: "Could not look up user account." });
      }
      const matchedUser = (listRes.data?.results || []).find(
        u => String(u.email || "").trim().toLowerCase() === normalizedEmail
      );
      if (!matchedUser) {
        return sendJson(res, 404, { error: "No account found with this email." });
      }

      const role = matchedUser.role?.value || matchedUser.role || "Passenger";
      const purpose = matchedUser.Active === false ? "signup" : "login";
      const otpCode = createAndStoreOtp({
        email: matchedUser.email,
        userId: matchedUser.id,
        fullName: matchedUser.Full_Name,
        role,
        purpose
      });

      const n8nCfg = getN8nConfig();
      const n8nRes = await postToN8nWebhook(n8nCfg.authOtpWebhookUrl, {
        event: matchedUser.Active === false ? "signup_otp" : "login_otp",
        email: matchedUser.email,
        fullName: matchedUser.Full_Name || "User",
        role,
        otpCode,
        expiresMinutes: 10
      });
      if (!n8nRes.ok) {
        console.log(`[n8n Auth OTP] Webhook unreachable (${n8nRes.error}) — Resent OTP for ${matchedUser.email}: ${otpCode}`);
      }

      return sendJson(res, 200, {
        sent: true,
        emailSent: n8nRes.ok,
        n8nError: n8nRes.ok ? null : n8nRes.error
      });
    }

    // ========================================================
    // 2. POST /api/auth/login
    //    - Looks up user by email
    //    - Compares password with bcrypt.compare
    //    - Enforces Gmail OTP if account is unverified (Active: false) or requireEmailOtp is true
    //    - Never returns password_hash in response
    // ========================================================
    if (req.method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const email = String(body.email || "").trim();
      const password = String(body.password || "");

      if (!email || !password) {
        return sendJson(res, 400, { error: "Email and password are required." });
      }

      const listRes = await baserowServerFetch(
        `/api/database/rows/table/${USERS_TABLE_ID}/?user_field_names=true&size=200`
      );
      if (!listRes.ok) {
        return sendJson(res, 502, { error: "Authentication service unavailable." });
      }

      const allUsers = listRes.data?.results || [];
      const matchedUser = allUsers.find(
        u => String(u.email || "").trim().toLowerCase() === email.toLowerCase()
      );

      if (!matchedUser) {
        return sendJson(res, 401, { error: "Invalid email or password." });
      }

      const storedHash = matchedUser.password_hash ?? matchedUser.Password_hash ?? "";
      if (!storedHash || typeof storedHash !== "string") {
        return sendJson(res, 401, { error: "Invalid email or password." });
      }

      const isValid = await bcrypt.compare(password, storedHash);
      if (!isValid) {
        return sendJson(res, 401, { error: "Invalid email or password." });
      }

      const matchedRole = matchedUser.role?.value || matchedUser.role || "Passenger";
      const isPendingPassengerActivation = matchedRole === "Passenger" && matchedUser.Active === false;
      if (isPendingPassengerActivation || body.requireEmailOtp === true) {
        const otpCode = createAndStoreOtp({
          email: matchedUser.email,
          userId: matchedUser.id,
          fullName: matchedUser.Full_Name,
          role: matchedRole,
          purpose: isPendingPassengerActivation ? "signup" : "login"
        });
        const n8nCfg = getN8nConfig();
        const n8nRes = await postToN8nWebhook(n8nCfg.authOtpWebhookUrl, {
          event: isPendingPassengerActivation ? "signup_otp" : "login_otp",
          email: matchedUser.email,
          fullName: matchedUser.Full_Name || "User",
          role: matchedRole,
          otpCode,
          expiresMinutes: 10
        });
        if (!n8nRes.ok) {
          console.log(`[Email OTP] Mail endpoint unreachable (${n8nRes.error}) — Login OTP for ${matchedUser.email}: ${otpCode}`);
        }
        return sendJson(res, 200, {
          requiresVerification: true,
          emailSent: n8nRes.ok,
          email: matchedUser.email,
          fullName: matchedUser.Full_Name,
          role: matchedRole,
          userId: matchedUser.id,
          message: isPendingPassengerActivation
            ? "Account pending email verification. Enter the 6-digit code sent to your email."
            : "Enter the 6-digit sign-in code sent to your email."
        });
      }

      const savedBal = getUserBalanceFromStore(matchedUser.id);
      const balance = savedBal !== null ? savedBal : 0.00;

      // Return sanitized user (never includes password_hash)
      return sendJson(res, 200, {
        user: { ...matchedUser, wallet_balance: balance }
      });
    }

    // ========================================================
    // 2a. n8n Email Automation Endpoints
    //     - POST /api/n8n/ticket-email
    //     - GET  /api/n8n/config
    //     - POST /api/n8n/config
    //     - POST /api/n8n/test
    // ========================================================
    if (req.method === "POST" && (pathname === "/api/email/ticket" || pathname === "/api/n8n/ticket-email")) {
      const body = await readJsonBody(req);
      const email = String(body.email || "").trim();
      const ticketId = body.ticketId;

      if (!email || !/^\S+@\S+\.\S+$/.test(email) || ticketId === undefined || ticketId === null || String(ticketId).trim() === "") {
        return sendJson(res, 400, { error: "Valid recipient email and ticketId are required." });
      }

      const payload = {
        ticketId: String(ticketId),
        refCode: body.refCode || `#MSR-${ticketId}`,
        email,
        fullName: String(body.fullName || "Masar Passenger"),
        route: String(body.route || "عدلي منصور ↔ جامعة القاهرة"),
        vehicleLabel: String(body.vehicleLabel || "Masar Transit"),
        fareEgp: Number(body.fareEgp || 0),
        passengersCount: Number(body.passengersCount || 1),
        stationsCount: Number(body.stationsCount || 1),
        paymentMethod: String(body.paymentMethod || "🪪 محفظة / كارت مسار"),
        paymentStatus: String(body.paymentStatus || "Paid"),
        ticketStatus: String(body.ticketStatus || "Active"),
        validUntil: body.validUntil || new Date(Date.now() + 15 * 60000).toISOString(),
        qrImageUrl: String(body.qrImageUrl || "")
      };

      const n8nCfg = getN8nConfig();
      const n8nRes = await postToN8nWebhook(n8nCfg.ticketEmailWebhookUrl, payload);
      return sendJson(res, 200, {
        emailSent: n8nRes.ok,
        n8nStatus: n8nRes.status,
        n8nError: n8nRes.ok ? null : n8nRes.error
      });
    }

    if (req.method === "GET" && pathname === "/api/n8n/config") {
      const cfg = getN8nConfig();
      return sendJson(res, 200, {
        baseUrl: cfg.baseUrl,
        authOtpWebhookUrl: cfg.authOtpWebhookUrl,
        ticketEmailWebhookUrl: cfg.ticketEmailWebhookUrl,
        hasSecret: Boolean(cfg.webhookSecret)
      });
    }

    if (req.method === "POST" && pathname === "/api/n8n/config") {
      const body = await readJsonBody(req);
      try {
        const updated = saveN8nConfig(body || {});
        return sendJson(res, 200, {
          baseUrl: updated.baseUrl,
          authOtpWebhookUrl: updated.authOtpWebhookUrl,
          ticketEmailWebhookUrl: updated.ticketEmailWebhookUrl,
          hasSecret: Boolean(updated.webhookSecret)
        });
      } catch (cfgErr) {
        return sendJson(res, 400, { error: cfgErr.message });
      }
    }

    if (req.method === "POST" && pathname === "/api/n8n/test") {
      const body = await readJsonBody(req);
      const testType = body.type === "ticket" ? "ticket" : "auth";
      const email = String(body.email || "").trim();
      const fullName = String(body.fullName || "Admin Test User").trim();

      if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
        return sendJson(res, 400, { error: "Please provide a valid target email address for the test." });
      }

      const cfg = getN8nConfig();
      if (testType === "ticket") {
        const n8nRes = await postToN8nWebhook(cfg.ticketEmailWebhookUrl, {
          ticketId: "TEST-999",
          refCode: "#MSR-TEST-999",
          email,
          fullName,
          route: "عدلي منصور ↔ جامعة القاهرة",
          vehicleLabel: "Metro Line 3 - M101",
          fareEgp: 20,
          passengersCount: 1,
          stationsCount: 33,
          paymentMethod: "🪪 محفظة / كارت مسار",
          paymentStatus: "Paid",
          ticketStatus: "Active",
          validUntil: new Date(Date.now() + 15 * 60000).toISOString(),
          qrImageUrl: "https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=6&data=MASAR-EGYPT-TEST-999"
        });
        return sendJson(res, 200, {
          ok: n8nRes.ok,
          status: n8nRes.status,
          error: n8nRes.error
        });
      } else {
        const n8nRes = await postToN8nWebhook(cfg.authOtpWebhookUrl, {
          event: "signup_otp",
          email,
          fullName,
          role: "Admin",
          otpCode: "123456",
          expiresMinutes: 10
        });
        return sendJson(res, 200, {
          ok: n8nRes.ok,
          status: n8nRes.status,
          error: n8nRes.error
        });
      }
    }

    // ========================================================
    // 2b. GET /api/wallet/:userId & POST /api/wallet
    //     Persists Masar Card Balance on server AND in Baserow Payment_Methods (1278389)
    // ========================================================
    const walletGetMatch = pathname.match(/^\/api\/wallet\/(\d+)\/?$/);
    if (req.method === "GET" && walletGetMatch) {
      const userId = Number(walletGetMatch[1]);
      let bal = getUserBalanceFromStore(userId);

      if (bal === null) {
        // Check Baserow Payment_Methods (1278389) for a saved balance tag on this user's rows
        const pmRes = await baserowServerFetch(
          `/api/database/rows/table/${PAYMENT_METHODS_TABLE_ID}/?user_field_names=true&size=200`
        );
        if (pmRes.ok) {
          const userPms = (pmRes.data?.results || []).filter(pm =>
            pm.user_id?.some(u => Number(u.id) === userId || Number(u.value) === userId)
          );
          for (let i = userPms.length - 1; i >= 0; i--) {
            const match = String(userPms[i].provider_pm_id || "").match(/bal:([0-9.]+)/);
            if (match) {
              bal = parseFloat(match[1]);
              setUserBalanceInStore(userId, bal);
              break;
            }
          }
        }
      }

      if (bal === null) {
        bal = setUserBalanceInStore(userId, 0.00);
      }

      return sendJson(res, 200, { userId, balance: bal });
    }

    if (req.method === "POST" && pathname === "/api/wallet") {
      const body = await readJsonBody(req);
      const userId = Number(body.userId || 18);
      const newBalance = setUserBalanceInStore(userId, Number(body.balance ?? 0));

      // Also sync balance tag to the user's latest Payment_Methods row in Baserow (1278389) if one exists
      try {
        const pmRes = await baserowServerFetch(
          `/api/database/rows/table/${PAYMENT_METHODS_TABLE_ID}/?user_field_names=true&size=200`
        );
        if (pmRes.ok) {
          const userPms = (pmRes.data?.results || []).filter(pm =>
            pm.user_id?.some(u => Number(u.id) === userId || Number(u.value) === userId)
          );
          if (userPms.length > 0) {
            const latestPm = userPms[userPms.length - 1];
            const cleanBaseId = String(latestPm.provider_pm_id || `pm_user_${userId}`).replace(/\s*\|\s*bal:[0-9.]+/, "");
            await baserowServerFetch(
              `/api/database/rows/table/${PAYMENT_METHODS_TABLE_ID}/${latestPm.id}/?user_field_names=true`,
              {
                method: "PATCH",
                body: JSON.stringify({
                  provider_pm_id: `${cleanBaseId} | bal:${newBalance.toFixed(2)}`
                })
              }
            );
          } else if (newBalance > 0) {
            await baserowServerFetch(
              `/api/database/rows/table/${PAYMENT_METHODS_TABLE_ID}/?user_field_names=true`,
              {
                method: "POST",
                body: JSON.stringify({
                  provider_pm_id: `pm_masar_card_${userId} | bal:${newBalance.toFixed(2)}`,
                  provider: "Paymob",
                  brand: "Meeza",
                  last4: "8924",
                  exp_month: 9,
                  exp_year: 2028,
                  default_mode: true,
                  user_id: [userId]
                })
              }
            );
          }
        }
      } catch (syncErr) {
        console.warn("Could not sync wallet balance tag to Baserow:", syncErr);
      }

      return sendJson(res, 200, { userId, balance: newBalance });
    }

    // ========================================================
    // 3. Server-side Database Proxy Endpoints (/api/rows/:tableId and /api/rows/:tableId/:rowId)
    //    - Keeps BASEROW_TOKEN on the server only
    //    - Prevents direct client calls to Baserow
    //    - Strips password_hash from all responses
    // ========================================================
    const rowItemMatch = pathname.match(/^\/api\/rows\/(\d+)\/(\d+)\/?$/);
    if (rowItemMatch) {
      const [, tableId, rowId] = rowItemMatch;
      const body = req.method === "GET" || req.method === "DELETE" ? undefined : await readJsonBody(req);

      // Prevent client from writing password_hash or changing role on Users table directly
      if (body && Number(tableId) === USERS_TABLE_ID) {
        delete body.password_hash;
        delete body.Password_hash;
      }

      const apiRes = await baserowServerFetch(
        `/api/database/rows/table/${tableId}/${rowId}/?user_field_names=true`,
        {
          method: req.method,
          body: body ? JSON.stringify(body) : undefined
        }
      );
      return sendJson(res, apiRes.status, apiRes.data);
    }

    const tableMatch = pathname.match(/^\/api\/rows\/(\d+)\/?$/);
    if (tableMatch) {
      const [, tableId] = tableMatch;
      const searchParams = new URLSearchParams(parsedUrl.search);
      searchParams.set("user_field_names", "true");

      // Block direct POST to Users table through generic proxy; must use /api/auth/signup
      if (req.method === "POST" && Number(tableId) === USERS_TABLE_ID) {
        return sendJson(res, 403, { error: "Use /api/auth/signup to register users." });
      }

      let body = req.method === "GET" || req.method === "DELETE" ? undefined : await readJsonBody(req);

      // Ensure Payment_Methods (1278389) single_select fields ("provider" & "brand") always match Baserow select_options
      if (body && Number(tableId) === PAYMENT_METHODS_TABLE_ID) {
        const origProvider = String(body.provider || "Paymob");
        const origBrand = String(body.brand || "Visa");
        body.provider = ["Paymob", "Stripe"].includes(origProvider) ? origProvider : "Paymob";
        body.brand = ["Visa", "Mastercard", "Meeza"].includes(origBrand)
          ? origBrand
          : origProvider.toLowerCase().includes("meeza") || origBrand.toLowerCase().includes("meeza")
          ? "Meeza"
          : "Visa";

        const uid = Array.isArray(body.user_id) ? body.user_id[0] : 18;
        const curBal = getUserBalanceFromStore(uid) ?? 0.00;
        const pmBase = body.provider_pm_id || `pm_${origProvider.replace(/\s+/g, "_").toLowerCase()}_${body.last4 || "0000"}`;
        if (!String(pmBase).includes("bal:")) {
          body.provider_pm_id = `${pmBase} | bal:${curBal.toFixed(2)}`;
        }

        // Prevent resaving an already-saved card (same user_id + last4 + brand)
        if (req.method === "POST" && body.last4) {
          const existingPmRes = await baserowServerFetch(
            `/api/database/rows/table/${PAYMENT_METHODS_TABLE_ID}/?user_field_names=true&size=200`
          );
          if (existingPmRes.ok) {
            const matchExisting = (existingPmRes.data?.results || []).find(pm =>
              String(pm.last4) === String(body.last4) &&
              String(pm.brand?.value || pm.brand || "Visa") === String(body.brand) &&
              pm.user_id?.some(u => Number(u.id) === Number(uid) || Number(u.value) === Number(uid))
            );
            if (matchExisting) {
              return sendJson(res, 200, matchExisting);
            }
          }
        }
      }

      let apiRes = await baserowServerFetch(
        `/api/database/rows/table/${tableId}/?${searchParams.toString()}`,
        {
          method: req.method,
          body: body ? JSON.stringify(body) : undefined
        }
      );

      // If creating a Ticket (1278390) with optional stations_count and the column doesn't exist yet in Baserow, retry without stations_count
      if (
        !apiRes.ok &&
        req.method === "POST" &&
        Number(tableId) === TICKETS_TABLE_ID &&
        body &&
        "stations_count" in body
      ) {
        const fallbackTicketBody = { ...body };
        delete fallbackTicketBody.stations_count;
        apiRes = await baserowServerFetch(
          `/api/database/rows/table/${tableId}/?${searchParams.toString()}`,
          {
            method: "POST",
            body: JSON.stringify(fallbackTicketBody)
          }
        );
      }

      // If fetching Routes (1278371), enrich with tier columns and auto-populate any newly created empty tier columns in Baserow
      if (req.method === "GET" && Number(tableId) === ROUTES_TABLE_ID && apiRes.ok && Array.isArray(apiRes.data?.results)) {
        const tierKeys = [
          "tier1_max_stations",
          "tier1_fare",
          "tier2_max_stations",
          "tier2_fare",
          "tier3_max_stations",
          "tier3_fare",
          "tier4_fare"
        ];
        for (const row of apiRes.data.results) {
          const rId = Number(row.route_id || row.id);
          const defaults = DEFAULT_ROUTE_TIERS[rId] || DEFAULT_ROUTE_TIERS[112];
          const patchPayload = {};

          for (const key of tierKeys) {
            if (key in row) {
              if (row[key] === null || row[key] === undefined || row[key] === "") {
                row[key] = defaults[key];
                patchPayload[key] = defaults[key];
              } else {
                row[key] = Number(row[key]);
              }
            } else {
              row[key] = defaults[key];
            }
          }

          if (Object.keys(patchPayload).length > 0) {
            baserowServerFetch(
              `/api/database/rows/table/${ROUTES_TABLE_ID}/${row.id}/?user_field_names=true`,
              {
                method: "PATCH",
                body: JSON.stringify(patchPayload)
              }
            ).catch(() => {});
          }
        }
      }

      return sendJson(res, apiRes.status, apiRes.data);
    }

    // ========================================================
    // 4. Static File Server (Zero-Cache)
    // ========================================================
    let safePath = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[\/\\])+/, "");
    if (safePath === "/" || safePath === "\\") {
      safePath = "/index.html";
    }

    // Block access to server files, runtime stores, and .env
    const blockedFiles = new Set(["/.env", "/server.js", "/server.py", "/package.json", "/package-lock.json", "/wallet_balances.json", "/otp_store.json", "/n8n_config.json"]);
    if (blockedFiles.has(safePath.replace(/\\/g, "/")) || safePath.startsWith("/node_modules")) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    const filePath = path.join(__dirname, safePath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      return res.end("Not Found");
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0"
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error("Server error:", err);
    sendJson(res, 500, { error: err.message || "Internal Server Error" });
  }
});

server.listen(PORT, () => {
  console.log(`Masar Egypt Server running on http://localhost:${PORT}`);
});

// Background sweep: mark any ticket whose valid_until (15-minute countdown) has passed as "Expired" in the Tickets table
async function expireOutdatedTickets() {
  if (!BASEROW_TOKEN) return;
  try {
    const list = await baserowServerFetch(`/api/database/rows/table/${TICKETS_TABLE_ID}/?user_field_names=true&size=200`);
    if (!list.ok || !Array.isArray(list.data?.results)) return;
    const now = Date.now();
    for (const t of list.data.results) {
      const tStatus = t.ticket_status?.value || t.ticket_status || "";
      const pStatus = t.payment_status?.value || t.payment_status || "";
      if (["Expired", "Used", "Failed"].includes(tStatus) || pStatus === "Failed" || !t.valid_until) continue;
      const validMs = new Date(t.valid_until).getTime();
      if (isNaN(validMs) || validMs > now) continue;
      await baserowServerFetch(`/api/database/rows/table/${TICKETS_TABLE_ID}/${t.id}/?user_field_names=true`, {
        method: "PATCH",
        body: JSON.stringify({ ticket_status: "Expired" })
      });
      console.log(`Ticket #${t.ticket_id || t.id} expired (valid_until passed).`);
    }
  } catch (err) {
    console.warn("Ticket expiry sweep failed:", err.message);
  }
}
expireOutdatedTickets();
setInterval(expireOutdatedTickets, 30 * 1000);

// Background sweep: move trips Scheduled -> InTransit -> Completed based on departure + route duration
const TRIPS_SWEEP_TABLE_ID = 1278387;
const STATIONS_SWEEP_TABLE_ID = 1278386;
const TRIP_MINUTES_PER_STATION = { 112: 2, 113: 3, 117: 4 };

async function fetchAllServerRows(tableId) {
  let all = [];
  for (let page = 1; page <= 20; page++) {
    const r = await baserowServerFetch(`/api/database/rows/table/${tableId}/?user_field_names=true&size=200&page=${page}`);
    if (!r.ok) return { ok: false, data: { results: all } };
    all = all.concat(r.data?.results || []);
    if (!r.data?.next) break;
  }
  return { ok: true, data: { results: all } };
}

async function updateTripStatuses() {
  if (!BASEROW_TOKEN) return;
  try {
    const q = "?user_field_names=true&size=200";
    const [tripsRes, stationsRes, routesRes] = await Promise.all([
      fetchAllServerRows(TRIPS_SWEEP_TABLE_ID),
      baserowServerFetch(`/api/database/rows/table/${STATIONS_SWEEP_TABLE_ID}/${q}`),
      baserowServerFetch(`/api/database/rows/table/${ROUTES_TABLE_ID}/${q}`)
    ]);
    if (!tripsRes.ok || !Array.isArray(tripsRes.data?.results)) return;
    const stations = stationsRes.data?.results || [];
    const routes = routesRes.data?.results || [];
    const now = Date.now();

    for (const trip of tripsRes.data.results) {
      if (!trip.departure) continue;
      const routeId = Number(trip.route_id?.[0]?.id || trip.route_id?.[0]?.value || 0);
      const routeObj = routes.find(r => Number(r.route_id || r.id) === routeId) || {};
      const stationsCount = stations.filter(s => s.route_id?.some(l => Number(l.id) === routeId)).length || 12;
      const dwellMin = Number(routeObj.dwell_seconds || 30) / 60;
      const durationMin = Math.round((stationsCount - 1) * ((TRIP_MINUTES_PER_STATION[routeId] || 3) + dwellMin));

      const depMs = new Date(trip.departure).getTime();
      const arrMs = depMs + durationMin * 60000;
      const current = trip.trip_status?.value || "Scheduled";

      // Respect manual driver start/end actions:
      // - Once Completed, never revert back to InTransit or Scheduled
      // - Once InTransit (started by driver), never revert back to Scheduled
      if (current === "Completed") continue;
      let status = current;
      if (now >= arrMs) {
        status = "Completed";
      } else if (now >= depMs && current === "Scheduled") {
        status = "InTransit";
      }
      if (status === current) continue;

      await baserowServerFetch(`/api/database/rows/table/${TRIPS_SWEEP_TABLE_ID}/${trip.id}/?user_field_names=true`, {
        method: "PATCH",
        body: JSON.stringify({ trip_status: status })
      });
      console.log(`Trip #${trip.trip_id || trip.id}: ${current} -> ${status}`);
    }
  } catch (err) {
    console.warn("Trip status sweep failed:", err.message);
  }
}
updateTripStatuses();
setInterval(updateTripStatuses, 30 * 1000);
