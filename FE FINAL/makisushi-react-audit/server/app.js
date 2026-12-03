import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDashboardPayload } from "./payload.js";
import { readTracking } from "./tracking.js";
import { liveWeather, weatherAt } from "./weather.js";
import { login, logout, requireSession } from "./auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const app = express();
const TTL = 10 * 60 * 1000;
let cache = null, cacheAt = 0, pending = null;

function refresh() {
  if (!pending) {
    pending = buildDashboardPayload()
      .then((p) => { cache = p; cacheAt = Date.now(); return p; })
      .finally(() => { pending = null; });
  }
  return pending;
}
// the last data is served at once; when it is older than 10 minutes it is refreshed in the background,
// so only the very first load after the server starts waits for Supabase
async function getPayload() {
  if (cache) { if (Date.now() - cacheAt >= TTL) refresh().catch((e) => console.error("Refresh failed:", e.message)); return cache; }
  return refresh();
}

// Sign-in and sign-out are open; every other /api route needs a signed-in session (server/auth.js)
app.post("/api/login", express.json({ limit: "2kb" }), login);
app.post("/api/logout", logout);
app.use("/api", requireSession);

app.get("/api/dashboard", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json(await getPayload());
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not load the dashboard data from Supabase.", detail: e.message });
  }
});

// Live weather and the Philippine season (Open-Meteo; cached for 30 minutes, separate from the dashboard data)
app.get("/api/weather", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json(await (req.query.asof ? weatherAt(String(req.query.asof)) : liveWeather()));
  } catch (e) {
    res.status(502).json({ error: "The weather service could not be reached.", detail: e.message });
  }
});

// Recommendation outcomes are derived from warehouse facts and are read-only.
app.get("/api/tracking", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json(await readTracking(req.query.opt_run_id));
  } catch (e) {
    if (e.status) {
      res.status(e.status).json({ error: e.message });
    } else {
      console.error(e);
      res.status(500).json({ error: "Could not read the tracking records.", detail: e.message });
    }
  }
});

// Serve the built React app when it exists (npm run build first). On Vercel the built files are served as static files
// and this module runs as the function behind /api, so dist is not there and this part is skipped.
const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
}

export { getPayload };
export default app;
