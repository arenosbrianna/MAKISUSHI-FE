// Signed, HttpOnly sessions. The server administrator can sign in with DSS_USER/DSS_PASSWORD;
// additional named accounts and roles are stored in public.dss_user.
import crypto from "node:crypto";
import { pool } from "./db.js";
import { verifyPassword } from "./passwords.js";

const COOKIE = "dss_session";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const envUser = () => process.env.DSS_USER || "admin";
const envPassword = () => process.env.DSS_PASSWORD || "";
const key = () => crypto.createHash("sha256").update("makisushi-dss-session:" + (process.env.SESSION_SECRET || envPassword())).digest();
const sign = (value) => crypto.createHmac("sha256", key()).update(value).digest("base64url");
const same = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
const flags = (req) => "; Path=/; HttpOnly; SameSite=Strict" + (req.headers["x-forwarded-proto"] === "https" || req.secure ? "; Secure" : "");

function readCookie(req) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function claimsFromToken(token) {
  if (!token) return null;
  const [value, mac] = String(token).split(".");
  if (!value || !mac || !same(mac, sign(value))) return null;
  // Continue to accept sessions created by the original single-admin login until they expire.
  if (/^\d+$/.test(value)) {
    const issuedAt = Number(value), age = Date.now() - issuedAt;
    return envPassword() && age >= 0 && age < MAX_AGE_MS ? { issuedAt, legacyAdmin: true } : null;
  }
  try {
    const claims = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const age = Date.now() - Number(claims.issuedAt);
    return claims.userId && age >= 0 && age < MAX_AGE_MS ? claims : null;
  } catch { return null; }
}

function setSession(req, res, user) {
  const raw = Buffer.from(JSON.stringify({ userId: user.userId, issuedAt: Date.now() })).toString("base64url");
  res.setHeader("Set-Cookie", COOKIE + "=" + raw + "." + sign(raw) + flags(req));
  return res.json({ ok: true, user: { username: user.username, displayName: user.display_name || user.username, role: user.role } });
}

export async function login(req, res) {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const given = String(req.body?.password || "");
  if (!username || !given) return res.status(400).json({ error: "Enter your username and password." });

  if (envPassword() && same(username, envUser().trim().toLowerCase()) && same(given, envPassword())) {
    return setSession(req, res, { userId: "env-admin", username: envUser(), display_name: "Admin", role: "admin" });
  }

  try {
    const table = (await pool.query("select to_regclass('public.dss_user') as table_name")).rows[0]?.table_name;
    if (!table) return res.status(envPassword() ? 401 : 503).json({ error: envPassword() ? "Incorrect username or password." : "Sign-in is not set up on the server." });
    const { rows } = await pool.query(`select user_id, username, display_name, password_salt, password_hash, role
                                       from public.dss_user where lower(username) = $1 and is_active`, [username]);
    const account = rows[0];
    if (account && await verifyPassword(given, account.password_salt, account.password_hash)) return setSession(req, res, account);
  } catch (e) {
    console.error("Account sign-in failed:", e.message);
    return res.status(503).json({ error: "Account sign-in is temporarily unavailable." });
  }

  await new Promise((resolve) => setTimeout(resolve, 600));
  return res.status(401).json({ error: "Incorrect username or password." });
}

export function logout(req, res) {
  res.setHeader("Set-Cookie", COOKIE + "=" + flags(req) + "; Max-Age=0");
  res.json({ ok: true });
}

async function resolveSession(token) {
  const claims = claimsFromToken(token);
  if (!claims) return null;
  if (claims.legacyAdmin || claims.userId === "env-admin") {
    return { userId: null, username: envUser(), displayName: "Admin", role: "admin" };
  }
  const { rows } = await pool.query(`select user_id, username, display_name, role
                                     from public.dss_user where user_id = $1 and is_active`, [claims.userId]);
  const account = rows[0];
  return account ? { userId: account.user_id, username: account.username, displayName: account.display_name, role: account.role } : null;
}

export function requireSession(req, res, next) {
  resolveSession(readCookie(req)).then((user) => {
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    req.user = user;
    return next();
  }).catch((e) => {
    console.error("Session check failed:", e.message);
    res.status(503).json({ error: "Sign-in could not be verified." });
  });
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "You do not have permission to do that." });
    next();
  };
}
