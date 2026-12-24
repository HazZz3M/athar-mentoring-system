/* Parts of Code.gs that talk to Google directly, done on Supabase instead. Declared after Code.gs, so these win. */
function useSheets_() { return DB; }
function libVersion_() { return DB.libVersion(); }
function invalidateLibCache_() { PropertiesService.getScriptProperties().setProperty('LIB_VERSION', String(Date.now())); LIBX_ = null; }
// the coordinator's sheets are rebuilt by Apps Script after it copies the new data into the Google Sheet
function refreshCoordinatorSheets_() { CURRENT_.after.sheets = true; }
function savePlanPdf_() { throw AppError('غير متاح هنا'); }
function webAppUrl_() { return ''; }

/* print requests: table APP_PrintRequests (copied to the sheet «طلبات الطباعة») */
function printLock_(fn) { return DB.withLock(fn); }
function addPrintRequest_(sid) {
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sid; })[0]; if (!s) return;
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === s.ProjectID; })[0] || {};
  var m = DB.all('DB_Mentors').filter(function (x) { return x.MentorID === s.MentorID; })[0] || {};
  printLock_(function () {
    var n = DB.all('APP_PrintRequests').length;
    DB.insert('APP_PrintRequests', [{ ID: 'PR-' + pad_(n + 1, 5), SessionID: sid, Owner: str_(p.OwnerName || p.ProjectName), SessionNo: String(s.SessionNo),
      Mentor: str_(m.MentorName), RequestedAt: DB.now(), RequestedBy: DB.user(), Status: 'جديد', PrintedAt: '', PrintedBy: '' }]);
  });
}
function insertTplPrint_(r) {
  DB.insert('APP_PrintRequests', [{ ID: 'PR-' + pad_(DB.all('APP_PrintRequests').length + 1, 5), SessionID: r.sid, Owner: r.owner, SessionNo: r.copies, Mentor: r.mentor,
    RequestedAt: DB.now(), RequestedBy: DB.user(), Status: 'جديد', PrintedAt: '', PrintedBy: '' }]);
}
function printRows_() {
  return DB.all('APP_PrintRequests').map(function (r) {
    return { id: r.ID, sid: r.SessionID, owner: r.Owner, no: String(r.SessionNo), mentor: r.Mentor, at: r.RequestedAt, by: r.RequestedBy, status: r.Status, printedAt: r.PrintedAt, printedBy: r.PrintedBy }; });
}
function apiPrintClaim(id) {
  return printLock_(function () {
    var r = printRows_().filter(function (x) { return x.id === id; })[0]; if (!r || r.status !== 'جديد') return false;
    DB.update('APP_PrintRequests', 'ID', id, { Status: 'تمت الطباعة', PrintedAt: DB.now(), PrintedBy: DB.user() });
    return true;
  });
}

/* a mentor's own version of library tasks: table APP_MentorTaskEdits (copied to «تعديلات المهام للمنتورز») */
function mteRows_() { return DB.all('APP_MentorTaskEdits').map(function (r) { return [r.MentorID, r.TaskID, r.EditedName, r.EditedSteps, r.UpdatedAt, r.LibraryName, r.EditID]; }); }
function apiSaveMentorTaskEdit(e) {
  e = e || {}; var mid = str_(e.mentorId), tid = str_(e.taskId), L = lib_();
  if (!mid || !DB.all('DB_Mentors').some(function (m) { return m.MentorID === mid; })) throw AppError('اختر المنتور أولًا');
  if (!L.action[tid]) throw AppError('المهمة غير موجودة في المكتبة');
  var steps = (e.steps || []).filter(function (x) { return str_(x.title) || str_(x.text); });
  return DB.withLock(function () {
    var cur = DB.all('APP_MentorTaskEdits').filter(function (r) { return r.MentorID === mid && r.TaskID === tid; })[0];
    if (e.reset) { if (cur) DB.remove('APP_MentorTaskEdits', 'EditID', cur.EditID); return apiMentorTaskEdits(mid); }
    var row = { MentorID: mid, TaskID: tid, EditedName: str_(e.name).slice(0, 200), EditedSteps: editedStepsText_(steps), UpdatedAt: DB.now(), LibraryName: L.action[tid].TaskName };
    if (cur) DB.update('APP_MentorTaskEdits', 'EditID', cur.EditID, row);
    else DB.insert('APP_MentorTaskEdits', [Object.assign({ EditID: mid + '|' + tid }, row)]);
    return apiMentorTaskEdits(mid);
  });
}
/* problem reports: table APP_Reports (copied to the sheet «بلاغات المنتورز»); the API functions are those of Code.gs */
function reportRows_() { return DB.all('APP_Reports'); }
function reportInsert_(o) { DB.insert('APP_Reports', [o]); }
function reportUpdate_(id, patch) {
  if (!DB.all('APP_Reports').some(function (r) { return r.ID === id; })) throw AppError('البلاغ غير موجود');
  DB.update('APP_Reports', 'ID', id, patch);
}
SCHEMA.APP_Reports = REPORT_KEYS_.slice();
SCHEMA.APP_PrintRequests = ['ID', 'SessionID', 'Owner', 'SessionNo', 'Mentor', 'RequestedAt', 'RequestedBy', 'Status', 'PrintedAt', 'PrintedBy'];
SCHEMA.APP_MentorTaskEdits = ['EditID', 'MentorID', 'TaskID', 'EditedName', 'EditedSteps', 'UpdatedAt', 'LibraryName'];

/** One call from the page, run on the tables in state (see PgDb). Returns the same JSON text as the Apps Script API. */
function runApi_(state, body) {
  CURRENT_ = state;
  DB = PgDb(state, { clock: HOST_.clock });
  WEB_REQUEST_ = true;
  REQUEST_USER_ = String(body.user || '').slice(0, 120);
  ADV_TOKEN_ = String(body.adv || '').slice(0, 200);
  COACH_TOKEN_ = String(body.coach || '').slice(0, 200);
  REP_TOKEN_ = String(body.rep || '').slice(0, 200);
  LIBX_ = state.lib || null;
  if (body.fn !== 'sessionPing') { try { noteHost_(String(body.host || 'صفحة قديمة'), REQUEST_USER_); } catch (x) { if (x && x.need) throw x; } }
  var out = body.fn ? api(String(body.fn), JSON.stringify(body.args || [])) : JSON.stringify({ ok: false, error: 'طلب غير صالح' });
  if (!state.lib && LIBX_) state.libBuilt = LIBX_;
  // a call that ended with an error changes nothing: what it wrote before failing is dropped (e.g. a save that reopened the session first)
  if (/^\{"ok":false/.test(out)) state.writes.length = 0;
  return out;
}
// copying between Supabase and the Google Sheet is done by the Apps Script (the server passes these calls on to it)
function apiSupaSetup() { throw AppError('من Apps Script فقط'); }
function apiSupaImport() { throw AppError('من Apps Script فقط'); }
function supaSync_() { throw AppError('من Apps Script فقط'); }
function apiSupaInstallTrigger() { throw AppError('من Apps Script فقط'); }

/* calls the Supabase server passes on to the Apps Script (they read the Google Sheet); read by server.ts so adding one needs no redeploy */
var EDGE_PROXY_FNS = ['baselineSheetRows', 'uploadTemplate', 'templatePdf', 'templateThumb', 'uploadPlan', 'planFolder', 'planCommentRows', 'coachNoteRows'];
function apiUploadTemplate() { throw AppError('من Apps Script فقط'); }
function apiTemplatePdf() { throw AppError('من Apps Script فقط'); }
