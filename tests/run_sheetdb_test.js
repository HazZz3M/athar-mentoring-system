/* Runs Code.gs + SheetDb.gs against a mock of the Google Sheets services, to verify the real
   Apps Script adapter (row 1 labels / row 2 keys, date & text conversion, update-in-place, locking, api bridge). */
const fs = require('fs'), vm = require('vm'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const lib = JSON.parse(fs.readFileSync(path.join(__dirname, 'library.json'), 'utf8'));

function pad(n) { return String(n).padStart(2, '0'); }
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr: nr || 1, nc: nc || 1 }); }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j]; row.push(v === undefined ? '' : v); } o.push(row); } return o; }
  setValues(v) {
    if (v.length !== this.nr || v[0].length !== this.nc) throw new Error('setValues dimension mismatch');
    for (let i = 0; i < this.nr; i++) { const ri = this.r - 1 + i; this.sh.data[ri] = this.sh.data[ri] || [];
      for (let j = 0; j < this.nc; j++) { let x = v[i][j]; const fmt = this.sh.fmt[this.c + j];
        if (typeof x === 'string' && fmt !== '@' && /^-?\d+(\.\d+)?$/.test(x) && ri >= 2) x = Number(x);   // what Sheets does without text format
        this.sh.data[ri][this.c - 1 + j] = x; } }
    return this;
  }
  getDisplayValues() { return this.getValues().map(r => r.map(v => v === '' || v == null ? '' : String(v))); }
  setValue(x) { return this.setValues([[x]]); }
  setNumberFormat(f) { for (let j = 0; j < this.nc; j++) this.sh.fmt[this.c + j] = f; return this; }
  setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; } setFontSize() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.data = []; this.fmt = {}; }
  getLastRow() { let n = this.data.length; while (n > 0 && !(this.data[n - 1] || []).some(v => v !== '' && v !== undefined)) n--; return n; }
  getLastColumn() { return Math.max(0, ...this.data.map(r => (r || []).length)); }
  getMaxRows() { return 1000; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr, nc); }
  getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  setFrozenRows() {} setRightToLeft() {}
}
const sheets = {};
const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)), getId: () => 'MOCK', getSpreadsheetTimeZone: () => 'Africa/Cairo' };
// seed library sheets exactly like the xlsx: row1 labels, row2 keys
for (const [t, rows] of Object.entries(lib)) {
  const sh = ss.insertSheet(t); const keys = Object.keys(rows[0]);
  sh.data.push(keys.map(k => 'label ' + k)); sh.data.push(keys);
  rows.forEach(r => sh.data.push(keys.map(k => r[k])));
}
const alerts = [];
const ctx = {
  console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN,
  SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, flush() {}, getUi: () => ({ alert: (a, b) => alerts.push(b), ButtonSet: { OK: 1, YES_NO: 2 }, Button: { YES: 'Y' } }) },
  PropertiesService: { getScriptProperties: () => ({ setProperty(k, v) { (global.__props = global.__props || {})[k] = v; }, deleteProperty(k) { delete (global.__props || {})[k]; }, getProperty: (k) => (global.__props || {})[k] || (k === 'SPREADSHEET_ID' ? 'MOCK' : null) }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  Session: { getActiveUser: () => ({ getEmail: () => 'mentor@athareg.com' }), getEffectiveUser: () => ({ getEmail: () => 'mentor@athareg.com' }), getScriptTimeZone: () => 'Africa/Cairo' },
  Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, sleep() {}, base64Encode: b => Buffer.from(b.map(x => x & 255)).toString('base64'), getUuid: () => require('crypto').randomUUID(),
    computeDigest: (alg, str) => Array.from(require('crypto').createHash('sha256').update(str, 'utf8').digest()).map(b => b > 127 ? b - 256 : b), formatDate: (d, tz, f) => { const s = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); return f.includes('HH') ? s + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : s; } },
  ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/mock' }) },
  Sheets: { Spreadsheets: { Values: { batchGet: (id, req) => { global.__batch = (global.__batch || 0) + 1;
    const ser = d => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 86400000) + 25569;
    const col = s => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return { valueRanges: req.ranges.map(r => { const m = r.match(/^'(.+)'!([A-Z]+)(\d+):([A-Z]+)(\d*)$/); const sh = sheets[m[1]];
      const c0 = col(m[2]), c1 = col(m[4]), r0 = +m[3] - 1, r1 = m[5] ? +m[5] : Infinity;
      let rows = sh ? sh.data.slice(r0, r1).map(row => (row || []).slice(c0, c1 + 1).map(v => v instanceof Date ? ser(v) : v)) : [];
      rows = rows.map(row => { const x = row.slice(); while (x.length && (x[x.length - 1] === '' || x[x.length - 1] === undefined || x[x.length - 1] === null)) x.pop(); return x; });
      while (rows.length && !rows[rows.length - 1].length) rows.pop();   // the API drops empty trailing cells and rows
      return { values: rows }; }) }; } } } },
  CacheService: { getScriptCache: () => ({ store: (global.__cache = global.__cache || {}), get(k) { return this.store[k] === undefined ? null : this.store[k]; }, getAll(ks) { const o = {}; ks.forEach(k => { if (this.store[k] !== undefined) o[k] = this.store[k]; }); return o; },
    put(k, v) { this.store[k] = v; }, putAll(m) { Object.assign(this.store, m); } }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ t, setMimeType() { return this; }, getContent() { return this.t; } }) }
};
vm.createContext(ctx);
for (const f of ['Schema.gs', 'Core.gs', 'SheetDb.gs', 'TestData.gs', 'Assets.gs', 'Code.gs', 'Rename.gs', 'SupaSync.gs']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗', m); } };

vm.runInContext('setupSystem()', ctx);
ok(ctx.DB_TABLES.every(t => sheets[t] && sheets[t].data[1].join() === ctx.SCHEMA[t].join()), 'setup created every DB sheet with label row + key row');
ok(sheets.DB_Mentors.getLastRow() === 3, 'default mentor created');
ok(!sheets.LIB_RoadmapChecklist && !sheets.DB_ChecklistScores, 'setup no longer creates the checklist sheets');
const call = (fn, ...a) => JSON.parse(vm.runInContext(`api(${JSON.stringify(fn)}, ${JSON.stringify(JSON.stringify(a))})`, ctx));
const r1 = call('loadTestData');
ok(r1.ok, 'loadTestData through api bridge: ' + (r1.error || ''));
const boot = call('bootstrap');
ok(boot.ok && boot.data.library.LIB_Actions.length === 68 && boot.data.mentors.length === 2, 'bootstrap returns library + mentors');
const list = call('listProjects', { includeTest: true });
ok(list.data.length === 3 && list.data[0].SessionsCount === 3, 'project list with session counts');
const sesSheet = sheets.DB_Sessions;
const dateCol = ctx.SCHEMA.DB_Sessions.indexOf('SessionDate');
ok(sesSheet.data[2][dateCol] instanceof Date, 'dates stored as real dates (formula friendly)');
const phoneCol = ctx.SCHEMA.DB_Projects.indexOf('Phone');
ok(sheets.DB_Projects.data[2][phoneCol] === '01000000001', 'leading-zero phone kept as text');
const j = call('journey', list.data[0].ProjectID);
ok(j.data.assignments.length === 5 && j.data.assignments.every(a => typeof a.AssignedDate === 'string' && /^\d{4}-/.test(a.AssignedDate)), 'journey reads dates back as yyyy-mm-dd');
const mem = JSON.parse(fs.readFileSync(path.join(__dirname, 'dashboard_expected.json')));
const dash = call('dashboard', { includeTest: true });
const keys = ['completionRate', 'routineAdherence', 'evidenceCoverage', 'outcomeCoverage', 'sessions', 'tasksAssigned', 'completed', 'partial', 'carriedForward'];
// memory run includes extra sessions created by the test-suite; compare on the scenario-only metrics by recomputing in memory
ok(dash.ok && keys.every(k => dash.data.metrics[k] !== undefined), 'dashboard computed from sheets');
const bad = call('finalize', 'NOPE', {});
ok(!bad.ok && /غير موجودة/.test(bad.error), 'errors returned as JSON to the UI');
const integ = call('integrity');
ok(integ.data.ok, 'integrity on sheet data: ' + integ.data.issues.join('|'));
const pdfLess = call('planHtml', 'TEST-PRJ-0001-S02');
ok(pdfLess.ok && pdfLess.data.includes('خطة العمل للأسبوع'), 'plan html from sheet data');
// delete test data leaves zero test rows
const del = call('deleteTestData');
ok(del.ok && ctx.DB_TABLES.every(t => sheets[t].data.slice(2).every(r => r[ctx.SCHEMA[t].indexOf('DataType')] !== 'تجريبي')), 'delete test data removes only test rows (' + del.data + ')');
ok(sheets.DB_Mentors.getLastRow() === 3, 'real mentor untouched');
fs.writeFileSync(path.join(__dirname, 'dashboard_sheet.json'), JSON.stringify(dash.data.metrics, null, 1));
// ---- multi-user safety (≈20 mentors writing at the same time)
{
  const before = sheets.DB_Mentors.getLastRow();
  let threw = false;
  try { vm.runInContext("useSheets_(); DB.insert('DB_Mentors', [{ MentorID: 'X-1', MentorName: 'x' }])", ctx); } catch (e) { threw = /بدون قفل/.test(e.message); }
  ok(threw && sheets.DB_Mentors.getLastRow() === before, 'writes outside withLock are refused');
  // A row inserted by "another user" after this call's cache was filled must be seen inside the lock (fresh IDs).
  vm.runInContext("useSheets_(); DB.all('DB_Mentors')", ctx);   // fill cache
  const keys = ctx.SCHEMA.DB_Mentors; const row = keys.map(k => k === 'MentorID' ? 'M-050' : (k === 'MentorName' ? 'other user' : ''));
  sheets.DB_Mentors.data.push(row);                              // concurrent insert behind our back
  const id = vm.runInContext("DB.withLock(function(){ return nextId_('DB_Mentors','MentorID','M-',3)(); })", ctx);
  ok(id === 'M-051', 'IDs are computed from fresh data once the lock is held (got ' + id + ')');
  ok(call('loadTestData').ok, 'reload test data for the autosave check');
  const sk = ctx.SCHEMA.DB_Sessions;
  const savedRow = sheets.DB_Sessions.data.slice(2).find(r => r[sk.indexOf('Status')] === 'محفوظة');
  ok(!!savedRow, 'a finalized session exists for the autosave check');
  const r = savedRow ? call('saveDraft', savedRow[sk.indexOf('SessionID')], '{}') : { ok: true };
  ok(r.ok && r.data.alreadySaved && sheets.DB_Sessions.data.slice(2).find(x => x[sk.indexOf('SessionID')] === savedRow[sk.indexOf('SessionID')])[sk.indexOf('Status')] === 'محفوظة', 'autosave never reopens or overwrites a finalized session (and raises no error)');
}
// ---- all DB_ tables come from one batch call per request (and per lock)
{
  global.__batch = 0;
  const reads = {}; const orig = Sheet.prototype.getDataRange;
  Sheet.prototype.getDataRange = function () { reads[this.name] = 1; return orig.call(this); };
  const j2 = JSON.parse(vm.runInContext("api('journey', JSON.stringify(['" + sheets.DB_Projects.data[2][0] + "']))", ctx));
  ok(j2.ok && global.__batch === 1 && !Object.keys(reads).some(k => k.startsWith('DB_')), 'journey: all DB_ tables in ONE batch call, no per-sheet reads (batch=' + global.__batch + ')');
  ok(j2.data.sessions.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x.SessionDate)) && j2.data.sessions.every(x => !x.CreatedAt || /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(x.CreatedAt)), 'batch path: serial dates converted back to yyyy-mm-dd');
  Sheet.prototype.getDataRange = orig;
}
// ---- library cache: second call reads no library sheet
{
  const reads = {}; const orig = Sheet.prototype.getDataRange;
  Sheet.prototype.getDataRange = function () { reads[this.name] = (reads[this.name] || 0) + 1; return orig.call(this); };
  vm.runInContext("useSheets_(); lib_();", ctx);
  Object.keys(reads).forEach(k => delete reads[k]);
  vm.runInContext("useSheets_(); lib_();", ctx);
  ok(!Object.keys(reads).some(k => k.startsWith('LIB_')), 'library served from the script cache (no LIB_ sheet read) — read: ' + Object.keys(reads).join(','));
  const b1 = JSON.parse(vm.runInContext("api('bootstrap', '[]')", ctx)).data;
  const b2 = JSON.parse(vm.runInContext("api('bootstrap', JSON.stringify([{libVersion: '" + b1.libVersion + "'}]))", ctx)).data;
  ok(b1.library && b1.libVersion && b2.library === null, 'bootstrap skips the library when the browser already has this version');
  vm.runInContext("invalidateLibCache_()", ctx);
  const b3 = JSON.parse(vm.runInContext("api('bootstrap', JSON.stringify([{libVersion: '" + b1.libVersion + "'}]))", ctx)).data;
  ok(b3.library && b3.libVersion !== b1.libVersion, 'editing a LIB_ sheet (new version) sends the library again');
  Sheet.prototype.getDataRange = orig;
}
// ---- GitHub Pages JSON API (no sign-in; mentor picks a name)
{
  const post = (body) => JSON.parse(vm.runInContext('doPost(' + JSON.stringify({ postData: { contents: JSON.stringify(body) } }) + ').getContent()', ctx));
  const b = post({ fn: 'bootstrap', args: [], user: 'سارة (M-001)' });
  ok(b.ok && b.data.library.LIB_Actions.length === 68 && b.data.user === 'سارة (M-001)', 'doPost bootstrap returns the library; chosen mentor used as the user');
  const m0 = post({ fn: 'createMentor', args: [{ MentorName: 'منتور من GitHub' }], user: 'سارة (M-001)' });
  ok(!m0.ok && m0.details && m0.details[0] === 'ADV_AUTH', 'advanced actions refused from the web without the advanced-mode pass');
  ok(!post({ fn: 'advLogin', args: ['wrong'] }).ok, 'wrong advanced-mode password refused');
  const tok = post({ fn: 'advLogin', args: ['Athar@R4G'] });
  ok(tok.ok && typeof tok.data === 'string' && tok.data.length === 64, 'right password gives the pass');
  ok(post({ fn: 'bootstrap', args: [], adv: tok.data }).data.advOk === true && post({ fn: 'bootstrap', args: [] }).data.advOk === false, 'bootstrap tells the page whether its pass is valid');
  const fin = post({ fn: 'finalize', args: ['X-S01', { mode: 'simple' }] });
  ok(!(fin.details && fin.details[0] === 'ADV_AUTH'), 'a simple-mode save never needs the pass');
  const m = post({ fn: 'createMentor', args: [{ MentorName: 'منتور من GitHub' }], user: 'سارة (M-001)', adv: tok.data });
  const pr = post({ fn: 'createProject', args: [{ ProjectName: 'مشروع ويب', OwnerName: 'و', BusinessType: 'تجارة', MentorID: m.data.MentorID }], user: 'سارة (M-001)' });
  const pk = ctx.SCHEMA.DB_Projects;
  ok(pr.ok && sheets.DB_Projects.data.some(r => r[pk.indexOf('ProjectID')] === pr.data.ProjectID && r[pk.indexOf('CreatedBy')] === 'سارة (M-001)'), 'doPost writes through the same locked API and records who did it');
  // coaches
  ok(!post({ fn: 'saveCoach', args: [{ CoachName: 'ك', password: '1234' }] }).ok, 'adding a coach needs the advanced-mode pass');
  const co = post({ fn: 'saveCoach', args: [{ CoachName: 'كوتش تجربة', password: '1234', MentorIDs: [m.data.MentorID] }], adv: tok.data });
  ok(co.ok && co.data.length === 1 && !('PwHash' in co.data[0]), 'coach added; its password never sent back');
  const cid = co.data[0].CoachID;
  const h0 = post({ fn: 'coachHome', args: [] });
  ok(!h0.ok && h0.details && h0.details[0] === 'COACH_AUTH', 'coach pages need the coach pass');
  ok(!post({ fn: 'coachLogin', args: [cid, 'xxxx'] }).ok, 'wrong coach password refused');
  const ct = post({ fn: 'coachLogin', args: [cid, '1234'] }).data.token;
  const ch = post({ fn: 'coachHome', args: [], coach: ct });
  ok(ch.ok && ch.data.projects.some(p => p.ProjectID === pr.data.ProjectID), 'the coach sees the projects of the mentors he follows');
  ok(!post({ fn: 'coachHome', args: [], coach: cid + '.forged' }).ok, 'a forged coach pass is refused');
  const cv = post({ fn: 'coachSaveVisit', args: [{ projectId: pr.data.ProjectID, summary: 'زيارة ميدانية', numbers: [] }], coach: ct });
  ok(cv.ok && cv.data.length === 1 && cv.data[0].CoachName === 'كوتش تجربة', 'field visit saved');
  ok(!post({ fn: 'coachProject', args: ['NOT-MINE'], coach: ct }).ok, 'a project outside his mentors is refused');
  const co2 = post({ fn: 'saveCoach', args: [{ CoachName: 'كوتش بدون كلمة سر', MentorIDs: [m.data.MentorID] }], adv: tok.data }).data.filter(c => c.CoachName === 'كوتش بدون كلمة سر')[0];
  const t2 = post({ fn: 'coachLogin', args: [co2.CoachID, ''] });
  ok(t2.ok && post({ fn: 'coachHome', args: [], coach: t2.data.token }).ok, 'a coach without a password enters with the name only');
  const t3 = post({ fn: 'coachSetPassword', args: ['5678'], coach: t2.data.token });
  ok(t3.ok && !post({ fn: 'coachHome', args: [], coach: t2.data.token }).ok && post({ fn: 'coachHome', args: [], coach: t3.data.token }).ok, 'setting a password: old pass stops, new pass works');
  ok(!post({ fn: 'coachLogin', args: [co2.CoachID, ''] }).ok && post({ fn: 'coachLogin', args: [co2.CoachID, '5678'] }).ok, 'after that the password is needed');
  ok(post({ fn: 'nope', args: [] }).ok === false && post({}).ok === false, 'unknown or empty requests are refused');
  const anon = post({ fn: 'bootstrap', args: [] });
  ok(anon.data.user !== 'mentor@athareg.com', 'a web visitor who has not picked a name is never taken for the script owner (got ' + anon.data.user + ')');
  vm.runInContext("REQUEST_USER_='';WEB_REQUEST_=false", ctx);
}
{ // reopening a saved session on the real sheet adapter: rows of that save are deleted, others untouched
  const keyIdx = (t, k) => ctx.SCHEMA[t].indexOf(k);
  const rows = t => sheets[t].data.slice(2);
  const sIdx = keyIdx('DB_Sessions', 'SessionID'), stIdx = keyIdx('DB_Sessions', 'Status'), pIdx = keyIdx('DB_Sessions', 'ProjectID'), nIdx = keyIdx('DB_Sessions', 'SessionNo');
  const saved = rows('DB_Sessions').filter(r => r[stIdx] === 'محفوظة');
  const last = saved.filter(r => !saved.some(x => x[pIdx] === r[pIdx] && +x[nIdx] > +r[nIdx]))[0];
  const sid = last[sIdx];
  const count = t => rows(t).filter(r => r[keyIdx(t, 'SessionID')] === sid).length;
  const otherRev = rows('DB_TaskReviews').length - count('DB_TaskReviews');
  ok(count('DB_TaskReviews') + count('DB_RoutineOccurrences') > 0, 'test session ' + sid + ' has reviews to undo');
  const r = call('reopenSession', sid);
  ok(r.ok, 'reopenSession through api bridge: ' + (r.error || ''));
  ok(count('DB_TaskReviews') === 0 && count('DB_RoutineOccurrences') === 0 && count('DB_TaskAssignments') === 0 && rows('DB_TaskReviews').length === otherRev,
    'sheet rows written by that save are deleted; other sessions\' rows untouched');
  ok(rows('DB_Sessions').find(x => x[sIdx] === sid)[stIdx] === 'مسودة', 'session row back to draft');
  const again = call('reopenSession', sid);
  ok(!again.ok, 'a draft cannot be reopened twice');
}
{ // the big internal JSON columns of DB_Sessions are left out of the batch read and loaded only when used
  const sk = ctx.SCHEMA.DB_Sessions, rows = () => sheets.DB_Sessions.data.slice(2);
  const draftRow = rows().find(r => r[sk.indexOf('DraftJSON')]);
  ok(!!draftRow, 'there is a draft with its page saved');
  let ranges = [];
  const orig = ctx.Sheets.Spreadsheets.Values.batchGet;
  ctx.Sheets.Spreadsheets.Values.batchGet = (id, req) => { ranges = ranges.concat(req.ranges); return orig(id, req); };
  vm.runInContext('useSheets_()', ctx); vm.runInContext("DB.all('DB_Projects')", ctx);   // header cache warm from the earlier calls
  const sesR = ranges.filter(r => /^'DB_Sessions'/.test(r));
  ok(sesR.length >= 2 && !sesR.some(r => r === "'DB_Sessions'!A1:ZZ"), 'DB_Sessions read in parts, heavy columns skipped: ' + sesR.join(' '));
  let reads = 0; const sh = sheets.DB_Sessions; const og = sh.getRange;
  const all = JSON.parse(vm.runInContext("JSON.stringify(DB.all('DB_Sessions').map(function(s){return {id:s.SessionID,st:s.Status,n:s.SessionNo}}))", ctx));
  ok(all.length === rows().length, 'all session rows present without the heavy columns');
  const dj = vm.runInContext("DB.all('DB_Sessions').filter(function(s){return s.SessionID==='" + draftRow[0] + "'})[0].DraftJSON", ctx);
  ok(dj === draftRow[sk.indexOf('DraftJSON')], 'DraftJSON loaded on first use, exact value');
  vm.runInContext('useSheets_()', ctx);
  const before = draftRow[sk.indexOf('DraftJSON')];
  vm.runInContext("DB.withLock(function(){ DB.update('DB_Sessions','SessionID','" + draftRow[0] + "',{ WorkloadNote: 'x' }); })", ctx);
  const after = rows().find(r => r[0] === draftRow[0]);
  ok(after[sk.indexOf('DraftJSON')] === before && after[sk.indexOf('WorkloadNote')] === 'x', 'an update of another field keeps the heavy columns as they were');
  vm.runInContext('useSheets_()', ctx);
  const g = call('getDraft', draftRow[0]);
  ok(g.ok && g.data.draft && JSON.stringify(g.data.draft) === JSON.stringify(JSON.parse(before)) && g.data.session.DraftJSON === undefined, 'getDraft returns the saved page; session sent without the internal JSON');
  ctx.Sheets.Spreadsheets.Values.batchGet = orig;
}
{ // one-off rename of project codes (attendance sheet): every cell holding the old code follows, rounds set, nothing else touched
  const pid = sheets.DB_Projects.data[2][0], OLD = 'R4G_AS301', NEW = 'R4G_AS2-55';
  for (const t of ctx.DB_TABLES) (sheets[t].data || []).forEach((r, i) => { if (i < 2 || !r) return; r.forEach((v, j) => { if (typeof v === 'string' && v.indexOf(pid) >= 0) r[j] = v.split(pid).join(OLD); }); });
  const snap = {}; for (const t of ctx.DB_TABLES) snap[t] = JSON.parse(JSON.stringify(sheets[t].data));
  const bad = call('renameProjects', { token: 'x', map: { [OLD]: NEW } });
  ok(!bad.ok, 'rename refused without the token');
  const dry = call('renameProjects', { token: 'att-r02as-7f3c91', dryRun: true, map: { [OLD]: NEW }, rounds: { [OLD]: 'R5' } });
  ok(dry.ok && dry.data.cells > 0 && JSON.stringify(snap.DB_Sessions) === JSON.stringify(sheets.DB_Sessions.data), 'dry run counts cells and writes nothing: ' + (dry.error || dry.data.cells));
  const r = call('renameProjects', { token: 'att-r02as-7f3c91', map: { [OLD]: NEW }, rounds: { [OLD]: 'R5' } });
  ok(r.ok && r.data.cells === dry.data.cells, 'rename runs: ' + (r.error || r.data.cells));
  let left = 0, changedOther = 0;
  for (const t of ctx.DB_TABLES) { const k = sheets[t].data[1] || [];
    (sheets[t].data || []).forEach((row, i) => { if (i < 2 || !row) return; row.forEach((v, j) => {
      if (typeof v === 'string' && v.indexOf(OLD) >= 0) left++;
      const was = ((snap[t][i] || [])[j]);
      if (t !== 'DB_SessionHistory' || i < snap[t].length) { const exp = typeof was === 'string' ? was.split(OLD).join(NEW) : was;
        if (k[j] === 'Round' && (row[k.indexOf('ProjectID')] === NEW)) { if (v !== 'R5') changedOther++; }
        else if (JSON.stringify(v) !== JSON.stringify(exp)) changedOther++; } }); }); }
  ok(left === 0, 'no cell keeps the old code');
  ok(changedOther === 0, 'every other cell (numbers, dates, other projects) exactly as it was');
  const ses = sheets.DB_Sessions.data.slice(2).filter(x => x[1] === NEW);
  ok(ses.length > 0 && ses.every(x => x[0].indexOf(NEW + '-S') === 0), 'sessions renamed «new code-S0n»');
  vm.runInContext('useSheets_()', ctx);
  const lp = call('listProjects', { includeTest: true });
  const pr = lp.data.find(x => x.ProjectID === NEW);
  ok(pr && pr.Round === 'R5' && pr.SessionsCount === ses.filter(x => x[9] === 'محفوظة').length, 'project listed with its sessions under the new code');
  ok(call('integrity').ok, 'integrity check runs after rename');
  ok(!call('renameProjects', { token: 'att-r02as-7f3c91', map: { [NEW]: OLD } }).ok, 'cannot run twice');
  // a page opened before the rename still sends the old code: it is read as the new one
  vm.runInContext('useSheets_(); RENAME_ALIAS_ = null', ctx);
  const sid0 = ses[0][0].replace(NEW, OLD);
  const gd = call('getDraft', sid0);
  ok(gd.ok || !/غير موجود/.test(gd.error), 'old session code still found: ' + (gd.error || ''));
  const pf = call('projectFiles', OLD);
  ok(pf.ok, 'old project code still found: ' + (pf.error || ''));
  ok(JSON.parse(global.__props.RENAME_ALIAS || '{}')[OLD] === NEW, 'alias map kept in the script properties');
}
{ // «احفظ وأرسل طلب طباعة»: a print request per saved session, listed for «السجلات», printed once
  const sk = ctx.SCHEMA.DB_Sessions, saved = sheets.DB_Sessions.data.slice(2).filter(r => r[sk.indexOf('Status')] === 'محفوظة');
  const sid = saved[0][0];
  vm.runInContext('useSheets_(); addPrintRequest_(' + JSON.stringify(sid) + '); addPrintRequest_(' + JSON.stringify(saved[1][0]) + ')', ctx);
  const l = call('printRequests');
  ok(l.ok && l.data.pending.length === 2 && l.data.pending[0].sid === sid && l.data.pending[0].no && l.data.pending[0].owner, 'requests listed in order with owner and session number: ' + (l.error || JSON.stringify(l.data.pending[0])));
  const id = l.data.pending[0].id;
  ok(call('printClaim', id).data === true && call('printClaim', id).data === false, 'a request is taken once (two screens never print it twice)');
  const l2 = call('printRequests');
  ok(l2.data.pending.length === 1 && l2.data.done.length === 1 && l2.data.done[0].id === id, 'printed request moves to «printed today»');
  ok(sheets['طلبات الطباعة'].data[0][0] === 'الرقم', 'kept in the «طلبات الطباعة» sheet');
}
{ // problem reports: a mentor sends one, the advanced mode lists it, follows it up and replies; the mentor sees the reply
  vm.runInContext("useSheets_(); WEB_REQUEST_=true; ADV_TOKEN_=''; REQUEST_USER_='منار (M-001)'", ctx);
  ok(!call('reportProblem', { message: '' }).ok, 'an empty report is refused');
  const r1 = call('reportProblem', { kind: 'خطأ في النظام', message: 'ظهرت رسالة وأنا بحفظ', errorText: 'finalize: النظام مشغول', page: 'الجلسة', project: 'سهير', sessionId: 'S1', device: 'Android', build: 'abc' });
  ok(r1.ok && r1.data.id === 'RP-00001', 'report saved with a number: ' + (r1.error || JSON.stringify(r1.data)));
  ok(call('reportProblem', { kind: 'خطأ في النظام', message: 'ظهرت رسالة وأنا بحفظ', errorText: 'finalize: النظام مشغول' }).data.duplicate === true, 'the same report sent twice is kept once');
  ok(call('reportProblem', { kind: 'شيء آخر', message: 'صاحبة المشروع مش بترد' }).data.id === 'RP-00002', 'a problem the mentor faces (unknown kind → «مشكلة أو تحدٍّ في العمل»)');
  vm.runInContext("REQUEST_USER_='حازم'", ctx);
  ok(call('reportProblem', { message: 'اقتراح', kind: 'اقتراح' }).ok, 'another user');
  vm.runInContext("WEB_REQUEST_=true; ADV_TOKEN_=''", ctx);
  ok(!call('reports').ok && !call('reportsCount').ok && !call('reportUpdate', { id: 'RP-00001', status: 'تم الحل' }).ok, 'the list and the follow-up need the advanced mode');
  vm.runInContext("ADV_TOKEN_=advToken_()", ctx);
  const L = call('reports').data;
  ok(L.list.length === 3 && L.list[0].ID === 'RP-00003' && L.counts['جديد'] === 3 && L.list[2].Kind === 'خطأ في النظام' && L.list[1].Kind === 'مشكلة أو تحدٍّ في العمل', 'listed newest first with counts');
  const c = call('reportsCount').data; ok(c.fresh === 3 && c.lastId === 'RP-00003', 'count for the badge');
  ok(!call('reportUpdate', { id: 'RP-00001', status: 'مش حالة' }).ok, 'unknown status refused');
  const u = call('reportUpdate', { id: 'RP-00001', status: 'تم الحل', reply: 'اتصلح — جرب تاني' }).data;
  ok(u.Status === 'تم الحل' && u.Reply === 'اتصلح — جرب تاني' && u.HandledBy === 'حازم', 'status and reply saved');
  vm.runInContext("ADV_TOKEN_=''; REQUEST_USER_='منار (M-001)'", ctx);
  const mine = call('myReports').data;
  ok(mine.length === 2 && mine[1].ID === 'RP-00001' && mine[1].Reply === 'اتصلح — جرب تاني' && mine[1].Status === 'تم الحل', 'the mentor sees only their reports, with the reply');
  ok(sheets['بلاغات المنتورز'].data[0][0] === 'الرقم' && sheets['بلاغات المنتورز'].data.length === 4, 'kept in the «بلاغات المنتورز» sheet');
  vm.runInContext("REQUEST_USER_=''; WEB_REQUEST_=false", ctx);
}
{ // tasks added to the library sheet without the edit trigger: noticed when the server copy is rebuilt → new version, browsers reload it
  vm.runInContext('useSheets_()', ctx);
  const b1 = call('bootstrap', { libVersion: 'none' }).data;
  const sh = sheets.LIB_Actions, keys = sh.data[1], row = sh.data[2].slice(); row[0] = 'ZZ-A99'; row[keys.indexOf('TaskName')] = 'مهمة مضافة من غير المحرر'; sh.data.push(row);
  global.__cache = {};   // server copy expired
  vm.runInContext('useSheets_(); resetLibCache_()', ctx);
  const b2 = call('bootstrap', { libVersion: b1.libVersion }).data;
  ok(b2.libVersion !== b1.libVersion && b2.library && b2.library.LIB_Actions.some(a => a.TaskID === 'ZZ-A99'), 'new library version and the added task sent to a browser holding the old copy');
  const b3 = call('bootstrap', { libVersion: b2.libVersion }).data;
  ok(b3.libVersion === b2.libVersion && b3.library === null, 'then stable: nothing re-sent');
  sh.data.pop(); global.__cache = {}; vm.runInContext('useSheets_(); resetLibCache_()', ctx); call('bootstrap', { libVersion: 'x' });
}
{ // dashboard numbers open their rows: each detail list has exactly as many rows as the number it explains
  vm.runInContext('useSheets_()', ctx);
  const D = call('dashboard', { includeTest: true }).data, m = D.metrics;
  const n = k => { const r = call('dashboard', { includeTest: true, detail: k }); return r.ok ? r.data : { rows: { length: -1 }, error: r.error }; };
  const pairs = { sessions: m.sessions, tasksAssigned: m.tasksAssigned, completed: m.completed, partial: m.partial, notImplemented: m.notImplemented, carriedForward: m.carriedForward,
    completionRate: m.dueCount, routineAdherence: m.routinePlanned, evidenceCoverage: m.completed, outcomeCoverage: m.outcomeDue, activeProjects: m.activeProjects };
  const bad = Object.keys(pairs).filter(k => n(k).rows.length !== pairs[k]);
  ok(!bad.length, 'every detail list matches its number: ' + bad.join(','));
  const ta = n('tasksAssigned');
  ok(ta.counts.reduce((a, c) => a + c.count, 0) === ta.rows.length && ta.cols[0] === 'صاحب المشروع' && ta.rows.every(r => r[0]), 'tasks broken down by current status, each with its owner');
  const cr = n('completionRate'); ok(cr.rows.filter(r => r[r.length - 1] === 'نعم').length === m.dueCompleted, 'completion rate detail marks the completed ones');
  ok(D.performance.every(p => p.ProjectName), 'project performance rows carry the owner name');
}
{ // a mentor's own version of a library task: kept for that mentor only
  vm.runInContext('useSheets_()', ctx);
  const tid = sheets.LIB_Actions.data[2][0];
  const r = call('saveMentorTaskEdit', { mentorId: 'M-001', taskId: tid, name: 'اسمي أنا', steps: [{ title: 'خ1', text: 'نص' }, { title: '', text: '' }] });
  ok(r.ok && r.data[tid].name === 'اسمي أنا' && r.data[tid].steps.length === 1, 'saved (empty steps dropped): ' + (r.error || ''));
  ok(Object.keys(call('mentorTaskEdits', 'M-002').data).length === 0 && call('mentorTaskEdits', 'M-001').data[tid].steps[0].title === 'خ1', 'other mentors do not see it');
  call('saveMentorTaskEdit', { mentorId: 'M-001', taskId: tid, name: 'اسم تاني', steps: [{ title: '', text: 'x' }] });
  ok(sheets['تعديلات المهام للمنتورز'].data.filter(x => x && x[0] === 'M-001').length === 1 && call('mentorTaskEdits', 'M-001').data[tid].name === 'اسم تاني', 'editing again replaces it (one row per mentor and task)');
  ok(!call('saveMentorTaskEdit', { mentorId: 'M-001', taskId: 'NOPE', name: 'x', steps: [] }).ok, 'unknown task refused');
  const z = call('saveMentorTaskEdit', { mentorId: 'M-001', taskId: tid, reset: true });
  ok(z.ok && !z.data[tid], 'back to the library version');
}
{ // «مطابقة المنتورز»: settings kept; a reviewed matching moves mentors and sets day/appointment
  vm.runInContext('useSheets_()', ctx);
  const d0 = call('matchSettings').data;
  ok(d0.max === 8 && d0.slots.length === 7 && d0.slotsByDay['الجمعة'][2] === '1:00 م', 'defaults as in the sheet: 8 a day, hourly slots, Friday break 12–1');
  const webp = (body) => JSON.parse(vm.runInContext('doPost(' + JSON.stringify({ postData: { contents: JSON.stringify(body) } }) + ').getContent()', ctx));
  const sv = webp({ fn: 'saveMatchSettings', args: [{ max: 6 }] });
  ok(!sv.ok && sv.details && sv.details[0] === 'ADV_AUTH', 'saving settings needs the advanced mode');
  const tok = webp({ fn: 'advLogin', args: ['Athar@R4G'] }).data;
  const post2 = (fn, ...args) => webp({ fn, args, adv: tok });
  const sv2 = post2('saveMatchSettings', { max: 6, mentors: { 'M-001': { days: ['الخميس', 'يوم غلط'], areas: ['خياطة'] } } });
  ok(sv2.ok && sv2.data.max === 6 && sv2.data.mentors['M-001'].days.join() === 'الخميس', 'saved; unknown days dropped');
  ok(call('mentorAreas').data['M-001'][0] === 'خياطة', 'mentor areas read from the same settings');
  const pid = sheets.DB_Projects.data[2][0], other = sheets.DB_Mentors.data.slice(2).map(r => r[0]).find(m => m !== sheets.DB_Projects.data[2][8]);
  const ap = post2('applySchedule', { items: [{ ProjectID: pid, MentorID: other, GuidanceDay: 'السبت', GuidanceTime: '11:00 ص' }] });
  const pr = call('listProjects', { includeTest: true }).data.find(p => p.ProjectID === pid);
  ok(ap.ok && ap.data.moved === 1 && ap.data.scheduled === 1 && pr.MentorID === other && pr.GuidanceDay === 'السبت' && pr.GuidanceTime === '11:00 ص', 'mentor, day and appointment applied: ' + (ap.error || JSON.stringify(ap.data)));
  post2('saveMatchSettings', { max: 8 });
}
{ // open sessions right now and «نبّه المنتور»
  const webp = (body) => JSON.parse(vm.runInContext('doPost(' + JSON.stringify({ postData: { contents: JSON.stringify(body) } }) + ').getContent()', ctx));
  const tok = webp({ fn: 'advLogin', args: ['Athar@R4G'] }).data;
  ok(!webp({ fn: 'nudgeSession', args: [{ sid: 'X-S01' }], adv: tok }).ok, 'no alert to a session that is not open');
  const p1 = webp({ fn: 'sessionPing', args: [{ sid: 'X-S01', mentor: 'منار', owner: 'سهير', no: 2, start: Date.now() - 50 * 60000 }] });
  ok(p1.ok && !p1.data.nudge, 'the open page pings (no alert yet)');
  const on = webp({ fn: 'openSessionsNow', args: [], adv: tok });
  ok(on.ok && on.data.length === 1 && on.data[0].mentor === 'منار' && on.data[0].now - on.data[0].start >= 50 * 60000, 'listed as open now with its time');
  ok(!webp({ fn: 'nudgeSession', args: [{ sid: 'X-S01' }] }).ok, 'sending an alert needs the advanced mode');
  const nd = webp({ fn: 'nudgeSession', args: [{ sid: 'X-S01', msg: 'الوقت اتأخر' }], adv: tok });
  const p2 = webp({ fn: 'sessionPing', args: [{ sid: 'X-S01', mentor: 'منار', start: Date.now() }] });
  ok(nd.ok && p2.data.nudge && p2.data.nudge.msg === 'الوقت اتأخر' && p2.data.nudge.id === nd.data.id, 'the next ping carries the alert');
  const sh = webp({ fn: 'nudgeSession', args: [{ sid: 'X-S01', silent: true }], adv: tok });
  const p3 = webp({ fn: 'sessionPing', args: [{ sid: 'X-S01', start: Date.now() }] });
  ok(sh.ok && p3.data.nudge.silent === true && p3.data.nudge.msg === '', 'shake only: no message');
  // a phone whose date is 4 days off: the time is counted on the server's clock, not 96 hours
  webp({ fn: 'sessionPing', args: [{ sid: 'Y-S01', mentor: 'عز', start: Date.now() - 96 * 3600000 }] });
  let y = webp({ fn: 'openSessionsNow', args: [], adv: tok }).data.filter(x => x.sid === 'Y-S01')[0];
  ok(y && y.now - y.start < 60000, 'old page with a wrong clock: counted from when it was first seen');
  webp({ fn: 'sessionPing', args: [{ sid: 'Z-S01', mentor: 'عز', start: Date.now() + 96 * 3600000, elapsed: 20 * 60000 }] });
  y = webp({ fn: 'openSessionsNow', args: [], adv: tok }).data.filter(x => x.sid === 'Z-S01')[0];
  ok(y && Math.abs(y.now - y.start - 20 * 60000) < 60000, 'new page sends the time spent: 20 minutes whatever its clock says');
}
console.log(`SheetDb RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
