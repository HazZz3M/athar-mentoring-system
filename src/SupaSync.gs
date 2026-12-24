/**
 * Supabase ⇄ Google Sheet.
 * Supabase holds the working data (fast); the Google Sheet stays the long-term copy, the reference and the reports.
 *  - supaImport: copies every table of this sheet into Supabase (first time, and again just before the switch).
 *  - supaSync:   after the switch (SUPA_MODE = live), copies what changed in Supabase back into the sheets, then
 *                rebuilds the coordinator's sheets. Called by the Supabase server after each change and every 5 minutes.
 * Settings (script properties): SUPA_URL, SUPA_ANON (public key), SUPA_KEY (sync key), SUPA_MODE (shadow | live),
 * SUPA_EDGE (the Supabase server address; old pages calling this script are passed on to it once live).
 */
var SUPA_APP_SHEETS_ = { APP_PrintRequests: 'طلبات الطباعة', APP_MentorTaskEdits: 'تعديلات المهام للمنتورز', APP_Reports: 'بلاغات المنتورز' };
var SUPA_APP_KEYS_ = {
  APP_PrintRequests: ['ID', 'SessionID', 'Owner', 'SessionNo', 'Mentor', 'RequestedAt', 'RequestedBy', 'Status', 'PrintedAt', 'PrintedBy'],
  APP_MentorTaskEdits: ['MentorID', 'TaskID', 'EditedName', 'EditedSteps', 'UpdatedAt', 'LibraryName'],
  // the same columns as REPORT_KEYS_ in Code.gs (written out: files are loaded one after another)
  APP_Reports: ['ID', 'CreatedAt', 'Mentor', 'Kind', 'Message', 'ErrorText', 'Page', 'Project', 'SessionID', 'Device', 'Build', 'Status', 'Reply', 'HandledBy', 'HandledAt'] };
var SUPA_PROPS_ = ['ADV_SECRET', 'ADV_PW_HASH', 'MATCH_SETTINGS', 'RENAME_ALIAS', 'RENAME_ATT_DONE', 'HOST_SEEN'];

function supaProps_() { var P = PropertiesService.getScriptProperties(); return { url: P.getProperty('SUPA_URL'), anon: P.getProperty('SUPA_ANON'), key: P.getProperty('SUPA_KEY'),
  mode: P.getProperty('SUPA_MODE') || 'off', edge: P.getProperty('SUPA_EDGE') || '' }; }
function supaRpc_(name, payload) {
  var c = supaProps_(); if (!c.url || !c.anon) throw AppError('Supabase غير مُعد');
  var r = UrlFetchApp.fetch(c.url + '/rest/v1/rpc/' + name, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: c.anon, Authorization: 'Bearer ' + c.anon }, payload: JSON.stringify(payload) });
  if (r.getResponseCode() >= 300) throw AppError('Supabase ' + name + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  var t = r.getContentText(); return t ? JSON.parse(t) : null;
}
/** Settings, from the advanced mode (once). */
function apiSupaSetup(o) {
  o = o || {}; var P = PropertiesService.getScriptProperties();
  ['url', 'anon', 'key', 'edge'].forEach(function (k) { if (o[k]) P.setProperty('SUPA_' + k.toUpperCase(), String(o[k])); });
  if (o.mode) P.setProperty('SUPA_MODE', String(o.mode));
  if (o.oldPages) P.setProperty('SUPA_OLD_PAGES', String(o.oldPages));   // block | forward
  var c = supaProps_(); return { url: c.url, mode: c.mode, edge: c.edge, hasKey: !!c.key };
}

/* ---------------- Google Sheet → Supabase ---------------- */
function supaRowsOf_(t) {
  if (SUPA_APP_SHEETS_[t]) {
    var sh = getSpreadsheet_().getSheetByName(SUPA_APP_SHEETS_[t]); if (!sh || sh.getLastRow() < 2) return [];
    var keys = SUPA_APP_KEYS_[t], vals = sh.getRange(2, 1, sh.getLastRow() - 1, keys.length).getDisplayValues();
    return vals.filter(function (r) { return r[0]; }).map(function (r) {
      var o = {}; keys.forEach(function (k, j) { o[k] = r[j]; });
      if (t === 'APP_MentorTaskEdits') o.EditID = o.MentorID + '|' + o.TaskID;
      return o; });
  }
  return /^LIB_/.test(t) ? DB.lib(t) : DB.all(t);
}
/** Copies the tables to Supabase. from: index of the first table (to continue a long copy), count: how many tables. */
function apiSupaImport(o) {
  o = o || {};
  var tables = DB_TABLES.concat(LIB_TABLES).concat(Object.keys(SUPA_APP_SHEETS_));
  var from = +o.from || 0, count = +o.count || tables.length, done = [], c = supaProps_(), t0 = Date.now();
  if (c.mode === 'live' && !o.force) throw AppError('Supabase شغال فعليًا — الاستيراد هيمسح التعديلات الجديدة');
  tables.slice(from, from + count).forEach(function (t) {
    var rows = supaRowsOf_(t), pkKey = SUPA_APP_SHEETS_[t] ? (t === 'APP_MentorTaskEdits' ? 'EditID' : 'ID') : SCHEMA[t] ? SCHEMA[t][0] : null, seen = {};
    var keys = SUPA_APP_SHEETS_[t] ? (t === 'APP_MentorTaskEdits' ? ['EditID'].concat(SUPA_APP_KEYS_[t]) : SUPA_APP_KEYS_[t]) : supaSheetKeys_(t);
    var heavy = SHEETDB_HEAVY[t] || [];
    var out = rows.map(function (r, i) {
      var id = String((pkKey && r[pkKey]) || '');
      if (/^LIB_/.test(t) || !id || seen[id]) id = (id || 'row') + '#' + i;   // library rows: kept in sheet order with a row number
      seen[id] = true;
      var d = {}, h = {};
      Object.keys(r).forEach(function (k) { if (k === '_row') return; if (heavy.indexOf(k) >= 0) h[k] = r[k]; else d[k] = r[k]; });
      return { pk: id, data: d, heavy: heavy.length ? h : null };
    });
    var n = 0;
    for (var i = 0; i < out.length || i === 0; i += 250) { n += supaRpc_('athar_import', { p_key: c.key, p_tbl: t, p_keys: keys, p_rows: out.slice(i, i + 250), p_first: i === 0 }) || 0; if (!out.length) break; }
    done.push(t + ':' + n);
  });
  // the server's settings: advanced-mode password, match settings, renamed codes, library version
  var P = PropertiesService.getScriptProperties();
  SUPA_PROPS_.forEach(function (k) { var v = P.getProperty(k); if (v) supaRpc_('athar_kv_set', { p_key: c.key, p_name: k, p_val: v }); });
  supaRpc_('athar_kv_set', { p_key: c.key, p_name: 'LIB_VERSION', p_val: String(Date.now()) });
  // the copy back to the sheets starts after this import (what was just imported is already in the sheets)
  if (from + count >= tables.length) P.setProperty('SUPA_SYNC_TS', String(supaRpc_('athar_now', { p_key: c.key })));
  return { tables: done, next: from + count < tables.length ? from + count : null, seconds: Math.round((Date.now() - t0) / 1000) };
}
function supaSheetKeys_(t) {
  var sh = getSpreadsheet_().getSheetByName(t); if (!sh) return SCHEMA[t] || [];
  var keys = sh.getRange(SHEETDB_HEADER_ROWS, 1, 1, sh.getLastColumn()).getValues()[0].map(function (k) { return String(k).trim(); });
  while (keys.length && !keys[keys.length - 1]) keys.pop();
  return keys;
}

/* ---------------- Supabase → Google Sheet ---------------- */
function supaToCell_(k, v) {
  if (v === null || v === undefined) return '';
  if (DATE_FIELDS.indexOf(k) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) { var p = String(v).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  if (NUMBER_FIELDS.indexOf(k) >= 0) { if (v === '') return ''; var n = Number(v); return isNaN(n) ? String(v) : n; }
  var s = String(v); if (s.length > 49000) s = s.slice(0, 49000);
  return s;
}
/** Copies the changes since the last copy into the sheets. Only when Supabase is live (otherwise the sheet is the master). */
function supaSync_(force) {
  var c = supaProps_(); if (c.mode !== 'live' && !force) return { skipped: c.mode };
  var lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) return { busy: true };
  try {
    var P = PropertiesService.getScriptProperties(), since = P.getProperty('SUPA_SYNC_TS') || '1970-01-01T00:00:00Z', total = 0, ss = getSpreadsheet_(), loops = 0, last = since;
    while (loops++ < 10) {
      var ch = supaRpc_('athar_changes', { p_key: c.key, p_since: since }) || [];
      if (!ch.length) break;
      var by = {}; ch.forEach(function (x) { if (/^LIB_/.test(x.tbl)) return; (by[x.tbl] = by[x.tbl] || []).push(x); });
      Object.keys(by).forEach(function (t) { supaApply_(ss, t, by[t]); });
      total += ch.length; last = ch[ch.length - 1].updated_at; since = last;
      P.setProperty('SUPA_SYNC_TS', last);
      if (ch.length < 2000) break;
    }
    if (total) { try { useSheets_(); refreshCoordinatorSheets_(); } catch (e) { console.error('coordinator sheets', e && e.stack); } }
    return { rows: total, since: last };
  } finally { lock.releaseLock(); }
}
function supaApply_(ss, t, changes) {
  var app = SUPA_APP_SHEETS_[t], sh = ss.getSheetByName(app || t);
  if (!sh && t === 'APP_Reports') sh = reportsSheet_();   // made with its header row the first time a report arrives
  if (!sh) return;
  var head = app ? 1 : SHEETDB_HEADER_ROWS;
  var keys = app ? SUPA_APP_KEYS_[t] : supaSheetKeys_(t), pkKey = app ? (t === 'APP_MentorTaskEdits' ? null : 'ID') : SCHEMA[t][0];
  var last = sh.getLastRow(), at = {};
  if (last > head) {
    if (t === 'APP_MentorTaskEdits') sh.getRange(head + 1, 1, last - head, 2).getDisplayValues().forEach(function (r, i) { at[r[0] + '|' + r[1]] = head + 1 + i; });
    else { var col = keys.indexOf(pkKey) + 1; sh.getRange(head + 1, col, last - head, 1).getDisplayValues().forEach(function (r, i) { if (r[0]) at[r[0]] = head + 1 + i; }); }
  }
  var dels = [], adds = [], addAt = {};
  changes.forEach(function (x) {
    var row = at[x.pk];
    if (x.deleted) { if (row) dels.push(row); else if (addAt[x.pk] !== undefined) adds[addAt[x.pk]] = null; return; }
    var o = Object.assign({}, x.data || {}, x.heavy || {});
    var vals = keys.map(function (k) { return app ? String(o[k] === undefined || o[k] === null ? '' : o[k]) : supaToCell_(k, o[k]); });
    if (row) sh.getRange(row, 1, 1, keys.length).setValues([vals]);
    else if (addAt[x.pk] !== undefined) adds[addAt[x.pk]] = vals;
    else { addAt[x.pk] = adds.length; adds.push(vals); }
  });
  adds = adds.filter(function (r) { return r; });
  if (adds.length) {   // new rows: one write at the end of the sheet
    var n = Math.max(sh.getLastRow(), head) + 1, rg = sh.getRange(n, 1, adds.length, keys.length);
    if (app) rg.setNumberFormat('@');
    rg.setValues(adds);
  }
  dels.sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
}
/** Every 5 minutes (catches up if a copy after a change was missed). Installed once by supaInstallTrigger. */
function supaSyncTimer() { useSheets_(); try { supaSync_(); } catch (e) { console.error('supaSync', e && e.stack); } try { planReviewPull_(); } catch (e) { console.error('planReviewPull', e && e.stack); } try { coachNotesPull_(); } catch (e) { console.error('coachNotesPull', e && e.stack); } }
function apiSupaInstallTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'supaSyncTimer') ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('supaSyncTimer').timeBased().everyMinutes(5).create();
  return true;
}

/** Run from the Apps Script editor (Run ▶): copies every table to Supabase, under the editor's own permissions. */
function supaImportAll() {
  useSheets_();
  var from = 0, out = [];
  while (from !== null) { var r = apiSupaImport({ from: from, count: 40, force: true }); out = out.concat(r.tables); from = r.next; }
  console.log(JSON.stringify(out));
  return out;
}
