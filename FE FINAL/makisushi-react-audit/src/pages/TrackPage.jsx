// Read-only recommendation outcomes derived from warehouse purchase, waste and stockout facts.
import { useCallback, useEffect, useState } from "react";
import { D, M, LAST, BYID, idxOf, fiso, fd, dateOf, soIn, wasteIn } from "../lib/model.js";
import { peso, kpeso, num, pct, qty, sum, packQty } from "../lib/format.js";
import { Kpi, Kpis, Chip, Info, TabBar, NoteTip, Legend } from "../components/ui.jsx";
import { ComboChart, Donut } from "../components/Charts.jsx";
import { useApp } from "../AppContext.js";

const iso = (i) => dateOf(i).toISOString().slice(0, 10);

// Use a stored warehouse plan for comparison; simulated owner-priority plans have no warehouse run ID.
const storedRun = () => D.planRuns.find((r) => r.id === D.opt.run_id && Number.isInteger(r.id)) || D.planRuns.find((r) => r.id === D.defaultRun) || D.planRuns.find((r) => Number.isInteger(r.id));

// the plan's recommended lines: every ingredient with something to order in week 1 or 2
function planLines(run) {
  return run.plan.filter((p) => p.qty > 0 && BYID[p.ing]).map((p) => {
    const i = BYID[p.ing], start = idxOf(M.plan_start) + (p.week - 1) * 7;
    return { p, i, start, ws: iso(start), ended: start + 6 <= LAST };
  }).sort((a, b) => a.p.week - b.p.week || a.i.supname.localeCompare(b.i.supname) || a.i.name.localeCompare(b.i.name));
}

// Group matched purchases by week so each ingredient is counted once.
function followedOutcomes(records) {
  const byWeek = new Map();
  for (const record of records) {
    if (!record.implemented) continue;
    const start = idxOf(record.week_start), end = start + 6;
    if (start < 7 || end > LAST) continue;
    const observations = D.series[record.ingredient_id]?.observed;
    if (!observations || observations.length <= end || !observations.slice(start - 7, end + 1).every(Boolean)) continue;
    if (!byWeek.has(start)) byWeek.set(start, new Set());
    byWeek.get(start).add(record.ingredient_id);
  }
  const measure = (ids, start) => ({
    days: new Set(soIn(ids, start, start + 6).map(([day, ingredient]) => `${day}/${ingredient}`)).size,
    cost: sum(wasteIn(ids, start, start + 6).map((event) => event[2])),
  });
  return [...byWeek.entries()].sort(([a], [b]) => a - b).map(([start, ids]) => ({
    start, ingredients: ids.size, before: measure(ids, start - 7), during: measure(ids, start),
  }));
}

function FollowedOutcomes({ records }) {
  const [metric, setMetric] = useState("days");
  const weeks = followedOutcomes(records);
  const isWaste = metric === "cost", fmt = isWaste ? (value) => peso(value, 2) : num;
  const chartLabel = isWaste ? "Warehouse waste cost" : "Warehouse stockout days across ingredients";
  const axis = isWaste ? (value) => value >= 1000 ? kpeso(value) : peso(value) : num;
  const bars = [
    { name: "Previous week", color: "#64748B", vals: weeks.map((w) => w.before[metric]), fmt },
    { name: "Plan week", color: "var(--accent)", vals: weeks.map((w) => w.during[metric]), fmt },
  ];
  const count = sum(weeks.map((w) => w.ingredients));
  return <section className="panel" style={{ flex: "none", marginBottom: 12 }}>
    <div className="ph" style={{ flexWrap: "wrap", gap: 8 }}>
      <h2 style={{ flex: "1 1 280px" }}>Outcomes when purchases matched recommendations</h2>
      {weeks.length > 0 && <div className="seg" aria-label="Outcome measure" role="group">
        <button aria-pressed={!isWaste} onClick={() => setMetric("days")}>Stockout days</button>
        <button aria-pressed={isWaste} onClick={() => setMetric("cost")}>Waste cost</button>
      </div>}
    </div>
    {weeks.length ? <>
      <p className="note">{chartLabel} for the same ingredients in the plan week and the previous week. {count === 1 ? "One ingredient has complete records for both weeks."
        : `Includes ${count} matched ingredient comparisons across ${weeks.length} plan ${weeks.length === 1 ? "week" : "weeks"}.`}</p>
      <ComboChart x={weeks.map((week) => fd(week.start, true))} bars={bars} h={190} yfmt={axis} />
      <Legend items={bars.map((bar) => [bar.name + " · " + fmt(sum(bar.vals)), bar.color])} />
    </> : <p className="note">{records.some((row) => row.implemented)
      ? `The chart appears when the plan week and the previous week both have complete inventory records. Inventory data through ${fd(LAST, true)}.`
      : "Outcomes appear after a completed plan week has warehouse purchase, waste and stockout data."}</p>}
  </section>;
}

export function TrackPage() {
  const { S, set } = useApp();
  const run = storedRun(), lines = planLines(run), runId = run.id;
  const otherPlan = run.id !== D.opt.run_id;
  const [data, setData] = useState({ loading: true, error: null, rows: [] });

  const load = useCallback(() => {
    setData((d) => ({ ...d, loading: true, error: null }));
    fetch(`/api/tracking?opt_run_id=${encodeURIComponent(runId)}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || j.error || r.statusText);
      setData({ loading: false, error: null, rows: j.rows });
    }).catch((e) => setData((d) => ({ ...d, loading: false, error: e.message })));
  }, [runId]);
  useEffect(() => { load(); }, [load]);

  const matchesPlan = (actual, recommended) => Math.abs(actual - recommended) <= Math.max(0.01, Math.abs(recommended) * 0.01);
  const observed = (line) => {
    const row = data.rows.find((r) => r.opt_run_id === runId && r.ingredient_id === line.i.id && r.week_start === line.ws);
    return row ? { ...row, implemented: matchesPlan(row.actual_order_qty, line.p.qty) } : null;
  };
  const outcomeRows = data.rows.map((row) => {
    const line = lines.find((l) => l.i.id === row.ingredient_id && l.ws === row.week_start);
    return line ? { ...row, implemented: matchesPlan(row.actual_order_qty, line.p.qty) } : row;
  });

  const weeks = [...new Set(lines.map((l) => l.p.week))];
  const ttab = S.ttab === "hist" || weeks.some((w) => S.ttab === "w" + w) ? S.ttab : "w" + (weeks[0] || 1);
  const observedLines = lines.map((l) => ({ l, s: observed(l) })).filter((x) => x.s);
  const matchedLines = observedLines.filter((x) => x.s.implemented).length;
  const plannedV = sum(observedLines.map((x) => x.l.p.cost));
  const actualV = sum(observedLines.map((x) => x.s.actual_order_qty * x.l.i.cost));
  const stockoutDays = sum(observedLines.map((x) => x.s.actual_stockout_days));

  // History for this selected stored plan, grouped by completed week.
  const byWeek = {};
  outcomeRows.forEach((r) => {
    const o = byWeek[r.week_start] || (byWeek[r.week_start] = { ws: r.week_start, n: 0, matched: 0, days: 0, dataThrough: r.data_through });
    o.n++;
    if (r.implemented) o.matched++;
    o.days += r.actual_stockout_days;
    if (r.data_through > o.dataThrough) o.dataThrough = r.data_through;
  });
  const history = Object.values(byWeek).sort((a, b) => (a.ws < b.ws ? 1 : -1));

  if (data.loading) return <div className="panel empty">Loading the tracking records…</div>;
  if (data.error) return <div className="panel"><h2>The tracking records could not be loaded</h2><p className="note">{data.error}</p><button className="linkbtn" onClick={load}>Try again</button></div>;

  return (
    <>
      <div className="pb-head">
        <Kpis>
          <Kpi label="Completed lines" value={`${observedLines.length} of ${lines.filter((l) => l.ended).length}`} delta={<span className="t-flat">warehouse weeks fully observed</span>}
            info="Plan lines are included after the warehouse snapshot date reaches the end of their week." />
          <Kpi label="Quantity matched" value={observedLines.length ? pct(matchedLines / observedLines.length, 0) : "–"} delta={<span className="t-flat">{matchedLines} of {observedLines.length} completed lines</span>}
            info="Actual purchase-order and emergency-purchase quantities within 1% of the recommended quantity count as a match." />
          <Kpi label="Actual purchases" value={observedLines.length ? peso(actualV) : "–"} delta={<span className="t-flat">{observedLines.length ? `planned ${peso(plannedV)}` : "no completed lines yet"}</span>}
            info="Recorded purchase quantities valued at standard ingredient cost, compared with completed plan lines." />
          <Kpi act={{ page: "inv", tab: "outs", hint: "Stockouts" }} label="Stockout days" value={observedLines.length ? stockoutDays : "–"}
            delta={<span className="t-flat">across completed plan lines</span>}
            info="Distinct stockout days from warehouse stockout events for each completed plan line." />
        </Kpis>
        <TabBar id="ttabs" list={[...weeks.map((w) => ["w" + w, (w === 1 ? "This week" : "Next week") + " · " + fiso(lines.find((l) => l.p.week === w).ws)]), ["hist", "History"]]} value={ttab} onChange={(v) => set({ ttab: v })} />
      </div>
      <p className="note">Read-only warehouse view. Actual purchases are purchase orders plus emergency purchases; waste and stockouts come from their warehouse facts. A plan week appears after inventory snapshots cover its end date.</p>
      <FollowedOutcomes records={outcomeRows} />
      <div className="grid canvas" style={ttab === "hist" ? { gridTemplateRows: "minmax(0, 1fr)" } : undefined}>
        {weeks.filter((w) => ttab === "w" + w).map((wkNo) => {
          const rows = lines.filter((l) => l.p.week === wkNo);
          return (
            <div className="panel c12" key={wkNo}>
              <div className="ph">
                <h2>Week of {fiso(rows[0].ws)}</h2>
                <Chip cls="flat">{rows.filter((l) => observed(l)).length} of {rows.length} observed</Chip>
                <Info t="Actual purchases are matched when their total quantity is within 1% of the recommended quantity. Waste and stockout days are derived from warehouse facts." />
              </div>
              <div className="tablewrap">
                <table>
                  <thead><tr><th>Ingredient</th><th>Recommended</th><th>Quantity match</th><th className="n">Actual purchases</th><th className="n">Waste</th><th className="n">Stockout days</th></tr></thead>
                  <tbody>
                    {rows.map((l) => {
                      const s = observed(l);
                      return (
                        <tr key={`${l.i.id}-${l.p.week}`}>
                          <td><b>{l.i.name}</b><small>{l.i.supname}</small></td>
                          <td>{l.p.rule === "daily market buy" ? <><b>{qty(l.p.qty, l.i.uom)}</b> <small>buy fresh each day</small></> : <><b>{l.p.packs} × {packQty(l.i.pack, l.i.uom)}</b> <small>{qty(l.p.qty, l.i.uom)} · {peso(l.p.cost)}</small></>}</td>
                          <td>
                            {s ? <Chip cls={s.implemented ? "good" : "warn"}>{s.implemented ? "Matched" : "Different"}</Chip>
                              : <Chip cls="flat">{l.ended ? "No outcome" : "Awaiting data"}</Chip>}
                          </td>
                          <td className="n">{s ? <>{qty(s.actual_order_qty, l.i.uom)} <small>{l.i.uom}</small></> : <span className="t-flat">–</span>}</td>
                          <td className="n">{s ? <>{num(s.actual_waste_qty, 1)} <small>{l.i.uom}</small></> : <span className="t-flat">–</span>}</td>
                          <td className="n">{s ? s.actual_stockout_days : <span className="t-flat">–</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
        {!lines.length && <div className="panel c12 empty">The loaded plan has no orders to record.</div>}
        {ttab === "hist" && (
          <>
            <div className="panel c4">
              <div className="ph"><h2>Quantity matched to plan</h2><Info t="Share of completed plan lines with recorded purchase quantities within 1% of the recommendation." /></div>
              {history.length ? <Donut items={[["Matched", sum(history.map((h) => h.matched))], ["Different", sum(history.map((h) => h.n - h.matched))]]} colors={["#10B981", "#F59E0B"]} size="auto" center={pct(sum(history.map((h) => h.matched)) / Math.max(1, sum(history.map((h) => h.n))), 0)} sub="matched" label="Purchase quantities matched to plan" /> : <div className="empty">No completed plan weeks in the warehouse yet.</div>}
            </div>
            <div className="panel c8">
          <div className="ph"><h2>Warehouse outcome history</h2></div>
          {history.length ? (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Week of</th><th className="n">Plan lines</th><th className="n">Matched</th><th className="n">Different</th><th className="n">Stockout days</th><th>Data through</th></tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.ws}>
                      <td><b>{fiso(h.ws)}</b> {h.ws.slice(0, 4)}</td>
                      <td className="n">{h.n}</td><td className="n">{h.matched}</td><td className="n">{h.n - h.matched}</td><td className="n">{h.days}</td>
                      <td>{new Date(h.dataThrough + "T00:00:00").toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="empty">No completed plan week is covered by the current warehouse snapshot yet.</div>}
          <NoteTip t={(otherPlan ? "Outcomes are shown against the stored Balanced plan. " : "") + "Quantities, waste and stockout days are derived from warehouse facts; this page does not write tracking data."} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
