// Recommendation tracking and decision history: for each recommended order, was it followed and how much was really
// ordered; once the week is over the waste and stockout days are read from the records. Saved to
// dw.fact_recommendation_outcome through the server (the page itself never talks to the database).
import { useCallback, useEffect, useState } from "react";
import { D, LAST, BYID, idxOf, dateOf } from "../lib/model.js";
import { num, qty, sum, packQty } from "../lib/format.js";
import { Donut } from "../components/Charts.jsx";
import { useApp } from "../AppContext.js";
import { dateLabel, planDates } from "../lib/operations.js";
import { readDone } from "./BuyPage.jsx";

const iso = (i) => dateOf(i).toISOString().slice(0, 10);

// the stored plan that records are kept against: the loaded plan when it is stored in the warehouse, else the recommended (default) one
const storedRun = () => D.planRuns.find((r) => r.id === D.opt.run_id && Number.isInteger(r.stored_id ?? r.id)) || D.planRuns.find((r) => r.id === D.defaultRun) || D.planRuns.find((r) => Number.isInteger(r.id));

// the plan's recommended lines: every ingredient with something to order in week 1 or 2
function planLines(run) {
  return run.plan.filter((p) => p.qty > 0 && BYID[p.ing]).map((p) => {
    const i = BYID[p.ing], start = idxOf(run.plan_start) + (p.week - 1) * 7;
    return { p, i, start, ws: iso(start), ended: start + 6 <= LAST };
  }).sort((a, b) => a.p.week - b.p.week || a.i.supname.localeCompare(b.i.supname) || a.i.name.localeCompare(b.i.name));
}

// what the records show for the ingredient in a week that is over: waste quantity and the number of days it ran out
function fromRecords(line) {
  const a = line.start, b = line.start + 6, id = line.i.id;
  const waste = sum(D.waste.filter((x) => x[1] === id && x[0] >= a && x[0] <= b).map((x) => x[3]));
  const days = new Set(D.so.filter((x) => x[1] === id && x[0] >= a && x[0] <= b).map((x) => x[0])).size;
  return { waste: Math.round(waste * 100) / 100, days: Math.min(7, days) };
}

export function TrackPage() {
  const { toast, S, set, goto } = useApp();
  const [data, setData] = useState({ loading: true, error: null, rows: [] });
  const [draft, setDraft] = useState({});     // key -> { implemented, qty }
  const [busy, setBusy] = useState("");
  const [search, setSearch] = useState("");
  const run = storedRun(), lines = planLines(run), otherPlan = run.id !== D.opt.run_id;

  const load = useCallback(() => {
    return fetch("/api/tracking").then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || j.error || r.statusText);
      setData({ loading: false, error: null, rows: j.rows });
    }).catch((e) => setData((d) => ({ ...d, loading: false, error: e.message })));
  }, []);
  useEffect(() => { load(); }, [load]);

  const key = (l) => `${run.stored_id ?? run.id}-${l.i.id}-${l.p.week}`;
  const runId = run.stored_id ?? run.id;
  const saved = (l) => data.rows.find((r) => r.opt_run_id === runId && r.ingredient_id === l.i.id && r.week_start === l.ws);
  // the form state of a line: what the user is editing, else the saved row, else the tick on the Purchasing page
  const state = (l) => {
    const d = draft[key(l)], s = saved(l);
    if (d) return d;
    if (s) return { implemented: s.implemented, qty: s.actual_order_qty === null ? "" : String(s.actual_order_qty) };
    if (!otherPlan && readDone(l.p)) return { implemented: true, qty: String(l.p.qty) };
    return { implemented: null, qty: "" };
  };
  const edit = (l, patch) => setDraft((d) => ({ ...d, [key(l)]: { ...state(l), ...patch } }));

  // the last save, so that it can be undone: each line with the row it had before (null when it was new)
  const [undo, setUndo] = useState(null);
  const remember = (list) => setUndo({ list: list.map((l) => ({ l, prev: saved(l) || null })) });
  const lineBody = (l) => ({ opt_run_id: runId, ingredient_id: l.i.id, week_no: l.p.week });
  const undoLast = async () => {
    if (!undo) return;
    setBusy("undo");
    const save = undo.list.filter((u) => u.prev).map(({ l, prev }) => ({ ...lineBody(l), implemented: prev.implemented, actual_order_qty: prev.actual_order_qty, actual_waste_qty: prev.actual_waste_qty, actual_stockout_days: prev.actual_stockout_days }));
    const remove = undo.list.filter((u) => !u.prev).map(({ l }) => lineBody(l));
    try {
      const r = await fetch("/api/tracking/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ save, remove }) });
      const j2 = await r.json();
      if (!r.ok) throw new Error(j2.detail || j2.error || r.statusText);
      setUndo(null);
      toast(`Undone: ${undo.list.length} ${undo.list.length === 1 ? "line" : "lines"} put back as before.`);
    } catch (e) {
      toast("Not undone, nothing changed: " + e.message);
    } finally {
      await load(); setBusy("");
    }
  };

  const save = async (l, quiet) => {
    const st = state(l);
    if (st.implemented === null) { if (!quiet) toast("Choose Yes or No first."); return false; }
    const rec = l.ended ? fromRecords(l) : { waste: null, days: null };
    setBusy(key(l));
    try {
      const r = await fetch("/api/tracking", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          opt_run_id: runId, ingredient_id: l.i.id, week_no: l.p.week, implemented: st.implemented,
          actual_order_qty: st.implemented ? (st.qty === "" ? l.p.qty : Number(st.qty)) : (st.qty === "" ? 0 : Number(st.qty)),
          actual_waste_qty: rec.waste, actual_stockout_days: rec.days,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || j.error || r.statusText);
      setDraft((d) => { const n = { ...d }; delete n[key(l)]; return n; });
      if (!quiet) { remember([l]); toast(`Saved: ${l.i.name}, week of ${fiso(l.ws)}. Undo is at the top of the table.`); load(); }
      return true;
    } catch (e) {
      toast("Not saved: " + l.i.name + ": " + e.message);
      return false;
    } finally {
      setBusy("");
    }
  };
  // Save all: every line of the week with Yes or No chosen that is new or changed; lines without an answer are skipped
  const saveAll = async (rows) => {
    const todo = rows.filter((l) => state(l).implemented !== null && (draft[key(l)] || !saved(l)));
    const skipped = rows.filter((l) => state(l).implemented === null).length;
    if (!todo.length) { toast(skipped ? "Choose Yes or No on a line first." : "Everything is already saved."); return; }
    const save = todo.map((l) => {
      const st = state(l), rec = l.ended ? fromRecords(l) : { waste: null, days: null };
      return { ...lineBody(l), implemented: st.implemented, actual_order_qty: st.implemented ? (st.qty === "" ? l.p.qty : Number(st.qty)) : (st.qty === "" ? 0 : Number(st.qty)), actual_waste_qty: rec.waste, actual_stockout_days: rec.days };
    });
    setBusy("all");
    try {
      const prevList = todo.map((l) => ({ l, prev: saved(l) || null }));
      const r = await fetch("/api/tracking/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ save }) });
      const j2 = await r.json();
      if (!r.ok) throw new Error(j2.detail || j2.error || r.statusText);
      setUndo({ list: prevList });
      setDraft((d) => { const n = { ...d }; todo.forEach((l) => delete n[key(l)]); return n; });
      toast(`Saved ${todo.length} ${todo.length === 1 ? "line" : "lines"} together` + (skipped ? `; ${skipped} without Yes or No were skipped.` : "."));
    } catch (e) {
      toast("Nothing was saved: " + e.message);
    } finally {
      await load(); setBusy("");
    }
  };

  const weeks = [...new Set(lines.map((l) => l.p.week))];
  const currentWeek = weeks.find((w) => {
    const line = lines.find((l) => l.p.week === w);
    const today = idxOf(planDates().todayISO);
    return today >= line.start && today <= line.start + 6;
  }) || weeks[0];
  const ttab = S.ttab === "hist" ? "hist" : weeks.some((w) => S.ttab === "w" + w) ? S.ttab : "w" + currentWeek;
  const cohort = lines.filter((l) => ttab === "w" + l.p.week);
  const recorded = cohort.filter(saved);
  const pending = cohort.filter((l) => !saved(l));
  const recordable = cohort[0] && cohort[0].ws <= planDates().todayISO;
  const packSize = (l) => l.p.packs > 0 && l.p.rule !== "daily market buy" ? l.p.qty / l.p.packs : 0;
  const formatActual = (value, size, unit) => value == null ? "—" : size ? num(value / size, 2) + " packs" : qty(value, unit);
  const findText = search.trim().toLowerCase();
  const followed = data.rows.filter((row) => row.implemented).length;
  const history = data.rows.map((row) => {
    const chosen = row.opt_run_id === runId ? lines.find((l) => l.i.id === row.ingredient_id && l.ws === row.week_start) : null;
    const ingredient = chosen?.i.name || row.ingredient_name || BYID[row.ingredient_id]?.name || `Ingredient ${row.ingredient_id}`;
    const supplier = row.supplier_name || chosen?.i.supname || "—";
    const size = chosen ? packSize(chosen) : row.planned_packs > 0 ? row.planned_qty / row.planned_packs : 0;
    const packs = chosen?.p.packs ?? row.planned_packs;
    return { ...row, ingredient, supplier, size, packs };
  }).filter((row) => [row.ingredient, row.supplier, row.opt_run_id, row.week_start].some((value) => String(value).toLowerCase().includes(findText)));

  function decisionTable(rows) {
    const groups = new Map();
    for (const l of rows) {
      if (!groups.has(l.i.supname)) groups.set(l.i.supname, []);
      groups.get(l.i.supname).push(l);
    }
    return rows.length ? <div className="tablewrap"><table>
      <thead><tr><th>Ingredient</th><th>Planned packs</th><th>Followed?</th><th>Actual packs or quantity</th><th>Decision</th></tr></thead>
      {[...groups].map(([supplier, items]) => <tbody key={supplier}>
        <tr className="sup"><th colSpan={5}>{supplier}</th></tr>
        {items.map((l) => {
          const st = state(l), s = saved(l), dirty = !!draft[key(l)], size = packSize(l);
          const editable = recordable && !busy;
          return <tr key={key(l)}>
            <td>{l.i.name}</td><td>{size ? <>{l.p.packs}<small>{packQty(size, l.i.uom)} per pack</small></> : qty(l.p.qty, l.i.uom)}</td>
            <td><div className="seg">
              <button disabled={!editable} aria-pressed={st.implemented === true} onClick={() => edit(l, { implemented: true, qty: String(l.p.qty), packsInput: undefined })}>Yes</button>
              <button disabled={!editable} aria-pressed={st.implemented === false} onClick={() => edit(l, { implemented: false, qty: st.implemented === true ? "" : st.qty, packsInput: undefined })}>No</button>
            </div></td>
            <td><input type="number" min="0" step="any" aria-label={`Actual ${size ? "packs" : l.i.uom} for ${l.i.name}`} className="numin"
              value={st.packsInput ?? (st.qty === "" ? "" : size ? Number((Number(st.qty) / size).toFixed(4)) : st.qty)}
              disabled={!editable || st.implemented === null}
              onChange={(e) => edit(l, { packsInput: e.target.value, qty: e.target.value === "" ? "" : String(Number(e.target.value) * (size || 1)) })} />
              {" "}{size ? "packs" : l.i.uom}</td>
            <td><button className="btn" disabled={!editable || st.implemented === null || (!!s && !dirty)} onClick={() => save(l)}>{busy === key(l) ? "Saving…" : s && !dirty ? "Saved" : "Save"}</button></td>
          </tr>;
        })}
      </tbody>)}
    </table></div> : <p className="note">No decisions in this list.</p>;
  }

  if (data.loading) return <div className="panel empty">Loading the tracking records…</div>;
  if (data.error) return <div className="panel"><h2>The tracking records could not be loaded</h2><p className="note">{data.error}</p><button className="linkbtn" onClick={load}>Try again</button></div>;
  return <div className="workflow">
    <div className="workflow-field">
      <label>Tracking week <select aria-label="Tracking week" value={ttab} onChange={(e) => set({ ttab: e.target.value })}>
        {weeks.map((w) => <option key={w} value={"w" + w}>Week of {dateLabel(lines.find((l) => l.p.week === w).ws)}</option>)}
        <option value="hist">History</option>
      </select></label>
    </div>
    {ttab === "hist" ? <>
      <section className="panel workflow-card">
        <div className="ph"><h2>Decision history</h2><strong>{followed} of {data.rows.length} followed</strong></div>
        <label className="workflow-field">Search history <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <div className="tablewrap"><table>
          <thead><tr><th>Week of</th><th>Plan</th><th>Supplier</th><th>Ingredient</th><th>Planned packs</th><th>Recorded packs</th><th>Followed</th></tr></thead>
          <tbody>{history.map((r) => <tr key={r.opt_run_id + "/" + r.week_start + "/" + r.ingredient_id}>
            <td>{dateLabel(r.week_start)}</td><td>{r.opt_run_id}</td><td>{r.supplier}</td><td>{r.ingredient}</td>
            <td>{r.packs ?? "—"}</td><td>{formatActual(r.actual_order_qty, r.size, r.unit || BYID[r.ingredient_id]?.uom)}</td><td>{r.implemented ? "Yes" : "No"}</td>
          </tr>)}</tbody>
        </table></div>
        {!history.length && <p className="note">No matching decision records.</p>}
      </section>
      {data.rows.length > 0 && <details className="panel workflow-detail"><summary>Outcome summary</summary>
        <Donut items={[["Followed", followed], ["Changed or skipped", data.rows.length - followed]]} center={`${followed} of ${data.rows.length}`} sub="followed" label="Recorded decisions" />
        <p className="note">Stockout days across recorded order lines · {sum(data.rows.map((row) => row.actual_stockout_days || 0))}</p>
      </details>}
    </> : <>
      <section className="panel workflow-card">
        <div className="ph"><h2>Unrecorded decisions</h2><strong>{recorded.length} of {cohort.length} recorded</strong></div>
        <p className="note">Plan {runId}{cohort[0] && ` · Week of ${dateLabel(cohort[0].ws)}`}{otherPlan && " · Saved warehouse plan"}</p>
        {cohort[0] && !otherPlan && <button className="linkbtn" onClick={() => goto("buy", { btab: "next", orderWeek: cohort[0].p.week, orderSupplier: 0 })}>Open matching order sheet</button>}
        {!recordable && cohort.length > 0 && <p className="note">Recording opens {dateLabel(cohort[0].ws)}.</p>}
        {decisionTable(pending)}
        {recordable && pending.length > 0 && <button className="btn pri" disabled={!!busy} onClick={() => saveAll(pending)}>Save decisions</button>}
        {undo && <button className="linkbtn" disabled={!!busy} onClick={undoLast}>Undo last save</button>}
      </section>
      {recorded.length > 0 && <details className="panel workflow-detail"><summary>Completed decisions ({recorded.length})</summary>{decisionTable(recorded)}</details>}
    </>}
  </div>;
}
