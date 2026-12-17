/* The few Apps Script services the engine uses, on Supabase. Script properties and the script cache live in the kv
   table (loaded with every request into state.kv, changes written back after the call). */
var CURRENT_ = null;   // the request being run (set by runApi_)
var PropertiesService = { getScriptProperties: function () { return {
  getProperty: function (k) { var v = CURRENT_.kv[k]; return v === undefined ? null : v; },
  setProperty: function (k, v) { CURRENT_.kv[k] = String(v); CURRENT_.kvWrites[k] = { val: String(v), ttl: null }; return this; },
  deleteProperty: function (k) { delete CURRENT_.kv[k]; CURRENT_.kvWrites[k] = { val: null }; return this; } }; } };
var CacheService = { getScriptCache: function () { return {
  get: function (k) { var v = CURRENT_.kv['cache:' + k]; return v === undefined ? null : v; },
  put: function (k, v, ttl) { CURRENT_.kv['cache:' + k] = String(v); CURRENT_.kvWrites['cache:' + k] = { val: String(v), ttl: ttl || 600 }; },
  remove: function (k) { delete CURRENT_.kv['cache:' + k]; CURRENT_.kvWrites['cache:' + k] = { val: null }; } }; } };
var LockService = { getScriptLock: function () { return { tryLock: function () { return true; }, waitLock: function () {}, releaseLock: function () {} }; } };
var Session = { getScriptTimeZone: function () { return 'Africa/Cairo'; }, getActiveUser: function () { return { getEmail: function () { return ''; } }; },
  getEffectiveUser: function () { return { getEmail: function () { return ''; } }; } };
var Utilities = {
  DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
  computeDigest: function (alg, s) { return HOST_.sha256Bytes(String(s)).map(function (b) { return b > 127 ? b - 256 : b; }); },
  getUuid: function () { return HOST_.uuid(); },
  sleep: function () {},
  base64Encode: function (x) { return HOST_.b64(x); },
  formatDate: function (d, tz, fmt) {
    var t = cairo_(d, true);   // 'yyyy-MM-dd HH:mm'
    if (fmt === 'yyyy-MM-dd') return t.slice(0, 10);
    if (fmt === 'yyyy-MM-dd HH:mm') return t;
    return t;
  }
};
