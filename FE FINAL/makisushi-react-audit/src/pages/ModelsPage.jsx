import { D } from "../lib/model.js";
import { MODEL_NAMES } from "../lib/constants.js";

const modelName = (name) => MODEL_NAMES[name] || String(name || "Not available").replaceAll("_", " ");
const date = (value) => {
  if (!value) return "Date unavailable";
  const d = new Date(`${value}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};

export function ModelsPage() {
  const weekly = D.engine || {};
  const monthly = D.longRange;

  return <div className="grid canvas model-admin">
    <section className="panel c12">
      <div className="ph"><h2>Forecast models</h2></div>
      <p className="model-intro">These are the models currently used by the dashboard.</p>
      <div className="model-cards">
        <article className="model-card">
          <div className="model-card-head"><h3>Weekly forecast</h3><span>Selected</span></div>
          <strong>{modelName(weekly.model)}</strong>
          <p>Estimates ingredient needs for the next 14 days and supports the weekly purchasing plan.</p>
          <small>Uses data through {date(weekly.train_end)}</small>
        </article>
        <article className="model-card">
          <div className="model-card-head"><h3>Monthly forecast</h3><span>{monthly ? "Selected" : "Unavailable"}</span></div>
          <strong>{monthly ? modelName(monthly.model) : "No model loaded"}</strong>
          <p>Estimates ingredient needs month by month for budgeting and supplier planning, up to 12 months ahead.</p>
          <small>{monthly ? `Forecast prepared ${date(monthly.origin)}` : "Monthly forecast data is not available."}</small>
        </article>
      </div>
    </section>
  </div>;
}
