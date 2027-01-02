/**
 * Athar Integrated Mentoring & Business Performance Management System
 * Google Apps Script entry points: menu, web app, API bridge, setup, PDF, test-data tools.
 * Files: Code.gs, Core.gs, SheetDb.gs, Schema.gs, TestData.gs, Index.html, appsscript.json
 */
var DB = null;
var REQUEST_USER_ = '';   // mentor chosen on the GitHub Pages app (no sign-in): used for «CreatedBy» and the history log
var COACH_TOKEN_ = '';   // coach pass sent by the page (see coachFromToken_)
var ADV_TOKEN_ = '';   // advanced-mode pass sent by the page (see advOk_)
var REP_TOKEN_ = '';   // «التقارير» pass sent by the page (see repOk_)
var WEB_REQUEST_ = false; // true inside doPost: never fall back to the script owner's account as «the user»
// what the Apps Script still does itself after the switch (Google Drive and the sheets)
var SUPA_LOCAL_FNS_ = ['baselineSheetRows', 'uploadTemplate', 'templatePdf', 'templateThumb', 'uploadPlan', 'planFolder', 'planCommentRows', 'coachNoteRows', 'reloadLibrary', 'uploadFile', 'projectFolderUrl', 'shareProjectFiles', 'fileData', 'tidyProjectFolders', 'savePlanPdf', 'refreshCoordinator', 'renameProjects', 'webAppUrl', 'supaSetup', 'supaImport', 'supaSyncNow', 'supaInstallTrigger', 'hostStats'];
var APP_TITLE = 'أثر — نظام المنتورينج ومتابعة الأداء';

function useSheets_() { DB = SheetDb_(); resetLibCache_(); return DB; }

/* ---------------- menu ---------------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('أثر — المنتورينج')
    .addItem('فتح مساحة عمل المنتور', 'openApp')
    .addItem('تحديث شيت متابعة المشروعات', 'menuRefreshCoordinator')
    .addItem('نقل مشروعات لمنتور آخر…', 'menuMoveProjects')
    .addSeparator()
    .addItem('إعداد / فحص النظام (أول مرة)', 'setupSystem')
    .addItem('فحص سلامة البيانات', 'menuIntegrity')
    .addSeparator()
    .addToUi();
}

function openApp() {
  var html = HtmlService.createHtmlOutputFromFile('Index').setWidth(1280).setHeight(860).setTitle(APP_TITLE);
  SpreadsheetApp.getUi().showModalDialog(html, APP_TITLE);
}

/* ---------------- web app ---------------- */
function doGet(e) {
  if (e && e.parameter && e.parameter.plan) {
    useSheets_();
    return HtmlService.createHtmlOutput(apiPlanHtml(e.parameter.plan)).setTitle('خطة الأسبوع')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return HtmlService.createHtmlOutputFromFile('Index').setTitle(APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * JSON API for the GitHub Pages app (hazzz3m.github.io/athar-mentoring-system).
 * The page POSTs {fn, args, user} as text/plain (no CORS preflight); the answer is the same JSON as api().
 * Deployed with access «Anyone» and no sign-in, by decision of the program owner (2026-11-24).
 */
function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { body = {}; }
  // Supabase server → «copy the changes into the sheets»
  if (body.fn === 'supaSync') {
    var c0 = supaProps_(), res = { ok: false };
    if (c0.key && body.key === c0.key) { try { useSheets_(); res = { ok: true, data: supaSync_() }; } catch (x) { res = { ok: false, error: String(x && x.message || x) }; } }
    return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
  }
  // once Supabase is live, a page still pointing here (not updated yet) is served by the Supabase server
  var cs = supaProps_();
  // a page not updated yet (still calling this script) is stopped with a message, until the new version is uploaded
  // (calls passed on by the Supabase server carry the sync key and always go through)
  if (cs.mode === 'live' && PropertiesService.getScriptProperties().getProperty('SUPA_OLD_PAGES') === 'block' && !(cs.key && body.key === cs.key)) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'النسخة دي من الموقع قديمة ومتوقفة مؤقتًا — افتح الرابط الجديد: https://hazzz3m.github.io/athar-mentoring-system/', details: ['النسخة دي من الموقع قديمة ومتوقفة مؤقتًا.', 'افتح الرابط الجديد: hazzz3m.github.io/athar-mentoring-system'] }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (cs.mode === 'live' && cs.edge && SUPA_LOCAL_FNS_.indexOf(String(body.fn)) < 0) {
    var fw = UrlFetchApp.fetch(cs.edge, { method: 'post', contentType: 'text/plain', payload: e.postData.contents, muteHttpExceptions: true });
    return ContentService.createTextOutput(fw.getContentText()).setMimeType(ContentService.MimeType.JSON);
  }
  WEB_REQUEST_ = true;
  REQUEST_USER_ = String(body.user || '').slice(0, 120);
  ADV_TOKEN_ = String(body.adv || '').slice(0, 200);
  COACH_TOKEN_ = String(body.coach || '').slice(0, 200);
  REP_TOKEN_ = String(body.rep || '').slice(0, 200);
  if (body.fn !== 'sessionPing') { try { noteHost_(String(body.host || 'صفحة قديمة'), REQUEST_USER_); } catch (x) { /* counting visits never blocks a request */ } }
  var out = body.fn ? api(String(body.fn), JSON.stringify(body.args || [])) : JSON.stringify({ ok: false, error: 'طلب غير صالح' });
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Which address the mentors work from (athareg.com, the old GitHub page, or a page opened before the move, which sends
 * no host). Kept per address: last request and each mentor's last request; written at most every 5 minutes per mentor.
 */
function noteHost_(host, user) {
  host = host.slice(0, 60); user = user || '—';
  var P = PropertiesService.getScriptProperties(), all = {};
  try { all = JSON.parse(P.getProperty('HOST_SEEN') || '{}'); } catch (x) { all = {}; }
  var h = all[host] || (all[host] = { last: 0, users: {} }), now = Date.now();
  if (now - (h.users[user] || 0) < 5 * 60 * 1000) return;
  h.last = now; h.users[user] = now;
  P.setProperty('HOST_SEEN', JSON.stringify(all));
}
function hostStats_() {
  var all = {}; try { all = JSON.parse(PropertiesService.getScriptProperties().getProperty('HOST_SEEN') || '{}'); } catch (x) { all = {}; }
  var tz = Session.getScriptTimeZone(), f = function (t) { return Utilities.formatDate(new Date(t), tz, 'yyyy-MM-dd HH:mm'); }, out = {};
  Object.keys(all).forEach(function (k) { var u = all[k].users; out[k] = { last: f(all[k].last), users: Object.keys(u).sort(function (a, b) { return u[b] - u[a]; }).map(function (n) { return n + ' — ' + f(u[n]); }) }; });
  return out;
}

/** Single bridge used by the UI: google.script.run.api(fn, JSON.stringify(args)) */
function api(fn, argsJson) {
  try {
    useSheets_();
    try { argsJson = aliasArgs_(fn, argsJson); } catch (e) { console.error('alias', e); }
    var args = argsJson ? JSON.parse(argsJson) : [];
    var ext = { savePlanPdf: savePlanPdf_, loadTestData: loadTestData_, deleteTestData: deleteTestData_, webAppUrl: webAppUrl_,
      refreshCoordinator: function () { refreshCoordinatorSheets_(); return true; },
      hostStats: hostStats_, uploadFile: apiUploadFile, projectFolderUrl: apiProjectFolderUrl, shareProjectFiles: shareProjectFiles_, fileData: apiFileData, tidyProjectFolders: tidyProjectFolders_, renameProjects: apiRenameProjects, taskAudit: apiTaskAudit,
      // after the switch to Supabase the library sheets are copied there again (until the library is edited from the site)
      reloadLibrary: function () { invalidateLibCache_(); if (supaProps_().mode === 'live') { var n = DB_TABLES.length; apiSupaImport({ from: n, count: LIB_TABLES.length, force: true }); return 'supabase'; } return libVersion_(); },
      // only ever sets a session's mentor to its project's current mentor
      alignSessionMentors: function (ids) { var r = apiAlignSessionMentors(ids); try { refreshCoordinatorSheets_(); } catch (e) { console.error(e); } return r; } };
    ext.advLogin = apiAdvLogin; ext.requestPrint = apiRequestPrint; ext.printRequests = apiPrintRequests; ext.printClaim = apiPrintClaim; ext.mentorTaskEdits = apiMentorTaskEdits; ext.saveMentorTaskEdit = apiSaveMentorTaskEdit; ext.sessionPing = apiSessionPing; ext.openSessionsNow = apiOpenSessionsNow; ext.nudgeSession = apiNudgeSession; ext.advSetPassword = apiAdvSetPassword; ext.dropReopened = apiDropReopened; ext.supaSetup = apiSupaSetup; ext.supaImport = apiSupaImport; ext.supaSyncNow = function (force) { return supaSync_(!!force); }; ext.supaInstallTrigger = apiSupaInstallTrigger; ext.supaWho = function () { var o = { effective: '', scopes: '' }; try { o.effective = Session.getEffectiveUser().getEmail(); } catch (e) { o.effective = 'ERR ' + e.message; } try { o.auth = String(ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL).getAuthorizationStatus()); } catch (e) { o.auth = 'ERR ' + e.message; } return o; };
    ext.reportProblem = apiReportProblem; ext.myReports = apiMyReports; ext.reports = apiReports; ext.reportsCount = apiReportsCount; ext.reportUpdate = apiReportUpdate;
    ext.coachLogin = apiCoachLogin; ext.coachSetPassword = apiCoachSetPassword; ext.baselineSheetRows = baselineSheetRows_;
    ext.uploadTemplate = apiUploadTemplate; ext.templatePdf = apiTemplatePdf; ext.templateThumb = apiTemplateThumb; ext.uploadPlan = apiUploadPlan; ext.planFolder = apiPlanFolder; ext.planCommentRows = apiPlanCommentRows; ext.coachNoteRows = apiCoachNoteRows; ext.requestTemplatePrint = apiRequestTemplatePrint;
    ext.repLogin = apiRepLogin; ext.repSetPassword = apiRepSetPassword;
    COACH_ = coachFromToken_();
    if (['coachHome', 'coachProject', 'coachSaveVisit', 'coachSaveReply'].indexOf(fn) >= 0 && !COACH_)
      throw Object.assign(AppError('سجّل الدخول ككوتش من تاني.'), { details: ['COACH_AUTH'] });
    if (WEB_REQUEST_ && advOnly_(fn, args) && !advOk_())
      throw Object.assign(AppError('الوضع المتقدم محمي بكلمة سر — حدّث الصفحة واستخدم الوضع البسيط، أو ادخل الوضع المتقدم بكلمة السر.'), { details: ['ADV_AUTH'] });
    if (WEB_REQUEST_ && fn === 'reportsOverview' && !repOk_())
      throw Object.assign(AppError('شاشة التقارير محمية بكلمة سر.'), { details: ['REP_AUTH'] });
    var data = ext[fn] ? ext[fn].apply(null, args) : dispatch_(fn, args);
    if (fn === 'bootstrap' && data && typeof data === 'object') data.advOk = advOk_();
    // «احفظ وأرسل طلب طباعة»: the saved session goes to the print list shown in «السجلات» (never blocks the save)
    if (fn === 'finalize' && args[1] && args[1].printRequest) { try { addPrintRequest_(args[0]); } catch (e) { console.error('print request', e && e.stack); } }
    // keep the coordinator's sheets current: rebuilt after every saved session (a failure here never blocks the save)
    if (fn === 'finalize' || fn === 'reopenSession' || fn === 'undoEdit' || fn === 'movePage') { try { refreshCoordinatorSheets_(); } catch (e) { console.error('coordinator sheets', e && e.stack); } }
    return JSON.stringify({ ok: true, data: data });
  } catch (err) {
    console.error(fn, err && err.stack);
    return JSON.stringify({ ok: false, error: String(err && err.message || err), details: err && err.details || null });
  }
}

function webAppUrl_() { try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; } }

/* ---------------- PDF plan ---------------- */
function savePlanPdf_(sessionId, kind) {
  var plan = apiGetPlan(sessionId);
  var a4 = kind === 'a4';
  var html = a4 ? apiSessionSheetHtml(sessionId, true) : apiPlanHtml(sessionId);
  var name = (a4 ? 'ملخص جلسة ' : 'خطة ') + plan.header.ProjectName + ' - جلسة ' + plan.header.SessionNo + ' - ' + plan.header.SessionDate;
  var pdf = Utilities.newBlob(html, 'text/html', name + '.html').getAs('application/pdf').setName(name + '.pdf');
  var root = getOrCreateFolder_(DriveApp.getRootFolder(), 'Athar Mentoring Plans');
  var folder = getOrCreateFolder_(root, plan.header.ProjectName);
  var file = folder.createFile(pdf);
  if (!a4) DB.withLock(function () { DB.update('DB_Sessions', 'SessionID', sessionId, { PlanUrl: file.getUrl() }); });   // PDF built outside the lock; only the write is locked
  return { url: file.getUrl(), name: file.getName() };
}
/* ---------------- evidence / extra files (Drive) ----------------
 * <parent folder>/دلائل وملفات المشروعات/<owner name — project id>/<files>
 * Folder ids are kept in script properties so a renamed folder keeps working and nothing is searched twice.
 */
var PLANS_FOLDER_ID = '1rBt0vSdckmx_zorZqhYkxbFwNtho2E17';   // «05_Business Plans»: every project's plan, in one folder
var FILES_PARENT_ID = '1S15aPsfgSZdPpHQMdQomg4xYoOyxFEPA';   // «10_Mentoring»
var FILES_ROOT_NAME = 'دلائل وملفات المشروعات';
var FILES_MAX_MB = 25;
function filesRoot_() {
  var P = PropertiesService.getScriptProperties(), id = P.getProperty('FILES_ROOT_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* gone → recreate */ } }
  var root = getOrCreateFolder_(DriveApp.getFolderById(P.getProperty('FILES_PARENT_ID') || FILES_PARENT_ID), FILES_ROOT_NAME);
  P.setProperty('FILES_ROOT_ID', root.getId());
  openToLink_(root);
  return root;
}
/** Anyone with the link can view (mentors open the files with any Google/Gmail account). Throws if the domain forbids it. */
function openToLink_(item) { item.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); }
/** Re-applies link sharing to the files root, every owner folder and every file in them; returns what it changed. */
function shareProjectFiles_() {
  var root = filesRoot_(), n = { folders: 0, files: 0, errors: [] };
  var one = function (x, k) { try { if (x.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) { openToLink_(x); n[k]++; } } catch (e) { n.errors.push(x.getName() + ': ' + e.message); } };
  one(root, 'folders');
  var fs = root.getFolders();
  while (fs.hasNext()) { var f = fs.next(); one(f, 'folders'); var it = f.getFiles(); while (it.hasNext()) one(it.next(), 'files'); }
  n.access = String(root.getSharingAccess());
  return n;
}
function projectFolder_(p) {
  var P = PropertiesService.getScriptProperties(), key = 'FF_' + p.ProjectID;
  var known = function () { var id = P.getProperty(key); if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* gone */ } } return null; };
  var f0 = known(); if (f0) return f0;
  // several files uploaded at once arrive together: one at a time here, so the owner gets exactly one folder
  return folderLock_(function () {
    var f1 = known(); if (f1) return f1;
    var root = filesRoot_(), it = root.getFolders(), folder = null;
    while (it.hasNext() && !folder) { var x = it.next(); if (x.getName().slice(-(p.ProjectID.length + 3)) === ' — ' + p.ProjectID) folder = x; }
    if (!folder) folder = root.createFolder(str_(p.OwnerName || p.ProjectName || p.ProjectID).replace(/[\\/]/g, '-') + ' — ' + p.ProjectID);
    P.setProperty(key, folder.getId());
    return folder;
  });
}
/** «جلسة N» inside the owner's folder (files of one session together). */
function sessionFolder_(p, s) {
  var pf = projectFolder_(p), name = s ? 'جلسة ' + s.SessionNo : 'ملفات عامة';
  var it = pf.getFoldersByName(name); if (it.hasNext()) return it.next();
  return folderLock_(function () { var again = pf.getFoldersByName(name); return again.hasNext() ? again.next() : pf.createFolder(name); });
}
function folderLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw AppError('الخادم مشغول، حاول رفع الملف مرة أخرى');
  try { return fn(); } finally { lock.releaseLock(); }
}
/**
 * One-off tidy-up: duplicate owner folders (made when several files were uploaded at the same moment) merged into one,
 * and every file put in its «جلسة N» folder (from the «جلسة N — …» at the start of its name).
 */
function tidyProjectFolders_() {
  var root = filesRoot_(), P = PropertiesService.getScriptProperties(), groups = {}, out = { merged: 0, moved: 0, trashed: 0 };
  var it = root.getFolders();
  while (it.hasNext()) { var f = it.next(), m = f.getName().match(/— (\S+)$/); if (m) (groups[m[1]] = groups[m[1]] || []).push(f); }
  Object.keys(groups).forEach(function (pid) {
    var fs = groups[pid], keepId = P.getProperty('FF_' + pid);
    fs.sort(function (a, b) { return (a.getId() === keepId ? -1 : b.getId() === keepId ? 1 : a.getDateCreated() - b.getDateCreated()); });
    var keep = fs[0];
    P.setProperty('FF_' + pid, keep.getId());
    fs.slice(1).forEach(function (d) {
      var fi = d.getFiles(); while (fi.hasNext()) { fi.next().moveTo(keep); out.moved++; }
      var sf = d.getFolders(); while (sf.hasNext()) { var x = sf.next(), ex = keep.getFoldersByName(x.getName());
        if (ex.hasNext()) { var into = ex.next(), xf = x.getFiles(); while (xf.hasNext()) { xf.next().moveTo(into); out.moved++; } x.setTrashed(true); } else x.moveTo(keep); }
      d.setTrashed(true); out.trashed++; out.merged++;
    });
    var loose = keep.getFiles();
    while (loose.hasNext()) { var file = loose.next(), sm = file.getName().match(/^جلسة (\d+)/), name = sm ? 'جلسة ' + sm[1] : 'ملفات عامة';
      var e = keep.getFoldersByName(name); file.moveTo(e.hasNext() ? e.next() : keep.createFolder(name)); out.moved++; }
  });
  return out;
}
/**
 * One file from the session page → the project owner's folder. o: {projectId, sessionId, label, name, mime, data (base64)}.
 * Nothing is written to the sheet here: the file is listed in the session and recorded when the session is saved.
 */
function apiUploadFile(o) {
  o = o || {};
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === o.projectId; })[0] || (o._project && o._project.ProjectID === o.projectId ? o._project : null);
  if (!p) throw AppError('المشروع غير موجود');
  var bytes = Utilities.base64Decode(String(o.data || ''));
  if (!bytes.length) throw AppError('الملف فارغ');
  if (bytes.length > FILES_MAX_MB * 1024 * 1024) throw AppError('حجم الملف أكبر من ' + FILES_MAX_MB + ' ميجابايت');
  var s = o.sessionId ? DB.all('DB_Sessions').filter(function (x) { return x.SessionID === o.sessionId; })[0] || (o._session && o._session.SessionID === o.sessionId ? o._session : null) : null;
  var orig = str_(o.name).replace(/[\\/]/g, '-').slice(0, 120) || 'ملف';
  var name = [s ? 'جلسة ' + s.SessionNo : '', Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'), str_(o.label).slice(0, 60), orig]
    .filter(function (x) { return x; }).join(' — ');
  var file = sessionFolder_(p, s).createFile(Utilities.newBlob(bytes, str_(o.mime) || 'application/octet-stream', name));
  try { openToLink_(file); } catch (e) { console.warn('link sharing refused', e && e.message); }
  return { id: file.getId(), url: file.getUrl(), name: orig, size: bytes.length };
}
/**
 * The content of one uploaded file, for the page to show or download — so a mentor opens it with any account (or none),
 * whatever the domain's sharing rules. Only files inside the project files folders are served.
 */
function apiFileData(fileId) {
  var f = servedFile_(fileId), b = f.getBlob();
  if (b.getBytes().length > FILES_MAX_MB * 1024 * 1024) throw AppError('الملف كبير؛ افتحه من Google Drive');
  return { name: f.getName(), mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}
function servedFile_(fileId) {
  var f; try { f = DriveApp.getFileById(String(fileId || '')); } catch (e) { throw AppError('الملف غير موجود'); }
  var rootId = filesRoot_().getId(), ok = false;
  (function up(item, depth) { if (ok || depth > 3) return; var ps = item.getParents(); while (ps.hasNext() && !ok) { var x = ps.next(); if (depth > 0 && x.getId() === rootId) ok = true; else up(x, depth + 1); } })(f, 0);
  // the plans' folder: its files only, never the form and answers sheet kept beside them
  if (!ok && !/^application\/vnd\.google-apps/.test(f.getMimeType())) { var pf = f.getParents(); while (pf.hasNext() && !ok) if (pf.next().getId() === PLANS_FOLDER_ID) ok = true; }
  if (!ok || f.isTrashed()) throw AppError('الملف غير متاح');
  return f;
}
/* ---------------- «مكتبة النماذج»: the files, in one folder beside the projects' folders ---------------- */
var TPL_FOLDER_NAME = 'مكتبة النماذج';
function tplFolder_() { return folderLock_(function () { return getOrCreateFolder_(filesRoot_(), TPL_FOLDER_NAME); }); }
function apiUploadTemplate(o) {
  o = o || {};
  var bytes = Utilities.base64Decode(String(o.data || ''));
  if (!bytes.length) throw AppError('الملف فارغ');
  if (bytes.length > FILES_MAX_MB * 1024 * 1024) throw AppError('حجم الملف أكبر من ' + FILES_MAX_MB + ' ميجابايت');
  var name = str_(o.name).replace(/[\\/]/g, '-').slice(0, 120) || 'نموذج';
  if (!/\.(pdf|docx?|odt|rtf|xlsx?|ods|csv|pptx?|odp|txt|jpe?g|png|webp)$/i.test(name)) throw AppError('النوع ده مش مدعوم — ارفع PDF أو Word أو Excel أو PowerPoint أو صورة');
  var file = tplFolder_().createFile(Utilities.newBlob(bytes, str_(o.mime) || 'application/octet-stream', name));
  try { openToLink_(file); } catch (e) { console.warn('link sharing refused', e && e.message); }
  return { fileId: file.getId(), url: file.getUrl(), fileName: name, mime: file.getMimeType(), size: bytes.length };
}
/** A plan sent from the page → the plans' folder (kept private: the page shows it through fileData). */
function apiUploadPlan(o) {
  o = o || {};
  var bytes = Utilities.base64Decode(String(o.data || '')), name = str_(o.name).replace(/[\\/]/g, '-').slice(0, 180);
  if (!bytes.length) throw AppError('الملف فارغ');
  if (bytes.length > FILES_MAX_MB * 1024 * 1024) throw AppError('حجم الملف أكبر من ' + FILES_MAX_MB + ' ميجابايت');
  if (!/\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|webp)$/i.test(name)) throw AppError('النوع ده مش مدعوم — ارفع PDF أو Word أو Excel أو PowerPoint أو صورة');
  var f = DriveApp.getFolderById(PLANS_FOLDER_ID).createFile(Utilities.newBlob(bytes, str_(o.mime) || 'application/octet-stream', name));
  return { fileId: f.getId(), url: f.getUrl(), name: name, mime: f.getMimeType(), size: bytes.length };
}
/** The review sheet («Growth_Plans_Review», tab «التعليقات»): name, link, code, comments, corrections. */
var PLAN_REVIEW_SHEET_ID = '1By56pWoE-4H1XTQK4fF1P0G-aqrmm_jfTRkuZdomMAA', PLAN_REVIEW_TAB = 'التعليقات';
function apiPlanCommentRows() {
  var sh = SpreadsheetApp.openById(PLAN_REVIEW_SHEET_ID).getSheetByName(PLAN_REVIEW_TAB); if (!sh) throw AppError('تاب «التعليقات» مش موجود في شيت المراجعة');
  var last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getDisplayValues().filter(function (r) { return r[2] && r[3]; });
}
/** With the five-minute copy: when the review sheet changed, its comments are sent to the live data. */
function planReviewPull_() {
  var c = supaProps_(); if (c.mode !== 'live' || !c.edge) return;
  var rows = apiPlanCommentRows(), P = PropertiesService.getScriptProperties(), h = advHash_(JSON.stringify(rows)); if (!rows.length || h === P.getProperty('PLAN_REVIEW_HASH')) return;
  var r = JSON.parse(UrlFetchApp.fetch(c.edge, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, payload: JSON.stringify({ fn: 'importPlanComments', args: [{ rows: rows, quiet: true }], user: 'شيت المراجعة', adv: advToken_(), host: 'sync' }) }).getContentText());
  if (r && r.ok) P.setProperty('PLAN_REVIEW_HASH', h); else console.error('plan review', r && r.error);
}
/** The coaches' sheet («Comment Coach», first tab): name, phone, village, plan code, the coach's comment signed with his name. */
var COACH_NOTES_SHEET_ID = '1BoLqZYjvg0zfoiQUBpHvBv4w7KhNcZ4Z5mh65ffGI70';
function apiCoachNoteRows() {
  var sh = SpreadsheetApp.openById(COACH_NOTES_SHEET_ID).getSheets()[0], last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getDisplayValues().filter(function (r) { return r[4]; }).map(function (r) { return [r[0], '', '', r[3], r[4]]; });   // the phone stays in the sheet
}
function coachNotesPull_() {
  var c = supaProps_(); if (c.mode !== 'live' || !c.edge) return;
  var rows = apiCoachNoteRows(), P = PropertiesService.getScriptProperties(), h = advHash_(JSON.stringify(rows)); if (!rows.length || h === P.getProperty('COACH_NOTES_HASH')) return;
  var r = JSON.parse(UrlFetchApp.fetch(c.edge, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, payload: JSON.stringify({ fn: 'importCoachNotes', args: [{ rows: rows }], user: 'شيت الكوتشز', adv: advToken_(), host: 'sync' }) }).getContentText());
  if (r && r.ok) P.setProperty('COACH_NOTES_HASH', h); else console.error('coach notes', r && r.error);
}
/** The files now in the plans' folder (put there by hand too). */
function apiPlanFolder() {
  var it = DriveApp.getFolderById(PLANS_FOLDER_ID).getFiles(), out = [];
  while (it.hasNext()) { var f = it.next(), m = f.getMimeType(); if (!/^application\/vnd\.google-apps/.test(m)) out.push({ fileId: f.getId(), url: f.getUrl(), name: f.getName(), mime: m, size: f.getSize() }); }
  return out;
}
/** A picture of a form's first page, as Drive draws it (any type). none: Drive has not drawn it yet (a new file takes a minute) or cannot. */
function apiTemplateThumb(fileId) {
  var f = servedFile_(fileId), pdf = PropertiesService.getScriptProperties().getProperty('TPDF_' + f.getId()), ids = pdf ? [f.getId(), pdf] : [f.getId()];
  for (var i = 0; i < ids.length; i++) {
    try {
      var link = Drive.Files.get(ids[i], { fields: 'thumbnailLink', supportsAllDrives: true }).thumbnailLink; if (!link) continue;
      var r = UrlFetchApp.fetch(link.replace(/=s\d+[^=]*$/, '=s1000'), { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      if (r.getResponseCode() === 200 && /^image\//.test(r.getBlob().getContentType())) return { mime: r.getBlob().getContentType(), data: Utilities.base64Encode(r.getContent()) };
    } catch (e) { console.warn('template thumb', e && e.message); }
  }
  return { none: true };
}
/** What the browser can print: a PDF or picture as it is; Word, Excel and PowerPoint turned into a PDF once (kept beside the file). */
function apiTemplatePdf(fileId) {
  var f = servedFile_(fileId), mime = f.getMimeType(), name = f.getName();
  if (/^(application\/pdf|image\/)/.test(mime)) return apiFileData(fileId);
  var P = PropertiesService.getScriptProperties(), key = 'TPDF_' + f.getId(), old = P.getProperty(key);
  if (old) { try { var c = DriveApp.getFileById(old); if (!c.isTrashed()) return apiFileData(old); } catch (e) { /* gone → made again */ } }
  var to = /\.(docx?|odt|rtf|txt)$/i.test(name) ? 'document' : /\.(xlsx?|ods|csv)$/i.test(name) ? 'spreadsheet' : /\.(pptx?|odp)$/i.test(name) ? 'presentation' : '';
  if (!to) throw AppError('النوع ده مابيتطبعش من الموقع — نزّله واطبعه من جهازك');
  var tmp = null;
  try {
    tmp = Drive.Files.copy({ name: 'مؤقت — ' + name, mimeType: 'application/vnd.google-apps.' + to }, f.getId(), { supportsAllDrives: true, fields: 'id' });
    var pdf = tplFolder_().createFile(DriveApp.getFileById(tmp.id).getAs('application/pdf').setName(name.replace(/\.[^.]+$/, '') + ' (للطباعة).pdf'));
    P.setProperty(key, pdf.getId());
    return apiFileData(pdf.getId());
  } catch (e) {
    console.error('template pdf', e && e.stack);
    throw AppError('ماقدرناش نجهّز الملف للطباعة — نزّله واطبعه من جهازك');
  } finally { if (tmp) { try { DriveApp.getFileById(tmp.id).setTrashed(true); } catch (e) { /* left in the folder */ } } }
}
/** The project owner's Drive folder (created if needed), for the coordinator's links. */
function apiProjectFolderUrl(projectId) {
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === projectId; })[0];
  if (!p) throw AppError('المشروع غير موجود');
  return projectFolder_(p).getUrl();
}
function getOrCreateFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/* ---------------- setup ---------------- */
/** Simple trigger: any edit of a library sheet refreshes the library cache (mentors see it on their next load). */
function onEdit(e) {
  try { if (e && e.range && /^LIB_/.test(e.range.getSheet().getName())) invalidateLibCache_(); } catch (x) {}
}

function setupSystem() {
  invalidateLibCache_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  var report = [];
  LIB_TABLES.forEach(function (t) {
    var sh = ss.getSheetByName(t);
    if (!sh) report.push('تنبيه: ورقة المكتبة مفقودة: ' + t + ' (استورد ملف Athar_Mentoring_System.xlsx كاملًا)');
    else report.push('✓ ' + t + ': ' + Math.max(0, sh.getLastRow() - 2) + ' صف');
  });
  DB_TABLES.forEach(function (t) {
    var keys = SCHEMA[t], labels = SCHEMA_LABELS[t];
    var sh = ss.getSheetByName(t);
    if (!sh) {
      sh = ss.insertSheet(t);
      sh.getRange(1, 1, 1, keys.length).setValues([labels]).setFontWeight('bold').setBackground('#145a63').setFontColor('#ffffff');
      sh.getRange(2, 1, 1, keys.length).setValues([keys]).setFontColor('#8a9599').setFontSize(8);
      sh.setFrozenRows(2); sh.setRightToLeft(true);
      report.push('+ أنشئت ورقة ' + t);
    } else {
      var have = sh.getRange(2, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
      keys.forEach(function (k, i) {
        if (have.indexOf(k) < 0) { var col = sh.getLastColumn() + 1; sh.getRange(1, col).setValue(labels[i]); sh.getRange(2, col).setValue(k); report.push('+ عمود جديد ' + k + ' في ' + t); }
      });
      report.push('✓ ' + t + ': ' + Math.max(0, sh.getLastRow() - 2) + ' سجل');
    }
    // text format for every non-date/non-number column so codes like 0101... are not converted
    keys.forEach(function (k, i) {
      var rng = sh.getRange(3, i + 1, sh.getMaxRows() - 2, 1);
      if (DATE_FIELDS.indexOf(k) >= 0) rng.setNumberFormat('yyyy-mm-dd');
      else if (TIMESTAMP_FIELDS.indexOf(k) >= 0) rng.setNumberFormat('@');
      else if (NUMBER_FIELDS.indexOf(k) < 0) rng.setNumberFormat('@');
    });
  });
  useSheets_();
  if (!DB.all('DB_Mentors').filter(function (m) { return m.DataType !== C.TEST; }).length) {
    var me = Session.getActiveUser().getEmail();
    apiCreateMentor({ MentorName: me ? me.split('@')[0] : 'المنتور 1', Email: me });
    report.push('+ أضيف منتور افتراضي (عدّل الاسم من ورقة DB_Mentors)');
  }
  SpreadsheetApp.getUi().alert('إعداد النظام', report.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

function menuIntegrity() {
  useSheets_();
  var r = apiIntegrityCheck();
  SpreadsheetApp.getUi().alert('فحص سلامة البيانات', r.ok ? '✓ لا توجد مشكلات.' : r.issues.slice(0, 40).join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}
function menuLoadTestData() {
  useSheets_();
  var out = DB.withLock(function () { return loadTestData_(); });
  SpreadsheetApp.getUi().alert('البيانات التجريبية', 'تم تحميل 3 مشروعات تجريبية (معرفاتها تبدأ بـ TEST-):\n' + out.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}
function menuDeleteTestData() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('حذف البيانات التجريبية', 'سيتم حذف كل الصفوف المعلّمة «تجريبي» فقط. البيانات الفعلية لن تتأثر. متابعة؟', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  useSheets_();
  var n = deleteTestData_();
  ui.alert('تم', 'حُذف ' + n + ' صفًا تجريبيًا.', ui.ButtonSet.OK);
}

/** Removes ONLY rows marked «تجريبي». Real data is never deleted by the system. */
function deleteTestData_() {
  var ss = getSpreadsheet_(), removed = 0;
  DB.withLock(function () {
    DB_TABLES.forEach(function (t) {
      var sh = ss.getSheetByName(t); if (!sh || sh.getLastRow() < 3) return;
      var keys = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
      var col = keys.indexOf('DataType'); if (col < 0) return;
      var vals = sh.getRange(3, 1, sh.getLastRow() - 2, keys.length).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        if (String(vals[i][col]) === C.TEST) { sh.deleteRow(i + 3); removed++; }
      }
    });
  });
  DB.invalidate();
  return removed;
}

/* ---------------- move projects to another mentor (coordinator) ---------------- */
function menuMoveProjects() {
  var html = HtmlService.createHtmlOutputFromFile('MoveProjects').setWidth(560).setHeight(620);
  SpreadsheetApp.getUi().showModalDialog(html, 'نقل مشروعات لمنتور آخر');
}
/** Called from the window. */
function moveDialogData() { useSheets_(); return moveDialogData_(); }
function moveProjectsFromDialog(projectIds, mentorId) {
  useSheets_();
  var r = apiMoveProjects(projectIds, mentorId);
  try { refreshCoordinatorSheets_(); } catch (e) { console.error('coordinator sheets', e && e.stack); }
  return r;
}

/* ------------------------------------------------------------------ advanced mode password */
var ADV_DEFAULT_HASH_ = 'bb99054614e24abf17fd8b0374e47f03a63b1cc441b2a8e95847e9b0d0a478a1';
function advHash_(pw) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'athar-adv|' + String(pw || ''), Utilities.Charset.UTF_8)
    .map(function (b) { return ((b + 256) % 256).toString(16).replace(/^(.)$/, '0$1'); }).join('');
}
/** The pass the page keeps after the password was typed once: changes whenever the password changes. */
function advToken_() {
  var P = PropertiesService.getScriptProperties(), secret = P.getProperty('ADV_SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); P.setProperty('ADV_SECRET', secret); }
  return advHash_(secret + '|' + (P.getProperty('ADV_PW_HASH') || ADV_DEFAULT_HASH_));
}
function advOk_() { return !!ADV_TOKEN_ && ADV_TOKEN_ === advToken_(); }
/* «التقارير»: its own password (until the coordinator sets one, the advanced password opens it) */
function repToken_() {
  advToken_();
  var P = PropertiesService.getScriptProperties();
  return advHash_(P.getProperty('ADV_SECRET') + '|rep|' + (P.getProperty('REP_PW_HASH') || P.getProperty('ADV_PW_HASH') || ADV_DEFAULT_HASH_));
}
function repOk_() { return advOk_() || (!!REP_TOKEN_ && REP_TOKEN_ === repToken_()); }
function apiRepLogin(pw) {
  var P = PropertiesService.getScriptProperties(), want = P.getProperty('REP_PW_HASH'), adv = P.getProperty('ADV_PW_HASH') || ADV_DEFAULT_HASH_;
  Utilities.sleep(400);
  var h = advHash_(pw);
  if (h !== (want || adv) && h !== adv) throw AppError('كلمة السر غير صحيحة');
  return repToken_();
}
/** From the advanced mode: the password the reports' viewers type (every device must type it again). */
function apiRepSetPassword(pw) {
  if (String(pw || '').length < 6) throw AppError('كلمة السر 6 حروف على الأقل');
  PropertiesService.getScriptProperties().setProperty('REP_PW_HASH', advHash_(pw));
  return { ok: true };
}
/** What only the advanced mode does: a full (non-simple) save, moving projects, mentors, test data, library and folders. */
function advOnly_(fn, args) {
  if (fn === 'finalize') return !(args && args[1] && args[1].mode === 'simple');
  return ['movePage', 'alignSessionMentors', 'createMentor', 'mentorsAdmin', 'saveMentor', 'setMentorDay', 'setMentorStar', 'setCoachStar', 'deleteMentor', 'restoreMentor', 'loadTestData', 'deleteTestData', 'reloadLibrary',
    'tidyProjectFolders', 'shareProjectFiles', 'refreshCoordinator', 'advSetPassword', 'taskAudit', 'distribute', 'saveMatchSettings', 'applySchedule', 'nudgeSession', 'openSessionsNow', 'dropReopened', 'deleteSession', 'sessionLog', 'restoreSessionVersion', 'supaSetup', 'supaImport', 'supaSyncNow', 'supaInstallTrigger', 'supaWho', 'saveBaseline', 'importBaseline', 'baselineSheetRows', 'coaches', 'saveCoach', 'setProjectCoaches', 'reports', 'reportsCount', 'reportUpdate', 'updateProject', 'deleteProject', 'repSetPassword', 'today', 'updateTemplate', 'deleteTemplate', 'saveTplCat', 'plans', 'savePlans', 'updatePlan', 'uploadPlan', 'planFolder', 'planCommentRows', 'coachNoteRows', 'importCoachNotes', 'importPlanComments', 'savePlanComment', 'deletePlanComment'].indexOf(fn) >= 0;
}
/* ---------------- coaches' sign-in ---------------- */
function coachToken_(c) {
  advToken_();   // makes sure the secret exists
  var secret = PropertiesService.getScriptProperties().getProperty('ADV_SECRET');
  return c.CoachID + '.' + advHash_(secret + '|coach|' + c.CoachID + '|' + c.PwHash);
}
function coachFromToken_() {
  var t = String(COACH_TOKEN_ || ''), id = t.split('.')[0];
  if (!id) return null;
  var c = coachById_(id);
  return c && c.Active !== C.NO && coachToken_(c) === t ? c : null;
}
/** The signed-in coach sets or changes his own password; the page gets a new pass. */
function apiCoachSetPassword(pw) {
  var c = coachFromToken_();
  if (!c) throw Object.assign(AppError('سجّل الدخول ككوتش من تاني.'), { details: ['COACH_AUTH'] });
  if (str_(pw).length < 4) throw AppError('كلمة السر لازم ٤ حروف أو أرقام على الأقل');
  var h = coachHash_(pw);
  DB.withLock(function () { DB.update('DB_Coaches', 'CoachID', c.CoachID, { PwHash: h, UpdatedAt: DB.now() }); });
  c.PwHash = h;
  return { token: coachToken_(c) };
}
function apiCoachLogin(coachId, pw) {
  var c = coachById_(str_(coachId));
  Utilities.sleep(400);
  // no password yet → the coach enters with the name only (and can set one from inside)
  if (!c || c.Active === C.NO || (str_(c.PwHash) && coachHash_(pw) !== c.PwHash)) throw AppError('الاسم أو كلمة السر غير صحيحة');
  return { token: coachToken_(c), coach: coachPublic_(c) };
}
/** «استيراد بيانات الاستبيان» tab of the database sheet → rows for apiImportBaseline (same columns as the template). */
var BASE_IMPORT_SHEET_ = 'استيراد بيانات الاستبيان';
/** Only the questions the profile uses leave the sheet (never the ID number, address, income, savings or threats). */
function baseKeep_(h) {
  var m = /^(\d+)\./.exec(h);
  if (h === '0') return true;   // a column with no name in the export (read only for a mobile number)
  if (!m) return ['_id', 'calculation_age', 'رقم التليفون', 'كود المشروع'].indexOf(h) >= 0;
  return /^(102|105|107|108|109|110|111|113|114|116|118|175|177|178|184|185|190|191|192|193|194|195|196|197|198|199|200|201|203|204|205|206|207|208|209|210|211|212|216|219|220|225)$/.test(m[1]);
}
function baselineSheetRows_() {
  var sh = getSpreadsheet_().getSheetByName(BASE_IMPORT_SHEET_);
  if (!sh) throw AppError('مفيش تاب باسم «' + BASE_IMPORT_SHEET_ + '» في شيت الداتا بيز');
  if (sh.getLastRow() < 2) throw AppError('تاب «' + BASE_IMPORT_SHEET_ + '» فاضي — الصق البيانات تحت صف العناوين');
  var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), H = v[0].map(function (h) { return String(h).trim(); });
  var rows = v.slice(1).filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); }).map(function (r) {
    var o = {}; H.forEach(function (h, i) { if (h && baseKeep_(h)) o[h] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Africa/Cairo', 'yyyy-MM-dd') : r[i]; }); return o; });
  return { rows: rows, sheet: BASE_IMPORT_SHEET_ };
}
function apiAdvLogin(pw) {
  var want = PropertiesService.getScriptProperties().getProperty('ADV_PW_HASH') || ADV_DEFAULT_HASH_;
  Utilities.sleep(400);
  if (advHash_(pw) !== want) throw AppError('كلمة السر غير صحيحة');
  return advToken_();
}
/** New password (asked from inside the advanced mode): every device must type it again. */
function apiAdvSetPassword(pw) {
  if (String(pw || '').length < 6) throw AppError('كلمة السر 6 حروف على الأقل');
  PropertiesService.getScriptProperties().setProperty('ADV_PW_HASH', advHash_(pw));
  return advToken_();
}

/* ------------------------------------------------------------------ print requests (a saved session → «السجلات») */
var PRINT_SHEET_ = 'طلبات الطباعة';
var PRINT_COLS_ = ['الرقم', 'كود الجلسة', 'صاحب المشروع', 'رقم الجلسة', 'المنتور', 'وقت الطلب', 'طلبها', 'الحالة', 'وقت الطباعة', 'طبعها'];
function printSheet_() {
  var ss = getSpreadsheet_(), sh = ss.getSheetByName(PRINT_SHEET_);
  if (!sh) { sh = ss.insertSheet(PRINT_SHEET_); sh.getRange(1, 1, 1, PRINT_COLS_.length).setValues([PRINT_COLS_]).setFontWeight('bold'); sh.setFrozenRows(1); try { sh.setRightToLeft(true); } catch (e) {} }
  return sh;
}
function printLock_(fn) { var l = LockService.getScriptLock(); if (!l.tryLock(20000)) throw AppError('النظام مشغول؛ حاول مرة أخرى'); try { return fn(); } finally { l.releaseLock(); } }
function addPrintRequest_(sid) {
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sid; })[0]; if (!s) return;
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === s.ProjectID; })[0] || {};
  var m = DB.all('DB_Mentors').filter(function (x) { return x.MentorID === s.MentorID; })[0] || {};
  printLock_(function () {
    var sh = printSheet_(), n = sh.getLastRow();
    sh.getRange(n + 1, 1, 1, PRINT_COLS_.length).setNumberFormat('@').setValues([['PR-' + pad_(n, 5), sid, str_(p.OwnerName || p.ProjectName), String(s.SessionNo), str_(m.MentorName), DB.now(), DB.user(), 'جديد', '', '']]);
  });
}
/** One request row for a form (sid «TPL:<id>», the copies in the session-number column). */
function insertTplPrint_(r) {
  var sh = printSheet_(), n = sh.getLastRow();
  sh.getRange(n + 1, 1, 1, PRINT_COLS_.length).setNumberFormat('@').setValues([['PR-' + pad_(n, 5), r.sid, r.owner, r.copies, r.mentor, DB.now(), DB.user(), 'جديد', '', '']]);
}
/** «طلب طباعة» for a form of the library: it joins the same list the sessions' sheets are printed from. */
function apiRequestTemplatePrint(o) {
  o = o || {};
  var t = tplList_().items.filter(function (x) { return x.TplID === o.id; })[0]; if (!t) throw AppError('النموذج غير موجود');
  var n = Math.min(100, Math.max(1, Math.round(Number(o.copies)) || 1));
  var m = DB.all('DB_Mentors').filter(function (x) { return x.MentorID === o.mentorId; })[0] || {};
  printLock_(function () { insertTplPrint_({ sid: 'TPL:' + t.TplID, owner: 'نموذج: ' + str_(t.Title), copies: String(n), mentor: str_(m.MentorName) || str_(o.by) }); });
  return { ok: true, copies: n };
}
function printRows_() {
  var sh = printSheet_(), n = sh.getLastRow(); if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, PRINT_COLS_.length).getDisplayValues().map(function (r, i) {
    return { row: i + 2, id: r[0], sid: r[1], owner: r[2], no: r[3], mentor: r[4], at: r[5], by: r[6], status: r[7], printedAt: r[8], printedBy: r[9] }; });
}
/** Waiting requests (oldest first) and the last ones printed today. */
/** «طلب طباعة» for a session already saved (the save itself no longer sends one). */
function apiRequestPrint(sid) {
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sid; })[0];
  if (!s) throw AppError('الجلسة غير موجودة');
  if (s.Status !== C.SES_SAVED) throw AppError('احفظ الجلسة الأول، وبعدين اطلب طباعتها');
  addPrintRequest_(sid);
  return { ok: true };
}
function apiPrintRequests() {
  var rows = printRows_(), today = DB.today();
  return { pending: rows.filter(function (r) { return r.status === 'جديد'; }),
    done: rows.filter(function (r) { return r.status !== 'جديد' && r.printedAt.slice(0, 10) === today; }).slice(-15).reverse() };
}
/** Marks a request printed; returns false if someone else printed it first (two screens on «السجلات» never print it twice). */
function apiPrintClaim(id) {
  return printLock_(function () {
    var r = printRows_().filter(function (x) { return x.id === id; })[0]; if (!r || r.status !== 'جديد') return false;
    printSheet_().getRange(r.row, 8, 1, 3).setNumberFormat('@').setValues([['تمت الطباعة', DB.now(), DB.user()]]);
    return true;
  });
}

/* ------------------------------------------------------------------ problem reports: a mentor → «البلاغات» in the advanced mode */
// Any user can send one (an error that appeared on the page, or a problem / difficulty they face with the system);
// the advanced mode lists them, marks them followed up or solved, and writes a reply the mentor sees under «بلاغاتي».
var REPORT_SHEET_ = 'بلاغات المنتورز';
var REPORT_KEYS_ = ['ID', 'CreatedAt', 'Mentor', 'Kind', 'Message', 'ErrorText', 'Page', 'Project', 'SessionID', 'Device', 'Build', 'Status', 'Reply', 'HandledBy', 'HandledAt'];
var REPORT_COLS_ = ['الرقم', 'الوقت', 'المنتور', 'النوع', 'الوصف', 'نص الخطأ', 'الشاشة', 'المشروع', 'كود الجلسة', 'الجهاز', 'نسخة الموقع', 'الحالة', 'الرد', 'تابعه', 'وقت المتابعة'];
var REPORT_KINDS_ = ['خطأ في النظام', 'مشكلة أو تحدٍّ في العمل', 'اقتراح'];
var REPORT_STATUS_ = ['جديد', 'قيد المتابعة', 'تم الحل'];
function reportsSheet_() {
  var ss = getSpreadsheet_(), sh = ss.getSheetByName(REPORT_SHEET_);
  if (!sh) { sh = ss.insertSheet(REPORT_SHEET_); sh.getRange(1, 1, 1, REPORT_COLS_.length).setValues([REPORT_COLS_]).setFontWeight('bold'); sh.setFrozenRows(1); try { sh.setRightToLeft(true); } catch (e) {} }
  return sh;
}
/** Storage (the Google Sheet here; the Supabase table APP_Reports in edge/overrides.js). Callers hold the lock for writes. */
function reportRows_() {
  var sh = reportsSheet_(), n = sh.getLastRow(); if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, REPORT_KEYS_.length).getDisplayValues().filter(function (r) { return r[0]; }).map(function (r, i) {
    var o = { _row: i + 2 }; REPORT_KEYS_.forEach(function (k, j) { o[k] = r[j]; }); return o; });
}
function reportInsert_(o) {
  var sh = reportsSheet_();
  sh.getRange(sh.getLastRow() + 1, 1, 1, REPORT_KEYS_.length).setNumberFormat('@').setValues([REPORT_KEYS_.map(function (k) { return str_(o[k]); })]);
}
function reportUpdate_(id, patch) {
  var r = reportRows_().filter(function (x) { return x.ID === id; })[0]; if (!r) throw AppError('البلاغ غير موجود');
  var v = REPORT_KEYS_.map(function (k) { return k in patch ? str_(patch[k]) : r[k]; });
  reportsSheet_().getRange(r._row, 1, 1, REPORT_KEYS_.length).setNumberFormat('@').setValues([v]);
}
function reportPublic_(r) { var o = {}; REPORT_KEYS_.forEach(function (k) { o[k] = r[k] || ''; }); return o; }
/** A mentor sends a report. Returns its number. */
function apiReportProblem(o) {
  o = o || {};
  var msg = str_(o.message).slice(0, 3000), err = str_(o.errorText).slice(0, 4000);
  if (!msg && !err) throw AppError('اكتب وصفًا مختصرًا للمشكلة');
  var kind = REPORT_KINDS_.indexOf(str_(o.kind)) >= 0 ? str_(o.kind) : (err ? REPORT_KINDS_[0] : REPORT_KINDS_[1]);
  var who = DB.user();
  return printLock_(function () {
    var rows = reportRows_(), now = DB.now();
    // the same text sent twice by mistake (double tap, a second try after a slow answer): the first one is kept
    var dup = rows.filter(function (r) { return r.Mentor === who && r.Message === msg && r.ErrorText === err && r.CreatedAt.slice(0, 13) === now.slice(0, 13); })[0];
    if (dup) return { id: dup.ID, duplicate: true };
    var id = 'RP-' + pad_(rows.length + 1, 5);
    reportInsert_({ ID: id, CreatedAt: now, Mentor: who, Kind: kind, Message: msg, ErrorText: err, Page: str_(o.page).slice(0, 120),
      Project: str_(o.project).slice(0, 160), SessionID: str_(o.sessionId).slice(0, 40), Device: str_(o.device).slice(0, 200), Build: str_(o.build).slice(0, 20),
      Status: REPORT_STATUS_[0], Reply: '', HandledBy: '', HandledAt: '' });
    return { id: id };
  });
}
/** The sender's own reports (newest first), with the status and the reply. */
function apiMyReports() {
  var who = DB.user();
  return reportRows_().filter(function (r) { return r.Mentor === who; }).reverse().slice(0, 20).map(reportPublic_);
}
/** Advanced mode: every report, newest first, and how many are new or being followed up. */
function apiReports() {
  var rows = reportRows_();
  return { list: rows.slice().reverse().slice(0, 300).map(reportPublic_),
    counts: { 'جديد': rows.filter(function (r) { return r.Status === 'جديد'; }).length, 'قيد المتابعة': rows.filter(function (r) { return r.Status === 'قيد المتابعة'; }).length, all: rows.length } };
}
/** Advanced mode, polled: the number of new reports and the newest one (for the badge and the alert). */
function apiReportsCount() {
  var rows = reportRows_(), fresh = rows.filter(function (r) { return r.Status === 'جديد'; }), last = rows[rows.length - 1];
  return { fresh: fresh.length, lastId: last ? last.ID : '', last: last ? { id: last.ID, mentor: last.Mentor, kind: last.Kind, at: last.CreatedAt } : null };
}
/** Advanced mode: status and / or reply for one report. */
function apiReportUpdate(o) {
  o = o || {}; var id = str_(o.id), p = {};
  if (o.status !== undefined) { if (REPORT_STATUS_.indexOf(str_(o.status)) < 0) throw AppError('حالة غير معروفة'); p.Status = str_(o.status); }
  if (o.reply !== undefined) p.Reply = str_(o.reply).slice(0, 2000);
  if (!Object.keys(p).length) return true;
  p.HandledBy = DB.user(); p.HandledAt = DB.now();
  return printLock_(function () { reportUpdate_(id, p); return reportPublic_(reportRows_().filter(function (r) { return r.ID === id; })[0]); });
}

/* ------------------------------------------------------------------ a mentor's own version of library tasks (name and steps) */
var MTE_SHEET_ = 'تعديلات المهام للمنتورز';
var MTE_COLS_ = ['المنتور', 'كود المهمة', 'اسم المهمة (معدّل)', 'الخطوات (معدّلة)', 'آخر تعديل', 'اسم المهمة في المكتبة'];
function mteSheet_() {
  var ss = getSpreadsheet_(), sh = ss.getSheetByName(MTE_SHEET_);
  if (!sh) { sh = ss.insertSheet(MTE_SHEET_); sh.getRange(1, 1, 1, MTE_COLS_.length).setValues([MTE_COLS_]).setFontWeight('bold'); sh.setFrozenRows(1); try { sh.setRightToLeft(true); } catch (e) {} }
  return sh;
}
function mteRows_() { var sh = mteSheet_(), n = sh.getLastRow(); return n < 2 ? [] : sh.getRange(2, 1, n - 1, MTE_COLS_.length).getDisplayValues(); }
/** The library tasks this mentor changed: { TaskID: { name, steps:[{title,text}] } } — no one else sees them. */
function apiMentorTaskEdits(mentorId) {
  var o = {}; if (!mentorId) return o;
  mteRows_().forEach(function (r) { if (r[0] === mentorId) o[r[1]] = { name: r[2], steps: snapSteps_(r[3]) }; });
  return o;
}
/** Saves (or with reset: removes) a mentor's version of one library task. */
function apiSaveMentorTaskEdit(e) {
  e = e || {}; var mid = str_(e.mentorId), tid = str_(e.taskId), L = lib_();
  if (!mid || !DB.all('DB_Mentors').some(function (m) { return m.MentorID === mid; })) throw AppError('اختر المنتور أولًا');
  if (!L.action[tid]) throw AppError('المهمة غير موجودة في المكتبة');
  var steps = (e.steps || []).filter(function (x) { return str_(x.title) || str_(x.text); });
  return printLock_(function () {
    var sh = mteSheet_(), rows = mteRows_(), at = -1;
    rows.forEach(function (r, i) { if (r[0] === mid && r[1] === tid) at = i + 2; });
    if (e.reset) { if (at > 0) sh.deleteRow(at); return apiMentorTaskEdits(mid); }
    var row = [[mid, tid, str_(e.name).slice(0, 200), editedStepsText_(steps), DB.now(), L.action[tid].TaskName]];
    if (at > 0) sh.getRange(at, 1, 1, MTE_COLS_.length).setNumberFormat('@').setValues(row);
    else sh.getRange(sh.getLastRow() + 1, 1, 1, MTE_COLS_.length).setNumberFormat('@').setValues(row);
    return apiMentorTaskEdits(mid);
  });
}

/* ------------------------------------------------------------------ sessions open right now, and «نبّه المنتور» (advanced mode) */
// Every open session page sends a small heartbeat (every ~30 s); it is kept in the cache only, never in the sheets.
function hbCache_() { return CacheService.getScriptCache(); }
function hbIndex_() { try { return JSON.parse(hbCache_().get('hb_index') || '{}'); } catch (e) { return {}; } }
/** The mentor's page says «this session is open» (with when its timer started) and gets back any time alert sent to it. */
function apiSessionPing(o) {
  o = o || {}; var sid = str_(o.sid); if (!sid) return {};
  var now = Date.now(), c = hbCache_(), idx = hbIndex_();
  // saved meanwhile (another tab or device): it is not an open session any more, and the page left behind is told so
  if (DB.all('DB_Sessions').some(function (s) { return s.SessionID === sid && s.Status === C.SES_SAVED; })) {
    if (idx[sid]) { delete idx[sid]; try { c.put('hb_index', JSON.stringify(idx), 3600); } catch (e) { /* skip */ } }
    return { saved: true };
  }
  // the start is worked out on the server's clock: a phone with a wrong date or time must not show 96 hours
  var prev = idx[sid], H12 = 12 * 3600000, st;
  if (o.elapsed !== undefined && +o.elapsed >= 0) st = now - Math.min(+o.elapsed, H12);
  else { st = +o.start || now; if (st > now + 60000 || now - st > H12) st = prev && prev.start <= now && now - prev.start <= H12 ? prev.start : now; }
  idx[sid] = { m: str_(o.mentor).slice(0, 80), o: str_(o.owner).slice(0, 80), n: str_(o.no), start: st, last: now };
  Object.keys(idx).forEach(function (k) { if (now - idx[k].last > 3 * 60000) delete idx[k]; });
  try { c.put('hb_index', JSON.stringify(idx), 3600); } catch (e) { /* cache full: skip */ }
  var nd = c.get('nudge_' + sid);
  return nd ? { nudge: JSON.parse(nd) } : {};
}
/** Sessions whose page pinged in the last 2 minutes — open right now. */
function apiOpenSessionsNow() {
  var now = Date.now(), idx = hbIndex_(), c = hbCache_();
  return Object.keys(idx).filter(function (k) { return now - idx[k].last <= 2 * 60000; }).map(function (k) {
    var x = idx[k], nd = c.get('nudge_' + k); return { sid: k, mentor: x.m, owner: x.o, no: x.n, start: x.start, last: x.last, now: now, nudged: nd ? JSON.parse(nd).at : 0 }; })
    .sort(function (a, b) { return a.start - b.start; });
}
/** Sends a time alert to that session's page: the timer shakes and a notice appears (only while the session is open). */
function apiNudgeSession(o) {
  o = o || {}; var sid = str_(o.sid); if (!sid) throw AppError('الجلسة غير محددة');
  if (!hbIndex_()[sid]) throw AppError('الجلسة دي مش مفتوحة دلوقتي');
  var n = { id: Utilities.getUuid().slice(0, 8), at: Date.now(), silent: !!o.silent, msg: o.silent ? '' : str_(o.msg).slice(0, 160) || 'الوقت اتأخر — يا ريت تختم الجلسة', by: str_(REQUEST_USER_).slice(0, 60) };
  hbCache_().put('nudge_' + sid, JSON.stringify(n), 1800);
  return n;
}
