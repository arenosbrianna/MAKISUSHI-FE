import { D, LAST, fd, series, dishUnits, isMarketBuy, forecastUse, stockPath } from "../lib/model.js";
import { peso, qty } from "../lib/format.js";
import { dateLabel, planDates } from "../lib/operations.js";
import { cleanName } from "../lib/upload.js";

// whole pieces, and grams in steps of 5 (under 100 g), 10 (under 1 kg) or 100 g; up for an amount to prepare, down for stock counted
export function nice(v, uom, up) {
  if (!(v > 0)) return 0;
  if (uom === "pc") return up ? Math.ceil(v - 1e-9) : Math.floor(v + 1e-9);
  const step = v < 100 ? 5 : v < 1000 ? 10 : 100;
  return (up ? Math.ceil(v / step - 1e-9) : Math.floor(v / step + 1e-9)) * step;
}

export function prepRows(F) {
  const recent = dishUnits(Math.max(0, LAST - 27), LAST);
  return F.map((i) => {
    const { total, staff } = forecastUse(i.id, 0), dishNeed = total - staff;
    const path = stockPath(i.id);
    const on = Math.max(0, series(i.id).close[LAST]), usable = path.usable[0] ?? 0;
    const fresh = isMarketBuy(i.id);
    const buyNeed = fresh ? (path.mkt[0] || 0) : (path.short[0] || 0);
    const packs = buyNeed > 1e-6 && i.pack > 0 ? Math.max(i.minpacks || 1, Math.ceil(buyNeed / i.pack - 1e-9)) : 0;
    const dishes = (D.dishes[i.id] || []).filter((d) => recent.get(d.id) > 0)
      .sort((a, b) => recent.get(b.id) * b.q - recent.get(a.id) * a.q).map((d) => cleanName(d.name));
    const firstExpiry = path.expired.slice(0, 3).flat().sort((a, b) => a.exp - b.exp)[0];
    return { i, total, dishNeed, staff, on, usable, arrival: path.del[0] || 0,
      expired: path.waste[0] || 0, short: buyNeed > 1e-6, packs, buyNeed,
      buyQty: packs * i.pack, buyCost: packs * i.pack * i.cost, dish: dishes[0], dishes, firstExpiry };
  }).filter((r) => r.total > 0).sort((a, b) => Number(b.short) - Number(a.short) || b.total * b.i.cost - a.total * a.i.cost);
}

export function prepAction(r, historical) {
  if (r.short) return historical ? "Projected top-up" : r.fresh ? "Buy fresh" : "Top up";
  if (r.i.store === "frozen") return historical ? "Planned thaw" : "Thaw";
  return historical ? "Planned prep" : "Prep";
}

export function PrepTable({ F }) {
  const rows = prepRows(F), demandDate = D.fdates[0], dates = planDates();
  const expiry = rows.filter((row) => row.firstExpiry && row.dishes.length);
  const groups = [
    ["Buy", rows.filter((row) => row.short)],
    ["Thaw", rows.filter((row) => !row.short && row.i.store === "frozen")],
    ["Prep", rows.filter((row) => !row.short && row.i.store !== "frozen")],
  ];
  return <section className="panel workflow-card">
    <h2>Checklist for {dateLabel(demandDate)}</h2>
    {!dates.historical && demandDate < dates.todayISO && <p className="note">Historical prep date. Verify the current stock and plan before preparing food.</p>}
    {expiry.length > 0 && <details className="workflow-detail">
      <summary>Review dishes for near-expiry stock</summary>
      <p className="note">Review the batch label and available stock before preparing these dishes.</p>
      <ul>{expiry.map(({ i, firstExpiry, dishes }) => <li key={i.id}>
        <strong>{i.name}</strong> · {fd(firstExpiry.exp, true)} · {dishes.slice(0, 5).join(", ")}
      </li>)}</ul>
    </details>}
    <div className="prep-groups">{groups.map(([label, items]) => <section key={label}>
      <h3>{label} <small>{items.length}</small></h3>
      {items.length ? items.map((r) => <details key={r.i.id} className="prep-row">
        <summary><strong>{r.i.name}</strong><span>{qty(r.short ? r.buyNeed : r.total, r.i.uom)}</span><small>By {dateLabel(demandDate)}</small></summary>
        <dl className="action-facts">
          <div><dt>Forecast need</dt><dd>{qty(r.total, r.i.uom)}</dd></div>
          <div><dt>Snapshot stock</dt><dd>{qty(r.on, r.i.uom)}</dd></div>
          <div><dt>Usable stock</dt><dd>{qty(r.usable, r.i.uom)}</dd></div>
          <div><dt>Expires before use</dt><dd>{qty(r.expired, r.i.uom)}</dd></div>
          <div><dt>Planned arrival</dt><dd>{qty(r.arrival, r.i.uom)}</dd></div>
          <div><dt>Staff meals / other use</dt><dd>{qty(r.staff, r.i.uom)}</dd></div>
          {r.dish && <div><dt>Main dish</dt><dd>{r.dish}</dd></div>}
          {r.short && r.packs > 0 && <div><dt>Whole packs to cover the shortfall</dt><dd>{r.packs} · {peso(r.buyCost, 2)}</dd></div>}
        </dl>
        <p className="note">Usable stock includes planned arrivals and excludes expired batches. The buy quantity covers the gap between usable stock and forecast need.</p>
      </details>) : <p className="note">No items.</p>}
    </section>)}</div>
  </section>;
}
