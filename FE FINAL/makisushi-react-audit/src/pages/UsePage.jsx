// Ingredient use (shown inside the "Sales & ingredient use" view): use over time, the busy weekdays and months,
// and which few ingredients carry most of the value.
import { WD, MONTHS, fd, dateOf, series, win, wdOf, consumedValue, BYID } from "../lib/model.js";
import { peso, kpeso, num, pct, qty, sum } from "../lib/format.js";
import { ComboChart, HBars, DivCols } from "../components/Charts.jsx";
import { Legend, Info } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";

// tab: "time" (use over time, weekdays, months) or "what" (most-used ingredients); tabbar: the shared tab bar of the page
export function UsePage({ F }) {
  const { S, set } = useApp();
  const w = win(S), ids = F.map((i) => i.id), single = F.length === 1, daily = w.n <= 90;
  const unit = single ? F[0].uom : "";
  const f = (v) => (single ? qty(v, unit) : peso(v));
  const amount = (a, b) => (single ? sum(Array.from({ length: b - a + 1 }, (_, k) => series(F[0].id).use[a + k])) : consumedValue(ids, a, b));
  const val = (id, i) => series(id).use[i] * (single ? 1 : BYID[id].cost);
  const step = daily ? 1 : 7;

  // the series on the chart: each day, or the average per week
  const x = [], v = [];
  for (let s = w.a; s <= w.b; s += step) {
    const e = Math.min(w.b, s + step - 1);
    x.push(fd(s));
    let t = 0;
    ids.forEach((id) => { for (let i = s; i <= e; i++) t += val(id, i); });
    v.push(t / (e - s + 1));
  }
  // weekday averages
  const wd = new Array(7).fill(0), cnt = new Array(7).fill(0);
  for (let i = w.a; i <= w.b; i++) {
    const k = wdOf(i);
    cnt[k]++;
    ids.forEach((id) => { wd[k] += val(id, i); });
  }
  const wdAvg = wd.map((vv, k) => vv / (cnt[k] || 1));
  const wdMax = Math.max(...wdAvg);
  // busy and quiet months, from the days of the chosen period (and the chosen ingredients); a month with no days in it is left empty
  const ms = new Array(12).fill(0), mc = new Array(12).fill(0);
  for (let i = w.a; i <= w.b; i++) {
    const m = dateOf(i).getUTCMonth();
    mc[m]++;
    ids.forEach((id) => { ms[m] += val(id, i); });
  }
  const avgM = ms.map((vv, m) => (mc[m] ? vv / mc[m] : null)), okM = avgM.filter((v) => v !== null), meanM = okM.length ? sum(okM) / okM.length : 1;
  const monthItems = MONTHS.map((nm, k) => [nm, avgM[k] === null || !meanM ? null : avgM[k] / meanM - 1]);

  const usedAll = F.map((i) => [i.name, consumedValue([i.id], w.a, w.b), i.id]).sort((a, b) => b[1] - a[1]);
  // staff meals and other use outside the menu (recorded as off-POS use), in the period
  const offIn = (id, a, b) => { let t = 0; for (let i = a; i <= b; i++) t += series(id).off[i] || 0; return t * (single ? 1 : BYID[id].cost); };
  const staff = sum(ids.map((id) => offIn(id, w.a, w.b)));
  const unitsIn = (arr, id, a, b) => { let t = 0; for (let i = a; i <= b; i++) t += arr[i] || 0; return t; };
  const staffRows = F.map((i) => { const o = unitsIn(series(i.id).off, i.id, w.a, w.b), u = unitsIn(series(i.id).use, i.id, w.a, w.b); return { i, v: o * (single ? 1 : i.cost), share: u > 0 ? o / u : 0 }; })
    .filter((r) => r.v > 0).sort((x, y) => y.v - x.v);
  const staffTop = staffRows.slice(0, 8).map((r) => [r.i.name, r.v, r.i.id]);

  const used = amount(w.a, w.b);
  return <div className="workflow">
    <section className="panel workflow-card">
      <h2>Usage trend{single ? " · " + F[0].name : ""}</h2>
      <p className="note">{single ? `Physical quantities · ${unit}` : "Estimated ingredient use at standard cost"}</p>
      <dl className="action-facts">
        <div><dt>Menu use</dt><dd>{f(Math.max(0, used - staff))}</dd></div>
        <div><dt>Staff meals and other use</dt><dd>{f(staff)}</dd></div>
      </dl>
      <ComboChart x={x} h={250} yfmt={single ? num : kpeso}
        lines={[{ vals: v, color: "var(--accent)", name: daily ? "Daily use" : "Average daily use, by week", fmt: f }]} />
    </section>
    {!single && <section className="panel workflow-card">
      <h2>Top ingredients by usage cost</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Ingredient</th><th>Usage at standard cost</th></tr></thead>
        <tbody>{usedAll.slice(0, 5).map(([name, cost, id]) => <tr key={id}>
          <td><button className="linkbtn" onClick={() => set({ ing: id })}>{name}</button></td><td>{peso(cost, 2)}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
    <details className="panel workflow-detail"><summary>Weekdays, months and staff-meal details</summary>
      <div className="grid forecast-detail">
            <div className="panel c4">
              <div className="ph"><h2>Busiest days of the week</h2></div>
              <ComboChart x={WD} h={250} yfmt={(q) => (single ? num(q) : kpeso(q))}
                bars={[{ vals: wdAvg, colors: wdAvg.map((vv) => (vv === wdMax ? "var(--accent)" : "#93A4D6")), labels: true, lfmt: (q) => (single ? num(q) : "₱" + num(q)), name: "Average use", fmt: f }]}
                lines={[{ vals: WD.map(() => sum(wd) / (sum(cnt) || 1)), color: "#D97706", dash: true, w: 1.4, nodots: true, name: "Average day", fmt: f }]} />
              <Legend items={[["Busiest day", "var(--accent)"], ["Other days", "#93A4D6"], ["Average day", "#D97706"]]} />
            </div>
            <div className="panel c4">
              <div className="ph"><h2>Busy and quiet months</h2><span className="note-inline">{fd(w.a, true)} to {fd(w.b, true)}</span></div>
              {okM.length > 1 ? <DivCols items={monthItems} label="Busy and quiet months" up="Busier than the average month" down="Quieter than the average month" /> : <div className="empty">Choose a longer period (at least two months) to compare months.</div>}
            </div>
            <div className="panel c4">
              <div className="ph"><h2>Staff meals by ingredient</h2><Info t="Off-menu use by ingredient, and its share of that ingredient's use." /></div>
              {staffTop.length ? <HBars fill items={staffTop} fmt={(q) => f(q)} axis={(q) => (single ? num(q) : kpeso(q))} click label="Staff meals by ingredient" labelWidth={140} color="#F59E0B"
                notes={staffRows.slice(0, 8).map((r) => pct(r.share, 0) + " of its use")} onRow={(id) => set({ ing: +id, sel: +id })} /> : <div className="empty">No use outside the menu recorded in this period.</div>}
            </div>
      </div>
    </details>
  </div>;
}
