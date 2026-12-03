import { D, LAST, M, fd, stockoutSplit, wasteIn, purchaseValue, wk } from "../lib/model.js";
import { dateLabel, inventoryExceptions, planDates, supplierOrders } from "../lib/operations.js";
import { peso, qty, sum } from "../lib/format.js";
import { useApp } from "../AppContext.js";

export function OrderSummary({ group }) {
  return <dl className="action-facts">
    <div><dt>Planned order date</dt><dd>{dateLabel(group.order)}</dd></div>
    <div><dt>First expected arrival</dt><dd>{dateLabel(group.arrival)}</dd></div>
    <div><dt>Packs</dt><dd>{group.packs}</dd></div>
    <div><dt>Estimated cost</dt><dd>{peso(group.cost, 2)}</dd></div>
  </dl>;
}

export function ExceptionList({ rows }) {
  const { goto } = useApp();
  return rows.length ? <ul className="action-list">
    {rows.map(({ i, type, date, amount, arrival }) => (
      <li key={i.id + type}>
        <div><strong>{i.name}</strong><span>{type} · {dateLabel(date)} · {qty(amount, i.uom)}</span>
          <small>{arrival ? `First planned delivery ${dateLabel(arrival)}` : "No delivery scheduled in the forecast window"}</small>
        </div>
        <button className="linkbtn" onClick={() => goto("inv", type === "Projected expiry"
          ? { itab: "status", ing: i.id, invAll: true, store: "", sup: 0 }
          : { itab: "risk", sel: i.id, wi: 1 })}>Review {i.name} {type === "Projected expiry" ? "expiry" : "shortage"}</button>
      </li>
    ))}
  </ul> : <p className="note">No projected shortages or expiry in the plan window.</p>;
}

export function TodayPage({ F }) {
  const { goto } = useApp();
  const dates = planDates();
  const exceptions = inventoryExceptions(F), order = supplierOrders(F)[0];
  const start = Math.max(0, LAST - 6), ids = new Set(F.map((i) => i.id));
  const events = stockoutSplit(ids, start, LAST);
  const waste = sum(wasteIn(ids, start, LAST).map((r) => r[2]));
  const spend = purchaseValue([...ids], start, LAST) * 7 / (LAST - start + 1);
  return <div className="workflow">
    <section className={"plan-status" + (dates.historical ? " historical" : "")}>
      <strong>{dates.label}</strong><span>{dates.scope}</span>
      {dates.historical && <span>Verify stock on hand and load an up-to-date plan before acting.</span>}
    </section>
    <div className="workflow-grid">
      <section className="panel workflow-card">
        <h2>Needs action</h2>
        <ExceptionList rows={exceptions.slice(0, 3)} />
        {exceptions.length > 0 && <button className="linkbtn" onClick={() => goto("inv", { itab: "monitor" })}>View all exceptions</button>}
      </section>
      <section className="panel workflow-card">
        <h2>{dates.historical ? "First order in the saved plan" : "Next supplier order"}</h2>
        {order ? <><strong>{order.supplier.supname}</strong><OrderSummary group={order} /></> : <p className="note">No supplier orders in this plan.</p>}
        {order && <button className="btn pri" onClick={() => goto("buy", { btab: "next", orderWeek: order.week, orderSupplier: order.supplier.sup })}>Open order</button>}
      </section>
    </div>
    <details className="panel workflow-detail">
      <summary>Weekly summary · {fd(start, true)} to {fd(LAST, true)}</summary>
      <dl className="action-facts">
        <div><dt>Recorded stockout outcomes</dt><dd>{events.em} emergency buys · {events.lost} lost sales</dd></div>
        <div><dt>Waste cost</dt><dd>{peso(waste)}</dd></div>
        <div><dt>Average weekly spend</dt><dd>{peso(spend)} of {peso(wk(M.budget.Base))}</dd></div>
      </dl>
    </details>
  </div>;
}
