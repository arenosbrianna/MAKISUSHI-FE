import { pool } from "./db.js";
import { hashPassword } from "./passwords.js";

const ROLES = new Set(["admin", "manager", "staff"]);
const tableExists = async () => (await pool.query("select to_regclass('public.dss_user') as table_name")).rows[0]?.table_name;
const unavailable = () => Object.assign(new Error("Account storage is not set up yet. Apply server/role_access.sql in Supabase, then reload this page."), { status: 503 });

function idOrThrow(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error("Invalid account."), { status: 400 });
  return id;
}

export async function listAccounts(req, res) {
  try {
    if (!(await tableExists())) throw unavailable();
    const { rows } = await pool.query(`select user_id, username, display_name, role, is_active, created_at
                                        from public.dss_user order by created_at, username`);
    res.json({ accounts: rows });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : "Could not load accounts." });
  }
}

export async function createAccount(req, res) {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const displayName = String(req.body?.displayName || "").trim();
  const password = String(req.body?.password || "");
  const role = String(req.body?.role || "staff").toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return res.status(400).json({ error: "Use a username of 3–32 letters, numbers, dots, dashes or underscores." });
  if (username === String(process.env.DSS_USER || "admin").trim().toLowerCase()) return res.status(409).json({ error: "That username is reserved for the server administrator." });
  if (displayName.length < 1 || displayName.length > 80) return res.status(400).json({ error: "Enter a name up to 80 characters." });
  if (password.length < 12 || password.length > 200) return res.status(400).json({ error: "Use a password between 12 and 200 characters." });
  if (!ROLES.has(role)) return res.status(400).json({ error: "Choose Admin, Manager or Staff." });
  try {
    if (!(await tableExists())) throw unavailable();
    const { salt, hash } = await hashPassword(password);
    const { rows } = await pool.query(`insert into public.dss_user (username, display_name, password_salt, password_hash, role, created_by)
                                       values ($1, $2, $3, $4, $5, $6)
                                       returning user_id, username, display_name, role, is_active, created_at`,
      [username, displayName, salt, hash, role, req.user.username]);
    res.status(201).json({ account: rows[0] });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "That username is already in use." });
    res.status(e.status || 500).json({ error: e.status ? e.message : "Could not add the account." });
  }
}

export async function updateAccount(req, res) {
  let id;
  try { id = idOrThrow(req.params.id); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  const role = req.body?.role == null ? null : String(req.body.role).toLowerCase();
  const active = req.body?.isActive == null ? null : Boolean(req.body.isActive);
  const displayName = req.body?.displayName == null ? null : String(req.body.displayName).trim();
  if (role && !ROLES.has(role)) return res.status(400).json({ error: "Choose Admin, Manager or Staff." });
  if (displayName != null && (!displayName || displayName.length > 80)) return res.status(400).json({ error: "Enter a name up to 80 characters." });
  try {
    if (!(await tableExists())) throw unavailable();
    const { rows: currentRows } = await pool.query("select user_id, role, is_active from public.dss_user where user_id = $1", [id]);
    const current = currentRows[0];
    if (!current) return res.status(404).json({ error: "Account not found." });
    const nextRole = role || current.role, nextActive = active == null ? current.is_active : active;
    if (current.role === "admin" && current.is_active && (nextRole !== "admin" || !nextActive)) {
      const { rows } = await pool.query("select count(*)::int as n from public.dss_user where role = 'admin' and is_active");
      if (rows[0].n <= 1) return res.status(409).json({ error: "Keep at least one active admin account." });
    }
    const { rows } = await pool.query(`update public.dss_user
      set role = coalesce($2, role), is_active = coalesce($3, is_active), display_name = coalesce($4, display_name), updated_at = now()
      where user_id = $1 returning user_id, username, display_name, role, is_active, created_at`,
    [id, role, active, displayName]);
    res.json({ account: rows[0] });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : "Could not update the account." });
  }
}
