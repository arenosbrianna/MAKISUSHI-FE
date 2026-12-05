import { D } from "../lib/model.js";
import { MODEL_NAMES } from "../lib/constants.js";
import { pct } from "../lib/format.js";
import { Info } from "../components/ui.jsx";

const modelName = (name) => MODEL_NAMES[name] || String(name || "Not available").replaceAll("_", " ");
const date = (v) => {
  if (!v) return "Not recorded";
  const d = new Date(`${v}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};
const percent = (v) => Number.isFinite(+v) ? pct(+v, 1) : "—";

export function ModelsPage() {
  const E = D.engine || {};
  const LR = D.longRange;
  const runs = D.mcmp || [];
  const picked = D.modelSelected || {};
  const selectedCounts = Object.values(picked).reduce((out, model) => {
    out[model] = (out[model] || 0) + 1;
    return out;
  }, {});
  const selectedTotal = Object.keys(picked).length;
  const eligibleTotal = Object.keys(D.perm || {}).length;
  const selectedWeekly = modelName(E.model);
  const monthlyError = LR?.error_by_horizon_months || {};
  const orderedRuns = [...runs].sort((a, b) => a.wmape - b.wmape);

  return <div className="grid canvas model-admin">
    <section className="panel c12">
      <div className="ph"><h2>Weekly demand model</h2><span className="status-chip">Current plan</span></div>
      <div className="model-summary">
        <div><span className="model-label">Selected model</span><strong>{selectedWeekly}</strong><small>{E.model_version ? `Version ${E.model_version}` : "Version not recorded"}</small></div>
        <div><span className="model-label">Fit through</span><strong>{date(E.train_end)}</strong><small>Training data end date</small></div>
        <div><span className="model-label">Evaluation window</span><strong>{E.test || "Not recorded"}</strong><small>Held-out backtest period</small></div>
        <div><span className="model-label">Backtest selections</span><strong>{selectedTotal}{eligibleTotal ? ` of ${eligibleTotal}` : ""}</strong><small>Ingredients with a recorded selected candidate</small></div>
      </div>
      <p className="model-note">The current plan model supplies the 14-day ingredient forecast used by purchasing. The table compares candidates on the latest held-out backtest; its selection column shows which candidate was marked selected for each ingredient in that backtest.</p>
      <div className="tablewrap model-table-wrap">
        <table className="model-table"><thead><tr><th>Candidate</th><th>Backtest selection</th><th>Weekly WMAPE ↓</th><th>Bias</th><th>MASE ↓</th></tr></thead>
          <tbody>{orderedRuns.map((r) => <tr key={r.model}>
            <th scope="row">{modelName(r.model)}{selectedCounts[r.model] ? <span className="model-selected">Selected</span> : null}</th>
            <td>{selectedCounts[r.model] || 0} ingredients</td>
            <td>{percent(r.wmape)}</td><td>{percent(r.bias)}</td><td>{Number.isFinite(+r.mase) ? (+r.mase).toFixed(2) : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="model-guides">
        <div><b>WMAPE</b><span>Average weekly forecast error as a share of actual use. Lower is better.</span></div>
        <div><b>Bias</b><span>Average direction of error. Near 0% means less consistent over- or under-forecasting.</span></div>
        <div><b>MASE</b><span>Error compared with a seasonal-naive baseline. Below 1 beats that baseline.</span></div>
      </div>
      <div className="model-foot"><Info t="Scores are the average across the 20 perishable ingredients in the recorded backtest. They summarize the holdout window, not a guarantee of future accuracy." /> <span>Fit window: {E.tune || "Not recorded"} · test: {E.test || "Not recorded"}</span></div>
    </section>

    <section className="panel c12">
      <div className="ph"><h2>Monthly demand model</h2><span className="status-chip">Used for 1–12 month planning</span></div>
      {LR ? <>
        <div className="model-summary monthly-model-summary">
          <div><span className="model-label">Current model</span><strong>{modelName(LR.model)}</strong><small>Only monthly model in the forecast artifact</small></div>
          <div><span className="model-label">Forecast origin</span><strong>{date(LR.origin)}</strong><small>Monthly forecast starts from this date</small></div>
          <div><span className="model-label">Horizon</span><strong>{LR.months?.length || 12} months</strong><small>For budgeting and supplier planning</small></div>
          <div><span className="model-label">Selection</span><strong>Fixed pipeline output</strong><small>No monthly alternatives are included</small></div>
        </div>
        <p className="model-note">Monthly Holt-Winters uses damped trend and yearly seasonality, then spreads monthly quantities using weekday, payday and holiday factors. This forecast is separate from the weekly purchasing forecast.</p>
        <div className="model-horizons" aria-label="Monthly forecast historical error by horizon">
          {[1, 3, 6, 12].map((n) => <div key={n}><span>{n} {n === 1 ? "month" : "months"} ahead</span><strong>{percent(monthlyError[String(n)])}</strong><small>Historical WMAPE</small></div>)}
        </div>
        <p className="model-foot">Monthly accuracy is measured on a historical test year by ingredient and horizon. It describes past performance and is not a certainty range for every ingredient.</p>
      </> : <p className="model-note">No monthly model output is currently loaded.</p>}
    </section>
  </div>;
}
