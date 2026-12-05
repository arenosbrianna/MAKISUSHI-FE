import {
  BYID, D, LAST, batchesOf, bucketsFor, bucketUnit, emergencyBuy, fd, firstArrival,
  fiso, idxOf, partNote, planRow, runOutDay, series, soIn, stockLevels, stockPath, stockoutSplit, win,
} from "../lib/model.js";
import { kpeso, num, peso, qty, sum } from "../lib/format.js";
import { StackCols } from "../components/Charts.jsx";
import { AggSeg, Chip, Info, Kpi, Kpis } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { tabOf } from "../lib/constants.js";
import { nice } from "./PrepPanel.jsx";
import { RiskPanels, StockBatchTable } from "./StockPanels.jsx";

// One ingredient: days of cover at the forecast use, the reorder level and target (the same forecast and
// service level as the purchase plan), and whether it runs out before its next planned delivery.
export function stockStatus(i) {
  const close = series(i.id).close[LAST], lv = stockLevels(i);
  // how long the stock lasts: from the same day-by-day count (batches oldest first, expired stock taken out), so stock that
  // expires today does not count as days of use
  const pth = stockPath(i.id, false), k = pth.short.findIndex((u) => u > 1e-6);
  const d = k >= 0 ? k + (pth.use[k] > 0 ? Math.max(0, (k ? pth.stock[k - 1] : pth.start) - pth.waste[k]) / pth.use[k] : 0) : lv.mu > 0 ? close / lv.mu : 99;
  const ds = D.deliveries.filter((x) => x[0] === i.id).map((x) => idxOf(x[3])).filter((x) => x > LAST);
  const wait = ds.length ? Math.min(...ds) - LAST : 99;
  const out = runOutDay(i.id, false);
  const r = close <= 0 ? "bad" : out >= 0 && out + 1 < wait ? "warn" : "good";
  // overstock: stock the forecast will not use before it spoils (at most the next 2 weeks) is 40% or more of the stock and ₱300 or more
  const fdays = D.fdates.length, keep = sum(D.fc[i.id].y.slice(0, Math.min(Math.min(i.shelf, 14), fdays)));
  const excessVal = Math.max(0, close - keep) * i.cost;
  const over = r === "good" && close > 0 && excessVal >= 300 && excessVal >= 0.4 * close * i.cost;
  return { close, d, u: lv.mu, below: lv.reorder, par: lv.target, r, over, excessVal, lv };
}

// what this week's purchase plan does for the ingredient
export function planAction(i) {
  const p1 = planRow(i.id, 1), p2 = planRow(i.id, 2);
  if (p1 && p1.rule === "daily market buy") return `Buy fresh each day: about ${qty(p1.demand / 7, i.uom)} a day`;
  if (p1 && p1.qty > 0) {
    if (p1.rule === "daily market buy") return `Buy fresh each day: ${qty(p1.qty, i.uom)} this week`;
    const a = firstArrival(i.id, 1);
    return `Order ${qty(p1.qty, i.uom)}${a ? " · arrives " + fiso(a) : ""}`;
  }
  if (p2 && p2.qty > 0) return `No order this week; ${qty(p2.qty, i.uom)} next week`;
  return "No order for 2 weeks";
}
export const statusText = (st) => (st.r === "bad" ? "Ran out" : st.r === "warn" ? "Short before delivery" : st.over ? "Overstocked" : "OK");
const sevOf = (st) => (st.r === "bad" ? 0 : st.r === "warn" ? 1 : st.over ? 2 : 3);

const STOCK_STATUSES = [
  { tone: "bad", label: "Out of stock", meaning: "No stock is on hand." },
  { tone: "warn", label: "Low stock", meaning: "Forecast to run short before the next planned delivery, or within the forecast period if no delivery is planned." },
  { tone: "stock-extra", label: "Extra stock", meaning: "At least 40% of stock, worth ₱300 or more, is forecast to go unused within its shelf life (up to 14 days)." },
  { tone: "good", label: "Enough stock", meaning: "The forecast shows enough stock to cover expected demand and flags no significant excess." },
];

function StockStatusPanel({ F }) {
  const { S, set, exp } = useApp();
  const rows = F.map((i) => ({ i, st: stockStatus(i) }));
  rows.sort((a, b) => sevOf(a.st) - sevOf(b.st) || a.st.d - b.st.d);
  const attention = rows.filter(({ st }) => sevOf(st) < 3);
  const view = S.invView;
  const shown = view === "all" ? rows : attention;

  exp.current.stock = [["Ingredient", "Quantity on hand", "Unit", "Stock value (PHP)", "Expected daily use", "Days left", "Reorder when below", "Stock goal", "Status", "This week's plan"],
    ...rows.map(({ i, st }) => [i.name, Math.round(st.close), i.uom, Math.round(st.close * i.cost), i.uom === "pc" ? Math.round(st.u) : Math.round(st.u * 10) / 10,
      st.d >= 99 ? "" : Math.round(st.d), Math.round(st.below), Math.round(st.par), statusText(st), planAction(i)])];

  return (
    <section className="panel c12 stock-panel" aria-label="Stock on hand">
      <div className="stock-panel-head">
        <h2>Stock on hand</h2>
        <button type="button" className="linkbtn noprint" onClick={() => exp.current.onExport("stock")}>Export stock</button>
      </div>
      <div className="seg stock-switch noprint" role="group" aria-label="Stock view">
        {[
          ["attention", `Needs attention (${attention.length})`],
          ["all", "All ingredients"],
          ["batches", "Batch expiry dates"],
        ].map(([key, label]) => (
          <button type="button" key={key} aria-pressed={view === key} onClick={() => set({ invView: key })}>{label}</button>
        ))}
      </div>
      {view === "batches" ? <StockBatchTable ingredients={F} showIngredient /> : (
        <>
          <details className="stock-status-guide">
            <summary>What the statuses mean</summary>
            <dl>
              {STOCK_STATUSES.map(({ tone, label, meaning }) => (
                <div key={label}><dt><Chip cls={tone}>{label}</Chip></dt><dd>{meaning}</dd></div>
              ))}
            </dl>
          </details>
          <div className="stock-table-wrap">
            <table className="stock-table">
              <thead><tr><th scope="col">Ingredient</th><th scope="col">Status</th><th scope="col" className="n">On hand</th><th scope="col">Expires first</th></tr></thead>
              <tbody>
                {shown.map(({ i, st }) => {
                  const { tone, label } = STOCK_STATUSES[sevOf(st)];
                  const expiry = batchesOf(i.id)[0]?.[4];
                  return (
                    <tr key={i.id}>
                      <th scope="row"><button type="button" className="stock-ingredient" onClick={() => set({ sel: i.id, itab: "risk" })}>{i.name}</button></th>
                      <td><Chip cls={tone}>{label}</Chip></td>
                      <td className="n">{qty(st.close, i.uom)}</td>
                      <td>{expiry === undefined ? "–" : fd(expiry, true)}</td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={4} className="empty">No ingredients need attention.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function RunOutHistory({ F }) {
  const { S, set } = useApp();
  const ids = new Set(F.map((i) => i.id));
  const w = win(S);
  const split = stockoutSplit(ids, w.a, w.b);
  const view = S.soView || "all";
  const events = soIn(ids, w.a, w.b)
    .filter((event) => view === "all" || ((event[5] || 0) > 0 ? view === "em" : view === "lost"))
    .sort((a, b) => b[0] - a[0] || b[3] - a[3])
    .slice(0, 9);
  const buckets = bucketsFor(w.a, w.b, 31, S.agg);
  const costs = buckets.map(({ a, b }) => stockoutSplit(ids, a, b));

  return (
    <>
      <div className="pb-head stock-history-head">
        <Kpis>
          <Kpi label="Run-outs" value={num(split.all)} />
          <Kpi label="Emergency buys" value={num(split.em)} info="A same-day purchase covered the shortage." />
          <Kpi label="Lost sales" value={num(split.lost)} info="Count of run-out events that prevented a sale." />
        </Kpis>
      </div>
      <div className="grid canvas tall stock-canvas">
        <section className="panel c7 stock-panel" aria-label="Recent run-outs">
          <div className="stock-panel-head">
            <h2>Recent run-outs</h2>
            <label className="stock-select">Outcome
              <select value={view} onChange={(e) => set({ soView: e.target.value })}>
                <option value="all">All</option>
                <option value="em">Emergency buy</option>
                <option value="lost">Lost sale</option>
              </select>
            </label>
          </div>
          <div className="stock-table-wrap">
            <table className="stock-table">
              <thead><tr><th scope="col">Date</th><th scope="col">Ingredient</th><th scope="col">Outcome</th></tr></thead>
              <tbody>
                {events.map((event, index) => {
                  const i = BYID[event[1]], bought = event[5] > 0 ? emergencyBuy(event) : null;
                  const shortage = Math.max(nice(event[6] - event[7], i.uom, true), i.uom === "pc" ? 1 : 5);
                  return (
                    <tr key={index}>
                      <td>{fd(event[0], true)}</td>
                      <td><details className="stock-event">
                        <summary>{i.name}</summary>
                        <small>Short by {qty(shortage, i.uom)}</small>
                        {bought && <small>Bought {qty(bought.qty, i.uom)} · {bought.packs} {bought.packs === 1 ? "pack" : "packs"}</small>}
                      </details></td>
                      <td><div className="stock-event-outcome">
                        <Chip cls={bought ? "good" : "bad"}>{bought ? "Emergency buy" : "Lost sale"}</Chip>
                        <small>{bought ? peso(bought.paid) : `${peso(event[4])} lost margin`}</small>
                      </div></td>
                    </tr>
                  );
                })}
                {!events.length && <tr><td colSpan={3} className="empty">{split.all ? "No events with this outcome." : "No run-outs in this period."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <section className="panel c5 stock-panel" aria-label="Run-out cost">
          <div className="stock-panel-head">
            <h2>Estimated run-out cost <Info t="Combines emergency purchase spending and estimated margin lost." /></h2>
            {w.n > 800 && <AggSeg S={S} set={set} />}
          </div>
          <strong className="stock-cost">{peso(split.emV + split.lostV)}</strong>
          {split.all > 0 && (
            <>
              <StackCols keys={buckets.map((bucket) => bucket.label)} fmt={(value) => peso(value)} axis={(value) => value < 1000 ? peso(value) : kpeso(value)} label={"Run-out cost per " + bucketUnit(w.n, 31, S.agg)}
                series={[
                  { name: "Emergency purchases", vals: costs.map((cost) => cost.emV), color: "#1E3A8A" },
                  { name: "Lost margin", vals: costs.map((cost) => cost.lostV), color: "#DC2626" },
                ]} />
              {partNote(buckets) && <small className="stock-note">{partNote(buckets)}</small>}
            </>
          )}
        </section>
      </div>
    </>
  );
}

export function InvPage({ F }) {
  const { S } = useApp();
  const tab = tabOf("inv", S);
  if (tab === "outs") return <RunOutHistory F={F} />;

  return (
    <div className="grid canvas tall stock-canvas">
      {tab === "risk" ? <RiskPanels F={F} /> : <StockStatusPanel F={F} />}
    </div>
  );
}
