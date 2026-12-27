/**
 * Host half of dsh-plugin-busy-workspace.
 *
 * Owns one small durable settings record so the visual behaviour survives a
 * reload, and exposes it over the plugin's own JSON route. The client half
 * reads that route once at mount and falls back to its defaults when the Host
 * is unreachable, so the indicator still works on a composition that only
 * carries the client bundle.
 *
 * The Host deliberately owns no DOM and no session state: "running" is read
 * from the official workspace-browser projection in the browser, where it is
 * already derived. This file exists for configuration and observability only.
 *
 * @module dsh-plugin-busy-workspace
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Stable Cordis plugin name. */
const name = "busy-workspace";

/** Route prefix owned by this plugin; the client half reads exactly this path. */
const API_PREFIX = "/busy-workspace/api";
const API_PATH_SETTINGS = `${API_PREFIX}/settings`;

/**
 * Defaults, mirrored by the client half. Kept in one literal so the two halves
 * cannot drift on a field name.
 *
 * The three durations are the plugin's retention policy, and they are settings
 * rather than constants because they encode a working rhythm, not a fact:
 *
 * - `unreadHoldMinutes` — how long a finished-but-unopened session keeps its
 *   workspace in the promoted band. The default covers leaving the desk for
 *   lunch and coming back, while still going quiet on yesterday's work.
 * - `seenHoldMinutes` — how long a session stays promoted *after* the user has
 *   opened it and moved on. Opening a session is how the Harness clears its
 *   "unread completion" flag, so without this the row would vanish from the
 *   band exactly as the user starts reading the result.
 * - `staleRunMinutes` — how long a session may claim to be running with no
 *   activity before the plugin reads it as an interrupted run.
 */
const DEFAULT_SETTINGS = {
  /** Promote workspaces holding a session that wants attention. */
  pinBusyWorkspaces: true,
  /** Draw the state bar, tint, and coloured title on an active session row. */
  highlightRunningSessions: true,
  /** Give an active workspace header its tint, bar, and state badge. */
  highlightBusyWorkspaceHeaders: true,
  /** Play the settle animation when a session stops running. */
  notifyOnCompletion: true,
  /** Accent strength, 0..1. Scales border/background alpha without changing hue. */
  intensity: 0.6,
  /** Keep an unopened completion promoted for this long. */
  unreadHoldMinutes: 480,
  /** Keep a completion promoted this long after the user opens it and moves on. */
  seenHoldMinutes: 15,
  /** Read a run as interrupted after this much silence while it claims to run. */
  staleRunMinutes: 360,
};

/**
 * Bounds for every numeric field, in one table so a new field cannot be added
 * to the defaults without also gaining a range.
 */
const NUMERIC_LIMITS = {
  intensity: { min: 0, max: 1 },
  unreadHoldMinutes: { min: 0, max: 10080 },
  seenHoldMinutes: { min: 0, max: 1440 },
  staleRunMinutes: { min: 30, max: 10080 },
};

/** Settings file lives under the Harness home, beside the other plugin state. */
function settingsPath() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME !== "" ? process.env.DSH_HOME : join(homedir(), ".dsh");
  return join(home, "busy-workspace", "settings.json");
}

/** Clamp one numeric field, falling back to the default on a non-number. */
function clampNumber(value, fallback, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Coerce an arbitrary parsed document into a complete, in-range settings
 * record. Unknown keys are dropped rather than carried, so a stale file cannot
 * leak fields into the client half.
 * @param raw - parsed JSON, or anything when the file was absent.
 * @returns a complete settings record.
 */
function normalizeSettings(raw) {
  const source = raw !== null && typeof raw === "object" ? raw : {};
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const limits = NUMERIC_LIMITS[key];
    if (limits !== undefined) {
      out[key] = clampNumber(source[key], fallback, limits.min, limits.max);
    } else {
      out[key] = typeof source[key] === "boolean" ? source[key] : fallback;
    }
  }
  return out;
}

/** Read the durable settings record; an absent or unreadable file reads as defaults. */
async function readSettings() {
  try {
    const text = await readFile(settingsPath(), "utf8");
    return normalizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Write the settings record through a temp file and a rename, so a crash
 * mid-write cannot leave a half-written document behind.
 * @param settings - the complete record to persist.
 */
async function writeSettings(settings) {
  const target = settingsPath();
  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  await rename(temp, target);
}

/** JSON response helper. */
function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(body);
}

/** Read a bounded JSON body; an absent or malformed body reads as an empty object. */
async function readJsonBody(req, limit = 65536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return {};
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Mount the settings route.
 *
 * Register when the web server is available. A client without a Web carrier
 * keeps its defaults.
 *
 * @param ctx - plugin context.
 */
function apply(ctx) {
  const logger = ctx.logger ?? console;

  const handleSettings = async (req, res) => {
    const method = req.method ?? "GET";
    if (method === "GET") {
      writeJson(res, 200, { ok: true, settings: await readSettings(), defaults: DEFAULT_SETTINGS });
      return;
    }
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      const body = await readJsonBody(req);
      const current = await readSettings();
      const merged = normalizeSettings({ ...current, ...(body.settings ?? body) });
      try {
        await writeSettings(merged);
      } catch (error) {
        logger.warn?.("busy-workspace: settings write failed");
        logger.warn?.(error);
        writeJson(res, 500, { ok: false, code: "write-failed" });
        return;
      }
      writeJson(res, 200, { ok: true, settings: merged, defaults: DEFAULT_SETTINGS });
      return;
    }
    writeJson(res, 405, { ok: false, code: "method-not-allowed" });
  };

  // Tie the route to the service lifetime, including a Web carrier mounted after boot.
  const mount = (scope) => {
    const server = scope.webServer ?? scope.get?.("webServer");
    if (typeof server?.register === "function") {
      scope.effect(() => server.register({
        kind: "exact", path: API_PATH_SETTINGS, auth: "required", handler: handleSettings,
      }), "busy-workspace: settings route");
    } else if (typeof server?.route === "function") {
      scope.effect(() => server.route(API_PATH_SETTINGS, handleSettings), "busy-workspace: settings route");
    }
  };
  if (typeof ctx.inject === "function") ctx.inject(["webServer"], mount);
  else mount(ctx);
}

export { apply, name, DEFAULT_SETTINGS, API_PATH_SETTINGS, normalizeSettings };
