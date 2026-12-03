// Derive plan outcomes from transactions, waste and stockout facts; the warehouse
// intentionally has no separate recommendation-outcome table.
import { pool } from "./db.js";

export async function readTracking(optRunId) {
  const runId = Number(optRunId);
  if (!Number.isSafeInteger(runId) || runId < 1) {
    throw Object.assign(new Error("Select a stored plan to view its outcomes."), { status: 400 });
  }

  const { rows } = await pool.query(
    `with cutoff as (
       select max(snapshot_date)::date as as_of from dw.fact_inventory_snapshot
     ),
     plan_lines as (
       select o.opt_run_id, p.ingredient_id, p.week_no, p.order_qty,
              (o.plan_start + (p.week_no - 1) * 7)::date as week_start,
              (o.plan_start + p.week_no * 7 - 1)::date as week_end
       from dw.ingredient_optimization_run o
       join dw.fact_ingredient_replenishment_plan p using (opt_run_id)
       cross join cutoff c
       where o.opt_run_id = $1
         and p.order_qty > 0
         and o.plan_start + p.week_no * 7 - 1 <= c.as_of
     )
     select l.opt_run_id, l.ingredient_id, l.week_start::text as week_start,
            l.week_end::text as data_through,
            coalesce(o.actual_order_qty, 0)::numeric as actual_order_qty,
            coalesce(w.actual_waste_qty, 0)::numeric as actual_waste_qty,
            coalesce(s.actual_stockout_days, 0)::int as actual_stockout_days
     from plan_lines l
     left join lateral (
       select sum(t.quantity) as actual_order_qty
       from dw.fact_inventory_transaction t
       where t.ingredient_id = l.ingredient_id
         and t.txn_date between l.week_start and l.week_end
         and t.txn_type in ('PURCHASE_ORDER', 'EMERGENCY_PURCHASE')
     ) o on true
     left join lateral (
       select sum(waste_qty) as actual_waste_qty
       from dw.fact_waste
       where ingredient_id = l.ingredient_id
         and waste_date between l.week_start and l.week_end
     ) w on true
     left join lateral (
       select count(distinct event_date) as actual_stockout_days
       from dw.fact_stockout_event
       where ingredient_id = l.ingredient_id
         and event_date between l.week_start and l.week_end
     ) s on true
     order by l.week_start desc, l.ingredient_id`,
    [runId],
  );

  return {
    readOnly: true,
    rows: rows.map((r) => ({
      opt_run_id: Number(r.opt_run_id),
      ingredient_id: Number(r.ingredient_id),
      week_start: r.week_start,
      data_through: r.data_through,
      actual_order_qty: Number(r.actual_order_qty),
      actual_waste_qty: Number(r.actual_waste_qty),
      actual_stockout_days: Number(r.actual_stockout_days),
    })),
  };
}
