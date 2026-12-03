// The stock-risk panels: extra stock (overstock) and the running-out warning for one ingredient.
// Used by the Stock risk page.
import { D, LAST, BYID, fd, fiso, series, stockValue, stockLevels, idxOf, batchesOf } from "../lib/model.js";
import { peso, num, pct, qty, daysTxt, daysWord, sum } from "../lib/format.js";
import { ComboChart, HBars } from "../components/Charts.jsx";
import { MeterBar, Legend, Info, NoteTip } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { riskRunOut } from "./riskCalc.js";

// days of stock against the wait for the next delivery, for every ingredient: the ones with the least cover first
export function CoverPanel({ F, cls = "c7" }) {
  const { set } = useApp();
  const rows = F.map((i) => {
    const mu = stockLevels(i).mu, close = Math.max(0, series(i.id).close[LAST]);
    const ds = D.deliveries.filter((x) => x[0] === i.id).map((x) => idxOf(x[3])).filter((x) => x > LAST);
    return { i, d: mu > 0 ? close / mu : 30, wait: ds.length ? Math.min(...ds) - LAST : i.lead };
  }).sort((a, b) => a.d - b.d).slice(0, 10);
  return (
    <div className={"panel " + cls}>
      <div className="ph"><h2>Days of stock against the next delivery</h2><Info t="Days the stock lasts at the forecast use. Red tick: next delivery. A bar ending before it runs out first." /></div>
      <HBars fill items={rows.map((r) => [r.i.name, Math.min(r.d, 30), r.i.id])} click labelWidth={150} axis={(v) => num(v) + " d"} fmt={(v) => daysWord(v)} notes={rows.map((r) => (r.d < r.wait ? "runs out first" : ""))} label="Days of stock"
        marks={[{ vals: rows.map((r) => r.wait), color: "var(--bad)", name: "Next delivery" }]} onRow={(id) => set({ ing: +id, sel: +id })} />
      <Legend items={[["Days of stock now", "var(--accent)"], ["Next delivery", "var(--bad)"]]} />
    </div>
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
  const top = ex.filter((e) => e.val > 0).sort((a, b) => b.val - a.val).slice(0, 6);
  return (
    <div className={"panel " + cls} id="p-trim">
      <div className="ph"><h2>Extra stock: money tied up</h2><Info t="Stock the forecast will not use before it spoils. Order less from 20% of stock value; hold orders from 40%." /></div>
      <MeterBar value={exVal} cap={stockVal} big={peso(exVal)} sub={`${pct(frac, 0)} of stock is more than the forecast needs`} warn={0.2} bad={0.4} />
      <div className="note" style={{ marginBottom: 8 }}>{frac >= 0.4 ? "Hold back orders for the items below." : frac >= 0.2 ? "Order a little less of the items below next time." : "The stock level is healthy."}</div>
      <HBars fill items={top.map((e) => [e.i.name, e.val, e.i.id])} shade="amber" click axis={(v) => "₱" + num(v)} label="Extra stock by ingredient"
        fmt={(v) => peso(v)} onRow={(id) => set({ ing: +id, sel: +id })} labelWidth={120} />
    </div>
  );
}

// Running-out outlook for one ingredient with the what-if buttons, and its week-by-week table beside it
export function RiskPanels({ F }) {
  const { S, set } = useApp();
  const ids = F.map((i) => i.id), fdays = D.fdates.length;
  const sel = BYID[S.sel] && ids.includes(S.sel) ? BYID[S.sel] : F[0];

  let outlook = <div className="empty">Pick an ingredient to see its stock outlook.</div>;
  if (sel) {
    const out = riskRunOut(sel, S.wi), lv = stockLevels(sel);
    const nD = out.withp.length, xsF = D.fdates.slice(0, nD).map(fiso), mk = out.path.market;
    outlook = (
      <>
        {mk ? (
          <div className="banner good">✔ <span><b>{sel.name}</b> is bought fresh each day at the market (about {qty(sum(out.path.use) / nD, sel.uom)} a day), so it does not run out; the columns are the stock already on hand.</span></div>
        ) : out.runOut < 0 ? (
          <div className="banner good">✔ <span><b>{sel.name}</b> has enough stock for the next {nD} days.</span></div>
        ) : out.covered < 0 ? (
          <div className="banner warn">⚠ <span><b>{sel.name}</b> would run out on <b>{xsF[out.runOut]}</b> without a new order. Order <b>{out.plan1 && out.plan1.qty ? qty(out.plan1.qty, sel.uom) : "per the list"}</b>{out.firstArr ? ", arriving " + fiso(out.firstArr[3]) : ""}, and stock stays above zero.</span></div>
        ) : out.covered < Math.max(1, sel.lead || 0) && out.path.short.slice(Math.max(1, sel.lead || 0)).every((u) => u <= 1e-6) ? (
          <div className="banner warn">⚠ <span><b>{sel.name}</b> is short on <b>{xsF[out.covered]}</b>, before the first order can arrive{out.firstArr ? " on " + fiso(out.firstArr[3]) : ""}: top it up today ({qty(sum(out.path.short), sel.uom)}, see Daily prep). From then on the planned orders cover the use{out.withp[nD - 1] > out.withp[0] + 1e-6 ? " and rebuild the stock toward its target of " + qty(lv.target, sel.uom) : ""}.</span></div>
        ) : (
          <div className="banner bad"><span><b>{sel.name}</b> runs out on <b>{xsF[out.covered]}</b> even with the planned orders. Add an order or an early top-up.</span></div>
        )}
        {/* one column a day: the stock left at the end of the day with the planned orders; the text above a column is the delivery
            that arrives that day, or the amount that is short. Blue: enough; amber: below the order level; red text: not covered. */}
        <ComboChart x={xsF} h={250} yfmt={(v) => qty(v, sel.uom).replace(/ (g|pcs|servings)$/, "")}
          refs={mk ? [] : [{ y: lv.reorder, label: "", color: "var(--bad)" }]}
          bars={[{ vals: out.withp, name: "Stock left at the end of the day", fmt: (v) => qty(v, sel.uom),
            colors: out.withp.map((v, k) => (out.path.short[k] > 1e-6 ? "#DC2626" : !mk && v < lv.reorder ? "#D97706" : "var(--accent)")),
            texts: out.withp.map((_, k) => (out.path.short[k] > 1e-6 ? ["short " + qty(out.path.short[k], sel.uom), "#B91C1C"] : out.del[k] > 0 ? ["+" + qty(out.del[k], sel.uom), "#047857"] : null)) }]} />
        <Legend items={[["Stock left at the end of the day", "var(--accent)"], ...(mk ? [] : [["Below the reorder point", "#D97706"], ["Dashed line: reorder when below " + qty(lv.reorder, sel.uom), "var(--bad)"]]), ["Short: not covered", "#DC2626"], ["+ delivery that arrives that day", "#047857"]]} />
      </>
    );
  }

  // what if the kitchen uses more or less than the forecast: the stock lines are redrawn with use scaled by the factor;
  // the recommended orders stay the same, so the chart shows whether the plan still holds
  const options = [[0.8, "−20%"], [1, "As forecast"], [1.2, "+20%"], [1.4, "+40%"]];

  return (
    <>
      <div className="panel c8">
        <div className="ph"><h2>Stock in the next {sel ? riskRunOut(sel, S.wi).withp.length : D.fdates.length} days</h2><Info t="Stock left at the end of each day if the plan is followed: yesterday's stock, minus forecast use, plus deliveries. The stock that expires soonest is used first." /></div>
        <div className="risk-ctl">
          <label>Ingredient
            <select id="selIng" value={sel ? sel.id : ""} onChange={(e) => set({ sel: +e.target.value })}>
              {F.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <div className="wi-group">
            <span className="t-flat">Use vs forecast</span> <Info t="Redraws the stock if use is lower or higher than forecast, with the same orders. −20%: a slow week. +20%: a busy week. +40%: an unusual rush." />
            <div className="seg" id="wiseg">
              {options.map(([v, l]) => <button key={v} data-wi={v} aria-pressed={S.wi === v} onClick={() => set({ wi: v })}>{l}</button>)}
            </div>
          </div>
        </div>
        {outlook}
      </div>
      {sel ? <WeekTable sel={sel} /> : <div className="panel c4 empty">Pick an ingredient.</div>}
    </>
  );
}

// Show the quantities needed to tell whether incoming stock covers the forecast.
function WeekTable({ sel }) {
  const { S } = useApp();
  const path = riskRunOut(sel, S.wi || 1).path;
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
