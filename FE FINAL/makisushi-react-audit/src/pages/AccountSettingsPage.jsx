import { useCallback, useEffect, useState } from "react";
import "./account-settings.css";

const ROLE_INFO = {
  admin: { label: "Admin", access: "All pages and account management" },
  manager: { label: "Manager", access: "All DSS pages except account and data model settings" },
  staff: { label: "Staff", access: "Overview, tracking, waste and stock risk" },
};

async function request(url, options) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "The request could not be completed.");
  return body;
}

export function AccountSettingsPage() {
  const [accounts, setAccounts] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [form, setForm] = useState({ displayName: "", username: "", password: "", role: "staff" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await request("/api/accounts");
      setAccounts(result.accounts || []);
      setDrafts(Object.fromEntries((result.accounts || []).map((a) => [a.user_id, { role: a.role, isActive: a.is_active }])));
      setError("");
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/accounts", { method: "POST", body: JSON.stringify(form) });
      setForm({ displayName: "", username: "", password: "", role: "staff" });
      setNotice("Account added. Share the username and password with its staff member.");
      await load();
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  };

  const save = async (account) => {
    const draft = drafts[account.user_id];
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/api/accounts/${account.user_id}`, { method: "PATCH", body: JSON.stringify(draft) });
      setNotice(`${account.display_name}’s access was updated.`);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="grid canvas tall account-settings">
      <section className="panel c12">
        <div className="acct-settings-head">
          <div><h2>Manage access</h2><p>Add a sign-in and choose which DSS pages that person can use. The owner admin sign-in stays configured on the server.</p></div>
          <span className="acct-role-pill">Admin only</span>
        </div>
        <div className="acct-role-list">
          {Object.entries(ROLE_INFO).map(([key, value]) => <div className="acct-role-card" key={key}><b>{value.label}</b><span>{value.access}</span></div>)}
        </div>
      </section>

      <section className="panel c5">
        <div className="ph"><h2>Add account</h2></div>
        <form className="acct-form" onSubmit={create}>
          <label>Name<input required maxLength={80} autoComplete="name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
          <label>Username<input required minLength={3} maxLength={32} autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
          <label>Temporary password<input required minLength={12} maxLength={200} type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /><small>At least 12 characters. The system stores a secure hash.</small></label>
          <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{Object.entries(ROLE_INFO).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></label>
          <button className="btn pri" type="submit" disabled={busy}>{busy ? "Saving…" : "Add account"}</button>
        </form>
      </section>

      <section className="panel c7">
        <div className="ph"><h2>Accounts</h2><button className="btn" type="button" onClick={load} disabled={busy}>Refresh</button></div>
        {error && <div className="acct-message error" role="alert">{error}</div>}
        {notice && <div className="acct-message success" role="status">{notice}</div>}
        {!error && accounts.length === 0 && <p className="note">No staff accounts have been added yet.</p>}
        {accounts.length > 0 && <div className="acct-table-wrap"><table className="acct-table">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>{accounts.map((a) => {
            const draft = drafts[a.user_id] || { role: a.role, isActive: a.is_active };
            const changed = draft.role !== a.role || draft.isActive !== a.is_active;
            return <tr key={a.user_id}>
              <td>{a.display_name}</td><td>{a.username}</td>
              <td><select aria-label={`Role for ${a.display_name}`} value={draft.role} onChange={(e) => setDrafts({ ...drafts, [a.user_id]: { ...draft, role: e.target.value } })}>{Object.entries(ROLE_INFO).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></td>
              <td><button type="button" className={`acct-status ${draft.isActive ? "active" : "inactive"}`} aria-pressed={draft.isActive} onClick={() => setDrafts({ ...drafts, [a.user_id]: { ...draft, isActive: !draft.isActive } })}>{draft.isActive ? "Active" : "Paused"}</button></td>
              <td><button className="btn" type="button" disabled={busy || !changed} onClick={() => save(a)}>Save</button></td>
            </tr>;
          })}</tbody>
        </table></div>}
      </section>
    </div>
  );
}
