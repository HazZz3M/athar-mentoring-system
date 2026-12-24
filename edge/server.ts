// Athar mentoring API on Supabase: the same engine as the Apps Script (Core.gs …), with the data in Postgres.
// The page POSTs {fn, args, user, adv, host} as plain text, exactly as it did to Apps Script.
import postgres from "npm:postgres@3.4.5";
import { createHash, randomUUID } from "node:crypto";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 4, idle_timeout: 20 });
// the Apps Script address and the sync key are kept in mentoring.secrets (read once per server start)
let APPS_SCRIPT = "", SYNC_KEY = "", cfgAt = 0;
async function config() {
  if (Date.now() - cfgAt < 300000) return;
  const r = await sql`select name, val from mentoring.secrets where name in ('sync', 'apps_script')`;
  for (const x of r) { if (x.name === "sync") SYNC_KEY = x.val; if (x.name === "apps_script") APPS_SCRIPT = x.val; }
  cfgAt = Date.now();
}
// calls that need Google Drive or the Google Sheet itself: passed on to the Apps Script
const PROXY = new Set(["reloadLibrary", "uploadFile", "projectFolderUrl", "shareProjectFiles", "fileData", "tidyProjectFolders", "savePlanPdf", "refreshCoordinator", "renameProjects", "webAppUrl", "supaSetup", "supaImport", "supaSyncNow", "supaInstallTrigger"]);
const LOCK_KEY = 4247001;
// every data table is read with each call (small without the saved pages); the library is kept between calls
const BASE_TABLES = ['DB_PlanReviews', 'DB_BusinessPlans', 'DB_Mentors', 'DB_Projects', 'DB_Sessions', 'DB_Diagnoses', 'DB_TaskAssignments', 'DB_TaskReviews', 'DB_RoutineAssignments', 'DB_RoutineOccurrences', 'DB_ProjectKPIs', 'DB_KPIValues', 'DB_Evidence', 'DB_SessionHistory', 'DB_ProjectProfiles', 'DB_ProjectBaseline', 'DB_NetLinks', 'DB_Coaches', 'DB_CoachVisits', 'DB_CoachChecks', 'DB_ExtContacts', 'DB_ProjectNumbers', 'DB_Templates', 'APP_PrintRequests', 'APP_MentorTaskEdits', 'APP_Reports'];
// every data table the engine knows (new tables are picked up without a redeploy): each extra round trip re-runs the engine, and CPU time per request is limited
const allTables = () => [...new Set(BASE_TABLES.concat(Object.keys((engine && engine.SCHEMA) || {}).filter((t) => /^(DB_|APP_)/.test(t))))];
// calls that write: the lock is taken from the first run instead of after a failed one
const WRITES = /^(save|finalize|start|discard|add|update|delete|set|report|import|coachSave|coachSet|create|move|reopen|drop|confirm|mark|close|edit|rename|bulk|assign|print|request|reply|resolve|apply|undo|remove|archive|restore|change|distribute|split|merge|toggle|record|log|sessionPing)/i;

// small, frequent calls read only what they use (anything else they turn out to need is loaded on the second run)
const LIGHT: Record<string, string[]> = { saveDraft: ["DB_Sessions"], sessionPing: ["DB_Sessions"], openSessionsNow: ["DB_Sessions"], sessionLog: ["DB_Sessions"] };

const HOST = {
  sha256Bytes: (s: string) => Array.from(createHash("sha256").update(s, "utf8").digest()),
  uuid: () => randomUUID(),
  b64: (x: unknown) => btoa(String(x)),
  clock: null as null | (() => Date),
};
// The engine (the same rules as the Apps Script) is published with the GitHub Pages site on every push.
const PAGES = "https://hazzz3m.github.io/athar-mentoring-system/";
// deno-lint-ignore no-explicit-any
let engine: any = null, engineBuild = "", engineCheckedAt = 0;
async function loadEngine() {
  if (engine && Date.now() - engineCheckedAt < 60000) return;
  engineCheckedAt = Date.now();
  let build = "";
  try { build = (await (await fetch(PAGES + "version.json?t=" + Date.now())).json()).build || ""; } catch { /* keep the one loaded */ }
  if (engine && (!build || build === engineBuild)) return;
  const src = await (await fetch(PAGES + "edge-engine.js?v=" + (build || Date.now()))).text();
  if (!/function runApi_/.test(src)) throw new Error("engine not found");
  engine = new Function("HOST_", src + "\nreturn { runApi: runApi_, lib: lib_, LIB_TABLES: LIB_TABLES, SCHEMA: SCHEMA, PROXY_FNS: typeof EDGE_PROXY_FNS !== 'undefined' ? EDGE_PROXY_FNS : [] };")(HOST);
  engineBuild = build; libCache = null;
}

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(typeof o === "string" ? o : JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

// what each call needed last time (tables, saved pages, the lock): loaded up front next time, so most calls run once
const plans: Record<string, { tables: Set<string>; heavy: boolean; lock: boolean }> = {};
let libCache: { ver: string; tables: Record<string, unknown>; built: unknown } | null = null;

type Rec = { pk: string; data: Record<string, unknown>; heavy?: Record<string, unknown> | null };
// deno-lint-ignore no-explicit-any
async function loadTables(q: any, names: string[], heavyAll: Set<string>, heavyPks: Record<string, string[]>) {
  const out: Record<string, { keys: string[]; rows: Rec[] }> = {};
  if (!names.length) return out;
  const rows = await q`select tbl, pk, data, case when ${[...heavyAll]}::text[] @> array[tbl] then heavy else null end as heavy
    from mentoring.records where tbl = any(${names}) and not deleted order by tbl, ord`;
  const keys = await q`select key, val from mentoring.kv where key = any(${names.map((n) => "keys:" + n)})`;
  const km: Record<string, string[]> = {};
  for (const k of keys) km[k.key.slice(5)] = JSON.parse(k.val);
  for (const n of names) out[n] = { keys: km[n] || engine.SCHEMA[n] || [], rows: [] };
  for (const r of rows) out[r.tbl].rows.push({ pk: r.pk, data: r.data, heavy: r.heavy });
  for (const t of Object.keys(heavyPks)) {
    if (heavyAll.has(t) || !out[t] || !heavyPks[t].length) continue;
    const hv = await q`select pk, heavy from mentoring.records where tbl = ${t} and pk = any(${heavyPks[t]})`;
    const m: Record<string, unknown> = {}; for (const h of hv) m[h.pk] = h.heavy || {};
    for (const r of out[t].rows) if (r.pk in m) r.heavy = m[r.pk] as Record<string, unknown>;
  }
  return out;
}

// deno-lint-ignore no-explicit-any
async function library(q: any, ver: string) {
  if (libCache && libCache.ver === ver) return libCache;
  const t = await loadTables(q, engine.LIB_TABLES, new Set(), {});
  libCache = { ver, tables: t, built: null };
  return libCache;
}

// deno-lint-ignore no-explicit-any
async function attempt(q: any, body: any, plan: { tables: Set<string>; heavy: boolean; lock: boolean }, heavyPks: Record<string, string[]>, locked: boolean) {
  const kvRows = await q`select key, val from mentoring.kv where expires is null or expires > now()`;
  const kv: Record<string, string> = {};
  for (const r of kvRows) kv[r.key] = r.val;
  const lib = await library(q, kv.LIB_VERSION || "1");
  const heavyAll = new Set<string>(plan.heavy ? ["DB_Sessions"] : []);
  const db = await loadTables(q, [...plan.tables].filter((t) => !t.startsWith("LIB_")), heavyAll, heavyPks);
  const tables: Record<string, unknown> = { ...lib.tables, ...db };
  // deno-lint-ignore no-explicit-any
  const state = { tables, kv, kvWrites: {} as Record<string, { val: string | null; ttl?: number | null }>, writes: [] as any[], needs: [] as any[],
    locked, heavyAll: Object.fromEntries([...heavyAll].map((t) => [t, true])), lib: lib.built, after: {} as Record<string, boolean> };
  const out = engine.runApi(state, body);
  // deno-lint-ignore no-explicit-any
  if (!lib.built && (state as any).libBuilt) lib.built = (state as any).libBuilt;
  return { out, state };
}

// deno-lint-ignore no-explicit-any
async function flush(q: any, state: any) {
  for (const w of state.writes) {
    if (w.op === "ins") {
      await q`insert into mentoring.records (tbl, pk, data, heavy) values (${w.t}, ${w.pk}, ${q.json(w.data)}, ${Object.keys(w.heavy || {}).length ? q.json(w.heavy) : null})
        on conflict (tbl, pk) do update set data = excluded.data, heavy = excluded.heavy, deleted = false, updated_at = now(), ord = nextval('mentoring.records_ord_seq')`;
    } else if (w.op === "upd") {
      await q`update mentoring.records set data = data || ${q.json(w.data || {})},
        heavy = case when ${Object.keys(w.heavy || {}).length > 0} then coalesce(heavy, '{}'::jsonb) || ${q.json(w.heavy || {})} else heavy end,
        updated_at = now() where tbl = ${w.t} and pk = ${w.pk}`;
    } else if (w.op === "del") {
      await q`update mentoring.records set deleted = true, updated_at = now() where tbl = ${w.t} and pk = ${w.pk}`;
    }
  }
}
// deno-lint-ignore no-explicit-any
async function flushKv(q: any, kvw: Record<string, { val: string | null; ttl?: number | null }>) {
  for (const [k, v] of Object.entries(kvw)) {
    if (v.val === null) await q`delete from mentoring.kv where key = ${k}`;
    else await q`insert into mentoring.kv (key, val, expires) values (${k}, ${v.val}, ${v.ttl ? new Date(Date.now() + v.ttl * 1000) : null})
      on conflict (key) do update set val = excluded.val, expires = excluded.expires`;
  }
}

// deno-lint-ignore no-explicit-any
async function handle(body: any): Promise<string> {
  const fn = String(body.fn || "");
  const plan = plans[fn] || (plans[fn] = { tables: new Set(LIGHT[fn] || allTables()), heavy: false, lock: WRITES.test(fn) });
  const heavyPks: Record<string, string[]> = {};
  // a session id among the arguments: its saved page (draft) is read up front
  const a0 = body.args && body.args[0], sid = typeof a0 === "string" ? a0 : (a0 && typeof a0 === "object" ? a0.sessionId : "");
  if (typeof sid === "string" && /-S\d+$/.test(sid)) heavyPks.DB_Sessions = [sid];
  let locked = plan.lock;
  for (let i = 0; i < 12; i++) {
    // deno-lint-ignore no-explicit-any
    let res: any;
    if (locked) {
      // deno-lint-ignore no-explicit-any
      res = await sql.begin(async (tx: any) => {
        await tx`select pg_advisory_xact_lock(${LOCK_KEY})`;
        const r = await attempt(tx, body, plan, heavyPks, true);
        if (!r.state.needs.length) {
          // who and from where: read by the trigger that keeps every version of a session (mentoring.session_log)
          if (r.state.writes.length) await tx`select set_config('app.fn', ${fn}, true), set_config('app.user', ${String(body.user || "").slice(0, 120)}, true), set_config('app.device', ${String(body._device || "")}, true)`;
          await flush(tx, r.state); await flushKv(tx, r.state.kvWrites); }
        return r;
      });
    } else {
      res = await attempt(sql, body, plan, heavyPks, false);
      if (!res.state.needs.length && res.state.writes.length) throw new Error("internal: write without lock");
      if (!res.state.needs.length) await flushKv(sql, res.state.kvWrites);
    }
    const needs = res.state.needs;
    if (!needs.length) {
      // a draft reaches the sheet with the five-minute copy; asking for it on every autosave would flood the Apps Script
      if ((res.state.writes.length && fn !== "saveDraft") || res.state.after.sheets) syncSheetsSoon();
      if (fn === "sessionLog" && /^\{"ok":true/.test(res.out)) return JSON.stringify({ ok: true, data: await versions(String(body.args[0].sessionId)) });
      return res.out;
    }
    for (const n of needs) {
      if (n.table) plan.tables.add(n.table);
      if (n.lock) { locked = true; plan.lock = true; }
      if (n.heavy) { (heavyPks[n.heavy] ||= []).push(n.pk); if (heavyPks[n.heavy].length > 3) plan.heavy = true; }
    }
  }
  return JSON.stringify({ ok: false, error: "تعذّر تنفيذ الطلب — حاول مرة أخرى" });
}

// the versions of one session, the newest first (the engine has already checked the advanced-mode pass)
async function versions(sid: string) {
  return await sql`select id::text as id, to_char(first_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') as "from", to_char(at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') as at, action, who, device, status, deleted,
    coalesce(mentor_summary, '') as ms, coalesce(business_note, '') as br, case when draft like '{%' then draft::jsonb -> 'numbers' end as numbers, length(draft) as len
    from mentoring.session_log where session_id = ${sid} order by id desc limit 300`;
}
// «Mac · Chrome · #k3f9»: enough to tell one device from another
function deviceOf(ua: string, body: Record<string, unknown>) {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "جهاز";
  const br = /Claude\//.test(ua) ? "Claude" : /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const id = String(body.dev || "").replace(/[^a-z0-9]/gi, "").slice(0, 8);
  return [os, br, id && "#" + id, body.adv ? "وضع متقدم" : ""].filter(Boolean).join(" · ");
}

// after every change: ask the Apps Script to copy the new data into the Google Sheet (does not delay the answer)
function syncSheetsSoon() {
  if (!APPS_SCRIPT || !SYNC_KEY) return;
  const p = fetch(APPS_SCRIPT, { method: "POST", body: JSON.stringify({ fn: "supaSync", key: SYNC_KEY }) }).then((r) => r.text()).catch((e) => console.error("sync", e));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime; if (rt && rt.waitUntil) rt.waitUntil(p);
}

// deno-lint-ignore no-explicit-any
async function proxy(raw: string, body: any): Promise<string> {
  if (!APPS_SCRIPT) return JSON.stringify({ ok: false, error: "الخدمة غير متاحة" });
  // uploads: the project and session rows go along, in case the Google Sheet copy has not caught up yet
  if (body.fn === "uploadFile" && body.args && body.args[0]) {
    try {
      const o = body.args[0];
      const r = await sql`select tbl, data from mentoring.records where not deleted and ((tbl = 'DB_Projects' and pk = ${String(o.projectId || "")}) or (tbl = 'DB_Sessions' and pk = ${String(o.sessionId || "")}))`;
      for (const x of r) { if (x.tbl === "DB_Projects") o._project = x.data; else o._session = x.data; }
    } catch (e) { console.error("upload rows", e); }
  }
  // the sync key marks the call as passed on by this server (the Apps Script stops old pages, not these)
  try { body.key = SYNC_KEY; raw = JSON.stringify(body); } catch { /* keep raw */ }
  const r = await fetch(APPS_SCRIPT, { method: "POST", body: raw });
  return await r.text();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: true, service: "athar-api" });
  const raw = await req.text();
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
  try {
    await config();
    await loadEngine();
    body._device = deviceOf(req.headers.get("user-agent") || "", body);
    if (body.fn === "restoreSessionVersion" && body.args && body.args[0]) {
      const o = body.args[0]; delete o._v;
      const r = await sql`select draft, mentor_summary as ms, business_note as br, to_char(at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') as at from mentoring.session_log where id = ${Number(o.id) || 0} and session_id = ${String(o.sessionId || "")}`;
      if (r.length) o._v = r[0];
    }
    if (PROXY.has(String(body.fn)) || (engine.PROXY_FNS || []).indexOf(String(body.fn)) >= 0) return json(await proxy(raw, body));
    return json(await handle(body));
  } catch (e) {
    console.error(body.fn, e);
    return json({ ok: false, error: "خطأ في الخادم — حاول مرة أخرى" });
  }
});
