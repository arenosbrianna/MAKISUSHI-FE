import { BYID, D, LAST, batchesAt, fd, fiso } from "../lib/model.js";
import { qty, sum } from "../lib/format.js";
import { ComboChart } from "../components/Charts.jsx";
import { Info } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { riskRunOut } from "./riskCalc.js";

export function StockBatchTable({ ingredients, showIngredient = false }) {
  const ids = new Set(ingredients.map((i) => i.id));
  const batches = batchesAt(LAST).filter((b) => ids.has(b[1]) && b[2] > 0)
    .sort((a, b) => a[4] - b[4] || BYID[a[1]].name.localeCompare(BYID[b[1]].name));
  return (
    <div className="stock-table-wrap">
      <table className="stock-table" aria-label="Stock batch expiry dates">
        <thead><tr>{showIngredient && <th scope="col">Ingredient</th>}<th scope="col">Expires</th><th scope="col" className="n">On hand</th></tr></thead>
        <tbody>
          {batches.map((batch, index) => (
            <tr key={index}>
              {showIngredient && <th scope="row">{BYID[batch[1]].name}</th>}
              <td>{fd(batch[4], true)}</td>
              <td className="n">{qty(batch[2], BYID[batch[1]].uom)}</td>
            </tr>
          ))}
          {!batches.length && <tr><td colSpan={showIngredient ? 3 : 2} className="empty">No stock batches recorded on {fd(LAST, true)}.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const DEMAND_OPTIONS = [[0.8, "20% less"], [1, "As forecast"], [1.2, "20% more"], [1.4, "40% more"]];

export function RiskPanels({ F }) {
  const { S, set } = useApp();
  const sel = F.find((i) => i.id === S.sel) || F[0];
  if (!sel) return null;

  const out = riskRunOut(sel, S.wi);
  const days = out.withp.length;
  const dates = D.fdates.slice(0, days).map(fiso);
  let tone = "good";
  let headline = `Stock covers the next ${days} days`;
  let action = "";
  if (out.path.market) {
    headline = "Daily market buys cover demand";
    if (days) action = `Buy about ${qty(sum(out.path.mkt) / days, sel.uom)} per day on average.`;
  } else if (out.covered >= 0) {
    const lead = Math.max(1, sel.lead || 0);
    const needsEarlyTopUp = out.covered < lead && out.path.short.slice(lead).every((use) => use <= 1e-6);
    tone = needsEarlyTopUp ? "warn" : "bad";
    headline = `Short on ${dates[out.covered]}`;
    action = needsEarlyTopUp ? `Top up ${qty(sum(out.path.short), sel.uom)} before delivery.` : "Add an order or buy a top-up.";
  } else if (out.runOut >= 0) {
    headline = "Planned deliveries cover demand";
    action = `Stock alone would run short on ${dates[out.runOut]}.`;
  }

  return (
    <>
      <section className="panel c8 stock-panel" aria-label="Stock outlook">
        <div className="stock-panel-head">
          <h2>Stock outlook</h2>
          <Info t="Projected stock at the end of each day after forecast use and planned purchases." />
        </div>
        <div className="risk-ctl">
          <label className="stock-select">Ingredient
            <select value={sel.id} onChange={(e) => set({ sel: +e.target.value })}>
              {F.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label className="stock-select">Demand
            <select value={S.wi} onChange={(e) => set({ wi: +e.target.value })}>
              {DEMAND_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {days ? (
          <>
            <div className={`banner stock-outlook ${tone}`}><strong>{headline}</strong>{action && <span>{action}</span>}</div>
            <div className="stock-projection">
              <ComboChart x={dates} h={240} yfmt={(value) => qty(value, sel.uom)}
                bars={[{ vals: out.withp, name: "Projected stock", fmt: (value) => qty(value, sel.uom) }]} />
            </div>
            <details className="stock-more">
              <summary>Weekly stock details</summary>
              <WeeklyStockTable sel={sel} path={out.path} />
            </details>
          </>
        ) : <p className="empty">No forecast available for this ingredient.</p>}
      </section>
      <section className="panel c4 stock-panel" aria-label="Stock batch expiry dates">
        <div className="stock-panel-head">
          <h2>Batch expiry dates</h2>
          <Info t="Expiry and remaining quantity for each stock batch in the latest inventory snapshot." />
        </div>
        <StockBatchTable ingredients={[sel]} />
      </section>
    </>
  );
}

function WeeklyStockTable({ sel, path }) {
  const days = path.stock.length;
  const lead = Math.min(days, Math.max(0, sel.lead || 0));
  const periods = [[0, lead], [lead, Math.min(days, lead + 7)], [lead + 7, days]]
    .filter(([start, end]) => start < end);
  const rows = [
    ["Use", (start, end) => sum(path.use.slice(start, end))],
    [path.market ? "Purchases" : "Deliveries", (start, end) => sum(path.del.slice(start, end)) + sum(path.mkt.slice(start, end))],
    ["Short by", (start, end) => sum(path.short.slice(start, end))],
    ["Stock left", (_, end) => path.stock[end - 1]],
  ];

  return (
    <div className="stock-table-wrap">
      <table className="stock-table stock-week">
        <thead><tr><th scope="col">Item</th>{periods.map(([start, end]) => (
          <th key={start} scope="col" className="n">
            {fiso(D.fdates[start])}{start + 1 < end && ` – ${fiso(D.fdates[end - 1])}`}
          </th>
        ))}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><th scope="row">{label}</th>
              {periods.map(([start, end]) => {
                const amount = value(start, end);
                return <td key={start} className={label === "Short by" && amount > 1e-6 ? "n t-bad" : "n"}>{qty(amount, sel.uom)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
