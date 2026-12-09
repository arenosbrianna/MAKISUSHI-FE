// The stock-risk panels: extra stock (overstock) and the running-out warning for one ingredient.
// Used by the Stock risk page.
import { D, LAST, fd, fiso, series, stockValue, idxOf, batchesOf, stockPath } from "../lib/model.js";
import { peso, pct, qty, sum } from "../lib/format.js";
import { ComboChart } from "../components/Charts.jsx";
import { Info } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { riskRunOut } from "./riskCalc.js";

export function CoverPanel({ F, cls = "c7" }) {
  const { set } = useApp();
  const rows = F.flatMap((i) => {
    const firstShort = stockPath(i.id, false).short.findIndex((amount) => amount > 1e-6);
    if (firstShort < 0) return [];
    const shortDay = LAST + 1 + firstShort;
    const delivery = D.deliveries.filter((x) => x[0] === i.id).map((x) => idxOf(x[3]))
      .filter((day) => day > LAST).sort((a, b) => a - b)[0];
    return delivery === undefined || shortDay < delivery ? [{ i, shortDay, delivery }] : [];
  }).sort((a, b) => a.shortDay - b.shortDay);

  return (
    <section className={"panel " + cls}>
      <div className="ph"><h2>May run short before delivery</h2><Info t="Shows the first forecast shortage with stock on hand. Ingredients without a scheduled delivery are included if their stock runs short during the forecast." /></div>
      {rows.length ? (
        <div className="tablewrap">
          <table className="stock-cover-table">
            <thead><tr><th scope="col">Ingredient</th><th scope="col">Short from</th><th scope="col">Next delivery</th></tr></thead>
            <tbody>{rows.map(({ i, shortDay, delivery }) => (
              <tr key={i.id}>
                <th scope="row"><button className="stock-detail-link" type="button" onClick={() => set({ itab: "risk", sel: i.id })}>{i.name}</button></th>
                <td>{fd(shortDay)}</td><td>{delivery === undefined ? "None planned" : fd(delivery)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="empty">No shortages forecast before delivery.</p>}
    </section>
  );
}

// extra stock above what the forecast needs before it spoils (at most 2 weeks)
export function TrimPanel({ F, cls = "c5" }) {
  const { S, set } = useApp();
  const ids = F.map((i) => i.id), fdays = D.fdates.length;
  const demand = (id, days) => sum(D.fc[id].y.slice(0, days)) * S.wi;
  const ex = F.map((i) => {
    const close = series(i.id).close[LAST], keep = demand(i.id, Math.min(Math.min(i.shelf, 14), fdays));
    return { i, close, excess: Math.max(0, close - keep), val: Math.max(0, close - keep) * i.cost };
  });
  const exVal = sum(ex.map((e) => e.val)), stockVal = stockValue(ids, LAST), frac = stockVal ? exVal / stockVal : 0;
  const top = ex.filter((e) => e.val > 0).sort((a, b) => b.val - a.val).slice(0, 3);
  return (
    <section className={"panel " + cls} id="p-trim">
      <div className="ph"><h2>Stock that may go unused</h2><Info t="Estimated standard-cost value of current stock above forecast use before expiry, looking ahead up to 14 days. This is inventory value, not money that can be recovered." /></div>
      <div className="stock-extra-total"><strong>{peso(exVal)}</strong> <span>· {pct(frac, 0)} of current stock value may go unused</span></div>
      {top.length > 0 && <ul className="stock-extra-list" aria-label="Ingredients with the most stock that may go unused">
        {top.map(({ i, val }) => (
          <li key={i.id}><button className="stock-detail-link" type="button" onClick={() => set({ ing: i.id, sel: i.id })}>{i.name}</button><strong>{peso(val)}</strong></li>
        ))}
      </ul>}
    </section>
  );
}

const DEMAND_OPTIONS = [
  [0.8, "20% less · Quiet week"],
  [1, "As forecast"],
  [1.2, "20% more · Busy weekend"],
  [1.4, "40% more · Holiday rush"],
];

export function RiskPanels({ F }) {
  const { S, set } = useApp();
  const sel = F.find((i) => i.id === S.sel) || F[0];
  if (!sel) return <div className="panel c12 empty">Pick an ingredient to see its stock outlook.</div>;

  const out = riskRunOut(sel, S.wi);
  const days = out.withp.length;
  const dates = D.fdates.slice(0, days).map(fiso);
  const early = out.covered >= 0 && out.covered < Math.max(1, sel.lead || 0)
    && out.path.short.slice(Math.max(1, sel.lead || 0)).every((u) => u <= 1e-6);
  const tone = out.covered >= 0 ? (early ? "warn" : "bad") : "good";
  let title = "Stock covers forecast demand";
  let action = "";
  if (out.path.market) {
    title = "Daily market buys cover demand";
    if (days) action = `About ${qty(sum(out.path.mkt) / days, sel.uom)} to buy per day.`;
  } else if (out.covered >= 0) {
    title = `Short from ${dates[out.covered]}`;
    action = early ? `Top up ${qty(sum(out.path.short), sel.uom)} before delivery.` : "Add an order or top-up.";
  } else if (out.runOut >= 0) {
    title = "Planned deliveries cover demand";
    action = `Stock alone runs short on ${dates[out.runOut]}.`;
  }

  return (
    <>
      <section className="panel c8 stock-forecast-panel" aria-label="Stock forecast">
        <div className="ph stock-forecast-head">
          <div className="stock-forecast-title"><h2>Projected stock</h2><span>Next {days} days</span></div>
          <Info t="Expected stock at the end of each day after use and planned purchases. Demand scenarios adjust forecast ingredient use and keep planned deliveries the same." />
        </div>
        <div className="risk-ctl">
          <label>Ingredient
            <select id="selIng" value={sel.id} onChange={(e) => set({ sel: +e.target.value })}>
              {F.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label>Demand vs. forecast
            <select value={S.wi} onChange={(e) => set({ wi: +e.target.value })}>
              {DEMAND_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {days ? (
          <>
            <div className={`banner stock-forecast-summary ${tone}`}><strong>{title}</strong>{action && <span>{action}</span>}</div>
            <div className="stock-forecast-chart">
              <ComboChart x={dates} h={145} leftAxisWidth={60} xInterval={Math.max(0, Math.ceil(days / 5) - 1)} yfmt={(value) => qty(value, sel.uom)}
                lines={[{ vals: out.withp, name: "Projected stock", color: "var(--accent)" }]} />
            </div>
          </>
        ) : <p className="empty">No forecast dates are available.</p>}
      </section>
      <WeekTable sel={sel} path={out.path} />
    </>
  );
}

// Show the quantities needed to tell whether incoming stock covers the forecast.
function WeekTable({ sel, path }) {
  const days = path.stock.length, lead = Math.min(days, Math.max(0, sel.lead || 0));
  const periods = [[0, lead], [lead, Math.min(days, lead + 7)], [lead + 7, days]]
    .filter(([start, end]) => end > start);
  const label = ([start, end]) => start === end - 1 ? fiso(D.fdates[start])
    : `${fiso(D.fdates[start])}–${fiso(D.fdates[end - 1])}`;
  const rows = [
    ["Use", (start, end) => sum(path.use.slice(start, end)), "Forecast ingredient quantity used during these dates."],
    [path.market ? "Arrivals / buys" : "Arrivals", (start, end) => sum(path.del.slice(start, end)) + sum(path.mkt.slice(start, end)), "Quantity expected to arrive or be bought during these dates."],
    ["Uncovered", (start, end) => sum(path.short.slice(start, end)), "Forecast demand that current stock and planned arrivals cannot cover."],
    ["Stock left", (_, end) => path.stock[end - 1], "Projected physical quantity remaining at the end of the date range."],
  ];
  const batches = batchesOf(sel.id);
  return (
    <div className="panel c4">
      <div className="ph"><h2>Stock plan by week</h2><Info t={`For each date range: forecast use, planned arrivals, any uncovered need, and stock remaining. Amounts are ${sel.uom} of ${sel.name}.`} /></div>
      {periods.length ? <div className="week-plan-wrap">
        <table className="week-plan">
          <thead><tr><th scope="col">Item</th>{periods.map((period, k) => <th scope="col" key={period[0]} className="n"><span className="week-plan-period">Period {k + 1}</span><small className="week-plan-dates">{label(period)}</small></th>)}</tr></thead>
          <tbody>
            {rows.map(([title, value, tip]) => (
              <tr key={title}><th scope="row" data-t={tip}>{title}</th>
                {periods.map(([start, end]) => {
                  const amount = value(start, end);
                  return <td key={start} className={title === "Uncovered" && amount > 1e-6 ? "n t-bad" : "n"}>{qty(amount, sel.uom)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div> : <p className="note">No forecast dates for this ingredient.</p>}
      {batches.length > 0 && <details className="more">
        <summary>Stock batches and expiry dates</summary>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Expires</th><th className="n" data-t={`Physical quantity remaining in this ${sel.name} stock batch, shown in ${sel.uom}.`}>Quantity · {sel.uom}</th></tr></thead>
            <tbody>{batches.map((b, k) => (
              <tr key={k}><td>{fd(b[4], true)}</td><td className="n">{qty(b[2], sel.uom)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>}
    </div>
  );
}
