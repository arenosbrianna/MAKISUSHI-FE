import { D } from "../lib/model.js";
import { MODEL_NAMES } from "../lib/constants.js";

const modelName = (name) => MODEL_NAMES[name] || String(name || "Not available").replaceAll("_", " ");
const weeklyCandidates = [
  ["HW", "Holt-Winters", "Follows weekly use and recent direction"],
  ["SES", "SES", "Uses recent demand to estimate near-term use"],
  ["SARIMA", "SARIMA", "Looks for repeating patterns in past demand"],
];
const monthlyModelNames = {
  HW_MONTHLY: "Holt-Winters monthly",
  FLAT12: "Past-year average",
  DECOMP: "Seasonal pattern",
  SNAIVE12: "Same month last year",
  HYBRID: "Combined forecast",
  HW_EXT: "Daily Holt-Winters",
  SES_EXT: "Daily simple smoothing (SES)",
  SARIMA_EXT: "Daily SARIMA",
  SARIMA_MONTHLY: "Monthly SARIMA",
};
const date = (value) => {
  if (!value) return "Date unavailable";
  const d = new Date(`${value}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};

export function ModelsPage() {
  const weekly = D.engine || {};
  const monthly = D.longRange;
  const currentWeekly = weekly.model;

  return <div className="grid canvas model-admin">
    <section className="panel c12">
      <div className="ph"><h2>Forecast models</h2></div>
      <p className="model-intro">These are the models currently used by the dashboard.</p>
      <div className="model-cards">
        <article className="model-card">
          <div className="model-card-head"><h3>Weekly forecast</h3><span>Selected</span></div>
          <strong>{modelName(currentWeekly)}</strong>
          <p>Estimates ingredient needs for the next 14 days and supports the weekly purchasing plan. GitHub Actions refits it on Mondays when new data is available.</p>
          <small>Uses data through {date(weekly.train_end)}</small>
          <div className="model-candidate-label">Compared monthly by GitHub Actions</div>
          <div className="model-candidates">{weeklyCandidates.map(([key, label, hint]) => <span key={key} title={hint} className={currentWeekly === key ? "current" : ""}>{label}{currentWeekly === key ? " · in use" : ""}</span>)}</div>
          <div className="model-rule"><b>Monthly check:</b> GitHub Actions replays 12 recent forecast starts (14 days each, 20 perishable ingredients). It switches only if a challenger has at least 1 percentage point lower peso-weighted error than the current model, lower median error than the current model and below the weekly benchmark (MASE under 1), and wins at least 16 of 24 weekly checks. Otherwise the current model stays.</div>
        </article>
        <article className="model-card">
          <div className="model-card-head"><h3>12-month forecast</h3><span>{monthly ? "In use" : "Unavailable"}</span></div>
          <strong>{monthly ? (monthly.model === "HW_MONTHLY" ? "Holt-Winters monthly" : modelName(monthly.model)) : "No model loaded"}</strong>
          <p>Estimates ingredient needs month by month for budgeting and supplier planning. It follows yearly patterns in past use.</p>
          <small>{monthly ? `Forecast prepared ${date(monthly.origin)}` : "Monthly forecast data is not available."}</small>
          <div className="model-rule">Chosen by comparing 12-month forecasts with past results. The weekly GitHub Actions check does not choose this model.</div>
          {monthly?.comparison?.rows?.length ? <details className="model-compare">
            <summary>Compare 12-month alternatives</summary>
            <p>Lower error is better. The tuning year chose the model; the separate test year checks it on unseen data.</p>
            <div className="tablewrap"><table><thead><tr><th>Forecast method</th><th>Tuning year</th><th>Test year</th></tr></thead>
              <tbody>{[...monthly.comparison.rows].sort((a, b) => a.tuning_error - b.tuning_error).map((row) => <tr key={row.model} className={row.selected ? "model-compare-selected" : ""}>
                <th scope="row">{monthlyModelNames[row.model] || row.model}{row.selected ? <span>Selected</span> : null}</th>
                <td>{(row.tuning_error * 100).toFixed(1)}%</td><td>{(row.test_error * 100).toFixed(1)}%</td>
              </tr>)}</tbody>
            </table></div>
          </details> : null}
        </article>
      </div>
    </section>
  </div>;
}
