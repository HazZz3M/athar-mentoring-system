/* The DB adapter the engine (Core.gs) uses on Supabase. Synchronous, like SheetDb: it works on tables already loaded
   into memory. Reaching something not loaded yet (a table, a session's saved page, the write lock) records what is
   needed and throws; the server loads it and runs the call again from the start. Writes are only collected here and
   applied by the server in one transaction once the call has finished. */
function PgDb(state, opts) {
  opts = opts || {};
  var HEAVY = { DB_Sessions: ['DraftJSON', 'UndoJSON'] };
  var lockDepth = 0;
  function need(n) { state.needs.push(n); var e = new Error('__NEED__ ' + JSON.stringify(n)); e.need = n; throw e; }
  function tbl(t) { var x = state.tables[t]; if (!x) need({ table: t }); return x; }
  // the columns stored when the table was first copied from the sheet, plus any added to the schema since (without this a new column was dropped silently)
  function keysOf(t) { var x = state.tables[t], own = SCHEMA[t] || []; if (!(x && x.keys && x.keys.length)) return own;
    if (!x.allKeys) x.allKeys = x.keys.concat(own.filter(function (k) { return x.keys.indexOf(k) < 0; })); return x.allKeys; }
  function pkKey(t) { return (state.pk && state.pk[t]) || (SCHEMA[t] || [])[0]; }
  function norm(t, row) {
    var o = {};
    keysOf(t).forEach(function (k) {
      var v = row[k];
      if (v === null || v === undefined) v = '';
      else if (NUMBER_FIELDS.indexOf(k) >= 0 && v !== '') { var n = Number(v); v = isNaN(n) ? String(v) : n; }
      else if (typeof v === 'boolean') v = v ? 'نعم' : 'لا';
      else if (typeof v !== 'number') v = String(v);
      if (typeof v === 'string' && v.length > 49000) v = v.slice(0, 49000);   // the sheet copy keeps at most 50,000 characters a cell
      o[k] = v;
    });
    return o;
  }
  function heavyLoaded(t, r) { return state.heavyAll[t] || (r.heavy !== undefined && r.heavy !== null); }
  function copy(t, r) {
    var o = {}, h = HEAVY[t] || [], ks = keysOf(t), hv = heavyLoaded(t, r);
    function put(k) {
      if (h.indexOf(k) < 0) { if (k in r.data) o[k] = r.data[k]; return; }
      if (hv) { o[k] = (r.heavy || {})[k]; if (o[k] === undefined) o[k] = ''; return; }
      Object.defineProperty(o, k, { enumerable: true, configurable: true,
        get: function () { need({ heavy: t, pk: r.pk }); },
        set: function (v) { Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true }); } });
    }
    ks.forEach(put);   // the columns in sheet order (Postgres keeps JSON keys in its own order)
    Object.keys(r.data).forEach(function (k) { if (!(k in o)) o[k] = r.data[k]; });
    h.forEach(function (k) { if (!(k in o)) put(k); });
    return o;
  }
  function requireLock(op, t) { if (!state.locked) need({ lock: true }); if (lockDepth === 0) throw AppError('خطأ داخلي: محاولة ' + op + ' في ' + t + ' بدون قفل.'); }
  function split(t, row) { var h = HEAVY[t] || [], d = {}, hv = {}; Object.keys(row).forEach(function (k) { if (h.indexOf(k) >= 0) hv[k] = row[k]; else d[k] = row[k]; }); return { d: d, h: hv }; }
  function find(t, key, val) { return tbl(t).rows.filter(function (x) { return x.data[key] === val; })[0]; }
  var api = {
    state: state,
    all: function (t) { return tbl(t).rows.map(function (r) { return copy(t, r); }); },
    lib: function (t) { var x = tbl(t); if (!x.plain) x.plain = x.rows.map(function (r) { return copy(t, r); }); return x.plain; },
    libVersion: function () { return state.kv.LIB_VERSION || '1'; },
    insert: function (t, rows) {
      if (!rows.length) return;
      requireLock('إضافة', t);
      var x = tbl(t), pk = pkKey(t);
      rows.forEach(function (r) {
        var n = norm(t, r), s = split(t, n), id = String(n[pk] || ''), rec = { pk: id, data: s.d, heavy: s.h };
        if (!id) throw AppError('خطأ داخلي: سجل بدون معرف في ' + t);
        x.rows.push(rec); state.writes.push({ op: 'ins', t: t, pk: id, data: s.d, heavy: s.h });
      });
    },
    update: function (t, key, val, patch) {
      requireLock('تعديل', t);
      var r = find(t, key, val);
      if (!r) throw AppError('لم يتم العثور على السجل ' + val + ' في ' + t);
      var ks = keysOf(t), p = {};
      Object.keys(patch).forEach(function (k) { if (ks.indexOf(k) >= 0) p[k] = patch[k]; });
      var n = norm(t, Object.assign({}, r.data, p)), s = split(t, n), dp = {}, hp = {};
      Object.keys(p).forEach(function (k) { if ((HEAVY[t] || []).indexOf(k) >= 0) hp[k] = s.h[k]; else dp[k] = s.d[k]; });
      Object.keys(dp).forEach(function (k) { r.data[k] = dp[k]; });
      if (Object.keys(hp).length) { r.heavy = Object.assign({}, r.heavy || {}, hp); }
      state.writes.push({ op: 'upd', t: t, pk: r.pk, data: dp, heavy: hp });
    },
    remove: function (t, key, val) {
      requireLock('حذف', t);
      var x = tbl(t), r = find(t, key, val); if (!r) return;
      x.rows = x.rows.filter(function (y) { return y !== r; });
      state.writes.push({ op: 'del', t: t, pk: r.pk });
    },
    removeWhere: function (t, pred) {
      requireLock('حذف', t);
      var x = tbl(t), gone = x.rows.filter(function (r) { return pred(copy(t, r)); });
      x.rows = x.rows.filter(function (r) { return gone.indexOf(r) < 0; });
      gone.forEach(function (r) { state.writes.push({ op: 'del', t: t, pk: r.pk }); });
      return gone.length;
    },
    withLock: function (fn) {
      if (!state.locked) need({ lock: true });
      lockDepth++; try { return fn(); } finally { lockDepth--; }
    },
    now: function () { return cairo_(opts.clock ? opts.clock() : new Date(), true); },
    today: function () { return cairo_(opts.clock ? opts.clock() : new Date(), false); },
    user: function () { return (typeof REQUEST_USER_ !== 'undefined' && REQUEST_USER_) || 'منتور (بدون اسم)'; },
    invalidate: function () {}
  };
  return api;
}
/** Wall-clock time in Cairo (where the program works), whatever the server's time zone. */
function cairo_(d, withTime) {
  var f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var p = {}; f.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  var ds = p.year + '-' + p.month + '-' + p.day;
  return withTime ? ds + ' ' + p.hour + ':' + p.minute : ds;
}
