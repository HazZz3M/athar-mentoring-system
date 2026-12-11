/**
 * Google Sheets implementation of the DB adapter.
 * Every table is a sheet: row 1 = Arabic labels, row 2 = technical keys, data from row 3.
 * Reads are cached for the duration of one server call.
 */
var SHEETDB_HEADER_ROWS = 2;

function getSpreadsheet_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (!ss) {
    var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    if (!id) throw AppError('لم يتم إعداد النظام بعد: افتح ملف Google Sheets وشغّل «إعداد النظام» من قائمة أثر.');
    ss = SpreadsheetApp.openById(id);
  }
  return ss;
}

function SheetDb_() {
  var ss = getSpreadsheet_();
  var tz = ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'Africa/Cairo';
  var cache = {};
  var sheets = {};
  var lockDepth = 0;
  function requireLock_(op, t) {   // every write must happen inside withLock (multi-user safety)
    if (lockDepth === 0) throw AppError('خطأ داخلي: محاولة ' + op + ' في ' + t + ' بدون قفل.');
  }
  function sheet(t) {
    if (!sheets[t]) { sheets[t] = ss.getSheetByName(t); if (!sheets[t]) throw AppError('الورقة غير موجودة: ' + t + ' — شغّل «إعداد النظام».'); }
    return sheets[t];
  }
  function fromCell(k, v, serial) {
    if (serial && typeof v === 'number' && (DATE_FIELDS.indexOf(k) >= 0 || TIMESTAMP_FIELDS.indexOf(k) >= 0)) {   // Sheets API serial date → wall-clock text
      var d = new Date(Math.round((v - 25569) * 86400000));
      var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
      var ds = d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
      return TIMESTAMP_FIELDS.indexOf(k) >= 0 ? ds + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) : ds;
    }
    if (v instanceof Date) {
      if (TIMESTAMP_FIELDS.indexOf(k) >= 0) return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
      return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    }
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
    if (typeof v === 'number') return NUMBER_FIELDS.indexOf(k) >= 0 ? v : String(v);
    return String(v);
  }
  function toCell(k, v) {
    if (v === null || v === undefined) return '';
    if (DATE_FIELDS.indexOf(k) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) { var p = String(v).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
    if (NUMBER_FIELDS.indexOf(k) >= 0) { if (v === '') return ''; var n = Number(v); return isNaN(n) ? String(v) : n; }
    if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
    var s = String(v);
    if (s.length > 49000) s = s.slice(0, 49000);   // Google Sheets cell limit is 50,000 characters
    return s;
  }
  /**
   * All DB_ tables in ONE Sheets API call (advanced service) instead of one read per sheet. Falls back to per-sheet reads.
   * Big internal JSON columns (SHEETDB_HEAVY: a saved page / undo data per session) are left out of that read — they grow
   * with every session and almost no call needs them. Their positions come from the header kept in the script cache;
   * the header row is read in the same batch, so a moved column is noticed and the table is simply re-read whole.
   * A heavy value is loaded (the whole column, in one read) the first time any row's value is used.
   */
  var batchTried = false;
  function heavyCols(t, keys) { var h = SHEETDB_HEAVY[t] || [], out = []; keys.forEach(function (k, j) { if (h.indexOf(k) >= 0) out.push(j); }); return out; }
  function colA1(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function preloadDb() {
    if (batchTried) return; batchTried = true;
    if (typeof Sheets === 'undefined' || !Sheets.Spreadsheets) return;
    var names = DB_TABLES.filter(function (t) { return !cache[t]; });
    if (!names.length) return;
    var hdr = hdrCacheGet_(), ranges = [], plan = [];
    names.forEach(function (t) {
      var keys = hdr && hdr[t], skip = keys ? heavyCols(t, keys) : [];
      if (!skip.length) { plan.push({ t: t, full: ranges.length }); ranges.push("'" + t + "'!A1:ZZ"); return; }
      var segs = [], from = 0;   // contiguous column runs between the heavy columns, data rows only
      skip.concat([keys.length]).forEach(function (c) { if (c > from) segs.push([from, c - 1]); from = c + 1; });
      var p = { t: t, keys: keys, skip: skip, head: ranges.length, segs: [] };
      ranges.push("'" + t + "'!A1:ZZ" + SHEETDB_HEADER_ROWS);
      segs.forEach(function (sg) { p.segs.push({ from: sg[0], at: ranges.length }); ranges.push("'" + t + "'!" + colA1(sg[0]) + (SHEETDB_HEADER_ROWS + 1) + ':' + colA1(sg[1])); });
      plan.push(p);
    });
    try {
      var resp = Sheets.Spreadsheets.Values.batchGet(ss.getId(), { ranges: ranges, valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
      var vr = resp.valueRanges || [], seen = {};
      plan.forEach(function (p) {
        if (p.full !== undefined) { cache[p.t] = build((vr[p.full] || {}).values || [], true); seen[p.t] = cache[p.t].keys; return; }
        var head = (vr[p.head] || {}).values || [], keys = (head[SHEETDB_HEADER_ROWS - 1] || []).map(function (k) { return String(k).trim(); });
        while (keys.length && !keys[keys.length - 1]) keys.pop();
        seen[p.t] = keys;
        if (keys.join('|') !== p.keys.join('|')) return;   // columns changed since cached → load() reads this table whole
        var n = 0, parts = p.segs.map(function (sg) { var v = (vr[sg.at] || {}).values || []; n = Math.max(n, v.length); return { from: sg.from, v: v }; });
        var all = head.slice(0, SHEETDB_HEADER_ROWS);
        for (var i = 0; i < n; i++) { var r = []; parts.forEach(function (pt) { var src = pt.v[i] || []; for (var j = 0; j < src.length; j++) r[pt.from + j] = src[j]; }); all.push(r); }
        cache[p.t] = build(all, true, p.skip, p.t);
      });
      var upd = false; names.forEach(function (t) { if (SHEETDB_HEAVY[t] && seen[t] && (!hdr || !hdr[t] || hdr[t].join('|') !== seen[t].join('|'))) { hdr = hdr || {}; hdr[t] = seen[t]; upd = true; } });
      if (upd) hdrCachePut_(hdr);
    } catch (e) { console.warn('batchGet failed, per-sheet reads', e && e.message); }
  }
  /** Loads the left-out heavy columns of table t for every row (one read), then the getters return plain values. */
  function loadHeavy(t) {
    var c = cache[t]; if (!c || !c.lazy) return;
    var cols = c.lazy, sh = sheet(t), last = sh.getLastRow(), byRow = {}, lo = Math.min.apply(null, cols), hi = Math.max.apply(null, cols);
    c.lazy = null;
    if (last > SHEETDB_HEADER_ROWS) {
      var vals = sh.getRange(SHEETDB_HEADER_ROWS + 1, lo + 1, last - SHEETDB_HEADER_ROWS, hi - lo + 1).getValues();
      vals.forEach(function (r, i) { byRow[i + SHEETDB_HEADER_ROWS + 1] = r; });
    }
    c.rows.forEach(function (o) {
      var r = byRow[o._row] || [];
      cols.forEach(function (j) { var k = c.keys[j]; if (o.__lazy && o.__lazy[k]) { delete o[k]; o[k] = fromCell(k, r[j - lo]); } });
      delete o.__lazy;
    });
  }
  function lazyProp(o, t, k) {
    o.__lazy = o.__lazy || {}; o.__lazy[k] = true;
    Object.defineProperty(o, k, { enumerable: true, configurable: true,
      get: function () { loadHeavy(t); return o.__lazy && o.__lazy[k] ? '' : o[k]; },
      set: function (v) { delete o[k]; o[k] = v; if (o.__lazy) delete o.__lazy[k]; } });
  }
  function build(all, serial, lazyCols, t) {
    var keys = (all[SHEETDB_HEADER_ROWS - 1] || []).map(function (k) { return String(k).trim(); });
    while (keys.length && !keys[keys.length - 1]) keys.pop();
    var rows = [], tn = t;
    all.slice(SHEETDB_HEADER_ROWS).forEach(function (r, i) {
      if (r[0] === '' || r[0] === null || r[0] === undefined) return;
      var o = { _row: i + SHEETDB_HEADER_ROWS + 1 };
      keys.forEach(function (k, j) { if (!k) return; if (lazyCols && lazyCols.indexOf(j) >= 0) lazyProp(o, tn, k); else o[k] = fromCell(k, r[j], serial); });
      rows.push(o);
    });
    return { keys: keys, rows: rows, lazy: lazyCols && lazyCols.length ? lazyCols : null };
  }
  function load(t) {   // ONE read per table (or one batch for all DB_ tables): row 2 = keys, data from row 3
    if (cache[t]) return cache[t];
    if (/^DB_/.test(t)) { preloadDb(); if (cache[t]) return cache[t]; }
    var sh = sheet(t);
    var all = sh.getDataRange().getValues();
    var keys = (all[SHEETDB_HEADER_ROWS - 1] || []).map(function (k) { return String(k).trim(); });
    while (keys.length && !keys[keys.length - 1]) keys.pop();
    var rows = [];
    if (all.length > SHEETDB_HEADER_ROWS) {
      var vals = all.slice(SHEETDB_HEADER_ROWS);
      vals.forEach(function (r, i) {
        if (r[0] === '' || r[0] === null) return;
        var o = { _row: i + SHEETDB_HEADER_ROWS + 1 };
        keys.forEach(function (k, j) { if (k) o[k] = fromCell(k, r[j]); });
        rows.push(o);
      });
    }
    cache[t] = { keys: keys, rows: rows };
    return cache[t];
  }
  function strip(r) {   // a copy without _row; a heavy value not loaded yet stays lazy in the copy too
    var o = {};
    Object.keys(r).forEach(function (k) {
      if (k === '_row' || k === '__lazy') return;
      if (r.__lazy && r.__lazy[k]) Object.defineProperty(o, k, { enumerable: true, configurable: true, get: function () { return r[k]; }, set: function (v) { delete o[k]; o[k] = v; } });
      else o[k] = r[k];
    });
    return o;
  }
  /** Library tables change rarely: kept in the script cache (refreshed on any edit of a LIB_ sheet, on setup, or after 6 h). */
  function libTables(list) {
    var ver = libVersion_(), key = 'athar_lib_' + ver, hit = libCacheGet_(key);
    if (hit) { list.forEach(function (t) { if (hit[t]) cache[t] = { keys: hit[t].keys, rows: hit[t].rows.map(function (r) { var o = {}; hit[t].keys.forEach(function (k, j) { if (k) o[k] = r[j]; }); return o; }) }; }); return hit; }
    var out = {};
    try {   // cache miss: all library sheets in one Sheets API call instead of one read per sheet
      if (typeof Sheets !== 'undefined' && Sheets.Spreadsheets) {
        var need = list.filter(function (t) { return !cache[t] && ss.getSheetByName(t); });
        if (need.length) {
          var resp = Sheets.Spreadsheets.Values.batchGet(ss.getId(), { ranges: need.map(function (t) { return "'" + t + "'!A1:ZZ"; }), valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
          (resp.valueRanges || []).forEach(function (vr, i) { cache[need[i]] = build(vr.values || [], true); });
        }
      }
    } catch (e) { console.warn('library batchGet failed', e && e.message); }
    list.forEach(function (t) { try { var c = load(t); out[t] = { keys: c.keys, rows: c.rows.map(function (o) { return c.keys.map(function (k) { return k ? o[k] : ''; }); }) }; } catch (e) { out[t] = { keys: [], rows: [] }; } });
    // the library sheets changed without the edit trigger (pasted by a script, another file…): a new version, so every browser reloads it
    try {
      var P = PropertiesService.getScriptProperties(), fp = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(out), Utilities.Charset.UTF_8)), old = P.getProperty('LIB_FP');
      if (old !== fp) { P.setProperty('LIB_FP', fp); if (old) { invalidateLibCache_(); key = 'athar_lib_' + libVersion_(); } }
    } catch (e) { console.warn('library fingerprint', e && e.message); }
    libCachePut_(key, out);
    return out;
  }
  return {
    libTables: libTables,
    libVersion: function () { return libVersion_(); },
    all: function (t) { return load(t).rows.map(strip); },
    lib: function (t) { return load(t).rows.map(strip); },
    insert: function (t, rows) {
      if (!rows.length) return;
      requireLock_('إضافة', t);
      var c = load(t), sh = sheet(t);
      var start = Math.max(sh.getLastRow(), SHEETDB_HEADER_ROWS) + 1;
      var vals = rows.map(function (r) { return c.keys.map(function (k) { return toCell(k, r[k]); }); });
      sh.getRange(start, 1, vals.length, c.keys.length).setValues(vals);
      rows.forEach(function (r, i) { var o = { _row: start + i }; c.keys.forEach(function (k, j) { o[k] = fromCell(k, vals[i][j]); }); c.rows.push(o); });
    },
    update: function (t, key, val, patch) {
      requireLock_('تعديل', t);
      var c = load(t), sh = sheet(t);
      var r = c.rows.filter(function (x) { return x[key] === val; })[0];
      if (!r) throw AppError('لم يتم العثور على السجل ' + val + ' في ' + t);
      Object.keys(patch).forEach(function (k) { if (c.keys.indexOf(k) >= 0) r[k] = patch[k]; });
      var vals = [c.keys.map(function (k) { return toCell(k, r[k]); })];
      sh.getRange(r._row, 1, 1, c.keys.length).setValues(vals);
    },
    remove: function (t, key, val) {   // used only for discarding an unsaved draft session
      requireLock_('حذف', t);
      var c = load(t), sh = sheet(t);
      var r = c.rows.filter(function (x) { return x[key] === val; })[0];
      if (!r) return;
      sh.deleteRow(r._row);
      delete cache[t];
    },
    /** Deletes every row of t matching pred (bottom-up, so row numbers stay valid). Used to reopen a saved session. */
    removeWhere: function (t, pred) {
      requireLock_('حذف', t);
      var c = load(t), sh = sheet(t);
      var rows = c.rows.filter(pred).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
      rows.forEach(function (n) { sh.deleteRow(n); });
      delete cache[t];
      return rows.length;
    },
    /**
     * Serialises every write across all users (~20 mentors at once).
     * On entry the read cache is dropped so that IDs, row numbers and statuses are re-read
     * AFTER the lock is held — otherwise two users could read the same "last ID" or write
     * to a row that moved. Nested calls (a locked function calling another) reuse the lock.
     */
    withLock: function (fn) {
      if (lockDepth > 0) { lockDepth++; try { return fn(); } finally { lockDepth--; } }
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(45000)) throw AppError('النظام مشغول بحفظ آخر؛ حاول مرة أخرى بعد لحظات.');
      lockDepth = 1; cache = {}; batchTried = false;
      try { var res = fn(); SpreadsheetApp.flush(); return res; } finally { lockDepth = 0; lock.releaseLock(); }
    },
    now: function () { return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'); },
    today: function () { return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'); },
    user: function () { if (typeof WEB_REQUEST_ !== 'undefined' && WEB_REQUEST_) return REQUEST_USER_ || 'منتور (بدون اسم)';
      try { return Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || ''; } catch (e) { return ''; } },
    invalidate: function (t) { if (t) delete cache[t]; else { cache = {}; batchTried = false; } }
  };
}

/* ---------------- heavy columns: read only when used ---------------- */
var SHEETDB_HEAVY = { DB_Sessions: ['DraftJSON', 'UndoJSON'] };
function hdrCacheGet_() { try { var v = CacheService.getScriptCache().get('athar_hdr_v1'); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function hdrCachePut_(h) { try { CacheService.getScriptCache().put('athar_hdr_v1', JSON.stringify(h), 21600); } catch (e) { /* optimisation only */ } }

/* ---------------- library cache (CacheService: ≤100 KB per value → chunked) ---------------- */
function libVersion_() {
  var props = PropertiesService.getScriptProperties(), v = props.getProperty('LIB_VERSION');
  if (!v) { v = String(Date.now()); props.setProperty('LIB_VERSION', v); }
  return v + '-t3';   // bump the suffix when the shape of the library changes, so server and browser caches reload
}
function libCacheHas_(ver) { try { return !!CacheService.getScriptCache().get('athar_lib_' + ver + ':n'); } catch (e) { return true; } }
function invalidateLibCache_() { PropertiesService.getScriptProperties().setProperty('LIB_VERSION', String(Date.now())); }
function libCacheGet_(key) {
  try {
    var c = CacheService.getScriptCache(), n = +c.get(key + ':n');
    if (!n) return null;
    var ks = []; for (var i = 0; i < n; i++) ks.push(key + ':' + i);
    var got = c.getAll(ks), parts = [];
    for (var j = 0; j < n; j++) { if (got[ks[j]] === undefined || got[ks[j]] === null) return null; parts.push(got[ks[j]]); }
    return JSON.parse(parts.join(''));
  } catch (e) { return null; }
}
function libCachePut_(key, obj) {
  try {
    var s = JSON.stringify(obj), size = 25000, map = {}, n = Math.ceil(s.length / size);   // 25k chars ≤ 100 KB even for 3-byte Arabic UTF-8
    for (var i = 0; i < n; i++) map[key + ':' + i] = s.substr(i * size, size);
    var c = CacheService.getScriptCache(); c.putAll(map, 21600); c.put(key + ':n', String(n), 21600);
  } catch (e) { /* cache is an optimisation only */ }
}
