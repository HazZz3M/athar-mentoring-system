/**
 * Athar Mentoring System — core business logic.
 * Platform-independent: all storage goes through the global DB adapter
 * (SheetDb in Google Apps Script, MemoryDb in tests and in the offline demo).
 * Historical records are append-only: reviews, occurrences, KPI values, diagnoses and logs are never edited.
 * Assignment rows keep the original assignment unchanged; only the clearly-labelled "(محسوب)" cache columns are refreshed.
 */

var C = {
  YES: 'نعم', NO: 'لا', REAL: 'فعلي', TEST: 'تجريبي',
  EV_FILE: 'ملف مرفوع', ST_DONE: 'مكتملة', ST_PART: 'مكتملة جزئيًا', ST_PROG: 'قيد التنفيذ', ST_NOT: 'لم تبدأ', ST_BLOCK: 'متعثرة', ST_NEW: 'جديدة',
  DEC_DONE: 'تم الإنجاز', DEC_CONT: 'استمرار كما هو', DEC_CARRY: 'ترحيل بموعد جديد', DEC_MOD: 'تعديل/تبسيط',
  DEC_SPLIT: 'تقسيم لمهام أصغر', DEC_PAUSE: 'إيقاف مؤقت', DEC_CANCEL: 'إلغاء لعدم الملاءمة', DEC_ESC: 'تصعيد/دعم إضافي',
  R_CONT: 'استمرار', R_MOD: 'تعديل', R_PAUSE: 'إيقاف مؤقت', R_END: 'إنهاء', R_RESUME: 'إعادة تفعيل',
  RS_ACTIVE: 'نشط', RS_PAUSED: 'متوقف مؤقتًا', RS_ENDED: 'منتهي',
  OCC_DONE: 'تم', OCC_PART: 'جزئي', OCC_MISS: 'لم يتم', OCC_NA: 'غير مستحق/إجازة',
  SES_DRAFT: 'مسودة', SES_SAVED: 'محفوظة',
  LOG_UNDO_EDIT: 'إلغاء التعديل والرجوع للنسخة المحفوظة',
  REOPENED: 'REOPENED',   // UndoJSON of a saved session reopened for editing starts with this; what follows is the save itself, so the edit can be cancelled (apiUndoEdit)
  T_IMPROVE: 'تحسين', T_CORE: 'روتين أساسي', T_LINKED: 'روتين مرتبط بالاستراتيجية',
  DIAG_CONF: 'مؤكد بدليل', DIAG_LIKELY: 'مرجح ويحتاج تحقق', DIAG_NA: 'غير منطبق',
  WEEKEND: [5],          // Friday (0=Sunday). Change if the business rests on another day.
  MAX_DAILY_SLOTS: 31,
  NEW_TASKS_SOFT_LIMIT: 3,
  PROGRAM_NAME: 'برنامج جذور النمو · تدريب أصحاب المشاريع',
  T_CUSTOM_R: 'روتين مخصص',   // a routine the mentor writes by hand (RoutineID 'CUSTOM')
  UNKNOWN: 'غير معروف حتى الآن'
};
/** «التمبلت الأول: الوصف الحالي للمشروع» — eight aspects, filled in the first session, then updated when something changes. */
C.PROFILE = [
  ['Product', 'المنتج أو الخدمة', 'ما المنتجات أو الخدمات التي يقدمها المشروع تحديدًا؟ الأصناف والأسعار وأي أرقام متاحة.'],
  ['Market', 'السوق والعملاء', 'من العملاء؟ ومن أين؟ وكم عدد العملاء أو الطلبات في الفترة الأخيرة؟'],
  ['Marketing', 'التسويق والمبيعات', 'كيف يصل المشروع إلى العملاء؟ وما القنوات الفعّالة؟'],
  ['Operations', 'العمليات والإنتاج', 'كيف يُنفَّذ العمل؟ ومن يعمل في المشروع؟ وما المعدات والطاقة الإنتاجية؟'],
  ['Finance', 'الإدارة المالية', 'كم الدخل وعن أي فترة؟ هل توجد سجلات؟ وهل التكاليف محسوبة؟'],
  ['Team', 'الإدارة والفريق', 'من يتخذ القرار؟ ومن يساعد في العمل؟'],
  ['Legal', 'القانوني والتراخيص', 'هل يوجد سجل تجاري أو تراخيص؟ وما الناقص؟'],
  ['Growth', 'النمو والشراكات', 'هل توجد شراكات أو فرص توسع قريبة؟']];
/** The project's place in the value chain (used to link producers with traders). */
/* ------------------------------------------------------------------ the project's role(s) in the value chain */
C.CHAIN_ROLES = ['منتج', 'تاجر أو موزّع', 'مقدم خدمة'];
C.CHAIN_ROLE_INFO = { 'منتج': 'بيصنّع أو يربّي أو يزرع المنتج بنفسه — زي تربية الفراخ، الخياطة، عمل الجبن.',
  'تاجر أو موزّع': 'بيشتري بضاعة جاهزة ويبيعها لغيره، جملة أو قطاعي، من غير ما يصنّعها.',
  'مقدم خدمة': 'بيبيع شغل أو خدمة مش منتج — زي التفصيل حسب الطلب، الصيانة، النقل، أو الخدمة البيطرية.' };
/** «منتج، تاجر أو موزّع» (and the old «منتج وتاجر») → the separate roles, in the list's order. */
function chainRoles_(v) {
  var s = str_(v); if (!s) return [];
  if (/منتج وتاجر/.test(s)) s = s.replace('منتج وتاجر', 'منتج، تاجر أو موزّع');
  return C.CHAIN_ROLES.filter(function (r) { return s.indexOf(r) >= 0; });
}
C.PROFILE_KEYS = C.PROFILE.map(function (a) { return a[0]; });
C.CLOSING_DECISIONS = [C.DEC_DONE, C.DEC_CANCEL, C.DEC_SPLIT];
C.ORIGIN_EDITED = 'جديدة (معدّلة من المنتور)';
C.DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
C.TASK_STATUSES = [C.ST_DONE, C.ST_PART, C.ST_PROG, C.ST_NOT, C.ST_BLOCK];
C.TASK_DECISIONS = [C.DEC_DONE, C.DEC_CONT, C.DEC_CARRY, C.DEC_MOD, C.DEC_SPLIT, C.DEC_PAUSE, C.DEC_CANCEL, C.DEC_ESC];
C.ROUTINE_DECISIONS = [C.R_CONT, C.R_MOD, C.R_PAUSE, C.R_END, C.R_RESUME];
C.OCC_STATUSES = [C.OCC_DONE, C.OCC_PART, C.OCC_MISS, C.OCC_NA];
C.BARRIERS = ['ضيق الوقت', 'نقص الموارد', 'نقص المعرفة أو المهارة', 'المهمة صعبة', 'ظروف خارجية', 'لم تكن أولوية لصاحب المشروع', 'الاستراتيجية غير مناسبة', 'أخرى'];

/* ------------------------------------------------------------------ helpers */
function AppError(msg) { var e = new Error(msg); e.isAppError = true; return e; }
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function num_(v) { if (v === '' || v === null || v === undefined) return null; if (typeof v === 'number') return v;
  var t = String(v).replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 1632); }).replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 1776); }).replace(/\u066B/g, '.').replace(/[\u066C,\s]/g, '');
  if (t === '') return null; var n = Number(t); return isNaN(n) ? null : n; }
function ids_(s) { return str_(s).split(/[,،;؛|\s]+/).filter(function (x) { return x; }); }
function uniq_(a) { var s = {}, o = []; a.forEach(function (x) { if (x && !s[x]) { s[x] = 1; o.push(x); } }); return o; }
function index_(arr, key) { var m = {}; arr.forEach(function (r) { m[r[key]] = r; }); return m; }
function group_(arr, key) { var m = {}; arr.forEach(function (r) { (m[r[key]] = m[r[key]] || []).push(r); }); return m; }
function pad_(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
function dParse_(s) { var p = str_(s).slice(0, 10).split('-'); if (p.length < 3) return null; return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
function dFmt_(t) { var d = new Date(t); return d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1, 2) + '-' + pad_(d.getUTCDate(), 2); }
function dAdd_(s, n) { return dFmt_(dParse_(s) + n * 86400000); }
function dDiff_(a, b) { return Math.round((dParse_(b) - dParse_(a)) / 86400000); }
function dow_(s) { return new Date(dParse_(s)).getUTCDay(); }
function isDate_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(str_(s)) && dParse_(s) !== null; }
function maxDate_(a, b) { if (!a) return b; if (!b) return a; return a > b ? a : b; }
var DAY_NAMES_ = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function nextId_(table, field, prefix, width) {
  var max = 0, re = new RegExp('^' + prefix.replace(/[-]/g, '\\-') + '(\\d+)$');
  DB.all(table).forEach(function (r) { var m = re.exec(str_(r[field])); if (m) max = Math.max(max, +m[1]); });
  return function () { max++; return prefix + pad_(max, width || 5); };
}
function log_(gen, projectId, sessionId, action, entity, entityId, details, dataType) {
  return { LogID: gen(), Timestamp: DB.now(), User: DB.user(), ProjectID: projectId, SessionID: sessionId || '', Action: action,
    Entity: entity, EntityID: entityId || '', Details: details || '', DataType: dataType || C.REAL };
}

/* ------------------------------------------------------------------ library */
var LIBX_ = null;
function lib_() {
  if (LIBX_) return LIBX_;
  var L = {};
  var used = LIB_TABLES.filter(function (t) { return t !== 'LIB_Examples' && t !== 'LIB_Reconciliation'; });   // reference-only sheets are never read at runtime
  if (DB.libTables) DB.libTables(used);   // fills the read cache from the script cache in one go (Apps Script only)
  used.forEach(function (t) { L[t] = DB.lib(t); });
  L.area = index_(L.LIB_Areas, 'AreaID');
  L.problem = index_(L.LIB_Problems, 'ProblemID');
  L.cause = index_(L.LIB_Causes, 'CauseID');
  L.strategy = index_(L.LIB_Strategies, 'StrategyID');
  L.action = index_(L.LIB_Actions, 'TaskID');
  L.routine = index_(L.LIB_Routines, 'RoutineID');
  L.kpi = index_(L.LIB_KPIs, 'KPIID');
  L.steps = group_(L.LIB_ActionSteps, 'TaskID');
  L.rsteps = group_(L.LIB_RoutineSteps, 'RoutineID');
  Object.keys(L.steps).forEach(function (k) { L.steps[k].sort(function (a, b) { return a.StepNo - b.StepNo; }); });
  Object.keys(L.rsteps).forEach(function (k) { L.rsteps[k].sort(function (a, b) { return a.StepNo - b.StepNo; }); });
  LIBX_ = L;
  return L;
}
function resetLibCache_() { LIBX_ = null; }
function freqText_(code) {
  return { DAILY: 'يومي', WEEKLY: 'أسبوعي', BIWEEKLY: 'كل أسبوعين', MONTHLY: 'شهري' }[code] || '';
}
function normAr_(s) { return str_(s).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim(); }
/** Steps a mentor edited ([{title,text}]) → the text kept on the assignment, and back. */
function editedStepsText_(steps) { return (steps || []).filter(function (x) { return str_(x.title) || str_(x.text); })
  .map(function (x, i) { return (i + 1) + '. ' + (str_(x.title) ? str_(x.title) + ': ' : '') + str_(x.text); }).join('\n'); }
function snapSteps_(t) { return str_(t).split(/\n+/).filter(function (l) { return l.trim(); }).map(function (l) {
  var b = l.replace(/^\s*\d+[.)\-]\s*/, ''), m = /^([^:]{1,80}):\s*(.*)$/.exec(b); return m ? { title: m[1].trim(), text: m[2].trim() } : { title: '', text: b.trim() }; }); }
function stepsText_(taskId) {
  var s = lib_().steps[taskId] || [];
  return s.map(function (x) { return x.StepNo + '. ' + x.StepTitle + ': ' + x.Instruction; }).join('\n');
}

/* ------------------------------------------------------------------ bootstrap & projects */
function apiBootstrap(opts) {
  var ver = DB.libVersion ? DB.libVersion() : '';
  // the browser has this version but the server copy expired: rebuild it now (that also notices library edits made without the edit trigger)
  if (opts && ver && opts.libVersion === ver && typeof libCacheHas_ === 'function' && !libCacheHas_(ver)) { resetLibCache_(); lib_(); ver = DB.libVersion(); }
  var library = null;
  if (!(opts && ver && opts.libVersion === ver)) {   // the browser already has this library version → skip ~350 KB (and reading it)
    var L = lib_();
    library = {};
  ['LIB_Areas', 'LIB_Problems', 'LIB_Causes', 'LIB_Strategies', 'LIB_Actions', 'LIB_ActionSteps', 'LIB_Routines',
    'LIB_RoutineSteps', 'LIB_KPIs', 'LIB_Sources', 'LIB_Lists'].forEach(function (t) { library[t] = L[t] || []; });
  }
  return { library: library, libVersion: ver, projects: opts && opts.withProjects ? apiListProjects({ includeTest: !!opts.includeTest }) : undefined, mentors: DB.all('DB_Mentors').filter(function (m) { return m.Active !== C.NO; })
      .map(function (m) { return { MentorID: m.MentorID, MentorName: m.MentorName, Active: m.Active, DataType: m.DataType, Star: m.Star === C.YES }; }),   // no phone or email: this goes to every device
    user: DB.user(), today: DB.today(), constants: { days: C.DAYS, barriers: C.BARRIERS, statuses: C.TASK_STATUSES, decisions: C.TASK_DECISIONS,
      routineDecisions: C.ROUTINE_DECISIONS, occStatuses: C.OCC_STATUSES, newTasksSoftLimit: C.NEW_TASKS_SOFT_LIMIT } };
}

function apiListProjects(opts) {
  opts = opts || {};
  var mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var sessions = group_(DB.all('DB_Sessions'), 'ProjectID');
  var asg = group_(DB.all('DB_TaskAssignments'), 'ProjectID');
  var files = {}; DB.all('DB_Evidence').forEach(function (e) { if (e.EvidenceType === C.EV_FILE) files[e.ProjectID] = (files[e.ProjectID] || 0) + 1; });
  var coaches = index_(DB.all('DB_Coaches'), 'CoachID'), cr = {};
  DB.all('DB_CoachMsgs').forEach(function (m) { if (m.Side === C.CN_COACH && !str_(m.ReadAt)) cr[m.ProjectID] = (cr[m.ProjectID] || 0) + 1; });
  return DB.all('DB_Projects').filter(function (p) { return opts.includeTest || p.DataType !== C.TEST; }).map(function (p) {
    var ss = (sessions[p.ProjectID] || []);
    var saved = ss.filter(function (s) { return s.Status === C.SES_SAVED; }).sort(function (a, b) { return a.SessionNo - b.SessionNo; });
    var draft = ss.filter(function (s) { return s.Status === C.SES_DRAFT; })[0];
    var last = saved[saved.length - 1];
    var open = (asg[p.ProjectID] || []).filter(function (a) { return a.IsOpen === C.YES; }).length;
    return { ProjectID: p.ProjectID, ProjectName: p.ProjectName, OwnerName: p.OwnerName, BusinessType: p.BusinessType, Governorate: p.Governorate, Location: p.Location || '', GuidanceDay: str_(p.GuidanceDay), GuidanceTime: str_(p.GuidanceTime), Phone: str_(p.Phone),
      Round: p.Round, Status: p.Status, DataType: p.DataType, MentorID: p.MentorID, MentorName: (mentors[p.MentorID] || {}).MentorName || '',
      CoachIDs: str_(p.CoachIDs), CoachNames: ids_(p.CoachIDs).map(function (x) { return (coaches[x] || {}).CoachName || ''; }).filter(String).join('، '),
      CoachReplies: cr[p.ProjectID] || 0, FilesCount: files[p.ProjectID] || 0, SessionsCount: saved.length, LastSessionNo: last ? last.SessionNo : 0, LastSessionDate: last ? last.SessionDate : '',
      NextSessionDate: last ? last.PlanEnd : '', OpenTasks: open, DraftSessionID: draft ? draft.SessionID : '', DraftDate: draft ? str_(draft.SessionDate) : '', DraftMentorID: draft ? str_(draft.MentorID) : '', DraftReopened: !!(draft && str_(draft.ReopenedAt)),
      LastProblem: last && last.FocusProblemID ? (lib_().problem[last.FocusProblemID] || {}).ProblemName : '' };
  });
}

/** Every file uploaded for a project in its saved sessions, newest session first: name, link, session, what it belongs to. */
function apiProjectFiles(projectId) {
  var ses = index_(DB.all('DB_Sessions').filter(function (s) { return s.ProjectID === projectId && s.Status === C.SES_SAVED; }), 'SessionID');
  var asg = index_(DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === projectId; }), 'AssignmentID');
  var ras = index_(DB.all('DB_RoutineAssignments').filter(function (a) { return a.ProjectID === projectId; }), 'RAID');
  return DB.all('DB_Evidence').filter(function (e) { return e.ProjectID === projectId && e.EvidenceType === C.EV_FILE && ses[e.SessionID]; }).map(function (e) {
    var s = ses[e.SessionID], about = e.LinkedType === 'مراجعة مهمة' && asg[e.LinkedID] ? 'دليل: ' + asg[e.LinkedID].TaskName
      : e.LinkedType === 'روتين' && ras[e.LinkedID] ? 'روتين: ' + ras[e.LinkedID].RoutineName : 'ملف إضافي';
    return { name: e.Description, url: e.Link, sessionNo: +s.SessionNo, sessionDate: s.SessionDate, about: about };
  }).sort(function (a, b) { return b.sessionNo - a.sessionNo; });
}

function apiCreateProject(p) {
  p = p || {};
  ['ProjectName', 'OwnerName', 'BusinessType', 'MentorID'].forEach(function (f) {
    if (!str_(p[f])) throw AppError('الحقل مطلوب: ' + SCHEMA_LABELS.DB_Projects[SCHEMA.DB_Projects.indexOf(f)]);
  });
  return DB.withLock(function () {
    var all = DB.all('DB_Projects');
    var dup = all.filter(function (x) { return str_(x.ProjectName) === str_(p.ProjectName) && str_(x.OwnerName) === str_(p.OwnerName); });
    if (dup.length) throw AppError('يوجد مشروع بنفس الاسم وصاحب المشروع بالفعل');
    var isTest = p.DataType === C.TEST, code = projCode_(p.ProjectID);
    if (code && all.some(function (x) { return String(x.ProjectID).toUpperCase() === code.toUpperCase(); })) throw AppError('الكود ' + code + ' مستخدم لمشروع تاني');
    var gen = nextId_('DB_Projects', 'ProjectID', isTest ? 'TEST-PRJ-' : 'PRJ-', 4);
    var row = { ProjectID: code || gen(), GuidanceTime: str_(p.GuidanceTime), CoachIDs: ids_(p.CoachIDs).join(','), ProjectName: str_(p.ProjectName), OwnerName: str_(p.OwnerName), Phone: str_(p.Phone),
      BusinessType: str_(p.BusinessType), Governorate: str_(p.Governorate), Location: str_(p.Location), Round: str_(p.Round),
      MentorID: str_(p.MentorID), StartDate: isDate_(p.StartDate) ? p.StartDate : DB.today(), Status: str_(p.Status) || 'نشط',
      Description: str_(p.Description), GuidanceDay: C.DAYS.indexOf(str_(p.GuidanceDay)) >= 0 ? str_(p.GuidanceDay) : '',
      DataType: isTest ? C.TEST : C.REAL, CreatedAt: DB.now(), CreatedBy: DB.user() };
    DB.insert('DB_Projects', [row]);
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, row.ProjectID, '', 'إنشاء مشروع', 'Project', row.ProjectID, row.ProjectName, row.DataType)]);
    return row;
  });
}

/** A project code typed by the coordinator: «AS2-200» or «R4G_AS2-200» → R4G_AS2-200 (letters, digits and dashes only). */
function projCode_(x) {
  x = str_(x).replace(/\s+/g, '').toUpperCase();
  if (!x) return '';
  if (!/^[A-Z0-9_-]{3,30}$/.test(x)) throw AppError('كود المشروع: حروف إنجليزي وأرقام وشرطة بس، زي R4G_AS2-200');
  return /^R4G_/.test(x) ? x : 'R4G_' + x;
}

/** «إدارة المشروعات»: changes a project's details. The mentor is changed the same way «نقل المشروعات» does it (open drafts follow). */
function apiUpdateProject(o) {
  o = o || {};
  var f = o.fields || {}, id = str_(o.projectId), moveTo = '';
  var out = DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === id; })[0];
    if (!p) throw AppError('المشروع مش موجود');
    var ch = {}, said = [];
    ['ProjectName', 'OwnerName', 'Phone', 'BusinessType', 'Governorate', 'Location', 'Round', 'StartDate', 'Status', 'Description', 'GuidanceTime'].forEach(function (k) {
      if (!(k in f)) return;
      var v = str_(f[k]);
      if (k === 'StartDate' && v && !isDate_(v)) throw AppError('تاريخ البدء مش صحيح');
      if (v !== str_(p[k])) { ch[k] = v; said.push(SCHEMA_LABELS.DB_Projects[SCHEMA.DB_Projects.indexOf(k)]); }
    });
    if ('GuidanceDay' in f) { var d = str_(f.GuidanceDay); if (d && C.DAYS.indexOf(d) < 0) throw AppError('يوم التوجيه مش صحيح'); if (d !== str_(p.GuidanceDay)) { ch.GuidanceDay = d; said.push('يوم التوجيه'); } }
    if ('CoachIDs' in f) { var cs = ids_(f.CoachIDs).join(','); if (cs !== ids_(p.CoachIDs).join(',')) { ch.CoachIDs = cs; said.push('الكوتش'); } }
    if ('OwnerName' in ch && !ch.OwnerName) throw AppError('اسم صاحب المشروع مطلوب');
    if ('MentorID' in f && str_(f.MentorID) && f.MentorID !== p.MentorID) moveTo = str_(f.MentorID);
    if (Object.keys(ch).length) {
      DB.update('DB_Projects', 'ProjectID', id, ch);
      var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
      DB.insert('DB_SessionHistory', [log_(lg, id, '', 'تعديل بيانات المشروع', 'Project', id, said.join('، '), p.DataType)]);
    }
    return { ok: true, changed: said };
  });
  if (moveTo) { apiMoveProjects([id], moveTo); out.changed.push('المنتور'); }
  return out;
}

/**
 * «إدارة المشروعات»: deletes a project and everything recorded for it (sessions, tasks, routines, numbers, files' records,
 * profile, survey data, opportunities, coach visits, history). Needs the project's code typed again as confirmation.
 */
function apiDeleteProject(o) {
  o = o || {};
  var id = str_(o.projectId);
  if (!id || str_(o.confirm).toUpperCase() !== id.toUpperCase()) throw AppError('اكتب كود المشروع زي ما هو علشان تأكد الحذف');
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === id; })[0];
    if (!p) throw AppError('المشروع مش موجود');
    var n = {};
    DB_TABLES.forEach(function (t) {
      if (t === 'DB_Projects' || t === 'DB_Mentors' || t === 'DB_Coaches') return;
      var k = SCHEMA[t];
      if (t === 'DB_NetLinks') n[t] = DB.removeWhere(t, function (r) { return r.SupplierID === id || r.BuyerID === id; });
      else if (k.indexOf('ProjectID') >= 0) n[t] = DB.removeWhere(t, function (r) { return r.ProjectID === id; });
    });
    DB.remove('DB_Projects', 'ProjectID', id);
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, '', '', 'حذف مشروع', 'Project', id, 'اتحذف المشروع وكل بياناته', p.DataType)]);
    var total = 0; Object.keys(n).forEach(function (t) { total += n[t] || 0; });
    return { ok: true, projectId: id, rows: total, byTable: n };
  });
}

/** The programme's rounds in use (for the round list in the project forms). */
function apiRounds() {
  var r = {}; DB.all('DB_Projects').forEach(function (p) { if (str_(p.Round)) r[str_(p.Round)] = 1; });
  return Object.keys(r).sort(function (a, b) { return (parseInt(a.replace(/\D/g, ''), 10) || 0) - (parseInt(b.replace(/\D/g, ''), 10) || 0) || a.localeCompare(b); });
}

function apiCreateMentor(m) {
  if (!str_(m && m.MentorName)) throw AppError('اسم المنتور مطلوب');
  return DB.withLock(function () {
    var gen = nextId_('DB_Mentors', 'MentorID', m.DataType === C.TEST ? 'TEST-M-' : 'M-', 3);
    var row = { MentorID: gen(), MentorName: str_(m.MentorName), Email: str_(m.Email), Phone: str_(m.Phone), Active: C.YES,
      DataType: m.DataType === C.TEST ? C.TEST : C.REAL, CreatedAt: DB.now() };
    DB.insert('DB_Mentors', [row]);
    return row;
  });
}

/* ------------------------------------------------------------------ «المنتورز» (advanced): their details and the days they came */
/** Every mentor with projects, sessions and attendance. A day counts when a session is dated on it, or the coordinator marked it by hand. */
function apiMentorsAdmin(opts) {
  var all = !!(opts && opts.includeTest), real = function (x) { return all || x.DataType !== C.TEST; };
  var P = DB.all('DB_Projects').filter(real), byP = index_(P, 'ProjectID');
  var pj = group_(P, 'MentorID'), ss = group_(DB.all('DB_Sessions').filter(function (s) { return real(s) && (s.Status === C.SES_SAVED || s.Status === C.SES_DRAFT); }), 'MentorID');
  return { today: DB.today(), deleted: DB.all('DB_Mentors').filter(function (m) { return real(m) && m.Deleted === C.YES; }).map(function (m) { return { MentorID: m.MentorID, MentorName: m.MentorName }; }),
    mentors: DB.all('DB_Mentors').filter(function (m) { return real(m) && m.Deleted !== C.YES; }).map(function (m) {
    var days = {}, extra = ids_(m.ExtraDays), mine = ss[m.MentorID] || [];
    mine.forEach(function (s) { var d = str_(s.SessionDate), p = byP[s.ProjectID] || {}; if (d) (days[d] = days[d] || []).push(str_(p.OwnerName || p.ProjectName) + ' — الجلسة ' + s.SessionNo + (s.Status === C.SES_DRAFT ? ' (لسه مفتوحة)' : '')); });
    extra.forEach(function (d) { if (!days[d]) days[d] = []; });
    return { MentorID: m.MentorID, MentorName: m.MentorName, Phone: str_(m.Phone), Email: str_(m.Email), Active: m.Active === C.NO ? C.NO : C.YES,
      Star: m.Star === C.YES, PlanDays: ids_(m.PlanDays), PlanSince: str_(m.PlanSince), Extra: extra, Projects: (pj[m.MentorID] || []).length, Sessions: mine.length, days: days }; }) };
}
/** The star of a hard-working mentor or coach: shown next to the name, and turns their screens gold. */
function apiSetMentorStar(o) {
  return DB.withLock(function () { var m = mentorRow_((o || {}).mentorId); DB.update('DB_Mentors', 'MentorID', m.MentorID, { Star: o.on ? C.YES : '', UpdatedAt: DB.now() }); return apiMentorsAdmin(o); });
}
function apiSetCoachStar(o) {
  return DB.withLock(function () { var c = coachById_((o || {}).coachId); if (!c) throw AppError('الكوتش مش موجود'); DB.update('DB_Coaches', 'CoachID', c.CoachID, { Star: o.on ? C.YES : '', UpdatedAt: DB.now() }); return apiCoaches(); });
}
/**
 * Deletes a mentor. Projects first go to moveTo. Without any session the row is removed for good; with sessions the contact
 * details, attendance marks and star are cleared and the name leaves every list, but stays on the old sessions (the project owners' record).
 */
function apiDeleteMentor(o) {
  o = o || {};
  return DB.withLock(function () {
    var m = mentorRow_(o.mentorId), to = str_(o.moveTo);
    var pids = DB.all('DB_Projects').filter(function (p) { return p.MentorID === m.MentorID; }).map(function (p) { return p.ProjectID; });
    if (pids.length) {
      var t = to && to !== m.MentorID ? mentorRow_(to) : null;
      if (!t || t.Active === C.NO || t.Deleted === C.YES) throw AppError('اختار المنتور اللي هياخد مشروعاته الأول');
      apiMoveProjects(pids, to);
    }
    var ses = DB.all('DB_Sessions').filter(function (s) { return s.MentorID === m.MentorID; });
    if (ses.some(function (s) { return s.Status === C.SES_DRAFT; })) throw AppError('المنتور ده لسه فاتح جلسة. اقفلها من «النهارده» وبعدين امسحه');
    DB.all('DB_Coaches').forEach(function (c) { var l = ids_(c.MentorIDs); if (l.indexOf(m.MentorID) >= 0) DB.update('DB_Coaches', 'CoachID', c.CoachID, { MentorIDs: l.filter(function (x) { return x !== m.MentorID; }).join(',') }); });
    if (ses.length) DB.update('DB_Mentors', 'MentorID', m.MentorID, { Email: '', Phone: '', PlanDays: '', PlanSince: '', ExtraDays: '', Star: '', Active: C.NO, Deleted: C.YES, UpdatedAt: DB.now() });
    else DB.remove('DB_Mentors', 'MentorID', m.MentorID);
    return apiMentorsAdmin(o);
  });
}
function apiRestoreMentor(o) {
  return DB.withLock(function () { var m = mentorRow_((o || {}).mentorId);
    if (DB.all('DB_Mentors').some(function (x) { return x.MentorID !== m.MentorID && x.DataType !== C.TEST && x.Deleted !== C.YES && normAr_(x.MentorName) === normAr_(m.MentorName); })) throw AppError('فيه منتور متسجل بنفس الاسم');
    DB.update('DB_Mentors', 'MentorID', m.MentorID, { Deleted: '', Active: C.YES, UpdatedAt: DB.now() }); return apiMentorsAdmin(o); });
}
function mentorRow_(id) { var m = DB.all('DB_Mentors').filter(function (x) { return x.MentorID === id; })[0]; if (!m) throw AppError('المنتور مش موجود'); return m; }
function apiSaveMentor(o) {
  o = o || {};
  var name = str_(o.MentorName); if (!name) throw AppError('اكتب اسم المنتور');
  var plan = C.DAYS.filter(function (d) { return (o.PlanDays || []).indexOf(d) >= 0; }).join(',');
  return DB.withLock(function () {
    var cur = o.MentorID ? mentorRow_(o.MentorID) : null, now = DB.now();
    if (DB.all('DB_Mentors').some(function (m) { return m.DataType !== C.TEST && m.Deleted !== C.YES && (!cur || m.MentorID !== cur.MentorID) && normAr_(m.MentorName) === normAr_(name); })) throw AppError('فيه منتور متسجل بنفس الاسم');
    var patch = { MentorName: name, Phone: str_(o.Phone), Email: str_(o.Email), Active: o.Active === C.NO ? C.NO : C.YES, UpdatedAt: now };
    // absence is only worked out from the day the agreed days were set
    if (plan !== str_(cur && cur.PlanDays)) { patch.PlanDays = plan; patch.PlanSince = plan ? DB.today() : ''; }
    if (cur) DB.update('DB_Mentors', 'MentorID', cur.MentorID, patch);
    else { var row = { MentorID: nextId_('DB_Mentors', 'MentorID', 'M-', 3)(), DataType: C.REAL, CreatedAt: now }; Object.keys(patch).forEach(function (k) { row[k] = patch[k]; }); DB.insert('DB_Mentors', [row]); }
    return apiMentorsAdmin(o);
  });
}
/** Marks (or unmarks) a day a mentor came without any session on it. Days with sessions cannot be removed from here. */
function apiSetMentorDay(o) {
  o = o || {}; var d = str_(o.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw AppError('اختار التاريخ');
  if (o.on && d > DB.today()) throw AppError('مينفعش تسجل حضور في يوم لسه ماجاش');
  return DB.withLock(function () {
    var m = mentorRow_(o.mentorId), x = ids_(m.ExtraDays).filter(function (y) { return y !== d; }); if (o.on) x.push(d);
    DB.update('DB_Mentors', 'MentorID', m.MentorID, { ExtraDays: x.sort().join(','), UpdatedAt: DB.now() });
    return apiMentorsAdmin(o);
  });
}

/* ------------------------------------------------------------------ journey */
function routineStats_(ra, occs) {
  var mine = occs.filter(function (o) { return o.RAID === ra.RAID; });
  var planned = mine.filter(function (o) { return o.IsPlanned === C.YES; }).length;
  var done = mine.filter(function (o) { return o.IsDone === C.YES; }).length;
  return { planned: planned, done: done, rate: planned ? Math.round(done / planned * 1000) / 10 : null, occurrences: mine };
}

/** «الروتين يتحسب ثابت لما يبان دليله في جلستين ورا بعض»: the last two sessions that reviewed it both saw evidence. */
function routineStability_(ra, occs) {
  var bySes = {};
  occs.filter(function (o) { return o.IsPlanned === C.YES || o.EvidenceSeen === C.YES; }).forEach(function (o) {
    var k = +o.SessionNo; bySes[k] = bySes[k] || { seen: false }; if (o.EvidenceSeen === C.YES) bySes[k].seen = true; });
  var nos = Object.keys(bySes).map(Number).sort(function (a, b) { return a - b; });
  var ev = nos.filter(function (n) { return bySes[n].seen; });
  var last2 = nos.slice(-2);
  return { stable: last2.length === 2 && last2.every(function (n) { return bySes[n].seen; }), evidenceSessions: ev, reviewedSessions: nos };
}

function apiGetJourney(projectId) {
  var L = lib_();
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === projectId; })[0];
  if (!p) throw AppError('المشروع غير موجود');
  var mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var sessions = DB.all('DB_Sessions').filter(function (s) { return s.ProjectID === projectId; }).sort(function (a, b) { return a.SessionNo - b.SessionNo; });
  var asg = DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === projectId; });
  var revs = DB.all('DB_TaskReviews').filter(function (r) { return r.ProjectID === projectId; });
  var revBy = group_(revs, 'AssignmentID');
  var ras = DB.all('DB_RoutineAssignments').filter(function (r) { return r.ProjectID === projectId; });
  var occs = DB.all('DB_RoutineOccurrences').filter(function (o) { return o.ProjectID === projectId; });
  var diags = DB.all('DB_Diagnoses').filter(function (d) { return d.ProjectID === projectId; });
  var pk = DB.all('DB_ProjectKPIs').filter(function (k) { return k.ProjectID === projectId; });
  var kv = DB.all('DB_KPIValues').filter(function (k) { return k.ProjectID === projectId; });
  var evid = DB.all('DB_Evidence').filter(function (e) { return e.ProjectID === projectId; });

  asg.forEach(function (a) {
    a.reviews = (revBy[a.AssignmentID] || []).sort(function (x, y) { return x.SessionNo - y.SessionNo; });
    var act = L.action[a.TaskID] || {};
    a.Purpose = act.Purpose || ''; a.SummaryEg = act.SummaryEg || '';
    a.ProblemName = (L.problem[a.ProblemID] || {}).ProblemName || '';
    a.StrategyName = (L.strategy[a.StrategyID] || {}).StrategyName || '';
    a.AreaName = (L.area[a.AreaID] || {}).AreaName || '';
    a.ReviewQuestion = act.ReviewQuestion || 'ماذا نُفذ فعليًا؟ وما النتيجة؟';
    a.ResultMetrics = act.ResultMetrics || '';
    a.everCarried = a.reviews.some(function (r) { return r.Decision === C.DEC_CARRY; });
  });
  ras.forEach(function (r) {
    var st = routineStats_(r, occs);
    r.planned = st.planned; r.done = st.done; r.rate = st.rate;
    r.occurrences = st.occurrences.sort(function (a, b) { return a.DueDate < b.DueDate ? -1 : 1; });
    var lr = L.routine[r.RoutineID] || {};
    r.Purpose = lr.Purpose || ''; r.FrequencyText = lr.FrequencyText || freqText_(r.FrequencyCode);
    r.AreaName = (L.area[r.AreaID] || {}).AreaName || '';
    r.StrategyName = (L.strategy[r.StrategyID] || {}).StrategyName || '';
    var stab = routineStability_(r, st.occurrences);
    r.stable = stab.stable; r.evidenceSessions = stab.evidenceSessions; r.reviewedSessions = stab.reviewedSessions;
  });
  sessions.forEach(function (s) {
    s.MentorName = (mentors[s.MentorID] || {}).MentorName || '';
    s.ProblemName = (L.problem[s.FocusProblemID] || {}).ProblemName || '';
    s.StrategyName = (L.strategy[s.PrimaryStrategyID] || {}).StrategyName || '';
    s.SupportingStrategyName = (L.strategy[s.SupportingStrategyID] || {}).StrategyName || '';
    s.diagnoses = diags.filter(function (d) { return d.SessionID === s.SessionID; }).map(function (d) {
      d.CauseText = (L.cause[d.CauseID] || {}).CauseText || ''; return d; });
    delete s.DraftJSON; delete s.UndoJSON;
  });
  var kpis = pk.map(function (k) {
    var lk = L.kpi[k.KPIID] || {};
    var vals = kv.filter(function (v) { return v.KPIID === k.KPIID; }).sort(function (a, b) { return a.SessionNo - b.SessionNo || (a.PeriodEnd < b.PeriodEnd ? -1 : 1); });
    var first = vals[0], last = vals[vals.length - 1];
    var change = (first && last && vals.length > 1) ? last.Value - first.Value : null;
    return { KPIID: k.KPIID, KPIName: lk.KPIName, Unit: lk.Unit, Direction: lk.Direction, BaselineValue: k.BaselineValue, TargetValue: k.TargetValue,
      Active: k.Active, values: vals, change: change,
      changePct: (change !== null && first.Value) ? Math.round(change / Math.abs(first.Value) * 1000) / 10 : null };
  });
  var improvement = asg.filter(function (a) { return a.TaskType === C.T_IMPROVE; });
  var stats = {
    sessions: sessions.filter(function (s) { return s.Status === C.SES_SAVED; }).length,
    assigned: improvement.length,
    completed: improvement.filter(function (a) { return a.CurrentDecision === C.DEC_DONE; }).length,
    partial: improvement.filter(function (a) { return a.IsOpen === C.YES && a.CurrentStatus === C.ST_PART; }).length,
    notDone: improvement.filter(function (a) { return a.IsOpen === C.YES && (a.CurrentStatus === C.ST_NOT || a.CurrentStatus === C.ST_BLOCK); }).length,
    inProgress: improvement.filter(function (a) { return a.IsOpen === C.YES && a.CurrentStatus === C.ST_PROG; }).length,
    carried: improvement.filter(function (a) { return a.everCarried; }).length,
    open: improvement.filter(function (a) { return a.IsOpen === C.YES; }).length,
    cancelled: improvement.filter(function (a) { return a.CurrentDecision === C.DEC_CANCEL; }).length,
    routinesActive: ras.filter(function (r) { return r.Status === C.RS_ACTIVE; }).length,
    routinePlanned: occs.filter(function (o) { return o.IsPlanned === C.YES; }).length,
    routineDone: occs.filter(function (o) { return o.IsDone === C.YES; }).length,
    evidenceCount: evid.length
  };
  p.MentorName = (mentors[p.MentorID] || {}).MentorName || '';
  var coachIx = index_(DB.all('DB_Coaches'), 'CoachID');
  p.CoachNames = ids_(p.CoachIDs).map(function (x) { return (coachIx[x] || {}).CoachName || x; }).join('، ');
  stats.stableRoutines = ras.filter(function (r) { return r.stable && r.Status === C.RS_ACTIVE; }).length;
  var base = DB.all('DB_ProjectBaseline').filter(function (b) { return b.ProjectID === projectId; })[0] || null;
  // the six basic numbers as the mentor found them, one row per saved session (the survey's own are in baseline)
  var numbers = DB.all('DB_ProjectNumbers').filter(function (n) { return n.ProjectID === projectId; }).sort(function (a, b) { return a.SessionNo - b.SessionNo; });
  return { plans: plansOf_(projectId), planReview: reviewsOf_(projectId), coachNotes: coachNotesOf_(projectId), project: p, sessions: sessions, assignments: asg, routines: ras, kpis: kpis, numbers: numbers, stats: stats, evidence: evid,
    baseline: base, profileNow: latestProfile_(projectId), profileAspects: C.PROFILE, chainRoles: C.CHAIN_ROLES, chainRoleInfo: C.CHAIN_ROLE_INFO, baselineFields: C.BASELINE_EDIT.map(function (k) { return [k, SCHEMA_LABELS.DB_ProjectBaseline[SCHEMA.DB_ProjectBaseline.indexOf(k)], NUMBER_FIELDS.indexOf(k) >= 0]; }) };
}

/** The project's file as the page opens it: the journey, and what each session wrote beyond the tasks and numbers (the description, the networking
    chances, what it decided for each routine), so one session can be read whole. Kept out of apiGetJourney: an open session does not need it. */
function apiProjectFile(projectId) {
  var j = apiGetJourney(projectId);
  var profiles = DB.all('DB_ProjectProfiles').filter(function (r) { return r.ProjectID === projectId; }).sort(function (a, b) { return (+a.SessionNo || 0) - (+b.SessionNo || 0) || String(a.CreatedAt).localeCompare(String(b.CreatedAt)); })
    .map(function (r) { var v = {}; C.PROFILE_KEYS.forEach(function (k) { v[k] = str_(r[k]); }); return { SessionID: r.SessionID, SessionNo: r.SessionNo, values: v }; });
  var byProj = index_(DB.all('DB_Projects'), 'ProjectID');
  var netLinks = DB.all('DB_NetLinks').filter(function (l) { return l.SupplierID === projectId || l.BuyerID === projectId; }).map(function (l) {
    var supply = l.SupplierID === projectId, oid = supply ? l.BuyerID : l.SupplierID, ext = oid === C.NET_EXT;
    return { LinkID: l.LinkID, SessionID: l.SessionID, Item: l.Item, Status: l.Status, Note: l.Note, iSupply: supply, External: ext, OtherOwner: ext ? str_(l.ExtName) : (byProj[oid] || {}).OwnerName || '',
      OtherProject: ext ? [str_(l.ExtType) || 'طرف خارجي', str_(l.ExtPlace)].filter(String).join(' — ') : (byProj[oid] || {}).BusinessType || '' }; });
  var rtDecisions = {}, cut = {};
  DB.all('DB_SessionHistory').forEach(function (g) {
    if (g.ProjectID !== projectId) return;
    if (g.Action === 'مراجعة روتين') rtDecisions[g.SessionID + '|' + g.EntityID] = str_(g.Details).split(' — ')[0];
    // reopened to be edited: what it had decided was undone, the next save writes it again
    else if (g.Action === 'فتح جلسة محفوظة للتعديل') { cut[g.SessionID] = {}; Object.keys(rtDecisions).forEach(function (k) { if (k.indexOf(g.SessionID + '|') === 0) { cut[g.SessionID][k] = rtDecisions[k]; delete rtDecisions[k]; } }); }
    else if (g.Action === C.LOG_UNDO_EDIT) Object.assign(rtDecisions, cut[g.SessionID] || {});   // the edit was cancelled: they stand again
  });
  j.profiles = profiles; j.netLinks = netLinks; j.rtDecisions = rtDecisions;
  return j;
}

/* ------------------------------------------------------------------ session start / draft */
function routineSlots_(ra, from, to, allOccs) {
  // returns due occurrence slots for the review period [from, to] (inclusive)
  var start = maxDate_(ra.StartDate, from);
  if (!start || !to || start > to) return [];
  var already = {};
  allOccs.filter(function (o) { return o.RAID === ra.RAID; }).forEach(function (o) { already[o.DueDate + '|' + o.PeriodLabel] = 1; });
  var slots = [], days = dDiff_(start, to) + 1, times = Math.max(1, num_(ra.TimesPerPeriod) || 1), i, k;
  if (ra.FrequencyCode === 'DAILY') {
    var s0 = days > C.MAX_DAILY_SLOTS ? dAdd_(to, -(C.MAX_DAILY_SLOTS - 1)) : start;
    for (i = 0; i <= dDiff_(s0, to); i++) {
      var d = dAdd_(s0, i);
      slots.push({ DueDate: d, PeriodLabel: DAY_NAMES_[dow_(d)] + ' ' + d.slice(5), defaultStatus: C.WEEKEND.indexOf(dow_(d)) >= 0 ? C.OCC_NA : '' });
    }
  } else if (ra.FrequencyCode === 'WEEKLY') {
    var weeks = Math.max(1, Math.round(days / 7));
    for (i = 0; i < weeks; i++) for (k = 1; k <= times; k++) {
      var due = dAdd_(start, Math.min(days - 1, i * 7 + 6));
      slots.push({ DueDate: due, PeriodLabel: 'أسبوع ' + (i + 1) + (times > 1 ? ' — مرة ' + k : ''), defaultStatus: '' });
    }
  } else if (ra.FrequencyCode === 'MONTHLY' || ra.FrequencyCode === 'BIWEEKLY') {
    var len = ra.FrequencyCode === 'MONTHLY' ? 28 : 14, lbl = ra.FrequencyCode === 'MONTHLY' ? 'شهر ' : 'أسبوعين ';
    var prev = allOccs.filter(function (o) { return o.RAID === ra.RAID && o.IsPlanned === C.YES; }).map(function (o) { return o.DueDate; }).sort();
    var anchor = prev.length ? dAdd_(prev[prev.length - 1], 1) : ra.StartDate;
    var n = Math.floor((dDiff_(anchor, to) + 1) / len);
    for (i = 1; i <= n; i++) slots.push({ DueDate: dAdd_(anchor, Math.min(i * len - 1, dDiff_(anchor, to))), PeriodLabel: lbl + i, defaultStatus: '' });
  } else { // PERIODIC / event-based
    slots.push({ DueDate: to, PeriodLabel: 'عند الحدث (' + from + ' → ' + to + ')', defaultStatus: '' });
  }
  return slots.filter(function (s) { return !already[s.DueDate + '|' + s.PeriodLabel]; });
}

function sessionContext_(session) {
  var L = lib_();
  var j = apiGetJourney(session.ProjectID);
  var open = j.assignments.filter(function (a) { return a.IsOpen === C.YES && a.SessionID !== session.SessionID; })
    .sort(function (a, b) { return a.SessionNo - b.SessionNo; });
  var allOccs = DB.all('DB_RoutineOccurrences');
  var reviewTo = dAdd_(session.SessionDate, -1);
  var routines = j.routines.filter(function (r) { return r.Status === C.RS_ACTIVE || r.Status === C.RS_PAUSED; }).map(function (r) {
    r.slots = r.Status === C.RS_ACTIVE ? routineSlots_(r, session.ReviewFrom, reviewTo, allOccs) : [];
    r.steps = L.rsteps[r.RoutineID] || [];
    return r;
  });
  var saved = j.sessions.filter(function (s) { return s.Status === C.SES_SAVED; });
  var prev = saved[saved.length - 1] || null;
  var prof = latestProfile_(session.ProjectID), visits = coachVisits_(session.ProjectID);
  var lite = {};   // the session without its internal JSON columns (the page never needs them; they are big)
  Object.keys(session).forEach(function (k) { if (k !== 'DraftJSON' && k !== 'UndoJSON') lite[k] = session[k]; });
  lite.Reopened = isReopened_(session);
  return { session: lite, project: j.project, openAssignments: open, routines: routines, previousSession: prev,
    journey: j, isFirstSession: saved.length === 0, profile: prof, profileAspects: C.PROFILE,
    // the coach's latest field visits, so the mentor sees them before the session
    coachVisits: visits.slice(0, 2), coachVisitCount: visits.length, plans: j.plans, planReview: j.planReview, coachNotes: j.coachNotes };
}
/** The project's current description = its most recent saved snapshot (or null before the first one). */
function latestProfile_(projectId) {
  var rows = DB.all('DB_ProjectProfiles').filter(function (r) { return r.ProjectID === projectId; })
    .sort(function (a, b) { return (+a.SessionNo || 0) - (+b.SessionNo || 0) || String(a.CreatedAt).localeCompare(String(b.CreatedAt)); });
  var r = rows[rows.length - 1];
  if (!r) return null;
  var o = { SessionNo: r.SessionNo, SessionID: r.SessionID, values: {} };
  C.PROFILE_KEYS.forEach(function (k) { o.values[k] = str_(r[k]); });
  return o;
}

/** Confirms (or changes) the project's role in the value chain. One baseline row per project; created if the survey had none. */
function apiSetChainRole(o) {
  o = o || {};
  var list = Array.isArray(o.roles) ? o.roles.map(str_) : chainRoles_(o.role);
  if (!Array.isArray(o.roles) && str_(o.role) && !list.length) throw AppError('دور غير معروف');
  list.forEach(function (r) { if (C.CHAIN_ROLES.indexOf(r) < 0) throw AppError('دور غير معروف'); });
  var role = C.CHAIN_ROLES.filter(function (r) { return list.indexOf(r) >= 0; }).join('، ');
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === o.projectId; })[0];
    if (!p) throw AppError('المشروع غير موجود');
    var b = DB.all('DB_ProjectBaseline').filter(function (x) { return x.ProjectID === p.ProjectID; })[0];
    var by = str_(o.by) || DB.user(), now = DB.now();
    if (b) DB.update('DB_ProjectBaseline', 'BaselineID', b.BaselineID, { ChainRole: role, ChainRoleBy: role ? by : '', ChainRoleAt: role ? now : '' });
    else DB.insert('DB_ProjectBaseline', [{ BaselineID: p.ProjectID, ProjectID: p.ProjectID, ChainRole: role, ChainRoleBy: role ? by : '', ChainRoleAt: role ? now : '', DataType: p.DataType, CreatedAt: now }]);
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, p.ProjectID, '', 'تحديد دور المشروع', 'Baseline', p.ProjectID, role || '(مسح)', p.DataType)]);
    return DB.all('DB_ProjectBaseline').filter(function (x) { return x.ProjectID === p.ProjectID; })[0];
  });
}

/** Advanced mode: edit (or create) a project's baseline profile. Only the listed fields can be changed; the profit is recomputed. */
C.BASELINE_EDIT = ['Gender', 'Age', 'Education', 'MaritalStatus', 'District', 'Village', 'Sector', 'Description', 'CapitalSource', 'ProjectAge', 'ProjectPlace',
  'AssetsValue', 'HasStock', 'StockValue', 'KeepsRecords', 'RecordsMethod', 'NoRecordsReason', 'RecordsChallenges', 'MonthRevenue', 'MonthExpenses', 'Workers', 'WorkersRelation',
  'CustomerTypes', 'MarketTypes', 'MarketingChannels', 'SalesChannels', 'SupplierTypes', 'SuppliersCount', 'TrainingNeeds', 'GrowthDirection', 'Interviewer'];
function apiSaveBaseline(o) {
  o = o || {};
  var vals = o.values || {};
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === o.projectId; })[0];
    if (!p) throw AppError('المشروع غير موجود');
    var b = DB.all('DB_ProjectBaseline').filter(function (x) { return x.ProjectID === p.ProjectID; })[0];
    var patch = {}, changed = [];
    C.BASELINE_EDIT.forEach(function (k) {
      if (!(k in vals)) return;
      var v = NUMBER_FIELDS.indexOf(k) >= 0 ? num_(vals[k]) : str_(vals[k]);
      if (NUMBER_FIELDS.indexOf(k) >= 0 && v === null) { if (str_(vals[k])) throw AppError('قيمة غير رقمية في: ' + (SCHEMA_LABELS.DB_ProjectBaseline[SCHEMA.DB_ProjectBaseline.indexOf(k)] || k)); v = ''; }
      var old = b ? b[k] : '';
      if (String(old === null || old === undefined ? '' : old) !== String(v)) { patch[k] = v; changed.push(k); }
    });
    var cur = function (k) { return k in patch ? patch[k] : (b ? b[k] : ''); };
    var rv = num_(cur('MonthRevenue')), ex = num_(cur('MonthExpenses'));
    var pr = rv !== null && ex !== null ? rv - ex : '';
    if (!b || String(b.MonthProfit) !== String(pr)) patch.MonthProfit = pr;
    if (!changed.length && b) return b;
    if (b) DB.update('DB_ProjectBaseline', 'BaselineID', b.BaselineID, patch);
    else { var row = { BaselineID: p.ProjectID, ProjectID: p.ProjectID, SurveyID: 'يدوي', DataType: p.DataType, CreatedAt: DB.now() };
      Object.keys(patch).forEach(function (k) { row[k] = patch[k]; }); DB.insert('DB_ProjectBaseline', [row]); }
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, p.ProjectID, '', 'تعديل بيانات البروفايل', 'Baseline', p.ProjectID, changed.join('، '), p.DataType)]);
    return DB.all('DB_ProjectBaseline').filter(function (x) { return x.ProjectID === p.ProjectID; })[0];
  });
}

/* ------------------------------------------------------------------ networking between projects (who can supply whom) */
C.NET_MARKET = 'شراء الإنتاج وتوزيعه';
C.NET_ITEMS = ['أعلاف', 'ذرة وحبوب وخامات أعلاف', 'كتاكيت', 'فراخ وطيور حية', 'بيض', 'حمام وزغاليل', 'أرانب', 'ألبان ومنتجاتها', 'مواشي وأغنام',
  'سماد عضوي (سبلة)', 'ملابس ومفروشات', 'خياطة وتفصيل', 'أقمشة وخامات خياطة', 'أدوية وخدمات بيطرية', C.NET_MARKET];
C.NET_EXT = 'خارجي';   // the other side is not a project of the programme (typed by the mentor)
C.NET_EXT_TYPES = ['تاجر', 'موزّع', 'مورّد', 'عميل / طالب خدمة', 'شركة أو جهة', 'أخرى'];
C.NET_STATUSES = ['مقترحة', 'تم التواصل', 'اتفاق مبدئي', 'تعامل فعلي', 'غير مناسبة'];
/** Egyptian mobile numbers lose their leading 0 when a sheet stores them as numbers. */
function phone_(v) { var d = str_(v).replace(/\D/g, ''); return d.length === 10 && d.charAt(0) === '1' ? '0' + d : str_(v); }
function netSplit_(s) { return uniq_(str_(s).split(/[،,;؛\n]+/).map(function (x) { return x.trim(); }).filter(String)); }
/** First guess of what a project offers / needs, from its field, description and role. The mentor confirms or edits it. */
function netDerive_(b, p) {
  var sec = normAr_((b && b.Sector) || (p && p.BusinessType)), desc = normAr_([b && b.Description, p && p.Description].join(' '));
  var has = function (re) { return re.test(desc); }, off = [], need = [], add = function (a, x) { if (a.indexOf(x) < 0) a.push(x); };
  // the field comes from the survey's sector; the description only adds details (or decides when the sector is missing)
  var poultry = /دواجن|طيور/.test(sec), feed = /اعلاف/.test(sec), live = /حيوانات|البان|مواشي/.test(sec), sew = /خياط|منسوجات|مفروشات/.test(sec);
  if (!poultry && !feed && !live && !sew) {
    poultry = has(/دواجن|فراخ|طيور|رومي|حمام|سمان|كتاكيت|كتكوت|بيض(?!اء|ا(\s|$))/); feed = has(/(بيع|تجاره|تصنيع|مصنع)\s*(ال)?(اعلاف|علف)/);
    live = has(/مواشي|ماشيه|البان|جاموس|بقر|عجول|اغنام|خراف|ماعز/); sew = has(/خياط|تفصيل|مفروشات|منسوجات|ملابس|تطريز/);
  }
  if (!feed && has(/(بيع|تجاره|توزيع)\s*(ال)?(اعلاف|علف|ردة|رده)/)) feed = true;
  var rl = chainRoles_(b && (b.ChainRole || b.ChainRoleSuggested)), role = rl.join('، '), trader = rl.indexOf('تاجر أو موزّع') >= 0 && rl.indexOf('منتج') < 0;
  if (poultry) {
    var hatch = has(/تفريخ|فقاس|فقاسه|ماكينه تفريخ/);
    if (has(/بيض(?!اء|ا(\s|$))/)) add(off, 'بيض');   // «بيضاء» (white broilers) is not eggs
    if (hatch) add(off, 'كتاكيت');
    if (has(/حمام|زغاليل/)) add(off, 'حمام وزغاليل');
    if (has(/ارانب/)) add(off, 'أرانب');
    if (has(/تسمين|فراخ|بط|رومي|بلدي|ساسو|طيور|دواجن|اوز|سمان/) || !off.length) add(off, 'فراخ وطيور حية');
    add(need, 'أعلاف'); if (!hatch) add(need, 'كتاكيت'); add(need, 'أدوية وخدمات بيطرية');
  }
  if (feed) { add(off, 'أعلاف'); if (has(/حبوب|غلال|ذره/) && /تاجر/.test(role)) add(off, 'ذرة وحبوب وخامات أعلاف'); if (has(/تصنيع|خلط|مطحن|ماكين|فرم/)) add(need, 'ذرة وحبوب وخامات أعلاف'); }
  if (live) {
    if (has(/لبن|البان|جبن|حلب|زبد|قشطه|سمن/)) add(off, 'ألبان ومنتجاتها');
    if (has(/تسمين|عجول|مواشي|اغنام|ماعز|خراف|عجل|راس|روس/) || off.indexOf('ألبان ومنتجاتها') < 0) add(off, 'مواشي وأغنام');
    add(off, 'سماد عضوي (سبلة)'); add(need, 'أعلاف'); add(need, 'أدوية وخدمات بيطرية');
  }
  if (sew) { add(off, 'ملابس ومفروشات'); add(off, 'خياطة وتفصيل'); add(need, 'أقمشة وخامات خياطة'); }
  if (/تاجر/.test(role)) {   // a trader buys the goods it sells, and buys other producers' output
    if (trader) off.forEach(function (x) { if (x !== 'سماد عضوي (سبلة)' && x !== 'خياطة وتفصيل') add(need, x); });
    add(off, C.NET_MARKET);
  } else if (off.length) add(need, C.NET_MARKET);
  if (!trader) need = need.filter(function (x) { return off.indexOf(x) < 0 || x === C.NET_MARKET; });
  return { offers: off, needs: need };
}
function netLists_(b, p) {
  if (b && (str_(b.NetAt) || str_(b.Offers) || str_(b.Needs))) return { offers: netSplit_(b.Offers), needs: netSplit_(b.Needs), confirmed: true };
  var d = netDerive_(b, p); d.confirmed = false; return d;
}
/** Everything the networking section needs for one project: its lists, the projects that match, and the recorded opportunities. */
function apiNetMatches(projectId) {
  var P = DB.all('DB_Projects'), byId = index_(P, 'ProjectID'), me = byId[projectId];
  if (!me) throw AppError('المشروع غير موجود');
  var B = index_(DB.all('DB_ProjectBaseline'), 'ProjectID'), mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var mine = netLists_(B[projectId], me), myB = B[projectId] || {};
  var place = function (p) { var b = B[p.ProjectID] || {}; return { village: normAr_(b.Village || p.Location), district: normAr_(b.District || p.Governorate) }; };
  var mp = place(me), matches = [];
  P.forEach(function (q) {
    if (q.ProjectID === projectId || (q.DataType === C.TEST) !== (me.DataType === C.TEST)) return;
    var qb = B[q.ProjectID] || {}, ql = netLists_(qb, q);
    var give = mine.offers.filter(function (x) { return ql.needs.indexOf(x) >= 0; }), take = ql.offers.filter(function (x) { return mine.needs.indexOf(x) >= 0; });
    if (!give.length && !take.length) return;
    var qp = place(q), sameV = mp.village && qp.village === mp.village, sameD = mp.district && qp.district === mp.district;
    matches.push({ ProjectID: q.ProjectID, OwnerName: q.OwnerName, ProjectName: q.ProjectName, Phone: phone_(q.Phone), Sector: qb.Sector || q.BusinessType,
      Village: qb.Village || q.Location, MentorName: (mentors[q.MentorID] || {}).MentorName || '', ChainRole: qb.ChainRole || qb.ChainRoleSuggested || '',
      give: give, take: take, sameVillage: !!sameV, confirmed: ql.confirmed,
      score: 10 * (give.length + take.length) + (sameV ? 8 : sameD ? 3 : 0) + (ql.confirmed ? 2 : 0) + (give.concat(take).some(function (x) { return x !== C.NET_MARKET; }) ? 5 : 0) });
  });
  matches.sort(function (a, b) { return b.score - a.score || String(a.OwnerName).localeCompare(String(b.OwnerName)); });
  var links = DB.all('DB_NetLinks').filter(function (l) { return l.SupplierID === projectId || l.BuyerID === projectId; }).map(function (l) {
    var oid = l.SupplierID === projectId ? l.BuyerID : l.SupplierID, other = byId[oid] || {}, ext = oid === C.NET_EXT;
    var o = {}; Object.keys(l).forEach(function (k) { o[k] = l[k]; });
    o.iSupply = l.SupplierID === projectId; o.External = ext; o.OtherID = ext ? '' : other.ProjectID || '';
    o.OtherOwner = ext ? str_(l.ExtName) : other.OwnerName || ''; o.OtherProject = ext ? [str_(l.ExtType) || 'طرف خارجي', str_(l.ExtPlace)].filter(String).join(' — ') : other.ProjectName || '';
    o.OtherPhone = phone_(ext ? l.ExtPhone : other.Phone); o.OtherMentor = ext ? '' : (mentors[other.MentorID] || {}).MentorName || ''; return o; })
    .sort(function (a, b) { return String(b.CreatedAt).localeCompare(String(a.CreatedAt)); });
  return { projectId: projectId, offers: mine.offers, needs: mine.needs, confirmed: mine.confirmed, by: str_(myB.NetBy), at: str_(myB.NetAt),
    village: myB.Village || me.Location || '', items: C.NET_ITEMS, market: C.NET_MARKET, statuses: C.NET_STATUSES, extTypes: C.NET_EXT_TYPES, matches: matches.slice(0, 400), total: matches.length, links: links };
}
function apiSaveNetItems(o) {
  o = o || {};
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === o.projectId; })[0];
    if (!p) throw AppError('المشروع غير موجود');
    var off = netSplit_((o.offers || []).join('،')), need = netSplit_((o.needs || []).join('،'));
    var patch = { Offers: off.join('، '), Needs: need.join('، '), NetBy: str_(o.by) || DB.user(), NetAt: DB.now() };
    var b = DB.all('DB_ProjectBaseline').filter(function (x) { return x.ProjectID === p.ProjectID; })[0];
    if (b) DB.update('DB_ProjectBaseline', 'BaselineID', b.BaselineID, patch);
    else { var row = { BaselineID: p.ProjectID, ProjectID: p.ProjectID, DataType: p.DataType, CreatedAt: DB.now() }; Object.keys(patch).forEach(function (k) { row[k] = patch[k]; }); DB.insert('DB_ProjectBaseline', [row]); }
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, p.ProjectID, str_(o.sessionId), 'تحديث قوائم التشبيك', 'Baseline', p.ProjectID, 'بيقدّم: ' + patch.Offers + ' | محتاج: ' + patch.Needs, p.DataType)]);
    return apiNetMatches(p.ProjectID);
  });
}
/** Records an opportunity: supplierId supplies buyerId with item. The same open pair+item is never recorded twice. */
function apiAddNetLink(o) {
  o = o || {};
  return DB.withLock(function () {
    var P = index_(DB.all('DB_Projects'), 'ProjectID'), me = P[o.projectId], ext = o.ext || null;
    if (!me) throw AppError('المشروع غير موجود');
    var item = str_(o.item); if (!item) throw AppError('حدد المنتج أو الخدمة');
    var sid, bid;
    if (ext) {   // an outside trader / distributor / customer: the mentor types its details
      if (!str_(ext.name)) throw AppError('اكتب اسم الطرف الخارجي');
      if (str_(ext.type) && C.NET_EXT_TYPES.indexOf(str_(ext.type)) < 0) throw AppError('نوع غير معروف');
      sid = o.extSupplies ? C.NET_EXT : me.ProjectID; bid = o.extSupplies ? me.ProjectID : C.NET_EXT;
    } else {
      var s0 = P[o.supplierId], b0 = P[o.buyerId];
      if (!s0 || !b0 || s0 === b0) throw AppError('المشروع غير موجود');
      sid = s0.ProjectID; bid = b0.ProjectID;
    }
    var dup = DB.all('DB_NetLinks').filter(function (l) { return l.SupplierID === sid && l.BuyerID === bid && l.Item === item && l.Status !== 'غير مناسبة' &&
      (!ext || normAr_(l.ExtName) === normAr_(ext.name)); })[0];
    if (dup) return apiNetMatches(me.ProjectID);
    var now = DB.now(), by = str_(o.by) || DB.user();
    var row = { LinkID: nextId_('DB_NetLinks', 'LinkID', 'NL-', 5)(), SupplierID: sid, BuyerID: bid, Item: item, Status: C.NET_STATUSES[0], Note: str_(o.note),
      RecordedFor: me.ProjectID, SessionID: str_(o.sessionId), MentorID: str_(o.mentorId) || me.MentorID, CreatedBy: by, CreatedAt: now, UpdatedBy: by, UpdatedAt: now, DataType: me.DataType,
      ExtName: ext ? str_(ext.name) : '', ExtPhone: ext ? str_(ext.phone) : '', ExtType: ext ? str_(ext.type) : '', ExtPlace: ext ? str_(ext.place) : '' };
    var s = { ProjectID: sid }, b = { ProjectID: bid };
    DB.insert('DB_NetLinks', [row]);
    if (ext) { if (!DB.all('DB_ExtContacts').length) extSeed_(); extUpsert_({ name: ext.name, phone: ext.phone, type: ext.type, place: ext.place, offers: o.extSupplies ? item : '', buys: o.extSupplies ? '' : item }, by, row.MentorID); }
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, me.ProjectID, row.SessionID, 'تسجيل فرصة تشبيك', 'NetLink', row.LinkID, s.ProjectID + ' ← ' + item + ' → ' + b.ProjectID + (row.ExtName ? ' (' + row.ExtName + ')' : ''), me.DataType)]);
    return apiNetMatches(me.ProjectID);
  });
}
/** Undoes an opportunity recorded by mistake. Only while it is still «مقترحة» (nothing happened yet); after that it is marked «غير مناسبة» instead. */
function apiDeleteNetLink(o) {
  o = o || {};
  return DB.withLock(function () {
    var l = DB.all('DB_NetLinks').filter(function (x) { return x.LinkID === o.linkId; })[0];
    if (!l) throw AppError('الفرصة غير موجودة');
    if (l.Status !== C.NET_STATUSES[0]) throw AppError('الفرصة دي اتحدّثت حالتها — بدل الحذف غيّر حالتها لـ «غير مناسبة».');
    DB.remove('DB_NetLinks', 'LinkID', l.LinkID);
    var pid = str_(o.projectId) || l.RecordedFor, lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, pid, str_(o.sessionId), 'إلغاء تسجيل فرصة تشبيك', 'NetLink', l.LinkID, l.SupplierID + ' ← ' + l.Item + ' → ' + l.BuyerID, l.DataType)]);
    return apiNetMatches(pid);
  });
}
function apiUpdateNetLink(o) {
  o = o || {};
  if (o.status !== undefined && C.NET_STATUSES.indexOf(str_(o.status)) < 0) throw AppError('حالة غير معروفة');
  return DB.withLock(function () {
    var l = DB.all('DB_NetLinks').filter(function (x) { return x.LinkID === o.linkId; })[0];
    if (!l) throw AppError('الفرصة غير موجودة');
    var patch = { UpdatedBy: str_(o.by) || DB.user(), UpdatedAt: DB.now() };
    if (o.status !== undefined) patch.Status = str_(o.status);
    if (o.note !== undefined) patch.Note = str_(o.note);
    DB.update('DB_NetLinks', 'LinkID', l.LinkID, patch);
    var pid = str_(o.projectId) || l.RecordedFor, lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, pid, str_(o.sessionId), 'تحديث فرصة تشبيك', 'NetLink', l.LinkID, (patch.Status || l.Status) + (o.note !== undefined ? ' — ' + patch.Note : ''), l.DataType)]);
    return apiNetMatches(pid);
  });
}

/* ------------------------------------------------------------------ baseline survey: Excel template and import (advanced mode) */
/** Column names and order as in the program's survey export (KoboToolbox). Sensitive questions (ID number, address, spouse, household income, savings, threats) are left out on purpose. */
C.BASE_TEMPLATE = ['_id', '105. الاسم ثلاثي', '102. رقم تليفون المشارك', '107. المركز', '108. قري مركز أسيوط', '109. قري مركز أبنوب', '110. أسم المركز', '111. أسم القرية',
  '113. النوع', '114. تاريخ الميلاد', 'calculation_age', '116. المؤهل التعليمي/ درجة التعليم', '118. الحالة الاجتماعية',
  '175. ما هو المجال التي ينتمي إليها مشروعك (ما هو طبيعة مشروعك)', '177. اشرح مشروعك، وضح منتجاتك وخدماتك التي تقدمها من خلال المشروع', '178. مصدر رأس مال مشروعك الحالي',
  '184. تاريخ بدء مشروعك', '185. مكان المشروع', '190. ما هي قيمة الأصول في مشروعك (الآلات والمعدات، عدد الرؤوس وقيمتهم)', '191. هل لديك بضاعة الآن؟', '192. قيمة البضاعة الحالية بسعر التكلفة؟',
  '193. هل تقوم بتسجيل حسابات المشروع؟', '194. في حالة الإجابة بنعم، ما هي الآلية المستخدمة؟', '195. اذكر ما هي الطريقة الاخري', '196. في حالة الإجابة لا، لماذا؟', '197. ما التحديات التي تواجهك في التسجيل؟',
  '198. <span style="display:none">month1_1-إيرادات</span>', '199. <span style="display:none">month1_1-مصروفات</span>', '200. كم عدد العاملين بالمشروع؟', '201. ما هي صلتك بهم؟',
  '203. من هم فئة زبائنك في المشروع؟/زبائن عاديين تجزئة', '203. من هم فئة زبائنك في المشروع؟/أصحاب محال', '203. من هم فئة زبائنك في المشروع؟/تجار', '203. من هم فئة زبائنك في المشروع؟/شركات',
  '203. من هم فئة زبائنك في المشروع؟/مزارعين', '203. من هم فئة زبائنك في المشروع؟/أخرى', '204. أخري: اذكر الزبائن الاخريين',
  '205. على القائم بالمقابلة تحديدهم إلى/B2C "من المشروع الى العميل مباشرة"', '205. على القائم بالمقابلة تحديدهم إلى/B2B "من مشروع الى مشروع"', '205. على القائم بالمقابلة تحديدهم إلى/B2G "من مشروع الى جهة حكومية"',
  '206. كيف تسوق لمنتجاتك؟/إعلانات ورقية', '206. كيف تسوق لمنتجاتك؟/بطريقة شفوية في المجالس وبين الجيران', '206. كيف تسوق لمنتجاتك؟/عن طريق مجموعة واتس آب', '206. كيف تسوق لمنتجاتك؟/عن طريق استخدام الفيس بوك',
  '206. كيف تسوق لمنتجاتك؟/لا أفعل', '206. كيف تسوق لمنتجاتك؟/أخرى', '207. أخرى اذكرها',
  '208. طرق البيع في المشروع؟/البيع المباشر من المنزل', '208. طرق البيع في المشروع؟/البيع المباشر من محل', '208. طرق البيع في المشروع؟/البيع من خلال وسطاء/الجملة', '208. طرق البيع في المشروع؟/البيع الرقمي الإلكتروني',
  '208. طرق البيع في المشروع؟/أخرى', '209. أخري تذكر',
  '210. من هم الموردين/شركات أو موردين رسميين', '210. من هم الموردين/أحد التجار غير الرسميين', '210. من هم الموردين/أسواق أسبوعية معينة', '210. من هم الموردين/أخرى', '211. أخري: اذكرهم', '212. كم عدد الموردين؟',
  '216. ما هي التدريبات/خدمات/توجيه وإرشاد التي تحتاجها؟',
  '219. ما هو اتجاه تطوير المشروع الذي تريده؟', '220. أخري: وضوحها', '225. إسم القائم بالمقابلة'];
C.BASE_SINGLE = { '107': 'District', '113': 'Gender', '116': 'Education', '118': 'MaritalStatus', '175': 'Sector', '177': 'Description', '178': 'CapitalSource', '184': 'ProjectAge', '185': 'ProjectPlace',
  '190': 'AssetsValue', '191': 'HasStock', '192': 'StockValue', '193': 'KeepsRecords', '196': 'NoRecordsReason', '197': 'RecordsChallenges', '198': 'MonthRevenue', '199': 'MonthExpenses',
  '200': 'Workers', '201': 'WorkersRelation', '212': 'SuppliersCount', '216': 'TrainingNeeds', '225': 'Interviewer' };
C.BASE_MULTI = { '203': ['CustomerTypes', '204'], '205': ['MarketTypes', ''], '206': ['MarketingChannels', '207'], '208': ['SalesChannels', '209'], '210': ['SupplierTypes', '211'], '219': ['GrowthDirection', '220'] };
/** A multi-choice question that comes as one column (219 does): its known answers are looked for inside the text. */
C.BASE_WHOLE = { '219': ['انتاج منتجات جديدة', 'التوجه إلى سوق جديد', 'زيادة الانتاج من نفس المنتجات الحالية', 'أخرى', 'لا أعرف'] };
C.BASE_OPT_LABEL = { 'زبائن عاديين تجزئة': 'تجزئة (زبائن عاديين)', 'بطريقة شفوية في المجالس وبين الجيران': 'شفوي بين الجيران', 'عن طريق مجموعة واتس آب': 'واتساب', 'عن طريق استخدام الفيس بوك': 'فيسبوك',
  'لا أفعل': 'لا يسوّق', 'البيع المباشر من المنزل': 'من المنزل', 'البيع المباشر من محل': 'من محل', 'البيع من خلال وسطاء/الجملة': 'وسطاء/جملة', 'البيع الرقمي الإلكتروني': 'إلكتروني',
  'شركات أو موردين رسميين': 'شركات/موردين رسميين', 'أحد التجار غير الرسميين': 'تجار غير رسميين', 'أسواق أسبوعية معينة': 'أسواق أسبوعية', 'انتاج منتجات جديدة': 'منتجات جديدة',
  'التوجه إلى سوق جديد': 'سوق جديد', 'زيادة الانتاج من نفس المنتجات الحالية': 'زيادة الإنتاج الحالي', 'لا أعرف': 'لا يعرف' };
/** «القائم بالمقابلة» → coach ids (several names on separate lines; a name matches on its first two words, small spelling differences ignored). */
function coachByName_(txt) {
  var key = function (n) { return normAr_(n).replace(/[^\u0621-\u064A ]/g, '').replace(/ه\b/g, 'ه').split(' ').filter(String).slice(0, 2).join(' '); };
  var all = DB.all('DB_Coaches');
  return uniq_(str_(txt).split(/\n|،|,| و /).map(function (n) { var k = key(n); if (!k) return ''; var c = all.filter(function (x) { return key(x.CoachName) === k; })[0]; return c ? c.CoachID : ''; }).filter(String));
}
function apiBaselineTemplate() { return { headers: C.BASE_TEMPLATE }; }
/** Role guess from the project description (the mentor confirms it later). */
function netRoleSuggest_(desc) {
  var d = str_(desc);
  var tr = /إعادة بيع|اعادة بيع|شراء و ?بيع|بيع و ?شراء|بشتري.{0,25}(و ?ب?ابيع|و ?بيبيع|و ?نبيع)|اشتري.{0,25}و ?ابيع|تجار[هة] |موزع|توزيع على|بلم |بجمع .{0,20}من/.test(d);
  var pr = /تربي|انتاج|إنتاج|خياط|تفصيل|تصنيع|خلط|فقاس|تسمين|حلب|ألبان|البان|بيض|مفروشات|تطريز/.test(d.replace(/تجار[هة] [^،.]*/g, ''));
  return tr && pr ? 'منتج وتاجر' : tr ? 'تاجر أو موزّع' : 'منتج';
}
/* ------------------------------------------------------------------ outside traders, suppliers and customers: one list for every mentor */
function extKey_(name, phone) { var d = phone_(phone).replace(/\D/g, ''); return d.length >= 9 ? 'p' + d.slice(-9) : 'n' + normAr_(name).replace(/\s+/g, ''); }
/** Adds a party to the list (or completes the one with the same phone or name). Callers hold the lock. */
function extUpsert_(o, by, mentorId) {
  var name = str_(o.name); if (!name) return null;
  var key = extKey_(name, o.phone), all = DB.all('DB_ExtContacts'), cur = all.filter(function (c) { return extKey_(c.Name, c.Phone) === key; })[0], now = DB.now();
  var add = function (a, b) { var L = str_(a).split(/[،,]\s*/).filter(String); str_(b).split(/[،,]\s*/).forEach(function (x) { x = str_(x); if (x && L.indexOf(x) < 0) L.push(x); }); return L.join('، '); };
  if (cur) {
    var ch = { UpdatedAt: now };
    if (!str_(cur.Phone) && str_(o.phone)) ch.Phone = phone_(o.phone);
    if (!str_(cur.Place) && str_(o.place)) ch.Place = str_(o.place);
    if (!str_(cur.Type) && str_(o.type)) ch.Type = str_(o.type);
    if (str_(o.offers)) ch.Offers = add(cur.Offers, o.offers);
    if (str_(o.buys)) ch.Buys = add(cur.Buys, o.buys);
    if (str_(o.note) && str_(cur.Note).indexOf(str_(o.note)) < 0) ch.Note = (str_(cur.Note) ? str_(cur.Note) + '\n' : '') + str_(o.note);
    DB.update('DB_ExtContacts', 'ExtID', cur.ExtID, ch);
    return cur.ExtID;
  }
  var id = nextId_('DB_ExtContacts', 'ExtID', 'EX-', 4)();
  DB.insert('DB_ExtContacts', [{ ExtID: id, Name: name, Phone: phone_(o.phone), Type: str_(o.type), Place: str_(o.place), Offers: str_(o.offers), Buys: str_(o.buys), Note: str_(o.note),
    AddedBy: by || DB.user(), MentorID: str_(mentorId), DataType: C.REAL || 'فعلي', CreatedAt: now, UpdatedAt: now }]);
  return id;
}
/** The list: every party a mentor added, with how many projects deal with it. */
function apiExtContacts() {
  var links = DB.all('DB_NetLinks').filter(function (l) { return str_(l.ExtName) && l.Status !== 'غير مناسبة'; }), P = index_(DB.all('DB_Projects'), 'ProjectID');
  return DB.all('DB_ExtContacts').map(function (c) {
    var key = extKey_(c.Name, c.Phone), mine = links.filter(function (l) { return extKey_(l.ExtName, l.ExtPhone) === key; });
    var o = {}; Object.keys(c).forEach(function (k) { o[k] = c[k]; });
    o.Projects = mine.map(function (l) { var p = P[l.RecordedFor] || {}; return str_(p.OwnerName || p.ProjectName); }).filter(String).filter(function (x, i, a) { return a.indexOf(x) === i; });
    return o;
  }).sort(function (a, b) { return b.Projects.length - a.Projects.length || String(b.UpdatedAt).localeCompare(String(a.UpdatedAt)); });
}
/** A mentor adds a party to the list (without a project yet), or adds details to it. */
function apiSaveExtContact(o) {
  o = o || {};
  if (!str_(o.name)) throw AppError('اكتب الاسم');
  if (str_(o.type) && C.NET_EXT_TYPES.indexOf(str_(o.type)) < 0) throw AppError('نوع غير معروف');
  DB.withLock(function () { if (!DB.all('DB_ExtContacts').length) extSeed_(); extUpsert_(o, str_(o.by), str_(o.mentorId)); });
  return apiExtContacts();
}
/** Once: the outside parties already recorded on projects join the list. */
function extSeed_() {
  DB.all('DB_NetLinks').filter(function (l) { return str_(l.ExtName); }).forEach(function (l) {
    var supplies = l.SupplierID === C.NET_EXT;
    extUpsert_({ name: l.ExtName, phone: l.ExtPhone, type: l.ExtType, place: l.ExtPlace, offers: supplies ? l.Item : '', buys: supplies ? '' : l.Item }, l.CreatedBy, l.MentorID);
  });
}

/** One survey row ({column name: value}) → baseline fields. Columns are found by their question number, so a raw survey export works too. */
function baseRowValues_(row) {
  var clean = function (v) { v = str_(v); return v === '0' || v === '#N/A' || v === '#REF!' ? '' : v; };
  var one = {}, opts = {}, v = {};
  Object.keys(row).forEach(function (h) {
    var key = str_(h), m = /^(\d+)\./.exec(key), val = row[h];
    if (!m) { one[key] = val; return; }
    var n = m[1], cut = key.indexOf('/');
    if (C.BASE_MULTI[n] && cut > 0) { if (String(val).trim() === '1') (opts[n] = opts[n] || []).push(key.slice(cut + 1).trim()); }
    else one[n] = val;
  });
  Object.keys(C.BASE_SINGLE).forEach(function (n) { if (!(n in one)) return; var k = C.BASE_SINGLE[n]; v[k] = NUMBER_FIELDS.indexOf(k) >= 0 && str_(one[n]) === '0' ? 0 : clean(one[n]); });
  var village = ['111', '108', '109'].map(function (n) { return clean(one[n]); }).filter(String)[0];
  if (village) v.Village = village;
  if (!v.District && clean(one['110'])) v.District = clean(one['110']);
  if (clean(one['194'])) v.RecordsMethod = clean(one['194']) === 'أخرى' && clean(one['195']) ? clean(one['195']) : clean(one['194']);
  var age = num_(clean(one.calculation_age)), bd = clean(one['114']);
  if (age === null && bd) { var t = num_(bd) !== null ? Date.UTC(1899, 11, 30) + num_(bd) * 86400000 : dParse_(bd); if (t) age = (dParse_(DB.today()) - t) / (365.25 * 86400000); }
  if (age !== null) v.Age = Math.floor(age);
  Object.keys(C.BASE_MULTI).forEach(function (n) {
    var spec = C.BASE_MULTI[n], whole = clean(one[n]);
    if (!opts[n] && whole) { var hit = (C.BASE_WHOLE[n] || []).filter(function (o) { return normAr_(whole).indexOf(normAr_(o)) >= 0; }); opts[n] = hit.length ? hit : [whole]; }
    var list = (opts[n] || []).map(function (o) { return n === '205' ? o.split(/\s/)[0] : (C.BASE_OPT_LABEL[o] || (/^أخرى/.test(o) ? 'أخرى' : o)); });
    var other = spec[1] ? clean(one[spec[1]]) : '';
    if (other) list = list.filter(function (x) { return x !== 'أخرى'; }).concat(['أخرى: ' + other]);
    if (opts[n] || other) v[spec[0]] = list.join('، ');
  });
  ['AssetsValue', 'StockValue', 'MonthRevenue', 'MonthExpenses', 'Workers', 'SuppliersCount'].forEach(function (k) { if (k in v) { var x = num_(v[k]); v[k] = x === null ? '' : x; } });
  var rv = num_(v.MonthRevenue), ex = num_(v.MonthExpenses);
  if (rv !== null && ex !== null) v.MonthProfit = rv - ex;
  if (v.Description !== undefined) v.ChainRoleSuggested = netRoleSuggest_(v.Description);
  return { values: v, surveyId: clean(one._id), name: clean(one['105']), phone: str_(one['102'] || one['رقم التليفون'] || one['التليفون'] || one['الهاتف']), code: str_(one['كود المشروع']) };
}
/** Advanced mode: imports survey rows into the projects' profiles. dryRun → only the preview. Confirmed roles and networking lists are never overwritten. */
function apiImportBaseline(o) {
  o = o || {};
  var rows = o.rows || [];
  if (!rows.length) throw AppError('الملف فاضي');
  if (rows.length > 2000) throw AppError('الملف كبير جدًا — قسّمه لملفات أصغر');
  var digits = function (x) { var d = str_(x).replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  var go = function () {
    var P = DB.all('DB_Projects'), byId = index_(P, 'ProjectID'), byPhone = {}, B = index_(DB.all('DB_ProjectBaseline'), 'ProjectID'), bySurvey = {};
    Object.keys(B).forEach(function (id) { var k = str_(B[id].SurveyID); if (/^\d+$/.test(k) && byId[id]) bySurvey[k] = bySurvey[k] ? 'MANY' : byId[id]; });
    P.forEach(function (p) { var d = digits(p.Phone); if (d) byPhone[d] = byPhone[d] ? 'MANY' : p; });
    var matched = [], unmatched = [], seen = {};
    rows.forEach(function (r, i) {
      var x = baseRowValues_(r), p = null, how = '';
      if (x.code && byId[x.code]) { p = byId[x.code]; how = 'الكود'; }
      else if (x.surveyId && bySurvey[x.surveyId] && bySurvey[x.surveyId] !== 'MANY') { p = bySurvey[x.surveyId]; how = 'رقم الاستبيان'; }
      else if (digits(x.phone) && byPhone[digits(x.phone)] && byPhone[digits(x.phone)] !== 'MANY') { p = byPhone[digits(x.phone)]; how = 'التليفون'; }
      if (!p) { if (x.name || x.phone || x.code) unmatched.push({ row: i + 2, name: x.name, phone: x.phone, code: x.code,
        reason: x.code ? 'الكود مش موجود' : digits(x.phone) && byPhone[digits(x.phone)] === 'MANY' ? 'التليفون متكرر في أكتر من مشروع' : digits(x.phone) ? 'التليفون مش موجود في المشروعات' : 'مفيش رقم تليفون' }); return; }
      matched.push({ row: i + 2, projectId: p.ProjectID, owner: p.OwnerName, name: x.name, how: how, update: !!B[p.ProjectID], dup: !!seen[p.ProjectID], x: x });
      seen[p.ProjectID] = 1;
    });
    var res = { matched: matched.map(function (m) { return { row: m.row, projectId: m.projectId, owner: m.owner, name: m.name, how: m.how, update: m.update, dup: m.dup }; }), unmatched: unmatched };
    if (o.dryRun) return res;
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), now = DB.now(), done = 0;
    var last = {}; matched.forEach(function (m) { last[m.projectId] = m; });   // the same project twice in the file → the last row wins
    Object.keys(last).forEach(function (pid) {
      var m = last[pid], p = byId[pid], b = DB.all('DB_ProjectBaseline').filter(function (z) { return z.ProjectID === pid; })[0], patch = {};
      Object.keys(m.x.values).forEach(function (k) { patch[k] = m.x.values[k]; });
      if (m.x.surveyId) patch.SurveyID = m.x.surveyId; else if (!b || !b.SurveyID) patch.SurveyID = 'ملف مرفوع';
      if (b) DB.update('DB_ProjectBaseline', 'BaselineID', b.BaselineID, patch);
      else { var row = { BaselineID: pid, ProjectID: pid, DataType: p.DataType, CreatedAt: now }; Object.keys(patch).forEach(function (k) { row[k] = patch[k]; }); DB.insert('DB_ProjectBaseline', [row]); }
      DB.insert('DB_SessionHistory', [log_(lg, pid, '', 'استيراد بيانات الاستبيان', 'Baseline', pid, 'من ملف — صف ' + m.row, p.DataType)]);
      var co = coachByName_(m.x.values.Interviewer);
      if (co.length && !ids_(p.CoachIDs).length) DB.update('DB_Projects', 'ProjectID', pid, { CoachIDs: co.join(',') });
      done++;
    });
    res.saved = done;
    return res;
  };
  return o.dryRun ? go() : DB.withLock(go);
}

/* ------------------------------------------------------------------ coaches: field follow-up of the mentors' projects */
C.COACH_TASK = ['مكتملة', 'مكتملة جزئيًا', 'قيد التنفيذ', 'لم تبدأ', 'متعثرة'];
C.COACH_ROUTINE = ['ملتزم', 'ملتزم جزئيًا', 'غير ملتزم'];
var COACH_ = null;   // the coach whose pass came with the request (set by the web entry point)
function coachById_(id) { return DB.all('DB_Coaches').filter(function (c) { return c.CoachID === id; })[0] || null; }
function coachMentors_(c) { return ids_(c && c.MentorIDs); }
/** A coach follows the projects given to him (project's «الكوتش»), plus every project of the mentors he follows, if any. */
function coachHas_(c, p) { return ids_(p.CoachIDs).indexOf(c.CoachID) >= 0 || coachMentors_(c).indexOf(p.MentorID) >= 0; }
function coachProjects_(c) { return DB.all('DB_Projects').filter(function (p) { return coachHas_(c, p) && p.DataType !== C.TEST; }); }
function coachCan_(c, projectId) { return DB.all('DB_Projects').some(function (p) { return p.ProjectID === projectId && coachHas_(c, p); }); }
function coachPublic_(c) { return { CoachID: c.CoachID, CoachName: c.CoachName, Phone: c.Phone, Email: c.Email, MentorIDs: c.MentorIDs, Active: c.Active, HasPassword: !!str_(c.PwHash), Star: c.Star === C.YES }; }
/** The names on the coaches' sign-in screen. */
function apiCoachNames() { return DB.all('DB_Coaches').filter(function (c) { return c.Active !== C.NO; }).map(function (c) { return { CoachID: c.CoachID, CoachName: c.CoachName, HasPassword: !!str_(c.PwHash), Star: c.Star === C.YES }; }); }
/** Coach home: the projects of the mentors this coach follows, with the latest mentor session and coach visit. */
function apiCoachHome() {
  var c = COACH_; if (!c) throw AppError('سجّل الدخول ككوتش');
  var mentors = index_(DB.all('DB_Mentors'), 'MentorID'), ses = group_(DB.all('DB_Sessions').filter(function (x) { return x.Status === C.SES_SAVED; }), 'ProjectID');
  var vis = group_(DB.all('DB_CoachVisits').filter(function (v) { return v.CoachID === c.CoachID; }), 'ProjectID');
  var B = index_(DB.all('DB_ProjectBaseline'), 'ProjectID');
  var mids = uniq_(coachProjects_(c).map(function (p) { return p.MentorID; }).concat(coachMentors_(c)));
  return { coach: coachPublic_(c), today: DB.today(), notes: coachNotesOf_('', c.CoachID), mentors: mids.map(function (id) { return { MentorID: id, MentorName: (mentors[id] || {}).MentorName || id }; }),
    projects: coachProjects_(c).map(function (p) {
      var ss = (ses[p.ProjectID] || []).sort(function (a, b) { return a.SessionNo - b.SessionNo; }), vs = (vis[p.ProjectID] || []).sort(function (a, b) { return String(a.VisitDate).localeCompare(String(b.VisitDate)); });
      var last = ss[ss.length - 1], lv = vs[vs.length - 1];
      return { ProjectID: p.ProjectID, OwnerName: p.OwnerName, ProjectName: p.ProjectName, BusinessType: p.BusinessType, Location: (B[p.ProjectID] || {}).Village || p.Location, Phone: phone_(p.Phone),
        MentorID: p.MentorID, MentorName: (mentors[p.MentorID] || {}).MentorName || '', Sessions: ss.length, LastSessionDate: last ? last.SessionDate : '', Visits: vs.length, LastVisitDate: lv ? lv.VisitDate : '' }; }) };
}
/** Everything the coach sees about one project: the mentor's work (read only), the profile and the coach's own visits. */
function apiCoachProject(projectId) {
  var c = COACH_; if (!c) throw AppError('سجّل الدخول ككوتش');
  if (!coachCan_(c, projectId)) throw AppError('المشروع ده مش ضمن المنتورز اللي بتتابعهم');
  var j = apiGetJourney(projectId);
  j.coachVisits = coachVisits_(projectId);
  return j;
}
function coachVisits_(projectId) {
  var coaches = index_(DB.all('DB_Coaches'), 'CoachID'), checks = group_(DB.all('DB_CoachChecks').filter(function (k) { return k.ProjectID === projectId; }), 'VisitID');
  return DB.all('DB_CoachVisits').filter(function (v) { return v.ProjectID === projectId; }).sort(function (a, b) { return String(b.VisitDate).localeCompare(String(a.VisitDate)) || String(b.CreatedAt).localeCompare(String(a.CreatedAt)); })
    .map(function (v) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = v[k]; }); o.CoachName = (coaches[v.CoachID] || {}).CoachName || ''; o.checks = checks[v.VisitID] || []; return o; });
}
/** Mentors and the coordinator: the coaches' visits to a project (read only). */
function apiCoachVisits(projectId) { return coachVisits_(projectId); }
/** Saves a field visit: what the coach saw of the open tasks, the active routines and the project's numbers. The mentor's records are never changed. */
function apiCoachSaveVisit(o) {
  var c = COACH_; if (!c) throw AppError('سجّل الدخول ككوتش');
  o = o || {};
  if (!coachCan_(c, o.projectId)) throw AppError('المشروع ده مش ضمن المنتورز اللي بتتابعهم');
  var date = isDate_(o.visitDate) ? o.visitDate : DB.today();
  if (date > DB.today()) throw AppError('تاريخ الزيارة لا يمكن أن يكون في المستقبل');
  var tasks = (o.tasks || []).filter(function (t) { return str_(t.status) || str_(t.note); }), routines = (o.routines || []).filter(function (r) { return str_(r.status) || str_(r.note); }),
    nums = (o.numbers || []).filter(function (n) { return str_(n.value) !== '' || str_(n.note); });
  tasks.forEach(function (t) { if (str_(t.status) && C.COACH_TASK.indexOf(str_(t.status)) < 0) throw AppError('حالة مهمة غير معروفة'); });
  routines.forEach(function (r) { if (str_(r.status) && C.COACH_ROUTINE.indexOf(str_(r.status)) < 0) throw AppError('حالة روتين غير معروفة'); });
  var isReport = o.kind === 'تقرير';
  if (isReport && !str_(o.summary)) throw AppError('اكتب التقرير');
  if (!tasks.length && !routines.length && !nums.length && !str_(o.summary)) throw AppError('الزيارة فاضية — سجّل حاجة واحدة على الأقل');
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === o.projectId; })[0], now = DB.now();
    var asg = index_(DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === p.ProjectID; }), 'AssignmentID');
    var ras = index_(DB.all('DB_RoutineAssignments').filter(function (r) { return r.ProjectID === p.ProjectID; }), 'RAID'), L = lib_();
    var v = { VisitID: nextId_('DB_CoachVisits', 'VisitID', 'CV-', 5)(), CoachID: c.CoachID, ProjectID: p.ProjectID, MentorID: p.MentorID, VisitDate: date, Summary: str_(o.summary), NextStep: str_(o.nextStep),
      TasksChecked: tasks.length, RoutinesChecked: routines.length, NumbersChecked: nums.length, DataType: p.DataType, CreatedAt: now, UpdatedAt: now,
      VisitType: isReport ? 'تقرير' : 'زيارة', Title: str_(o.title) };
    var gen = nextId_('DB_CoachChecks', 'CheckID', 'CK-', 6), rows = [];
    tasks.forEach(function (t) { var a = asg[t.id]; if (!a) throw AppError('مهمة غير موجودة'); rows.push({ CheckID: gen(), VisitID: v.VisitID, ProjectID: p.ProjectID, CoachID: c.CoachID, Kind: 'مهمة', RefID: a.AssignmentID, RefName: a.TaskName, Status: str_(t.status), Value: '', Note: str_(t.note), DataType: p.DataType, CreatedAt: now }); });
    routines.forEach(function (r) { var a = ras[r.id]; if (!a) throw AppError('روتين غير موجود'); rows.push({ CheckID: gen(), VisitID: v.VisitID, ProjectID: p.ProjectID, CoachID: c.CoachID, Kind: 'روتين', RefID: a.RAID, RefName: a.RoutineName, Status: str_(r.status), Value: '', Note: str_(r.note), DataType: p.DataType, CreatedAt: now }); });
    nums.forEach(function (n) { var k = L.kpi[n.id]; if (!k) throw AppError('مؤشر غير موجود'); var val = num_(n.value); if (str_(n.value) !== '' && val === null && k.Unit !== 'نص') throw AppError('قيمة غير رقمية في: ' + k.KPIName);
      rows.push({ CheckID: gen(), VisitID: v.VisitID, ProjectID: p.ProjectID, CoachID: c.CoachID, Kind: 'رقم', RefID: n.id, RefName: k.KPIName, Status: '', Value: val === null ? str_(n.value) : val, Note: str_(n.note), DataType: p.DataType, CreatedAt: now }); });
    DB.insert('DB_CoachVisits', [v]);
    if (rows.length) DB.insert('DB_CoachChecks', rows);
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, p.ProjectID, '', isReport ? 'تقرير كوتش' : 'زيارة كوتش', 'CoachVisit', v.VisitID, c.CoachName + ' — ' + date + (str_(o.title) ? ' — ' + str_(o.title) : ''), p.DataType)]);
    return coachVisits_(p.ProjectID);
  });
}
/** Advanced mode: the coaches list (without their passwords). */
function apiCoaches() {
  var P = DB.all('DB_Projects');
  return DB.all('DB_Coaches').map(function (c) { var o = coachPublic_(c); o.ProjectIDs = P.filter(function (p) { return ids_(p.CoachIDs).indexOf(c.CoachID) >= 0; }).map(function (p) { return p.ProjectID; }); return o; });
}
/** Advanced mode: give projects to a coach (mode «set» replaces the project's coaches, «add» adds one, «remove» takes one away). */
function apiSetProjectCoaches(o) {
  o = o || {};
  var pids = o.projectIds || [], cid = str_(o.coachId), mode = o.mode || 'set';
  if (!pids.length) throw AppError('اختار مشروع واحد على الأقل');
  if (cid && !coachById_(cid)) throw AppError('الكوتش غير موجود');
  return DB.withLock(function () {
    var P = index_(DB.all('DB_Projects'), 'ProjectID'), lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), names = index_(DB.all('DB_Coaches'), 'CoachID');
    pids.forEach(function (pid) {
      var p = P[pid]; if (!p) throw AppError('المشروع غير موجود: ' + pid);
      var cur = ids_(p.CoachIDs), next = mode === 'add' ? uniq_(cur.concat([cid])) : mode === 'remove' ? cur.filter(function (x) { return x !== cid; }) : (cid ? [cid] : []);
      next = next.filter(String);
      if (next.join(',') === cur.join(',')) return;
      DB.update('DB_Projects', 'ProjectID', pid, { CoachIDs: next.join(',') });
      DB.insert('DB_SessionHistory', [log_(lg, pid, '', 'تغيير الكوتش', 'Project', pid, next.map(function (x) { return (names[x] || {}).CoachName || x; }).join('، ') || '(بدون كوتش)', p.DataType)]);
    });
    return apiCoaches();
  });
}
/** Advanced mode: add or edit a coach; a new password is stored as a hash only. */
function apiSaveCoach(o) {
  o = o || {};
  var name = str_(o.CoachName); if (!name) throw AppError('اكتب اسم الكوتش');
  var mentors = index_(DB.all('DB_Mentors'), 'MentorID'), mids = uniq_(ids_((o.MentorIDs || []).join ? o.MentorIDs.join(',') : o.MentorIDs)).filter(function (m) { return mentors[m]; });
  return DB.withLock(function () {
    var cur = o.CoachID ? coachById_(o.CoachID) : null, now = DB.now();
    if (str_(o.password) && str_(o.password).length < 4) throw AppError('كلمة السر لازم ٤ حروف أو أرقام على الأقل');
    var patch = { CoachName: name, Phone: str_(o.Phone), Email: str_(o.Email), MentorIDs: mids.join(','), Active: o.Active === C.NO ? C.NO : C.YES, UpdatedAt: now };
    if (str_(o.password)) patch.PwHash = coachHash_(o.password);
    if (cur) DB.update('DB_Coaches', 'CoachID', cur.CoachID, patch);
    else { var row = { CoachID: nextId_('DB_Coaches', 'CoachID', 'CO', 2)(), DataType: C.REAL, CreatedAt: now }; Object.keys(patch).forEach(function (k) { row[k] = patch[k]; }); DB.insert('DB_Coaches', [row]); }
    return apiCoaches();
  });
}
function coachHash_(pw) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'athar-coach|' + String(pw || ''), Utilities.Charset.UTF_8)
    .map(function (b) { return ((b + 256) % 256).toString(16).replace(/^(.)$/, '0$1'); }).join('');
}

/* ------------------------------------------------------------------ «التقارير»: one read-only overview of every project */
/**
 * Every project with its people, sessions, tasks, numbers (baseline + tracked indicators), coach work and opportunities,
 * plus the written opinions (mentor's view, what changed, coach notes and reports) newest first. Nothing here writes.
 */
function apiReportsOverview(opts) {
  opts = opts || {};
  var L = lib_(), mentors = index_(DB.all('DB_Mentors'), 'MentorID'), coaches = index_(DB.all('DB_Coaches'), 'CoachID');
  var P = DB.all('DB_Projects').filter(function (p) { return opts.includeTest || p.DataType !== C.TEST; }), inP = index_(P, 'ProjectID');
  var ses = group_(DB.all('DB_Sessions').filter(function (s) { return s.Status === C.SES_SAVED && inP[s.ProjectID]; }), 'ProjectID');
  var asg = group_(DB.all('DB_TaskAssignments').filter(function (a) { return inP[a.ProjectID]; }), 'ProjectID');
  var pk = group_(DB.all('DB_ProjectKPIs').filter(function (k) { return inP[k.ProjectID] && k.Active !== C.NO; }), 'ProjectID');
  var kv = group_(DB.all('DB_KPIValues').filter(function (v) { return inP[v.ProjectID]; }), 'ProjectID');
  var B = index_(DB.all('DB_ProjectBaseline'), 'ProjectID');
  var vis = group_(DB.all('DB_CoachVisits').filter(function (v) { return inP[v.ProjectID]; }), 'ProjectID');
  var links = {}; DB.all('DB_NetLinks').forEach(function (l) { [l.SupplierID, l.BuyerID].forEach(function (id) { if (inP[id] && l.Status !== 'غير مناسبة') links[id] = (links[id] || 0) + 1; }); });
  var mName = function (id) { return (mentors[id] || {}).MentorName || ''; }, cName = function (id) { return (coaches[id] || {}).CoachName || ''; };
  var projects = P.map(function (p) {
    var ss = (ses[p.ProjectID] || []).sort(function (a, b) { return a.SessionNo - b.SessionNo; }), last = ss[ss.length - 1];
    var aa = asg[p.ProjectID] || [], b = B[p.ProjectID] || {}, vv = (vis[p.ProjectID] || []).sort(function (a, b) { return String(a.VisitDate).localeCompare(String(b.VisitDate)); });
    var values = kv[p.ProjectID] || [];
    var kpis = (pk[p.ProjectID] || []).map(function (k) {
      var lk = L.kpi[k.KPIID] || {}, vals = values.filter(function (v) { return v.KPIID === k.KPIID && str_(v.Value) !== ''; }).sort(function (a, b) { return a.SessionNo - b.SessionNo; });
      var first = num_(k.BaselineValue) !== null ? num_(k.BaselineValue) : vals.length ? num_(vals[0].Value) : null, lastV = vals.length ? num_(vals[vals.length - 1].Value) : null;
      return { KPIID: k.KPIID, Name: lk.KPIName || k.KPIID, Unit: lk.Unit || '', Baseline: first, Last: lastV, Target: num_(k.TargetValue),
        Change: first !== null && lastV !== null && first !== 0 ? Math.round((lastV - first) / Math.abs(first) * 100) : null,
        Values: vals.map(function (v) { return { s: v.SessionNo, v: num_(v.Value) !== null ? num_(v.Value) : v.Value }; }) };
    });
    return { ProjectID: p.ProjectID, OwnerName: p.OwnerName, ProjectName: p.ProjectName, BusinessType: p.BusinessType, Village: b.Village || p.Location || '', Round: p.Round,
      MentorID: p.MentorID, MentorName: mName(p.MentorID), CoachIDs: str_(p.CoachIDs), CoachNames: ids_(p.CoachIDs).map(cName).filter(String).join('، '),
      Sessions: ss.length, LastSessionDate: last ? last.SessionDate : '', NextSessionDate: last ? last.PlanEnd : '', LastProblem: last && last.FocusProblemID ? (L.problem[last.FocusProblemID] || {}).ProblemName || '' : '',
      Tasks: aa.length, TasksDone: aa.filter(function (a) { return a.CurrentStatus === C.ST_DONE; }).length, TasksOpen: aa.filter(function (a) { return a.IsOpen === C.YES; }).length,
      Revenue: num_(b.MonthRevenue), Expenses: num_(b.MonthExpenses), Profit: num_(b.MonthProfit), Assets: num_(b.AssetsValue), Workers: num_(b.Workers), ChainRole: b.ChainRole || b.ChainRoleSuggested || '', Sector: b.Sector || '',
      Visits: vv.filter(function (v) { return v.VisitType !== 'تقرير'; }).length, Reports: vv.filter(function (v) { return v.VisitType === 'تقرير'; }).length, LastVisitDate: vv.length ? vv[vv.length - 1].VisitDate : '',
      Links: links[p.ProjectID] || 0, kpis: kpis };
  });
  var feed = [];
  P.forEach(function (p) {
    (ses[p.ProjectID] || []).forEach(function (s) {
      if (str_(s.MentorSummary)) feed.push({ date: s.SessionDate, kind: 'رأي المنتور', projectId: p.ProjectID, owner: p.OwnerName, by: mName(s.MentorID), text: str_(s.MentorSummary), ref: 'الجلسة ' + s.SessionNo, mentorId: s.MentorID, coachIds: str_(p.CoachIDs) });
      if (str_(s.BusinessResultNote) && !/^لم يُسجَّل/.test(str_(s.BusinessResultNote))) feed.push({ date: s.SessionDate, kind: 'اللي اتغيّر في المشروع', projectId: p.ProjectID, owner: p.OwnerName, by: mName(s.MentorID), text: str_(s.BusinessResultNote), ref: 'الجلسة ' + s.SessionNo, mentorId: s.MentorID, coachIds: str_(p.CoachIDs) });
    });
    (vis[p.ProjectID] || []).forEach(function (v) {
      var t = [str_(v.Summary), str_(v.NextStep) ? 'الخطوة الجاية: ' + str_(v.NextStep) : ''].filter(String).join('\n');
      if (t) feed.push({ date: v.VisitDate, kind: v.VisitType === 'تقرير' ? 'تقرير كوتش' : 'زيارة كوتش', projectId: p.ProjectID, owner: p.OwnerName, by: cName(v.CoachID), text: t, ref: str_(v.Title), mentorId: p.MentorID, coachIds: v.CoachID });
    });
  });
  feed.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  // a period (from–to) and the same length just before it: sessions, tasks done, coach visits, sessions with numbers, comments
  var period = null;
  if (isDate_(opts.from) && isDate_(opts.to) && opts.from <= opts.to) {
    var len = Math.round((Date.parse(opts.to) - Date.parse(opts.from)) / 864e5) + 1, pTo = dAdd_(opts.from, -1), pFrom = dAdd_(opts.from, -len);
    var allSes = DB.all('DB_Sessions').filter(function (s) { return s.Status === C.SES_SAVED && inP[s.ProjectID]; }), kvs = {};
    DB.all('DB_KPIValues').forEach(function (v) { if (str_(v.Value) !== '') kvs[v.ProjectID + '#' + v.SessionNo] = 1; });
    var rvs = DB.all('DB_TaskReviews').filter(function (r) { return inP[r.ProjectID] && r.Status === 'مكتملة'; }), vis2 = DB.all('DB_CoachVisits').filter(function (v) { return inP[v.ProjectID]; });
    var cnt = function (f, t) {
      var ss = allSes.filter(function (s) { return str_(s.SessionDate) >= f && str_(s.SessionDate) <= t; });
      return { sessions: ss.length, projects: Object.keys(index_(ss, 'ProjectID')).length, withNumbers: ss.filter(function (s) { return kvs[s.ProjectID + '#' + s.SessionNo]; }).length,
        withOpinion: ss.filter(function (s) { return str_(s.MentorSummary).length >= 10; }).length,
        tasksDone: rvs.filter(function (r) { return str_(r.ReviewDate) >= f && str_(r.ReviewDate) <= t; }).length,
        visits: vis2.filter(function (v) { return str_(v.VisitDate) >= f && str_(v.VisitDate) <= t; }).length };
    };
    period = { from: opts.from, to: opts.to, prevFrom: pFrom, prevTo: pTo, now: cnt(opts.from, opts.to), prev: cnt(pFrom, pTo) };
    feed = feed.filter(function (f) { return str_(f.date) >= opts.from && str_(f.date) <= opts.to; });
  }
  var sum = function (k) { return projects.reduce(function (t, x) { return t + (x[k] || 0); }, 0); };
  return { today: DB.today(), period: period, projects: projects, feed: feed.slice(0, 1500), feedTotal: feed.length,
    totals: { projects: projects.length, sessions: sum('Sessions'), tasks: sum('Tasks'), done: sum('TasksDone'), open: sum('TasksOpen'), visits: sum('Visits'), reports: sum('Reports'), links: sum('Links'),
      withBaseline: projects.filter(function (x) { return x.Revenue !== null; }).length, noSession: projects.filter(function (x) { return !x.Sessions; }).length },
    mentors: DB.all('DB_Mentors').filter(function (m) { return m.DataType !== C.TEST; }).map(function (m) { return { MentorID: m.MentorID, MentorName: m.MentorName }; }),
    coaches: DB.all('DB_Coaches').filter(function (c) { return c.Active !== C.NO; }).map(function (c) { return { CoachID: c.CoachID, CoachName: c.CoachName }; }) };
}

/* ------------------------------------------------------------------ where people stop: step counts per month */
/** The page sends «area:step» names (opened a step, saved…); kept as counts per month in one setting, never per person. */
function apiUxTrack(q) {
  q = (q || []).slice(0, 60).map(function (x) { return String(x).slice(0, 40); }).filter(function (x) { return /^[a-z0-9]+:[a-z0-9_]+$/i.test(x); });
  if (!q.length) return true;
  var P = PropertiesService.getScriptProperties(), k = 'UX:' + DB.today().slice(0, 7), o = {};
  try { o = JSON.parse(P.getProperty(k) || '{}'); } catch (e) { o = {}; }
  q.forEach(function (x) { o[x] = (o[x] || 0) + 1; });
  P.setProperty(k, JSON.stringify(o));
  return true;
}
function uxStats_(month) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('UX:' + month) || '{}'); } catch (e) { return {}; } }
/* ------------------------------------------------------------------ the users' monthly opinion (3 questions) */
function apiFeedback(o) {
  o = o || {};
  var ease = Math.round(Number(o.ease)), speed = Math.round(Number(o.speed));
  if (!(ease >= 1 && ease <= 5) || !(speed >= 1 && speed <= 5)) throw AppError('اختار رقم من 1 لـ 5');
  var P = PropertiesService.getScriptProperties(), k = 'FB:' + DB.today().slice(0, 7), L = [];
  try { L = JSON.parse(P.getProperty(k) || '[]'); } catch (e) { L = []; }
  var who = String((typeof REQUEST_USER_ !== 'undefined' && REQUEST_USER_) || '').slice(0, 80) || 'مستخدم';
  L = L.filter(function (x) { return x.who !== who; });   // one answer per person per month (the latest)
  L.push({ who: who, role: String(o.role || '').slice(0, 20), ease: ease, speed: speed, note: String(o.note || '').slice(0, 500), at: DB.now() });
  P.setProperty(k, JSON.stringify(L.slice(-200)));
  return true;
}
function feedbackOf_(month) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('FB:' + month) || '[]'); } catch (e) { return []; } }

/* ------------------------------------------------------------------ «النهارده»: what needs the coordinator today */
/**
 * Open sessions (with their age), projects without a session for 14 days, projects with more than one coach, coaches
 * without a visit this week, the last moves between mentors (with the mentor to move back to), and the experience
 * indicators of the improvement plan. Read only.
 */
function apiToday() {
  var today = DB.today(), mentors = index_(DB.all('DB_Mentors'), 'MentorID'), coaches = index_(DB.all('DB_Coaches'), 'CoachID');
  var P = DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST; }), inP = index_(P, 'ProjectID');
  var days = function (d) { return d ? Math.round((Date.parse(today) - Date.parse(String(d).slice(0, 10))) / 864e5) : null; };
  var S = DB.all('DB_Sessions').filter(function (s) { return inP[s.ProjectID]; }), byP = group_(S, 'ProjectID');
  var mName = function (id) { return (mentors[id] || {}).MentorName || ''; };
  var drafts = S.filter(function (s) { return s.Status === C.SES_DRAFT; }).map(function (s) { var p = inP[s.ProjectID];
    return { SessionID: s.SessionID, ProjectID: s.ProjectID, Owner: str_(p.OwnerName || p.ProjectName), SessionNo: s.SessionNo, MentorID: s.MentorID, MentorName: mName(s.MentorID), Date: str_(s.SessionDate), Days: days(s.SessionDate) || 0, Reopened: !!str_(s.ReopenedAt) }; })
    .sort(function (a, b) { return b.Days - a.Days; });
  var stale = P.filter(function (p) { return str_(p.Status || C.ACTIVE || 'نشط') !== 'متوقف' && str_(p.Status) !== 'منتهي'; }).map(function (p) {
    var ss = (byP[p.ProjectID] || []), saved = ss.filter(function (s) { return s.Status === C.SES_SAVED; }).sort(function (a, b) { return String(a.SessionDate).localeCompare(String(b.SessionDate)); });
    var last = saved[saved.length - 1], d = last ? days(last.SessionDate) : null;
    return { ProjectID: p.ProjectID, Owner: str_(p.OwnerName || p.ProjectName), MentorName: mName(p.MentorID), Last: last ? str_(last.SessionDate) : '', Days: d, Draft: ss.some(function (s) { return s.Status === C.SES_DRAFT; }) };
  }).filter(function (x) { return !x.Draft && (x.Days === null || x.Days >= 14); }).sort(function (a, b) { return (b.Days === null ? 9999 : b.Days) - (a.Days === null ? 9999 : a.Days); });
  var multi = P.filter(function (p) { return ids_(p.CoachIDs).length > 1; }).map(function (p) { return { ProjectID: p.ProjectID, Owner: str_(p.OwnerName || p.ProjectName), Coaches: ids_(p.CoachIDs).map(function (id) { return { CoachID: id, CoachName: (coaches[id] || {}).CoachName || id }; }) }; });
  var visits = DB.all('DB_CoachVisits'), wk = dAdd_(today, -6);
  var coachRows = DB.all('DB_Coaches').filter(function (c) { return c.Active !== C.NO; }).map(function (c) {
    var mine = visits.filter(function (v) { return v.CoachID === c.CoachID; }), last = mine.map(function (v) { return str_(v.VisitDate); }).sort().pop() || '';
    return { CoachID: c.CoachID, CoachName: c.CoachName, Projects: P.filter(function (p) { return ids_(p.CoachIDs).indexOf(c.CoachID) >= 0; }).length, Week: mine.filter(function (v) { return str_(v.VisitDate) >= wk; }).length, Total: mine.length, Last: last, HasPassword: !!str_(c.PwHash) };
  }).sort(function (a, b) { return a.Week - b.Week || a.Total - b.Total; });
  var H = DB.all('DB_SessionHistory'), since14 = dAdd_(today, -14), since30 = dAdd_(today, -30);
  var byName = {}; Object.keys(mentors).forEach(function (id) { byName[str_(mentors[id].MentorName)] = id; });
  var moves = H.filter(function (h) { return h.Action === 'نقل المشروع لمنتور آخر' && str_(h.Timestamp).slice(0, 10) >= since14 && inP[h.ProjectID]; })
    .sort(function (a, b) { return String(b.Timestamp).localeCompare(String(a.Timestamp)); }).slice(0, 40).map(function (h) {
      var m = /^من (.+?) إلى (.+)$/.exec(str_(h.Details)) || [], from = m[1] ? byName[m[1]] || '' : '', to = m[2] ? byName[m[2]] || '' : '', p = inP[h.ProjectID];
      return { ProjectID: h.ProjectID, Owner: str_(p.OwnerName || p.ProjectName), At: str_(h.Timestamp), FromID: from, FromName: m[1] || '', ToName: m[2] || '', Now: mName(p.MentorID), CanUndo: !!from && p.MentorID === to && from !== p.MentorID }; });
  // the plan's indicators (last 30 days where it says so)
  var saved30 = S.filter(function (s) { return s.Status === C.SES_SAVED && str_(s.SessionDate) >= since30; }), n30 = saved30.length || 1;
  var kv = {}; DB.all('DB_KPIValues').forEach(function (v) { if (str_(v.Value) !== '') kv[v.ProjectID + '#' + v.SessionNo] = 1; });
  var starts = {}, ends = {}; H.forEach(function (h) { if (!h.SessionID || str_(h.Timestamp).slice(0, 10) < since30) return; if (h.Action === 'بدء جلسة' && !starts[h.SessionID]) starts[h.SessionID] = h.Timestamp; if (h.Action === 'حفظ جلسة' && !ends[h.SessionID]) ends[h.SessionID] = h.Timestamp; });
  var mins = Object.keys(ends).filter(function (k) { return starts[k] && ends[k] >= starts[k]; }).map(function (k) { return (Date.parse(String(ends[k]).replace(' ', 'T')) - Date.parse(String(starts[k]).replace(' ', 'T'))) / 60000; }).filter(function (x) { return x >= 0 && x < 24 * 60; }).sort(function (a, b) { return a - b; });
  var fb = feedbackOf_(today.slice(0, 7)), avg = function (k) { return fb.length ? Math.round(fb.reduce(function (t, x) { return t + x[k]; }, 0) / fb.length * 10) / 10 : null; };
  var ind = {
    openOverDay: drafts.filter(function (d) { return d.Days >= 1; }).length,
    medianMinutes: mins.length ? Math.round(mins[Math.floor(mins.length / 2)]) : null,
    opinionPct: Math.round(saved30.filter(function (s) { return str_(s.MentorSummary).length >= 10; }).length / n30 * 100),
    kpiPct: Math.round(saved30.filter(function (s) { return kv[s.ProjectID + '#' + s.SessionNo]; }).length / n30 * 100),
    mentorChanges30: H.filter(function (h) { return h.Action === 'تغيير منتور الجلسة' && str_(h.Timestamp).slice(0, 10) >= since30; }).length,
    coachesActive: coachRows.filter(function (c) { return c.Week > 0; }).length, coachesAll: coachRows.length,
    satisfaction: avg('ease'), speed: avg('speed'), answers: fb.length, sessions30: saved30.length };
  var newReports = 0; try { newReports = reportRows_().filter(function (r) { return r.Status === 'جديد'; }).length; } catch (e) { newReports = 0; }
  return { today: today, drafts: drafts, stale: stale, multi: multi, coaches: coachRows, moves: moves, indicators: ind, feedback: fb.slice(-30).reverse(), ux: uxStats_(today.slice(0, 7)), newReports: newReports };
}

/* ------------------------------------------------------------------ «مكتبة النماذج»: forms any mentor opens, prints or adds; only the coordinator edits or removes */
C.TPL_CATS = ['أعلاف', 'خياطة', 'ماليات', 'إدارة', 'ألبان ومواشي', 'دواجن', 'أخرى'];
C.TPL_BLANK = 'BLANK';   // the built-in blank session sheet (made by the system, not a file); a row with this id only hides it
C.TPL_OTHER = 'أخرى';   // always there: forms of a removed section go to it
/** The sections as the coordinator set them (kept in the settings), and the section of the built-in blank sheet. */
function tplCats_() {
  var o = null; try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty('TPL_CATS') || 'null'); } catch (e) { o = null; }
  var cats = o && o.cats && o.cats.length ? o.cats.slice() : C.TPL_CATS.slice(); if (cats.indexOf(C.TPL_OTHER) < 0) cats.push(C.TPL_OTHER);
  var b = (o && o.blank) || 'إدارة'; return { cats: cats, blank: cats.indexOf(b) >= 0 ? b : C.TPL_OTHER };
}
/** Advanced mode: adds, renames or removes a section. Its forms are never lost: they follow the new name, or go to «أخرى». */
function apiSaveTplCat(o) {
  o = o || {}; var name = str_(o.name).replace(/\s+/g, ' ').slice(0, 40), to = str_(o.to).replace(/\s+/g, ' ').slice(0, 40);
  return DB.withLock(function () {
    var c = tplCats_(), i = c.cats.indexOf(name), has = function (n) { return c.cats.some(function (x) { return x !== name && normAr_(x) === normAr_(n); }); };
    var move = function (n) { DB.all('DB_Templates').filter(function (t) { return t.Category === name; }).forEach(function (t) { DB.update('DB_Templates', 'TplID', t.TplID, { Category: n, UpdatedAt: DB.now() }); }); if (c.blank === name) c.blank = n; };
    if (o.op === 'add') { if (!name) throw AppError('اكتب اسم القسم'); if (i >= 0 || has(name)) throw AppError('القسم ده موجود'); c.cats.splice(c.cats.indexOf(C.TPL_OTHER), 0, name); }
    else {
      if (i < 0) throw AppError('القسم مش موجود'); if (name === C.TPL_OTHER) throw AppError('قسم «أخرى» ثابت');
      if (o.op === 'rename') { if (!to) throw AppError('اكتب اسم القسم'); if (has(to)) throw AppError('القسم ده موجود'); c.cats[i] = to; move(to); }
      else if (o.op === 'delete') { c.cats.splice(i, 1); move(C.TPL_OTHER); }
      else throw AppError('عملية غير معروفة');
    }
    PropertiesService.getScriptProperties().setProperty('TPL_CATS', JSON.stringify(c));
    return tplList_();
  });
}
function tplList_() {
  var K = tplCats_();
  var rows = DB.all('DB_Templates'), hid = rows.some(function (t) { return t.TplID === C.TPL_BLANK && t.Active === C.NO; });
  var out = rows.filter(function (t) { return t.TplID !== C.TPL_BLANK && t.Active !== C.NO; }).sort(function (a, b) { return String(b.CreatedAt).localeCompare(String(a.CreatedAt)); });
  return { items: (hid ? [] : [{ TplID: C.TPL_BLANK, Title: 'ورقة جلسة فاضية', Category: K.blank, Note: 'نموذج الجلسة الرسمي — يتكتب فيه بالإيد وقت الجلسة.', BuiltIn: true }]).concat(out), cats: K.cats, blankHidden: hid };
}
function apiTemplates() { return tplList_(); }
function tplCat_(c) { return tplCats_().cats.indexOf(str_(c)) >= 0 ? str_(c) : C.TPL_OTHER; }
/** Anyone adds a form (the file is already uploaded by uploadTemplate). */
function apiSaveTemplate(o) {
  o = o || {};
  var title = str_(o.title).slice(0, 120); if (!title) throw AppError('اكتب اسم النموذج');
  if (!/^https:\/\/(drive|docs)\.google\.com\//.test(str_(o.url)) || !/^[\w-]{10,}$/.test(str_(o.fileId))) throw AppError('ارفع ملف النموذج الأول');
  return DB.withLock(function () {
    var now = DB.now();
    DB.insert('DB_Templates', [{ TplID: nextId_('DB_Templates', 'TplID', 'TPL-', 4)(), Title: title, Category: tplCat_(o.category), Note: str_(o.note).slice(0, 500), FileID: str_(o.fileId), FileUrl: str_(o.url),
      FileName: str_(o.fileName).slice(0, 150), Mime: str_(o.mime).slice(0, 120), AddedBy: str_(o.by) || DB.user(), MentorID: str_(o.mentorId), Active: C.YES, DataType: C.REAL, CreatedAt: now, UpdatedAt: now }]);
    return tplList_();
  });
}
/** Advanced mode: name, section, note. */
function apiUpdateTemplate(o) {
  o = o || {};
  return DB.withLock(function () {
    if (!DB.all('DB_Templates').some(function (t) { return t.TplID === o.id && t.TplID !== C.TPL_BLANK; })) throw AppError('النموذج غير موجود');
    if (!str_(o.title)) throw AppError('اكتب اسم النموذج');
    DB.update('DB_Templates', 'TplID', o.id, { Title: str_(o.title).slice(0, 120), Category: tplCat_(o.category), Note: str_(o.note).slice(0, 500), UpdatedAt: DB.now() });
    return tplList_();
  });
}
/** Advanced mode: takes a form out of the library (its file stays in the Drive folder). The built-in sheet is hidden, or shown again with restore. */
function apiDeleteTemplate(o) {
  o = o || {};
  return DB.withLock(function () {
    if (o.id === C.TPL_BLANK) {
      DB.remove('DB_Templates', 'TplID', C.TPL_BLANK);
      if (!o.restore) DB.insert('DB_Templates', [{ TplID: C.TPL_BLANK, Title: 'ورقة جلسة فاضية', Active: C.NO, DataType: C.REAL, CreatedAt: DB.now(), UpdatedAt: DB.now() }]);
      return tplList_();
    }
    if (!DB.all('DB_Templates').some(function (t) { return t.TplID === o.id; })) throw AppError('النموذج غير موجود');
    DB.remove('DB_Templates', 'TplID', o.id);
    return tplList_();
  });
}

/* ------------------------------------------------------------------ «خطة العمل»: the plan file each project hands in */
/** The project a file belongs to, from its name: the code in any writing («R4G-AS231», «R4G_AS2-31», «AS2 31») or, failing that, the owner's full name. '' = not known. */
function planProject_(name, projects) {
  var n = str_(name).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }), m = /(?:^|[^A-Za-z])AS[\s_.-]*2[\s_.-]*(\d{1,3})(?!\d)/i.exec(n.replace(/R4G/ig, ' '));
  if (m) { var id = 'R4G_AS2-' + pad_(+m[1], 2); return projects.some(function (p) { return p.ProjectID === id; }) ? id : ''; }
  var t = ' ' + normAr_(n.replace(/\.[a-z0-9]+$/i, '').replace(/[_\-–—.()]+/g, ' ')).replace(/\s+/g, ' ') + ' ';
  var hit = projects.filter(function (p) { var o = normAr_(p.OwnerName).replace(/\s+/g, ' ').trim(); return o.split(' ').length >= 3 && t.indexOf(' ' + o + ' ') >= 0; });
  return hit.length === 1 ? hit[0].ProjectID : '';
}
/* the review of a plan: numbered comments, each with its correction; the mentor goes through them with the owner in the session */
C.PR_STATUS = ['', 'اتشرح', 'اتصحح'];
function reviewOut_(x) { return { CommentID: x.CommentID, ProjectID: x.ProjectID, No: +x.No || 0, Error: x.Error, Fix: x.Fix, Status: str_(x.Status), Note: str_(x.Note), SessionID: str_(x.SessionID), MarkedBy: str_(x.MarkedBy), MarkedAt: str_(x.MarkedAt), Source: x.Source }; }
function reviewsOf_(pid) { return DB.all('DB_PlanReviews').filter(function (x) { return x.Active !== C.NO && (!pid || x.ProjectID === pid); }).map(reviewOut_).sort(function (a, b) { return a.No - b.No || String(a.CommentID).localeCompare(String(b.CommentID)); }); }
/** «1. …\n2. …» → [[1, '…'], [2, '…']]; a line without a number continues the one before it. */
function numbered_(t) {
  var out = []; String(t === null || t === undefined ? '' : t).split(/\r?\n/).forEach(function (l) {
    var m = /^\s*(\d+)\s*[.)\-]\s*(.+)$/.exec(l); if (m) out.push([+m[1], m[2].trim()]); else if (l.trim()) { if (out.length) out[out.length - 1][1] += '\n' + l.trim(); else out.push([1, l.trim()]); } });
  return out;
}
/** The review sheet → the system. rows: [name, link, code, comments, corrections]. What mentors marked is kept; a comment taken out of the sheet goes away unless it was marked; one deleted here does not come back. */
function apiImportPlanComments(o) {
  o = o || {};
  return DB.withLock(function () {
    var P = DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST || o.includeTest; }), all = group_(DB.all('DB_PlanReviews'), 'ProjectID'), gen = nextId_('DB_PlanReviews', 'CommentID', 'PR-', 5), now = DB.now(), n = { added: 0, updated: 0, removed: 0, projects: 0, unknown: [] }, ins = [];
    (o.rows || []).slice(0, 3000).forEach(function (r) {
      var errs = numbered_(r[3]), fixes = {}; numbered_(r[4]).forEach(function (f) { fixes[f[0]] = f[1]; });
      if (!str_(r[2]) && !errs.length) return;
      var pid = planProject_(r[2], P); if (!pid) { if (errs.length) n.unknown.push(str_(r[2]) || str_(r[0])); return; }
      var old = (all[pid] || []).filter(function (x) { return x.Source === 'الشيت'; }), kept = {}; if (errs.length) n.projects++;
      errs.forEach(function (e) {
        var fix = fixes[e[0]] || '', had = old.filter(function (x) { return !kept[x.CommentID] && normAr_(x.Error) === normAr_(e[1]); })[0];
        if (had) { kept[had.CommentID] = 1; if (had.Active !== C.NO && (+had.No !== e[0] || str_(had.Fix) !== fix || str_(had.Error) !== e[1])) { DB.update('DB_PlanReviews', 'CommentID', had.CommentID, { No: e[0], Error: e[1], Fix: fix, UpdatedAt: now }); n.updated++; } return; }
        ins.push({ CommentID: gen(), ProjectID: pid, No: e[0], Error: e[1], Fix: fix, Status: '', Source: 'الشيت', Active: C.YES, DataType: C.REAL, CreatedAt: now, UpdatedAt: now }); n.added++;
      });
      old.forEach(function (x) { if (!kept[x.CommentID] && !str_(x.Status) && !str_(x.Note)) { DB.remove('DB_PlanReviews', 'CommentID', x.CommentID); n.removed++; } });
    });
    if (ins.length) DB.insert('DB_PlanReviews', ins);
    if (o.quiet) return n;
    var out = apiPlans(); out.imported = n; return out;
  });
}
/** Advanced mode: a comment written or changed by hand. */
function apiSavePlanComment(o) {
  o = o || {}; var er = str_(o.error).slice(0, 1500), fx = str_(o.fix).slice(0, 1500); if (!er) throw AppError('اكتب التعليق');
  return DB.withLock(function () {
    var now = DB.now();
    if (o.id) { if (!DB.all('DB_PlanReviews').some(function (x) { return x.CommentID === o.id; })) throw AppError('التعليق مش موجود'); DB.update('DB_PlanReviews', 'CommentID', o.id, { Error: er, Fix: fx, Source: 'الموقع', UpdatedAt: now }); }
    else {
      if (!DB.all('DB_Projects').some(function (p) { return p.ProjectID === o.projectId; })) throw AppError('المشروع مش موجود');
      var no = reviewsOf_(o.projectId).reduce(function (m, x) { return Math.max(m, x.No); }, 0) + 1;
      DB.insert('DB_PlanReviews', [{ CommentID: nextId_('DB_PlanReviews', 'CommentID', 'PR-', 5)(), ProjectID: o.projectId, No: no, Error: er, Fix: fx, Status: '', Source: 'الموقع', Active: C.YES, DataType: C.REAL, CreatedAt: now, UpdatedAt: now }]);
    }
    return apiPlans();
  });
}
function apiDeletePlanComment(id) {
  return DB.withLock(function () { if (!DB.all('DB_PlanReviews').some(function (x) { return x.CommentID === id; })) throw AppError('التعليق مش موجود'); DB.update('DB_PlanReviews', 'CommentID', id, { Active: C.NO, UpdatedAt: DB.now() }); return apiPlans(); });
}
/** The mentor, during the session: explained, corrected, or back to open; with a note. */
function apiSetPlanComment(o) {
  o = o || {}; if (C.PR_STATUS.indexOf(str_(o.status)) < 0) throw AppError('حالة غير معروفة');
  return DB.withLock(function () {
    var x = DB.all('DB_PlanReviews').filter(function (r) { return r.CommentID === o.id && r.Active !== C.NO; })[0]; if (!x) throw AppError('التعليق مش موجود');
    DB.update('DB_PlanReviews', 'CommentID', o.id, { Status: str_(o.status), Note: str_(o.note).slice(0, 1000), SessionID: str_(o.sessionId), MentorID: str_(o.mentorId), MarkedBy: str_(o.by) || DB.user(), MarkedAt: DB.now(), UpdatedAt: DB.now() });
    return reviewsOf_(x.ProjectID);
  });
}
/* ------------------------------------------------------------------ the coaches' comments on a project's plan, and the talk between the mentor and the coach who wrote each one */
C.CN_MENTOR = 'منتور'; C.CN_COACH = 'كوتش';
/** The coach's name as signed inside the comment: «( كوتش \\ عمار )», «الكوتش القائم بالزيارة / عمار محمد». The last signature counts; '' = not signed. */
function noteCoachName_(t) {
  var re = /كوتش([^()\n]{0,60})/g, m, out = '';
  while ((m = re.exec(str_(t)))) { var i = m[1].search(/[\\\/:]/); if (i >= 0) { var n = m[1].slice(i + 1).replace(/[\\\/:.]+/g, ' ').trim(); if (n && n.split(/\s+/).length <= 4) out = n; } }
  return out;
}
/** The coach that written name means: every word starts the matching word of his name, and only one coach fits. */
function noteCoach_(name) {
  var w = normAr_(name).split(' ').filter(String); if (!w.length) return '';
  var hit = DB.all('DB_Coaches').filter(function (c) { if (c.Active === C.NO) return false; var n = normAr_(c.CoachName).split(' '); return w.every(function (x, i) { return n[i] === x; }); });
  return hit.length === 1 ? hit[0].CoachID : '';
}
/** The comments of one project ('' = all), or of one coach, each with its messages, oldest first. */
function coachNotesOf_(pid, coachId) {
  var L = DB.all('DB_CoachNotes').filter(function (x) { return x.Active !== C.NO && (!pid || x.ProjectID === pid); }); if (!L.length) return [];
  var co = index_(DB.all('DB_Coaches'), 'CoachID'), P = index_(DB.all('DB_Projects'), 'ProjectID'), me = index_(DB.all('DB_Mentors'), 'MentorID'), ms = group_(DB.all('DB_CoachMsgs'), 'NoteID');
  return L.map(function (x) {
    var cid = str_(x.CoachID) || noteCoach_(x.CoachName), p = P[x.ProjectID] || {};
    return { NoteID: x.NoteID, ProjectID: x.ProjectID, OwnerName: p.OwnerName || p.ProjectName || '', MentorName: (me[p.MentorID] || {}).MentorName || '', CoachID: cid, CoachName: (co[cid] || {}).CoachName || str_(x.CoachName), Text: x.Text, CreatedAt: str_(x.CreatedAt),
      msgs: (ms[x.NoteID] || []).sort(function (a, b) { return String(a.CreatedAt).localeCompare(String(b.CreatedAt)) || String(a.MsgID).localeCompare(String(b.MsgID)); }).map(function (m) { return { MsgID: m.MsgID, Side: m.Side, ByName: m.ByName, Text: m.Text, At: str_(m.CreatedAt), Read: !!str_(m.ReadAt) }; }) };
  }).filter(function (x) { return !coachId || x.CoachID === coachId; });
}
function apiCoachNotes(projectId) { return coachNotesOf_(str_(projectId) || '-'); }
/** The coaches' sheet → the system. rows: [name, phone, village, plan code, comment]. A changed comment is updated in place; one taken out goes away unless it has messages. */
function apiImportCoachNotes(o) {
  o = o || {};
  return DB.withLock(function () {
    var P = DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST || o.includeTest; }), all = DB.all('DB_CoachNotes').filter(function (x) { return x.Source === 'الشيت'; }), talk = group_(DB.all('DB_CoachMsgs'), 'NoteID');
    var gen = nextId_('DB_CoachNotes', 'NoteID', 'CN-', 5), now = DB.now(), n = { added: 0, updated: 0, removed: 0, unknown: [], noCoach: [] }, kept = {}, ins = [];
    var rows = (o.rows || []).slice(0, 3000).filter(function (r) { return str_(r[4]); }); if (!rows.length) return n;
    rows.forEach(function (r) {
      var txt = String(r[4]).replace(/\r/g, '').trim().slice(0, 6000), pid = planProject_(r[3], P) || planProject_(r[0], P); if (!pid) { n.unknown.push(str_(r[3]) || str_(r[0])); return; }
      var name = noteCoachName_(txt), cid = noteCoach_(name); if (!cid) n.noCoach.push({ ProjectID: pid, name: name });
      var mine = all.filter(function (x) { return x.ProjectID === pid && !kept[x.NoteID]; }), had = mine.filter(function (x) { return x.Text === txt; })[0] || mine[0];
      if (!had) { ins.push({ NoteID: gen(), ProjectID: pid, CoachID: cid, CoachName: name, Text: txt, Source: 'الشيت', Active: C.YES, DataType: C.REAL, CreatedAt: now, UpdatedAt: now }); n.added++; return; }
      kept[had.NoteID] = 1;
      if (had.Text !== txt || str_(had.CoachID) !== cid || had.Active === C.NO) { DB.update('DB_CoachNotes', 'NoteID', had.NoteID, { Text: txt, CoachID: cid, CoachName: name, Active: C.YES, UpdatedAt: now }); n.updated++; }
    });
    all.forEach(function (x) { if (!kept[x.NoteID] && !talk[x.NoteID]) { DB.remove('DB_CoachNotes', 'NoteID', x.NoteID); n.removed++; } });
    if (ins.length) DB.insert('DB_CoachNotes', ins);
    return n;
  });
}
function coachNoteMsg_(note, side, by, mentorId, text) {
  var t = str_(text).slice(0, 2000); if (!t) throw AppError('اكتب الرسالة');
  var now = DB.now();
  DB.all('DB_CoachMsgs').forEach(function (m) { if (m.NoteID === note.NoteID && m.Side !== side && !str_(m.ReadAt)) DB.update('DB_CoachMsgs', 'MsgID', m.MsgID, { ReadAt: now }); });   // answering means it was read
  DB.insert('DB_CoachMsgs', [{ MsgID: nextId_('DB_CoachMsgs', 'MsgID', 'CM-', 6)(), NoteID: note.NoteID, ProjectID: note.ProjectID, CoachID: str_(note.CoachID) || noteCoach_(note.CoachName), MentorID: mentorId, Side: side, ByName: by, Text: t, ReadAt: '', DataType: note.DataType, CreatedAt: now }]);
}
function noteById_(id) { var x = DB.all('DB_CoachNotes').filter(function (r) { return r.NoteID === id && r.Active !== C.NO; })[0]; if (!x) throw AppError('التعليق مش موجود'); return x; }
/** The mentor asks or answers the coach who wrote the comment. */
function apiReplyCoachNote(o) {
  o = o || {};
  return DB.withLock(function () {
    var x = noteById_(o.id); if (!(str_(x.CoachID) || noteCoach_(x.CoachName))) throw AppError('التعليق ده مش مكتوب عليه اسم الكوتش، فمفيش حد توصله الرسالة');
    coachNoteMsg_(x, C.CN_MENTOR, str_(o.by) || DB.user(), str_(o.mentorId), o.text);
    return coachNotesOf_(x.ProjectID);
  });
}
/** The mentor opened the project: the coaches' answers on it are read. */
function apiMarkCoachReplies(projectId) {
  return DB.withLock(function () { var now = DB.now(), n = 0; DB.all('DB_CoachMsgs').forEach(function (m) { if (m.ProjectID === projectId && m.Side === C.CN_COACH && !str_(m.ReadAt)) { DB.update('DB_CoachMsgs', 'MsgID', m.MsgID, { ReadAt: now }); n++; } }); return n; });
}
/** The signed-in coach answers on his own comment (read = he only saw it, no answer needed). */
function apiCoachSaveReply(o) {
  var c = COACH_; if (!c) throw AppError('سجّل الدخول ككوتش'); o = o || {};
  return DB.withLock(function () {
    var x = noteById_(o.id); if ((str_(x.CoachID) || noteCoach_(x.CoachName)) !== c.CoachID) throw AppError('التعليق ده مش بتاعك');
    if (o.read) { var now = DB.now(); DB.all('DB_CoachMsgs').forEach(function (m) { if (m.NoteID === x.NoteID && m.Side === C.CN_MENTOR && !str_(m.ReadAt)) DB.update('DB_CoachMsgs', 'MsgID', m.MsgID, { ReadAt: now }); }); }
    else coachNoteMsg_(x, C.CN_COACH, c.CoachName, '', o.text);
    return coachNotesOf_('', c.CoachID);
  });
}
function planOut_(x) { return { PlanID: x.PlanID, ProjectID: x.ProjectID, FileID: x.FileID, FileName: x.FileName, Mime: x.Mime, Size: +x.Size || 0, AddedBy: x.AddedBy, CreatedAt: x.CreatedAt }; }
/** The plans of one project, the newest first. */
function plansOf_(pid) { return DB.all('DB_BusinessPlans').filter(function (x) { return x.ProjectID === pid && x.Active !== C.NO; }).sort(function (a, b) { return String(b.CreatedAt).localeCompare(String(a.CreatedAt)) || String(b.PlanID).localeCompare(String(a.PlanID)); }).map(planOut_); }
function apiPlans() {
  return { reviews: reviewsOf_(''), plans: DB.all('DB_BusinessPlans').filter(function (x) { return x.Active !== C.NO; }).map(planOut_),
    projects: DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST; }).map(function (p) { return { ProjectID: p.ProjectID, OwnerName: p.OwnerName || p.ProjectName, Round: p.Round }; }) };
}
/** files: [{fileId, url, name, mime, size, projectId?}] already in Drive. Each goes to its project by its name; a file seen before (even one taken off a project) is left as it is. */
function apiSavePlans(o) {
  o = o || {};
  return DB.withLock(function () {
    var P = DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST || o.includeTest; }), seen = index_(DB.all('DB_BusinessPlans'), 'FileID'), gen = nextId_('DB_BusinessPlans', 'PlanID', 'BP-', 4), now = DB.now(), add = [];
    (o.files || []).slice(0, 500).forEach(function (f) {
      if (!/^[\w-]{10,}$/.test(str_(f.fileId)) || seen[f.fileId]) return; seen[f.fileId] = 1;
      var pid = str_(f.projectId); if (pid && !P.some(function (p) { return p.ProjectID === pid; })) throw AppError('المشروع مش موجود');
      add.push({ PlanID: gen(), ProjectID: pid || planProject_(f.name, P), FileID: str_(f.fileId), FileUrl: str_(f.url).slice(0, 300), FileName: str_(f.name).slice(0, 200), Mime: str_(f.mime).slice(0, 120), Size: +f.size || 0,
        AddedBy: str_(o.by) || DB.user(), Active: C.YES, DataType: C.REAL, CreatedAt: now, UpdatedAt: now });
    });
    if (add.length) DB.insert('DB_BusinessPlans', add);
    var r = apiPlans(); r.added = add.map(planOut_); return r;
  });
}
/** Puts a plan on a project, or takes it off (remove): the file itself always stays in Drive. */
function apiUpdatePlan(o) {
  o = o || {};
  return DB.withLock(function () {
    if (!DB.all('DB_BusinessPlans').some(function (x) { return x.PlanID === o.planId; })) throw AppError('الخطة مش موجودة');
    if (!o.remove && !DB.all('DB_Projects').some(function (p) { return p.ProjectID === o.projectId; })) throw AppError('اختار المشروع');
    DB.update('DB_BusinessPlans', 'PlanID', o.planId, o.remove ? { Active: C.NO, UpdatedAt: DB.now() } : { ProjectID: o.projectId, Active: C.YES, UpdatedAt: DB.now() });
    return apiPlans();
  });
}

function apiStartSession(projectId, mentorId, sessionDate) {
  return DB.withLock(function () {
    var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === projectId; })[0];
    if (!p) throw AppError('المشروع غير موجود');
    var ss = DB.all('DB_Sessions').filter(function (s) { return s.ProjectID === projectId; });
    var draft = ss.filter(function (s) { return s.Status === C.SES_DRAFT; })[0];
    if (draft) return sessionContext_(draft);   // resume, never create a second draft
    var saved = ss.filter(function (s) { return s.Status === C.SES_SAVED; }).sort(function (a, b) { return a.SessionNo - b.SessionNo; });
    var last = saved[saved.length - 1];
    var date = isDate_(sessionDate) ? sessionDate : DB.today();
    if (last && date < last.SessionDate) throw AppError('تاريخ الجلسة لا يمكن أن يسبق آخر جلسة محفوظة (' + last.SessionDate + ')');
    var no = (last ? +last.SessionNo : 0) + 1;
    var s = { SessionID: projectId + '-S' + pad_(no, 2), ProjectID: projectId, SessionNo: no, SessionDate: date,
      MentorID: str_(mentorId) || p.MentorID, Round: p.Round, ReviewFrom: last ? last.SessionDate : p.StartDate,
      PlanStart: date, PlanEnd: dAdd_(date, 7), Status: C.SES_DRAFT, DataType: p.DataType, CreatedAt: DB.now(), UpdatedAt: DB.now(), DraftJSON: '' };
    DB.insert('DB_Sessions', [s]);
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, projectId, s.SessionID, 'بدء جلسة', 'Session', s.SessionID, 'جلسة رقم ' + no, p.DataType)]);
    return sessionContext_(s);
  });
}

function apiSaveDraft(sessionId, draft) {
  // Locked + re-read: an autosave must never overwrite a session that another call has just
  // finalized or discarded, and must never write to a row that moved after a draft was deleted.
  var json = typeof draft === 'string' ? draft : JSON.stringify(draft || {});
  return DB.withLock(function () {
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s) throw AppError('الجلسة غير موجودة');
    if (s.Status === C.SES_SAVED) {
      // a page still open on a session saved meanwhile (another tab/device, a second press): keep its content for
      // «تعديل الجلسة» instead of interrupting the mentor; pressing save on it saves the edits (apiFinalizeOrEdit)
      if (json.length < 45000) DB.update('DB_Sessions', 'SessionID', sessionId, { DraftJSON: json });
      return { ok: true, savedAt: DB.now(), alreadySaved: true };
    }
    if (s.Status !== C.SES_DRAFT) throw AppError('الجلسة غير متاحة للتعديل');
    var now = DB.now();
    DB.update('DB_Sessions', 'SessionID', sessionId, { DraftJSON: json, UpdatedAt: now });
    return { ok: true, savedAt: now };
  });
}
function apiGetDraft(sessionId) {
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
  if (!s) throw AppError('الجلسة غير موجودة');
  var ctx = sessionContext_(s);
  ctx.draft = s.DraftJSON ? JSON.parse(s.DraftJSON) : null;
  return ctx;
}
function apiDiscardDraft(sessionId) {
  return DB.withLock(function () {
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s || s.Status !== C.SES_DRAFT) throw AppError('لا توجد مسودة بهذا المعرف');
    if (isReopened_(s)) throw AppError('هذه جلسة محفوظة مفتوحة للتعديل — دوس «إلغاء التعديل» علشان ترجع لآخر نسخة محفوظة، أو احفظها مرة أخرى');
    DB.remove('DB_Sessions', 'SessionID', sessionId);   // a draft holds no history yet
    var lg = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    DB.insert('DB_SessionHistory', [log_(lg, s.ProjectID, sessionId, 'حذف مسودة', 'Session', sessionId, '', s.DataType)]);
    return { ok: true };
  });
}

/** Advanced only: removes a saved session that was reopened (its save already undone by reopenSession), e.g. one entered on the wrong project. */
function apiDropReopened(sessionId) {
  return DB.withLock(function () {
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s || s.Status !== C.SES_DRAFT || !isReopened_(s)) throw AppError('افتح الجلسة للتعديل أولًا');
    DB.remove('DB_Sessions', 'SessionID', sessionId);
    DB.insert('DB_SessionHistory', [log_(nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), s.ProjectID, sessionId, 'حذف جلسة مُدخلة على مشروع خطأ', 'Session', sessionId, 'جلسة رقم ' + s.SessionNo, s.DataType)]);
    return { ok: true };
  });
}

/**
 * Advanced only: deletes a session, saved or open, with everything it recorded (its tasks, reviews, routines, numbers); the tasks it
 * reviewed go back to how they were before it. Only the project's latest session, so the later ones are never left hanging.
 */
function apiSessionLog(o) {
  // the versions themselves are kept in Postgres (mentoring.session_log) and added by the server after this check
  var id = str_((o || {}).sessionId); if (!id) throw AppError('الجلسة غير محددة'); return { sessionId: id };
}
/** Advanced mode: puts an earlier version of a session back. An open session gets that whole page; a saved one gets that version's words (its tasks and numbers stay as saved). */
function apiRestoreSessionVersion(o) {
  o = o || {}; var v = o._v; if (!v) throw AppError('النسخة دي مش موجودة');
  return DB.withLock(function () {
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === o.sessionId; })[0]; if (!s) throw AppError('الجلسة غير موجودة');
    var now = DB.now(), saved = s.Status === C.SES_SAVED;
    if (saved) {
      var d = {}; try { d = JSON.parse(s.DraftJSON || '{}') || {}; } catch (e) { d = {}; }
      d.mentorSummary = str_(v.ms); d.businessResultNote = str_(v.br);
      DB.update('DB_Sessions', 'SessionID', s.SessionID, { MentorSummary: str_(v.ms), BusinessResultNote: str_(v.br), DraftJSON: JSON.stringify(d), UpdatedAt: now });
    } else {
      if (!/^\{/.test(str_(v.draft))) throw AppError('النسخة دي فاضية');
      DB.update('DB_Sessions', 'SessionID', s.SessionID, { DraftJSON: v.draft, UpdatedAt: now });
    }
    DB.insert('DB_SessionHistory', [log_(nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), s.ProjectID, s.SessionID, 'إرجاع نسخة قديمة', 'Session', s.SessionID, 'نسخة ' + str_(v.at), s.DataType)]);
    return { ok: true, saved: saved };
  });
}
function apiDeleteSession(sessionId) {
  return DB.withLock(function () {
    var all = DB.all('DB_Sessions'), s = all.filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s) throw AppError('الجلسة غير موجودة');
    var later = all.filter(function (x) { return x.ProjectID === s.ProjectID && +x.SessionNo > +s.SessionNo; }).map(function (x) { return +x.SessionNo; }).sort(function (a, b) { return a - b; });
    if (later.length) throw AppError('بعدها الجلسة ' + later.join(' و') + ' لنفس المشروع. امسح الأحدث الأول');
    if (s.Status === C.SES_SAVED) {
      if (reopenCheck_(s, all)) throw AppError('الجلسة دي محفوظة بنظام قديم ومراجعة مهام من جلسة قبلها، فمسحها ممكن يبوظ سجل المشروع');
      apiReopenSession(sessionId);
    }
    DB.remove('DB_Sessions', 'SessionID', sessionId);
    // a print still waiting for it is called off
    if (SCHEMA.APP_PrintRequests) DB.all('APP_PrintRequests').filter(function (r) { return r.SessionID === sessionId && r.Status === 'جديد'; }).forEach(function (r) { DB.update('APP_PrintRequests', 'ID', r.ID, { Status: 'اتلغت: الجلسة اتمسحت' }); });
    // kept, but no longer tied to this session (its number is used again by the next one)
    [['DB_NetLinks', 'LinkID'], ['DB_PlanReviews', 'CommentID']].forEach(function (t) { DB.all(t[0]).filter(function (r) { return r.SessionID === sessionId; }).forEach(function (r) { DB.update(t[0], t[1], r[t[1]], { SessionID: '' }); }); });
    DB.insert('DB_SessionHistory', [log_(nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), s.ProjectID, sessionId, 'مسح جلسة', 'Session', sessionId, 'جلسة رقم ' + s.SessionNo + ' بتاريخ ' + s.SessionDate, s.DataType)]);
    return { ok: true, sessionId: sessionId, projectId: s.ProjectID };
  });
}

/* ------------------------------------------------------------------ suggestions used by the UI */
function apiSuggest(problemId, causeIds) {
  var L = lib_();
  var pr = L.problem[problemId];
  if (!pr) throw AppError('مشكلة غير معروفة');
  var sel = ids_(causeIds);
  var strategies = ids_(pr.StrategyIDs).map(function (sid) {
    var s = L.strategy[sid]; var c = ids_(s.CauseIDs);
    var matched = c.filter(function (x) { return sel.indexOf(x) >= 0; });
    return { StrategyID: sid, matched: matched.length, matchedCauses: matched };
  }).sort(function (a, b) { return b.matched - a.matched; });
  return { strategies: strategies, kpis: ids_(pr.KPIIDs) };
}

/* ------------------------------------------------------------------ finalize */
/**
 * Simple session (the default mentor screen): no separate causes / strategy pickers. Fills what the detailed flow asks for:
 * the approach (strategy) is the one of the chosen problem that covers most of the chosen tasks; continuing tasks keep going
 * to the next session; review notes, barriers, readiness and the business-result note become optional.
 */
function normalizeSimple_(ctx, P) {
  if (!isDate_(P.planEnd) || P.planEnd <= P.sessionDate) P.planEnd = dAdd_(P.sessionDate, 7);
  if (P.mode !== 'simple') return P;
  var L = lib_(), D = P.diagnosis = P.diagnosis || {};
  if (!D.ProblemID && ctx.previousSession && ctx.previousSession.FocusProblemID) { D.ProblemID = ctx.previousSession.FocusProblemID; D.ContinuedFocus = true; }
  D.causes = D.causes || [];
  var S = P.strategy = P.strategy || {};
  if (!S.PrimaryStrategyID && L.problem[D.ProblemID]) {
    var chosen = (P.newTasks || []).map(function (t) { return t.TaskID; });
    var cands = L.LIB_Strategies.filter(function (x) { return x.ProblemID === D.ProblemID; }).map(function (x) {
      return { id: x.StrategyID, n: ids_(x.TaskIDs).filter(function (t) { return chosen.indexOf(t) >= 0; }).length }; }).sort(function (a, b) { return b.n - a.n; });
    var keep = ctx.previousSession && ctx.previousSession.FocusProblemID === D.ProblemID ? ctx.previousSession.PrimaryStrategyID : '';
    S.PrimaryStrategyID = cands.length && (cands[0].n || !keep) ? cands[0].id : keep;
  }
  (P.reviews || []).forEach(function (r) {
    if (!r.Decision) r.Decision = r.Status === C.ST_DONE ? C.DEC_DONE : C.DEC_CARRY;
    if (r.Status !== C.ST_DONE && r.Decision === C.DEC_DONE) r.Decision = C.DEC_CARRY;
    if ((r.Decision === C.DEC_CARRY || r.Decision === C.DEC_MOD) && !isDate_(r.NewDeadline)) r.NewDeadline = P.planEnd;
  });
  (P.routineReviews || []).forEach(function (r) { if (!r.Decision) r.Decision = C.R_CONT; });
  // the mentor no longer picks a deadline: every new task is due by the next session (end of the plan week)
  (P.newTasks || []).forEach(function (t) { if (!isDate_(t.Deadline) || t.Deadline < P.sessionDate) t.Deadline = P.planEnd; });
  return P;
}

function validateFinalize_(ctx, P) {
  var errs = [], L = lib_(), simple = P.mode === 'simple';
  var rv = index_(P.reviews || [], 'AssignmentID');
  ctx.openAssignments.forEach(function (a) {
    var r = rv[a.AssignmentID], nm = '«' + a.TaskName + '»';
    if (!r) { errs.push('لم تتم مراجعة المهمة ' + nm); return; }
    if (C.TASK_STATUSES.indexOf(r.Status) < 0) errs.push('حدد حالة تنفيذ المهمة ' + nm);
    if (C.TASK_DECISIONS.indexOf(r.Decision) < 0) errs.push('حدد قرار المنتور للمهمة ' + nm);
    if (r.Decision === C.DEC_DONE && r.Status !== C.ST_DONE) errs.push('لا يمكن اعتماد الإنجاز والحالة ليست «مكتملة»: ' + nm);
    if ((r.Decision === C.DEC_CARRY || r.Decision === C.DEC_MOD) && !isDate_(r.NewDeadline)) errs.push('حدد الموعد الجديد للمهمة ' + nm);
    if (r.NewDeadline && isDate_(r.NewDeadline) && r.NewDeadline < P.sessionDate) errs.push('الموعد الجديد يسبق تاريخ الجلسة: ' + nm);
    if ((r.Decision === C.DEC_MOD || r.Decision === C.DEC_ESC) && !str_(r.Adjustment)) errs.push('اكتب التعديل أو الدعم المطلوب للمهمة ' + nm);
    if (r.Decision === C.DEC_SPLIT && !(r.SubTasks || []).filter(function (x) { return str_(x.name); }).length) errs.push('أضف مهمة فرعية واحدة على الأقل عند تقسيم ' + nm);
    if (!simple && [C.ST_NOT, C.ST_BLOCK, C.ST_PART].indexOf(r.Status) >= 0 && !(r.Barriers || []).length) errs.push('اختر سبب عدم الإنجاز للمهمة ' + nm);
    if (!simple && r.Status !== C.ST_NOT && !str_(r.ImplementationNote)) errs.push('اكتب ماذا نُفذ فعليًا في المهمة ' + nm);
  });
  ctx.routines.forEach(function (r) {
    var rr = (P.routineReviews || []).filter(function (x) { return x.RAID === r.RAID; })[0];
    if (!rr || C.ROUTINE_DECISIONS.indexOf(rr.Decision) < 0) { errs.push('حدد قرار الروتين «' + r.RoutineName + '»'); return; }
    (rr.occurrences || []).forEach(function (o) { if (C.OCC_STATUSES.indexOf(o.Status) < 0) errs.push('حدد حالة كل مرة مستحقة في روتين «' + r.RoutineName + '» (' + o.PeriodLabel + ')'); });
    if (r.slots.length && (rr.occurrences || []).length !== r.slots.length) errs.push('سجل كل المرات المستحقة لروتين «' + r.RoutineName + '»');
  });
  var D = P.diagnosis || {};
  // simple page: the focus problem is optional (hand-written tasks, or tasks picked from the whole library, need no area)
  var noFocus = simple && !L.problem[D.ProblemID];
  if (noFocus) { /* nothing to check */ }
  else if (!L.problem[D.ProblemID]) errs.push('اختر المشكلة ذات الأولوية');
  else {
    var valid = (D.causes || []).filter(function (c) { return L.cause[c.CauseID] && L.cause[c.CauseID].ProblemID === D.ProblemID && (c.Classification === C.DIAG_CONF || c.Classification === C.DIAG_LIKELY); });
    if (!valid.length && !simple) errs.push('صنّف سببًا واحدًا على الأقل كمؤكد أو مرجح');
  }
  var S = P.strategy || {};
  var ps = L.strategy[S.PrimaryStrategyID];
  if (!ps) { if (!noFocus) errs.push('اختر الاستراتيجية الأساسية'); }
  else if (L.problem[D.ProblemID] && ps.ProblemID !== D.ProblemID) errs.push('الاستراتيجية الأساسية لا تخص المشكلة المختارة');
  if (S.SupportingStrategyID) {
    if (!L.strategy[S.SupportingStrategyID]) errs.push('الاستراتيجية المساندة غير معروفة');
    if (S.SupportingStrategyID === S.PrimaryStrategyID) errs.push('الاستراتيجية المساندة يجب أن تختلف عن الأساسية');
    if (!str_(S.SupportJustification)) errs.push('اكتب مبرر الاستراتيجية المساندة');
  }
  var chosen = [S.PrimaryStrategyID, S.SupportingStrategyID].filter(function (x) { return x; });
  // tasks that will remain open after this session's decisions
  var stillOpen = {};
  ctx.openAssignments.forEach(function (a) { var r = rv[a.AssignmentID]; if (r && C.CLOSING_DECISIONS.indexOf(r.Decision) < 0 && a.TaskID !== 'CUSTOM') stillOpen[a.TaskID] = a; });
  var seen = {};
  (P.newTasks || []).forEach(function (t) {
    var act = L.action[t.TaskID];
    if (t.TaskID === 'CUSTOM') { if (!str_(t.TaskName)) errs.push('اكتب اسم المهمة المخصصة'); if (!simple && !str_(t.CustomInstructions)) errs.push('اكتب خطوات تنفيذ المهمة المخصصة «' + str_(t.TaskName) + '»'); }
    else if (!act) { errs.push('مهمة غير موجودة في المكتبة (ربما حُذفت) — احذفها واختر غيرها'); return; }
    var nm = '«' + (act ? act.TaskName : t.TaskName) + '»';
    if (t.TaskID !== 'CUSTOM') {
      if (seen[t.TaskID]) errs.push('المهمة مكررة في الخطة: ' + nm);
      seen[t.TaskID] = 1;
      if (stillOpen[t.TaskID]) errs.push('المهمة ' + nm + ' مسندة بالفعل ومفتوحة (' + stillOpen[t.TaskID].AssignmentID + ')؛ استخدم قرار الاستمرار بدل إسنادها مرة أخرى');
      var inStrategy = ids_(act.StrategyIDs).some(function (x) { return chosen.indexOf(x) >= 0; });
      if (!inStrategy && !simple && !str_(t.OffStrategyReason)) errs.push('المهمة ' + nm + ' ليست ضمن الاستراتيجية المختارة؛ اكتب مبرر الإسناد');
    } else if (!simple && !str_(t.OffStrategyReason)) errs.push('اكتب سبب إضافة المهمة المخصصة «' + str_(t.TaskName) + '»');
    if (!isDate_(t.Deadline)) errs.push('حدد موعد تسليم المهمة ' + nm);
    else if (t.Deadline < P.sessionDate) errs.push('موعد المهمة يسبق تاريخ الجلسة: ' + nm);
  });
  var activeAfter = {};
  ctx.routines.forEach(function (r) {
    var rr = (P.routineReviews || []).filter(function (x) { return x.RAID === r.RAID; })[0] || {};
    var willBe = rr.Decision === C.R_END ? C.RS_ENDED : rr.Decision === C.R_PAUSE ? C.RS_PAUSED : rr.Decision === C.R_RESUME ? C.RS_ACTIVE : r.Status;
    if (willBe !== C.RS_ENDED) activeAfter[r.RoutineID] = r;
  });
  var seenR = {};
  (P.newRoutines || []).forEach(function (r) {
    if (r.RoutineID === 'CUSTOM') {
      if (!str_(r.RoutineName)) errs.push('اكتب اسم الروتين اليدوي');
      if (!freqText_(r.FrequencyCode)) errs.push('اختر التكرار للروتين «' + str_(r.RoutineName) + '»');
      return;
    }
    var lr = L.routine[r.RoutineID];
    if (!lr) { errs.push('روتين غير موجود في المكتبة (ربما حُذف) — احذفه واختر غيره'); return; }
    if (seenR[r.RoutineID]) errs.push('الروتين مكرر: «' + lr.RoutineName + '»');
    seenR[r.RoutineID] = 1;
    if (activeAfter[r.RoutineID]) errs.push('الروتين «' + lr.RoutineName + '» مسند بالفعل لهذا المشروع؛ عدّله أو أعد تفعيله بدل تكراره');
  });
  var rd = num_(P.readiness);
  if (!(rd >= 1 && rd <= 5)) { if (!simple || str_(P.readiness)) errs.push('سجّل درجة استعداد صاحب المشروع من 1 إلى 5'); }
  else if (!simple && rd <= 2 && (P.newTasks || []).length > 1 && !str_(P.workloadNote)) errs.push('الاستعداد منخفض: قلّل المهام أو اكتب سبب الإبقاء عليها');
  if (!isDate_(P.planEnd) || P.planEnd <= P.sessionDate) errs.push('حدد موعد الجلسة التالية بعد تاريخ هذه الجلسة');
  if (!ctx.isFirstSession && !str_(P.businessResultNote)) errs.push('اكتب النتيجة الفعلية للأعمال منذ الجلسة السابقة (حتى لو: لا تغيير بعد)');
  // the project description is optional (saved whenever something is written in it)
  (P.kpiValues || []).forEach(function (k) { if (!L.kpi[k.KPIID]) errs.push('رقم متابعة غير موجود في المكتبة — احذفه'); else if (L.kpi[k.KPIID].Unit !== 'وصف' && num_(k.Value) === null) errs.push('قيمة غير رقمية للمؤشر «' + L.kpi[k.KPIID].KPIName + '»'); });
  return errs;
}

/**
 * Save from the session page. If the session was already saved (open in another tab or device, a second press,
 * a page left open) and it is still the project's latest session, the page's content replaces the earlier save —
 * exactly as «تعديل الجلسة» then save.
 */
function apiFinalizeOrEdit(sessionId, P) {
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
  if (s && s.Status === C.SES_SAVED && !reopenCheck_(s)) { apiReopenSession(sessionId); fillFromDraft_(sessionId, P); }
  else if (s && s.Status === C.SES_DRAFT && isReopened_(s)) fillFromDraft_(sessionId, P);
  return apiFinalizeSession(sessionId, P);
}
/** A page opened while the session was already saved does not list the tasks that save had closed: their reviews
 *  (and the routine days) are taken from the session's own draft. What the page did send is never replaced. */
function fillFromDraft_(sessionId, P) {
  if (!P) return;
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0]; if (!s) return;
  var parse = function (t) { try { return JSON.parse(t || '{}') || {}; } catch (e) { return {}; } };
  var a = parse(P.draftJSON), b = parse(s.DraftJSON), ctx = sessionContext_(s);
  var from = function (part, id, good) { var x = (a[part] || {})[id]; if (x && good(x)) return x; x = (b[part] || {})[id]; return x && good(x) ? x : null; };
  P.reviews = P.reviews || []; P.routineReviews = P.routineReviews || [];
  var have = index_(P.reviews, 'AssignmentID'), haveR = index_(P.routineReviews, 'RAID');
  ctx.openAssignments.forEach(function (t) {
    if (have[t.AssignmentID]) return;
    var r = from('reviews', t.AssignmentID, function (x) { return !!x.Status; });
    if (r) P.reviews.push(Object.assign({}, r, { AssignmentID: t.AssignmentID }));
  });
  ctx.routines.forEach(function (r) {
    var rr = haveR[r.RAID]; if (rr && (rr.occurrences || []).length === r.slots.length) return;
    var d = from('routineReviews', r.RAID, function (x) { return !!x.occ; }); if (!d) return;
    var occ = r.slots.map(function (o) { return { DueDate: o.DueDate, PeriodLabel: o.PeriodLabel, Status: d.occ[o.DueDate + '#' + o.PeriodLabel] || 'لم يتم' }; });
    if (rr) rr.occurrences = occ;
    else P.routineReviews.push({ RAID: r.RAID, Decision: d.Decision || C.R_CONT, Note: d.Note || '', EvidenceLink: d.EvidenceLink || '', NewNote: d.NewNote || '', Responsible: d.Responsible || '', EvidenceSeen: d.EvidenceSeen || '', occurrences: occ });
  });
}
/** The seven basic numbers every session records, and the indicator each of the first ones feeds (so nobody types it twice). */
C.BASIC_NUMBERS = ['MonthRevenue', 'MonthExpenses', 'MonthProfit', 'AssetsValue', 'StockValue', 'Workers', 'SuppliersCount'];
C.NUMBER_KPI = { MonthRevenue: 'GR02', MonthProfit: 'GR03', Workers: 'OG01' };
function projectNumbers_(P) {
  if (!P.numbers || typeof P.numbers !== 'object') return null;
  var o = {}, any = false;
  C.BASIC_NUMBERS.forEach(function (k) { o[k] = num_(P.numbers[k]); if (o[k] !== null) any = true; });
  if (o.MonthRevenue !== null && o.MonthExpenses !== null) o.MonthProfit = o.MonthRevenue - o.MonthExpenses;
  if (!any) return null;
  Object.keys(C.NUMBER_KPI).forEach(function (k) {
    var id = C.NUMBER_KPI[k]; if (o[k] === null || !lib_().kpi[id]) return;
    P.kpiValues = (P.kpiValues || []).filter(function (x) { return x.KPIID !== id; }).concat([{ KPIID: id, Value: o[k], Source: 'رصد المنتور' }]);
    P.stopKPIs = (P.stopKPIs || []).filter(function (x) { return x !== id; });
    P.onKPIs = (P.onKPIs || []).concat([id]);
  });
  return o;
}
function apiFinalizeSession(sessionId, P) {
  return DB.withLock(function () {
    var L = lib_();
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s) throw AppError('الجلسة غير موجودة');
    if (s.Status !== C.SES_DRAFT) throw AppError('هذه الجلسة محفوظة بالفعل' + (reopenCheck_(s) ? '، ولا يمكن تعديلها: ' + reopenCheck_(s) : ''));
    P = P || {};
    P.sessionDate = isDate_(P.sessionDate) ? P.sessionDate : s.SessionDate;
    if (P.sessionDate !== s.SessionDate) { s.SessionDate = P.sessionDate; s.PlanStart = P.sessionDate; }
    var numRow = projectNumbers_(P);   // also passes revenue, profit and workers on to the indicators
    var ctx = sessionContext_(s);
    normalizeSimple_(ctx, P);
    var errs = validateFinalize_(ctx, P);
    if (errs.length) { var e = AppError('لا يمكن حفظ الجلسة قبل استكمال ما يلي:\n• ' + errs.join('\n• ')); e.details = errs; throw e; }

    var p = ctx.project, dt = p.DataType, now = DB.now(), user = DB.user(), date = P.sessionDate;
    var common = { MentorID: s.MentorID, Round: s.Round, DataType: dt };
    var gRev = nextId_('DB_TaskReviews', 'ReviewID', 'REV-', 6), gAsg = nextId_('DB_TaskAssignments', 'AssignmentID', 'ASG-', 6),
        gEv = nextId_('DB_Evidence', 'EvidenceID', 'EVD-', 6), gOcc = nextId_('DB_RoutineOccurrences', 'OccurrenceID', 'OCC-', 7),
        gRA = nextId_('DB_RoutineAssignments', 'RAID', 'RA-', 5), gKV = nextId_('DB_KPIValues', 'ValueID', 'KV-', 6),
        gPK = nextId_('DB_ProjectKPIs', 'PKID', 'PK-', 5), gDx = nextId_('DB_Diagnoses', 'DiagnosisID', 'DX-', 6),
        gLog = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
    var reviews = [], evidence = [], newAsg = [], occRows = [], logs = [], asgUpdates = [], raUpdates = [];
    var rv = index_(P.reviews || [], 'AssignmentID');

    // 1) review of previous tasks (append-only) + refresh of derived cache columns
    ctx.openAssignments.forEach(function (a) {
      var r = rv[a.AssignmentID];
      var metrics = r.Metrics || {};
      var mText = Object.keys(metrics).filter(function (k) { return str_(metrics[k]) !== ''; }).map(function (k) { return k + ': ' + metrics[k]; }).join(' | ');
      var before = num_(r.BeforeValue), after = num_(r.AfterValue);
      var change = (before !== null && after !== null) ? after - before : null;
      var pct = (change !== null && before) ? Math.round(change / Math.abs(before) * 1000) / 10 : null;
      var hasEv = (str_(r.EvidenceLink) || str_(r.EvidenceNote)) && r.EvidenceType !== 'لا يوجد' ? C.YES : C.NO;
      var completed = r.Status === C.ST_DONE;
      var due = a.CurrentDeadline || a.OriginalDeadline;
      var applicable = !(r.Decision === C.DEC_CANCEL && !completed) && !(r.Decision === C.DEC_PAUSE && !completed);
      var countsDue = applicable && (completed || (due && due <= date));
      var outcomeDue = r.Status === C.ST_DONE || r.Status === C.ST_PART;
      var outcomeRec = outcomeDue && (str_(r.ActualResult) || after !== null || mText) ? C.YES : C.NO;
      var rid = gRev();
      reviews.push({ ReviewID: rid, AssignmentID: a.AssignmentID, ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo,
        ReviewDate: date, TaskID: a.TaskID, AreaID: a.AreaID, MentorID: s.MentorID, Round: s.Round, DueDate: due, Status: r.Status,
        ImplementationNote: str_(r.ImplementationNote), MetricsJSON: JSON.stringify(metrics), MetricsText: mText,
        ExpectedResult: str_(r.ExpectedResult) || a.ExpectedResult, ActualResult: str_(r.ActualResult), BeforeValue: before, AfterValue: after,
        ChangeValue: change, ChangePct: pct, MentorObservation: str_(r.MentorObservation), EvidenceType: str_(r.EvidenceType),
        EvidenceLink: str_(r.EvidenceLink), EvidenceNote: str_(r.EvidenceNote), HasEvidence: hasEv,
        BarrierCategories: (r.Barriers || []).join('، '), BarrierNote: str_(r.BarrierNote), Decision: r.Decision,
        NewDeadline: C.CLOSING_DECISIONS.indexOf(r.Decision) >= 0 ? '' : (isDate_(r.NewDeadline) ? r.NewDeadline : ((due && due >= date) ? due : P.planEnd)), Adjustment: str_(r.Adjustment),
        CountsAsDue: countsDue ? C.YES : C.NO, IsCompleted: completed ? C.YES : C.NO, OutcomeDue: outcomeDue ? C.YES : C.NO,
        OutcomeRecorded: outcomeRec, DataType: dt, CreatedAt: now, CreatedBy: user });
      if (hasEv === C.YES) evidence.push({ EvidenceID: gEv(), ProjectID: p.ProjectID, SessionID: s.SessionID, LinkedType: 'مراجعة مهمة',
        LinkedID: rid, EvidenceType: str_(r.EvidenceType), Link: str_(r.EvidenceLink), Description: str_(r.EvidenceNote) || a.TaskName,
        EvidenceDate: date, DataType: dt, CreatedAt: now });
      var closing = C.CLOSING_DECISIONS.indexOf(r.Decision) >= 0;
      var newDeadline = isDate_(r.NewDeadline) ? r.NewDeadline : ((due && due >= date) ? due : P.planEnd);
      asgUpdates.push([a.AssignmentID, { CurrentStatus: r.Status, CurrentDecision: r.Decision, CurrentDeadline: closing ? due : newDeadline,
        IsOpen: closing ? C.NO : C.YES, LastReviewSessionNo: s.SessionNo, ReviewCount: (num_(a.ReviewCount) || 0) + 1, ClosedDate: closing ? date : '' }]);
      logs.push(log_(gLog, p.ProjectID, s.SessionID, 'مراجعة مهمة', 'Assignment', a.AssignmentID, r.Status + ' ← ' + r.Decision, dt));
      if (r.Decision === C.DEC_SPLIT) {
        (r.SubTasks || []).filter(function (x) { return str_(x.name); }).forEach(function (st) {
          var id = gAsg();
          newAsg.push(Object.assign({ AssignmentID: id, ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo, AssignedDate: date,
            TaskID: 'CUSTOM', TaskName: str_(st.name), TaskType: C.T_IMPROVE, AreaID: a.AreaID, ProblemID: a.ProblemID, StrategyID: a.StrategyID,
            Priority: a.Priority, FrequencyCode: 'ONCE', OriginalDeadline: isDate_(st.deadline) ? st.deadline : P.planEnd, Responsible: a.Responsible,
            CustomInstructions: str_(st.instructions) || ('جزء من المهمة الأصلية: ' + a.TaskName), ExpectedResult: '', Deliverable: str_(st.deliverable),
            EvidenceRequired: a.EvidenceRequired, TargetNote: '', OffStrategyReason: '', ParentAssignmentID: a.AssignmentID,
            Origin: 'مقسّمة من ' + a.AssignmentID, StepsSnapshot: a.StepsSnapshot, CreatedAt: now, CurrentStatus: C.ST_NEW, CurrentDecision: '',
            CurrentDeadline: isDate_(st.deadline) ? st.deadline : P.planEnd, IsOpen: C.YES, LastReviewSessionNo: '', ReviewCount: 0, ClosedDate: '' }, common));
        });
      }
    });

    // 2) routines: one execution record per due occurrence + status decisions on the single ongoing assignment
    ctx.routines.forEach(function (r) {
      var rr = (P.routineReviews || []).filter(function (x) { return x.RAID === r.RAID; })[0];
      (rr.occurrences || []).forEach(function (o) {
        occRows.push({ OccurrenceID: gOcc(), RAID: r.RAID, ProjectID: p.ProjectID, RoutineID: r.RoutineID, SessionID: s.SessionID, SessionNo: s.SessionNo,
          DueDate: o.DueDate, PeriodLabel: o.PeriodLabel, Status: o.Status, IsPlanned: o.Status === C.OCC_NA ? C.NO : C.YES,
          IsDone: o.Status === C.OCC_DONE ? C.YES : C.NO, Note: str_(rr.Note), EvidenceLink: str_(rr.EvidenceLink), AreaID: r.AreaID,
          EvidenceSeen: [C.YES, C.NO].indexOf(rr.EvidenceSeen) >= 0 ? rr.EvidenceSeen : '',
          MentorID: s.MentorID, Round: s.Round, DataType: dt, CreatedAt: now });
      });
      if (str_(rr.EvidenceLink)) evidence.push({ EvidenceID: gEv(), ProjectID: p.ProjectID, SessionID: s.SessionID, LinkedType: 'روتين', LinkedID: r.RAID,
        EvidenceType: 'رابط', Link: str_(rr.EvidenceLink), Description: r.RoutineName, EvidenceDate: date, DataType: dt, CreatedAt: now });
      var patch = null;
      if (rr.Decision === C.R_PAUSE && r.Status !== C.RS_PAUSED) patch = { Status: C.RS_PAUSED, StatusSessionID: s.SessionID, EndDate: date };
      if (rr.Decision === C.R_END) patch = { Status: C.RS_ENDED, StatusSessionID: s.SessionID, EndDate: date };
      if (rr.Decision === C.R_RESUME && r.Status !== C.RS_ACTIVE) patch = { Status: C.RS_ACTIVE, StatusSessionID: s.SessionID, EndDate: '', StartDate: date };
      if (rr.Decision === C.R_MOD) patch = { CustomNote: str_(rr.NewNote) || r.CustomNote, StatusSessionID: s.SessionID, Responsible: str_(rr.Responsible) || r.Responsible };
      if (patch) raUpdates.push([r.RAID, patch]);
      logs.push(log_(gLog, p.ProjectID, s.SessionID, 'مراجعة روتين', 'Routine', r.RAID, rr.Decision + ' — ' + (rr.occurrences || []).filter(function (o) { return o.Status === C.OCC_DONE; }).length + '/' +
        (rr.occurrences || []).filter(function (o) { return o.Status !== C.OCC_NA; }).length, dt));
    });

    // 3) KPIs
    var pkExisting = DB.all('DB_ProjectKPIs').filter(function (k) { return k.ProjectID === p.ProjectID; });
    var pkIds = pkExisting.map(function (k) { return k.KPIID; });
    var pkRows = [], pkUpdates = [];
    // a project number the mentor stopped following: its old values stay, it is no longer asked for
    (P.stopKPIs || []).forEach(function (kid) {
      pkExisting.filter(function (k) { return k.KPIID === kid && k.Active !== C.NO; }).forEach(function (k) { pkUpdates.push([k.PKID, { Active: C.NO }]); });
    });
    // one of the basic numbers that had been stopped as an indicator is followed again
    if (numRow) (P.onKPIs || []).forEach(function (kid) { pkExisting.filter(function (k) { return k.KPIID === kid && k.Active === C.NO; }).forEach(function (k) { pkUpdates.push([k.PKID, { Active: C.YES }]); }); });
    (P.newProjectKPIs || []).forEach(function (k) {
      if (L.kpi[k.KPIID] && pkIds.indexOf(k.KPIID) < 0) { pkIds.push(k.KPIID);
        pkRows.push({ PKID: gPK(), ProjectID: p.ProjectID, KPIID: k.KPIID, BaselineValue: num_(k.BaselineValue), TargetValue: num_(k.TargetValue),
          AddedSessionID: s.SessionID, Active: C.YES, DataType: dt, CreatedAt: now }); }
    });
    var isText = function (k) { return (L.kpi[k.KPIID] || {}).Unit === 'وصف'; };   // described achievements (no number)
    var kvVal = function (k) { return isText(k) ? (str_(k.Value) || null) : num_(k.Value); };
    var kvRows = (P.kpiValues || []).filter(function (k) { return kvVal(k) !== null; }).map(function (k) {
      if (pkIds.indexOf(k.KPIID) < 0) { pkIds.push(k.KPIID); pkRows.push({ PKID: gPK(), ProjectID: p.ProjectID, KPIID: k.KPIID, BaselineValue: isText(k) ? null : num_(k.Value),
        TargetValue: null, AddedSessionID: s.SessionID, Active: C.YES, DataType: dt, CreatedAt: now }); }
      return { ValueID: gKV(), ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo, KPIID: k.KPIID,
        PeriodStart: isDate_(k.PeriodStart) ? k.PeriodStart : s.ReviewFrom, PeriodEnd: isDate_(k.PeriodEnd) ? k.PeriodEnd : date,
        Value: kvVal(k), Source: str_(k.Source) || 'سجل المشروع', Note: str_(k.Note), AreaID: (L.kpi[k.KPIID] || {}).AreaID,
        MentorID: s.MentorID, Round: s.Round, DataType: dt, CreatedAt: now };
    });

    var nbRows = numRow ? [Object.assign({ NumID: nextId_('DB_ProjectNumbers', 'NumID', 'NB-', 5)(), ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo, SessionDate: date,
      MentorID: s.MentorID, DataType: dt, CreatedAt: now }, numRow)] : [];

    // 4) diagnosis
    var D = P.diagnosis;
    var dxRows = (D.causes || []).filter(function (c) { return L.cause[c.CauseID] && L.cause[c.CauseID].ProblemID === D.ProblemID && c.Classification; }).map(function (c) {
      return { DiagnosisID: gDx(), SessionID: s.SessionID, ProjectID: p.ProjectID, AreaID: L.problem[D.ProblemID].AreaID, ProblemID: D.ProblemID,
        CauseID: c.CauseID, Classification: c.Classification, EvidenceNote: str_(c.EvidenceNote), MentorID: s.MentorID, Round: s.Round, DataType: dt, CreatedAt: now };
    });

    // 5) new improvement tasks (snapshot of instructions at assignment time keeps the original even if the library changes later)
    var S = P.strategy;
    (P.newTasks || []).forEach(function (t) {
      var act = L.action[t.TaskID] || {};
      var custom = t.TaskID === 'CUSTOM';
      var sid = str_(t.StrategyID) || (ids_(act.StrategyIDs).filter(function (x) { return x === S.PrimaryStrategyID || x === S.SupportingStrategyID; })[0]) || str_(S.PrimaryStrategyID) || ids_(act.StrategyIDs)[0] || '';
      var focus = L.problem[D.ProblemID] || {};
      var edited = !custom && (str_(t.EditedName) || (t.EditedSteps && t.EditedSteps.length));
      var id = gAsg();
      newAsg.push(Object.assign({ AssignmentID: id, ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo, AssignedDate: date,
        TaskID: t.TaskID, TaskName: custom ? str_(t.TaskName) : (edited ? str_(t.EditedName) || act.TaskName : act.TaskName), TaskType: C.T_IMPROVE, AreaID: custom ? (focus.AreaID || '') : act.AreaID,
        ProblemID: custom ? str_(D.ProblemID) : act.ProblemID, StrategyID: sid, Priority: custom ? 'مخصص' : act.Priority, FrequencyCode: custom ? 'ONCE' : act.FrequencyCode,
        OriginalDeadline: t.Deadline, Responsible: str_(t.Responsible) || act.Responsible || 'صاحب المشروع', CustomInstructions: str_(t.CustomInstructions),
        ExpectedResult: str_(t.ExpectedResult) || act.OutcomeIndicator || '', Deliverable: str_(t.Deliverable) || act.Deliverable || '',
        EvidenceRequired: str_(t.EvidenceRequired) || act.Evidence || '', TargetNote: str_(t.TargetNote), OffStrategyReason: str_(t.OffStrategyReason),
        ParentAssignmentID: '', Origin: custom ? 'مخصصة' : edited ? C.ORIGIN_EDITED : 'جديدة', StepsSnapshot: custom ? str_(t.CustomInstructions) : edited ? editedStepsText_(t.EditedSteps) : stepsText_(t.TaskID),
        CreatedAt: now, CurrentStatus: C.ST_NEW, CurrentDecision: '', CurrentDeadline: t.Deadline, IsOpen: C.YES, LastReviewSessionNo: '', ReviewCount: 0, ClosedDate: '' }, common));
      logs.push(log_(gLog, p.ProjectID, s.SessionID, 'إسناد مهمة', 'Assignment', id, (custom ? t.TaskName : edited ? (str_(t.EditedName) || act.TaskName) + ' (معدّلة)' : act.TaskName), dt));
    });

    // 6) new routines — one ongoing assignment each (no weekly duplicates)
    var raRows = (P.newRoutines || []).map(function (r) {
      var lr = r.RoutineID === 'CUSTOM' ? { RoutineName: str_(r.RoutineName), RoutineType: C.T_CUSTOM_R, AreaID: (L.problem[D.ProblemID] || {}).AreaID || '',
        FrequencyCode: r.FrequencyCode, TimesPerPeriod: 1, Responsible: 'صاحب المشروع' } : L.routine[r.RoutineID];
      var id = gRA();
      logs.push(log_(gLog, p.ProjectID, s.SessionID, 'إسناد روتين', 'Routine', id, lr.RoutineName, dt));
      return Object.assign({ RAID: id, ProjectID: p.ProjectID, RoutineID: r.RoutineID, RoutineName: lr.RoutineName, RoutineType: lr.RoutineType, AreaID: lr.AreaID,
        StrategyID: lr.RoutineType === C.T_LINKED ? (str_(r.StrategyID) || S.PrimaryStrategyID) : str_(r.StrategyID), FrequencyCode: lr.FrequencyCode,
        TimesPerPeriod: num_(lr.TimesPerPeriod) || 1, StartDate: isDate_(r.StartDate) ? r.StartDate : date, StartSessionID: s.SessionID,
        Responsible: str_(r.Responsible) || lr.Responsible, CustomNote: str_(r.CustomNote), Status: C.RS_ACTIVE, StatusSessionID: s.SessionID,
        EndDate: '', WhenWhere: str_(r.WhenWhere), CreatedAt: now }, common);
    });

    // 7) session record
    var continuing = ctx.openAssignments.filter(function (a) { return C.CLOSING_DECISIONS.indexOf(rv[a.AssignmentID].Decision) < 0; }).length;
    var activeRoutines = ctx.routines.filter(function (r) { var d = ((P.routineReviews || []).filter(function (x) { return x.RAID === r.RAID; })[0] || {}).Decision;
      return d === C.R_RESUME || ((d === C.R_CONT || d === C.R_MOD) && r.Status === C.RS_ACTIVE); }).length + raRows.length;
    var sp = { SessionDate: date, PlanStart: date, PlanEnd: P.planEnd, Status: C.SES_SAVED, FocusAreaID: (L.problem[D.ProblemID] || {}).AreaID || '', FocusProblemID: L.problem[D.ProblemID] ? D.ProblemID : '',
      PrimaryStrategyID: str_(S.PrimaryStrategyID), SupportingStrategyID: str_(S.SupportingStrategyID), SupportJustification: str_(S.SupportJustification),
      ContinuedFocus: D.ContinuedFocus ? C.YES : C.NO, Readiness: num_(P.readiness), WorkloadNote: str_(P.workloadNote),
      NewTasksCount: (P.newTasks || []).length + newAsg.filter(function (a) { return a.ParentAssignmentID; }).length,
      ContinuingTasksCount: continuing, ActiveRoutinesCount: activeRoutines, BusinessResultNote: str_(P.businessResultNote),
      MentorSummary: str_(P.mentorSummary), DraftJSON: '', SavedAt: now, AfterTrainingDay: str_(P.afterTrainingDay), SessionMode: P.mode === 'simple' ? 'بسيطة' : 'متقدمة' };
    logs.push(log_(gLog, p.ProjectID, s.SessionID, 'حفظ جلسة', 'Session', s.SessionID, 'مراجعة ' + reviews.length + ' مهمة، ' + newAsg.length + ' مهمة جديدة، ' + raRows.length + ' روتين جديد', dt));

    // files the mentor uploaded during the session (already in Drive): one evidence row each
    (P.files || []).forEach(function (f) {
      if (!f || !/^https:\/\/drive\.google\.com\//.test(str_(f.url))) return;
      var lt = f.linkedType === 'task' ? 'مراجعة مهمة' : f.linkedType === 'routine' ? 'روتين' : 'ملف إضافي';
      evidence.push({ EvidenceID: gEv(), ProjectID: p.ProjectID, SessionID: s.SessionID, LinkedType: lt, LinkedID: str_(f.linkedId),
        EvidenceType: C.EV_FILE, Link: str_(f.url), Description: str_(f.name).slice(0, 200), EvidenceDate: date, DataType: dt, CreatedAt: now });
    });

    // what this save changes, so the session can be reopened for editing later (see apiReopenSession)
    var before = function (t, key, id, patch) { var row = DB.all(t).filter(function (x) { return x[key] === id; })[0] || {}, o = {};
      Object.keys(patch).forEach(function (k) { o[k] = row[k] === undefined || row[k] === null ? '' : row[k]; }); return o; };
    var idsOf = function (rows, k) { return rows.map(function (r) { return r[k]; }); };
    var undo = { v: 1, asg: asgUpdates.map(function (u) { return [u[0], before('DB_TaskAssignments', 'AssignmentID', u[0], u[1])]; }),
      ra: raUpdates.map(function (u) { return [u[0], before('DB_RoutineAssignments', 'RAID', u[0], u[1])]; }),
      pk: pkUpdates.map(function (u) { return [u[0], before('DB_ProjectKPIs', 'PKID', u[0], u[1])]; }),
      ses: before('DB_Sessions', 'SessionID', s.SessionID, sp),
      ins: { DB_TaskReviews: ['ReviewID', idsOf(reviews, 'ReviewID')], DB_TaskAssignments: ['AssignmentID', idsOf(newAsg, 'AssignmentID')],
        DB_RoutineOccurrences: ['OccurrenceID', idsOf(occRows, 'OccurrenceID')], DB_RoutineAssignments: ['RAID', idsOf(raRows, 'RAID')],
        DB_ProjectKPIs: ['PKID', idsOf(pkRows, 'PKID')], DB_KPIValues: ['ValueID', idsOf(kvRows, 'ValueID')], DB_Diagnoses: ['DiagnosisID', idsOf(dxRows, 'DiagnosisID')],
        DB_Evidence: ['EvidenceID', idsOf(evidence, 'EvidenceID')], DB_ProjectProfiles: ['ProfileID', []], DB_ProjectNumbers: ['NumID', idsOf(nbRows, 'NumID')] } };
    undo.ses.DraftJSON = s.DraftJSON || '';
    var draftJson = typeof P.draftJSON === 'string' && P.draftJSON.length < 45000 ? P.draftJSON : '';

    // writes (all validated above)
    if (reviews.length) DB.insert('DB_TaskReviews', reviews);
    asgUpdates.forEach(function (u) { DB.update('DB_TaskAssignments', 'AssignmentID', u[0], u[1]); });
    if (newAsg.length) DB.insert('DB_TaskAssignments', newAsg);
    if (occRows.length) DB.insert('DB_RoutineOccurrences', occRows);
    raUpdates.forEach(function (u) { DB.update('DB_RoutineAssignments', 'RAID', u[0], u[1]); });
    if (raRows.length) DB.insert('DB_RoutineAssignments', raRows);
    pkUpdates.forEach(function (u) { DB.update('DB_ProjectKPIs', 'PKID', u[0], u[1]); });
    if (pkRows.length) DB.insert('DB_ProjectKPIs', pkRows);
    if (kvRows.length) DB.insert('DB_KPIValues', kvRows);
    if (nbRows.length) DB.insert('DB_ProjectNumbers', nbRows);
    if (dxRows.length) DB.insert('DB_Diagnoses', dxRows);
    if (evidence.length) DB.insert('DB_Evidence', evidence);
    // project description: a new snapshot whenever something in it changed (always in the first session)
    var pf = P.profile || {}, old = (ctx.profile || {}).values || {};
    var changed = C.PROFILE_KEYS.some(function (k) { return str_(pf[k]) !== str_(old[k]); });
    if (changed && C.PROFILE_KEYS.some(function (k) { return str_(pf[k]); })) {
      var prow = { ProfileID: nextId_('DB_ProjectProfiles', 'ProfileID', 'PF-', 6)(), ProjectID: p.ProjectID, SessionID: s.SessionID, SessionNo: s.SessionNo,
        MentorID: s.MentorID, DataType: dt, CreatedAt: now };
      C.PROFILE_KEYS.forEach(function (k) { prow[k] = str_(pf[k]); });
      DB.insert('DB_ProjectProfiles', [prow]);
      undo.ins.DB_ProjectProfiles[1].push(prow.ProfileID);
      logs.push(log_(gLog, p.ProjectID, s.SessionID, ctx.profile ? 'تحديث وصف المشروع' : 'وصف المشروع', 'Project', p.ProjectID,
        C.PROFILE.filter(function (a) { return str_(pf[a[0]]) !== str_(old[a[0]]); }).map(function (a) { return a[1]; }).join('، '), dt));
    }
    var undoJson = JSON.stringify(undo);
    sp.DraftJSON = draftJson;                                   // the page as the mentor left it, to reopen for editing
    sp.UndoJSON = undoJson.length < 48000 ? undoJson : '';      // too big for one cell → this session cannot be reopened
    sp.UpdatedAt = now; sp.ReopenedAt = '';
    DB.update('DB_Sessions', 'SessionID', s.SessionID, sp);
    DB.insert('DB_SessionHistory', logs);
    return { ok: true, sessionId: s.SessionID, reviews: reviews.length, newTasks: newAsg.length, newRoutines: raRows.length, occurrences: occRows.length };
  });
}

/* ------------------------------------------------------------------ move projects to another mentor */
/**
 * Moves projects to another mentor (coordinator tool, from the sheet's menu — not exposed to the web page).
 * Past sessions keep the mentor who held them; the new mentor sees the project, and continues any open draft.
 */
function apiMoveProjects(projectIds, mentorId) {
  projectIds = (projectIds || []).filter(Boolean);
  if (!projectIds.length) throw AppError('اختر مشروعًا واحدًا على الأقل');
  return DB.withLock(function () {
    var mentors = index_(DB.all('DB_Mentors'), 'MentorID'), to = mentors[mentorId];
    if (!to) throw AppError('اختر المنتور الجديد');
    var projects = index_(DB.all('DB_Projects'), 'ProjectID'), gen = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), logs = [], moved = [];
    projectIds.forEach(function (id) {
      var p = projects[id];
      if (!p) throw AppError('مشروع غير موجود');
      if (p.MentorID === mentorId) return;
      var from = (mentors[p.MentorID] || {}).MentorName || '';
      DB.update('DB_Projects', 'ProjectID', id, { MentorID: mentorId });
      logs.push(log_(gen, id, '', 'نقل المشروع لمنتور آخر', 'Project', id, (from ? 'من ' + from + ' ' : '') + 'إلى ' + to.MentorName, p.DataType));
      moved.push(str_(p.OwnerName) || str_(p.ProjectName));
    });
    if (logs.length) DB.insert('DB_SessionHistory', logs);
    // an unsaved session of a moved project is continued by the new mentor: it moves with the project
    var set = {}; projectIds.forEach(function (id) { set[id] = 1; });
    var drafts = DB.all('DB_Sessions').filter(function (s) { return set[s.ProjectID] && s.Status === C.SES_DRAFT; }).map(function (s) { return s.SessionID; });
    var aligned = alignSessionMentors_(drafts);
    return { moved: moved, mentor: to.MentorName, drafts: aligned.length };
  });
}
/**
 * Puts sessions under their project's current mentor, in every table that records the session's mentor
 * (used after a project changed mentor; nothing else about the sessions changes). Returns what changed.
 */
function alignSessionMentors_(sessionIds) {
  var want = {}; (sessionIds || []).forEach(function (id) { if (id) want[id] = 1; });
  var projects = index_(DB.all('DB_Projects'), 'ProjectID'), mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var target = {}, out = [], logs = [], gen = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
  DB.all('DB_Sessions').forEach(function (s) {
    if (!want[s.SessionID]) return;
    var to = (projects[s.ProjectID] || {}).MentorID;
    if (!to || !mentors[to] || to === s.MentorID) return;
    target[s.SessionID] = to;
    out.push({ sessionId: s.SessionID, from: (mentors[s.MentorID] || {}).MentorName || '', to: mentors[to].MentorName });
    logs.push(log_(gen, s.ProjectID, s.SessionID, 'تغيير منتور الجلسة', 'Session', s.SessionID,
      'من ' + ((mentors[s.MentorID] || {}).MentorName || '—') + ' إلى ' + mentors[to].MentorName, s.DataType));
  });
  if (!out.length) return out;
  [['DB_Sessions', 'SessionID', 'SessionID'], ['DB_TaskAssignments', 'AssignmentID', 'SessionID'], ['DB_TaskReviews', 'ReviewID', 'SessionID'],
   ['DB_RoutineAssignments', 'RAID', 'StartSessionID'], ['DB_RoutineOccurrences', 'OccurrenceID', 'SessionID'], ['DB_KPIValues', 'ValueID', 'SessionID'],
   ['DB_ProjectProfiles', 'ProfileID', 'SessionID'], ['DB_ProjectNumbers', 'NumID', 'SessionID'], ['DB_Diagnoses', 'DiagnosisID', 'SessionID']].forEach(function (t) {
    if (SCHEMA[t[0]].indexOf('MentorID') < 0) return;
    DB.all(t[0]).forEach(function (r) {
      var to = target[r[t[2]]];
      if (to && r.MentorID !== to) DB.update(t[0], t[1], r[t[1]], { MentorID: to });
    });
  });
  DB.insert('DB_SessionHistory', logs);
  return out;
}
/**
 * «نقل المشروعات» from the page (advanced mode): move any number of projects to an existing mentor, or to a new one
 * created on the spot (newMentorName; an existing mentor with the same name is reused). With alignSaved the projects'
 * saved sessions are put under the new mentor too (drafts always move). Returns what changed.
 */
function apiMovePage(o) {
  o = o || {};
  var ids = (o.projectIds || []).filter(Boolean), name = str_(o.newMentorName), mentorId = str_(o.mentorId), created = null;
  if (!ids.length) throw AppError('اختر مشروعًا واحدًا على الأقل');
  if (name) {
    var norm = function (x) { return str_(x).replace(/\s+/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه'); };
    var same = DB.all('DB_Mentors').filter(function (m) { return m.DataType !== C.TEST && m.Deleted !== C.YES && norm(m.MentorName) === norm(name); })[0];
    if (same) mentorId = same.MentorID; else { created = apiCreateMentor({ MentorName: name }); mentorId = created.MentorID; }
  }
  if (!mentorId) throw AppError('اختر المنتور الجديد أو اكتب اسم منتور جديد');
  var r = apiMoveProjects(ids, mentorId), sessions = 0;
  if (o.alignSaved) {
    var set = {}; ids.forEach(function (id) { set[id] = 1; });
    var sids = DB.all('DB_Sessions').filter(function (s) { return set[s.ProjectID] && s.Status === C.SES_SAVED; }).map(function (s) { return s.SessionID; });
    sessions = apiAlignSessionMentors(sids).length;
  }
  r.mentorId = mentorId; r.created = !!created; r.sessions = sessions;
  return r;
}
function apiAlignSessionMentors(sessionIds) { return DB.withLock(function () { return alignSessionMentors_(sessionIds); }); }

/** يوم التوجيه: the weekday a project's owner comes for mentoring (one or many projects; '' clears it). */
function apiSetGuidanceDay(o) {
  o = o || {}; var ids = (o.projectIds || []).filter(Boolean), day = str_(o.day);
  if (!ids.length) throw AppError('اختر مشروعًا واحدًا على الأقل');
  if (day && C.DAYS.indexOf(day) < 0) throw AppError('يوم غير معروف: ' + day);
  return DB.withLock(function () {
    var set = {}; ids.forEach(function (id) { set[id] = 1; });
    var ps = DB.all('DB_Projects').filter(function (p) { return set[p.ProjectID]; });
    if (!ps.length) throw AppError('المشروع غير موجود');
    var gLog = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), logs = [];
    ps.forEach(function (p) { if (str_(p.GuidanceDay) === day) return; logs.push(log_(gLog, p.ProjectID, '', 'تغيير يوم التوجيه', 'Project', p.ProjectID, (str_(p.GuidanceDay) || '—') + ' ← ' + (day || '—'), p.DataType)); DB.update('DB_Projects', 'ProjectID', p.ProjectID, { GuidanceDay: day }); });
    if (logs.length) DB.insert('DB_SessionHistory', logs);
    return { ok: true, changed: logs.length };
  });
}

/**
 * «توزيع المشروعات»: new people of a round are added as projects and given to mentors, and/or existing projects are moved —
 * the page computes the split (by area or at random) and shows it before this runs.
 * create: [{OwnerName, Phone, BusinessType, Location, Code, GuidanceDay, MentorID}], move: [{ProjectID, MentorID}].
 */
function apiDistribute(o) {
  o = o || {};
  var mentors = {}; DB.all('DB_Mentors').forEach(function (m) { mentors[m.MentorID] = m; });
  var create = o.create || [], move = o.move || [], round = str_(o.round), gov = str_(o.governorate) || 'أسيوط';
  create.concat(move).forEach(function (x) { if (!mentors[x.MentorID]) throw AppError('منتور غير موجود لـ ' + (x.OwnerName || x.ProjectID)); });
  var res = { created: [], skipped: [], moved: 0 };
  DB.withLock(function () {
    var all = DB.all('DB_Projects'), byPhone = {}, ids = {};
    all.forEach(function (p) { var ph = str_(p.Phone).replace(/\D/g, '').slice(-10); if (ph.length >= 9) byPhone[ph] = p; ids[p.ProjectID] = 1; });
    var gen = nextId_('DB_Projects', 'ProjectID', 'PRJ-', 4), rows = [], gLog = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), logs = [], now = DB.now();
    create.forEach(function (x) {
      var owner = str_(x.OwnerName), ph = str_(x.Phone).replace(/\D/g, '').slice(-10);
      if (!owner) return;
      if (ph.length >= 9 && byPhone[ph]) { res.skipped.push(owner + ' (موجود بالفعل: ' + byPhone[ph].ProjectID + ')'); return; }
      var code = str_(x.Code).replace(/\s+/g, ''), id = code ? (/^R4G_/.test(code) ? code : 'R4G_' + code) : gen();
      if (ids[id]) { res.skipped.push(owner + ' (الكود ' + id + ' مستخدم)'); return; }
      ids[id] = 1; if (ph.length >= 9) byPhone[ph] = { ProjectID: id };
      rows.push({ ProjectID: id, ProjectName: owner, OwnerName: owner, Phone: str_(x.Phone), BusinessType: str_(x.BusinessType), Governorate: str_(x.Governorate) || gov,
        Location: str_(x.Location), Round: str_(x.Round) || round, MentorID: x.MentorID, StartDate: DB.today(), Status: 'نشط', Description: '',
        DataType: C.REAL, CreatedAt: now, CreatedBy: DB.user(), GuidanceDay: C.DAYS.indexOf(str_(x.GuidanceDay)) >= 0 ? str_(x.GuidanceDay) : '', GuidanceTime: str_(x.GuidanceTime) });
      logs.push(log_(gLog, id, '', 'إضافة مشروع (توزيع)', 'Project', id, owner + ' → ' + mentors[x.MentorID].MentorName, C.REAL));
      res.created.push(id);
    });
    if (rows.length) DB.insert('DB_Projects', rows);
    if (logs.length) DB.insert('DB_SessionHistory', logs);
  });
  var byM = {}; move.forEach(function (x) { (byM[x.MentorID] = byM[x.MentorID] || []).push(x.ProjectID); });
  Object.keys(byM).forEach(function (m) { apiMoveProjects(byM[m], m); res.moved += byM[m].length; });
  return res;
}
/* ------------------------------------------------------------------ «مطابقة المنتورز»: mentors' days and areas, daily limit, appointment slots */
var MATCH_DEFAULTS_ = { max: 8, slots: ['10:00 ص', '11:00 ص', '12:00 م', '1:00 م', '3:00 م', '4:00 م', '5:00 م'],
  slotsByDay: { 'الجمعة': ['10:00 ص', '11:00 ص', '1:00 م', '2:00 م', '3:00 م', '4:00 م', '5:00 م'] }, mentors: {} };
function matchSettings_() {
  var o = {}; try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty('MATCH_SETTINGS') || '{}'); } catch (e) { o = {}; }
  var d = JSON.parse(JSON.stringify(MATCH_DEFAULTS_));
  Object.keys(o).forEach(function (k) { d[k] = o[k]; });
  return d;
}
function apiMatchSettings() { return matchSettings_(); }
/** Saves the matching settings (limit per day, slots, each mentor's days and areas). */
function apiSaveMatchSettings(o) {
  o = o || {}; var cur = matchSettings_();
  if (o.max !== undefined) { var m = Math.round(num_(o.max)); if (!(m >= 1 && m <= 30)) throw AppError('الحد الأقصى بين 1 و30'); cur.max = m; }
  if (o.slots) cur.slots = o.slots.map(str_).filter(String);
  if (o.slotsByDay) { cur.slotsByDay = {}; Object.keys(o.slotsByDay).forEach(function (k) { var a = (o.slotsByDay[k] || []).map(str_).filter(String); if (a.length) cur.slotsByDay[k] = a; }); }
  if (o.mentors) Object.keys(o.mentors).forEach(function (k) { var x = o.mentors[k] || {};
    cur.mentors[k] = { days: (x.days || []).filter(function (d) { return C.DAYS.indexOf(d) >= 0; }), areas: (x.areas || []).map(str_).filter(String) }; });
  PropertiesService.getScriptProperties().setProperty('MATCH_SETTINGS', JSON.stringify(cur));
  return cur;
}
/** The areas (business types) each mentor takes — kept inside the matching settings. */
function apiMentorAreas(save) {
  if (save && typeof save === 'object') { var m = {}; Object.keys(save).forEach(function (k) { var cur = matchSettings_().mentors[k] || {}; m[k] = { days: cur.days || [], areas: save[k] || [] }; }); apiSaveMatchSettings({ mentors: m }); }
  var o = {}, ms = matchSettings_().mentors; Object.keys(ms).forEach(function (k) { o[k] = ms[k].areas || []; }); return o;
}
/**
 * Applies a reviewed matching: for each project its mentor, guidance day and appointment.
 * items: [{ProjectID, MentorID?, GuidanceDay?, GuidanceTime?}] — only what differs is written; mentor changes go through the normal move.
 */
function apiApplySchedule(o) {
  var items = (o && o.items) || [], byM = {}, res = { moved: 0, scheduled: 0 };
  var mentors = {}; DB.all('DB_Mentors').forEach(function (m) { mentors[m.MentorID] = 1; });
  DB.withLock(function () {
    var P = index_(DB.all('DB_Projects'), 'ProjectID'), gLog = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), logs = [];
    items.forEach(function (it) {
      var p = P[it.ProjectID]; if (!p) return;
      if (it.MentorID && it.MentorID !== p.MentorID) { if (!mentors[it.MentorID]) throw AppError('منتور غير موجود'); (byM[it.MentorID] = byM[it.MentorID] || []).push(p.ProjectID); }
      var patch = {};
      if (it.GuidanceDay !== undefined && str_(it.GuidanceDay) !== str_(p.GuidanceDay)) { if (it.GuidanceDay && C.DAYS.indexOf(it.GuidanceDay) < 0) throw AppError('يوم غير معروف'); patch.GuidanceDay = str_(it.GuidanceDay); }
      if (it.GuidanceTime !== undefined && str_(it.GuidanceTime) !== str_(p.GuidanceTime)) patch.GuidanceTime = str_(it.GuidanceTime);
      if (Object.keys(patch).length) { DB.update('DB_Projects', 'ProjectID', p.ProjectID, patch); res.scheduled++;
        logs.push(log_(gLog, p.ProjectID, '', 'تعديل ميعاد التوجيه', 'Project', p.ProjectID, (str_(p.GuidanceDay) || '—') + ' ' + str_(p.GuidanceTime) + ' ← ' + str_(patch.GuidanceDay !== undefined ? patch.GuidanceDay : p.GuidanceDay) + ' ' + str_(patch.GuidanceTime !== undefined ? patch.GuidanceTime : p.GuidanceTime), p.DataType)); }
    });
    if (logs.length) DB.insert('DB_SessionHistory', logs);
  });
  Object.keys(byM).forEach(function (m) { apiMoveProjects(byM[m], m); res.moved += byM[m].length; });
  return res;
}


/** What the «نقل مشروعات» window lists: every project with its current mentor, and the mentors. */
function moveDialogData_() {
  var mentors = DB.all('DB_Mentors').filter(function (m) { return m.DataType !== C.TEST && m.Active !== C.NO; });
  var mName = {}; mentors.forEach(function (m) { mName[m.MentorID] = m.MentorName; });
  return {
    mentors: mentors.map(function (m) { return { id: m.MentorID, name: m.MentorName }; }),
    projects: DB.all('DB_Projects').filter(function (p) { return p.DataType !== C.TEST; }).map(function (p) {
      return { id: p.ProjectID, owner: str_(p.OwnerName) || str_(p.ProjectName), village: str_(p.Location), day: str_(p.GuidanceDay), type: str_(p.BusinessType), round: str_(p.Round), mentor: p.MentorID, mentorName: mName[p.MentorID] || '' }; })
      .sort(function (a, b) { return a.owner.localeCompare(b.owner, 'ar'); })
  };
}

/* ------------------------------------------------------------------ edit a saved session */
/**
 * Whether a saved session can be reopened: it must be the project's latest session (nothing saved or started after it),
 * and either its save recorded what it changed (UndoJSON), or it changed nothing that existed before (no reviews of earlier
 * tasks or routines — e.g. any first session saved before editing existed).
 */
function reopenCheck_(s, all) {
  if (!s || s.Status !== C.SES_SAVED) return 'الجلسة غير محفوظة';
  var later = (all || DB.all('DB_Sessions')).filter(function (x) { return x.ProjectID === s.ProjectID && x.SessionID !== s.SessionID && +x.SessionNo > +s.SessionNo; });
  if (later.length) return 'لا يمكن تعديل هذه الجلسة لأن بعدها جلسة أحدث لنفس المشروع';
  if (s.UndoJSON && !isReopened_(s)) return '';
  var touched = DB.all('DB_TaskReviews').some(function (r) { return r.SessionID === s.SessionID; }) ||
    DB.all('DB_RoutineOccurrences').some(function (o) { return o.SessionID === s.SessionID; });
  return touched ? 'هذه الجلسة حُفظت قبل إتاحة التعديل وتراجع مهامًا سابقة؛ لا يمكن تعديلها' : '';
}
/** Turns a saved session back into a draft (everything it wrote is undone) so the mentor can edit it and save again. */
function apiReopenSession(sessionId) {
  return DB.withLock(function () {
    var all = DB.all('DB_Sessions'), s = all.filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s) throw AppError('الجلسة غير موجودة');
    var why = reopenCheck_(s, all);
    if (why) throw AppError(why);
    var undo = s.UndoJSON && !isReopened_(s) ? JSON.parse(s.UndoJSON) : null, draft = s.DraftJSON || '';
    if (!undo) {   // older save: it only added rows of its own
      var by = function (t, k, f) { return [k, DB.all(t).filter(function (r) { return r[f || 'SessionID'] === s.SessionID; }).map(function (r) { return r[k]; })]; };
      undo = { asg: [], ra: [], ses: {}, ins: { DB_TaskAssignments: by('DB_TaskAssignments', 'AssignmentID'), DB_RoutineAssignments: by('DB_RoutineAssignments', 'RAID', 'StartSessionID'),
        DB_KPIValues: by('DB_KPIValues', 'ValueID'), DB_Diagnoses: by('DB_Diagnoses', 'DiagnosisID'), DB_Evidence: by('DB_Evidence', 'EvidenceID'),
        DB_ProjectProfiles: by('DB_ProjectProfiles', 'ProfileID'), DB_ProjectNumbers: by('DB_ProjectNumbers', 'NumID') } };
      // project numbers first recorded in this session
      var kv = DB.all('DB_KPIValues'), mine = {}; kv.forEach(function (v) { if (v.SessionID === s.SessionID) mine[v.KPIID] = 1; });
      var elsewhere = {}; kv.forEach(function (v) { if (v.ProjectID === s.ProjectID && v.SessionID !== s.SessionID) elsewhere[v.KPIID] = 1; });
      undo.ins.DB_ProjectKPIs = ['PKID', DB.all('DB_ProjectKPIs').filter(function (k) { return k.ProjectID === s.ProjectID && mine[k.KPIID] && !elsewhere[k.KPIID]; }).map(function (k) { return k.PKID; })];
      if (!draft) draft = JSON.stringify(rebuildDraft_(s, undo));
    }
    var redo = redoOf_(s, undo, draft);   // taken before anything is undone
    Object.keys(undo.ins).forEach(function (t) {
      var k = undo.ins[t][0], set = {}; (undo.ins[t][1] || []).forEach(function (id) { set[id] = 1; });
      if (Object.keys(set).length) DB.removeWhere(t, function (r) { return set[r[k]]; });
    });
    (undo.asg || []).forEach(function (u) { DB.update('DB_TaskAssignments', 'AssignmentID', u[0], u[1]); });
    (undo.ra || []).forEach(function (u) { DB.update('DB_RoutineAssignments', 'RAID', u[0], u[1]); });
    (undo.pk || []).forEach(function (u) { DB.update('DB_ProjectKPIs', 'PKID', u[0], u[1]); });
    var patch = Object.assign({}, undo.ses || {}, { Status: C.SES_DRAFT, SavedAt: '', UndoJSON: C.REOPENED + redo, DraftJSON: draft, UpdatedAt: DB.now(), ReopenedAt: DB.now() });
    DB.update('DB_Sessions', 'SessionID', s.SessionID, patch);
    DB.insert('DB_SessionHistory', [log_(nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), s.ProjectID, s.SessionID, 'فتح جلسة محفوظة للتعديل', 'Session', s.SessionID,
      'جلسة رقم ' + s.SessionNo, s.DataType)]);
    return { ok: true, sessionId: s.SessionID, projectId: s.ProjectID };
  });
}
function isReopened_(s) { return str_(s && s.UndoJSON).indexOf(C.REOPENED) === 0; }
/** The save as it stands, kept while the session is open for editing: the rows it added, the values it left in what it changed, its page and
 *  its undo record. Empty when it is too big for one cell (then the edit can only be saved, not cancelled). */
function redoOf_(s, undo, draft) {
  var full = function (o) { var x = {}; Object.keys(o).forEach(function (k) { if (k !== '_row' && o[k] !== '' && o[k] !== null && o[k] !== undefined) x[k] = o[k]; }); return x; };
  var after = function (t, key, list) { var at = index_(DB.all(t), key);
    return (list || []).filter(function (u) { return at[u[0]]; }).map(function (u) { var o = {}; Object.keys(u[1]).forEach(function (k) { o[k] = at[u[0]][k] === undefined || at[u[0]][k] === null ? '' : at[u[0]][k]; }); return [u[0], o]; }); };
  var ins = {};
  Object.keys(undo.ins).forEach(function (t) {
    var k = undo.ins[t][0], set = {}; (undo.ins[t][1] || []).forEach(function (id) { set[id] = 1; });
    if (Object.keys(set).length) ins[t] = [k, DB.all(t).filter(function (r) { return set[r[k]]; }).map(full)];
  });
  var ses = { SavedAt: str_(s.SavedAt), MentorSummary: s.MentorSummary, BusinessResultNote: s.BusinessResultNote };
  Object.keys(undo.ses || {}).forEach(function (k) { if (k !== 'DraftJSON' && k !== 'Status') ses[k] = s[k] === undefined || s[k] === null ? '' : s[k]; });
  var u = '';
  if (s.UndoJSON) { u = JSON.parse(s.UndoJSON); if (draft && u.ses) delete u.ses.DraftJSON; }   // the page before the save: never used once the save kept its own
  var j = JSON.stringify({ ins: ins, asg: after('DB_TaskAssignments', 'AssignmentID', undo.asg), ra: after('DB_RoutineAssignments', 'RAID', undo.ra), pk: after('DB_ProjectKPIs', 'PKID', undo.pk),
    ses: ses, draft: draft, undo: u });
  return j.length < 48000 ? j : '';
}
/** «إلغاء التعديل»: a saved session opened for editing goes back to its last save exactly as it was; what was typed since is dropped. */
function apiUndoEdit(sessionId) {
  return DB.withLock(function () {
    var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
    if (!s) throw AppError('الجلسة غير موجودة');
    if (s.Status !== C.SES_DRAFT || !isReopened_(s)) throw AppError('الجلسة دي مش مفتوحة للتعديل — حدّث الصفحة');
    var txt = str_(s.UndoJSON).slice(C.REOPENED.length);
    if (!txt) throw AppError('بيانات الجلسة دي كبيرة ومينفعش التعديل يتلغي تلقائي. افتحها واحفظها تاني، أو كلّم المنسّق');
    var R = JSON.parse(txt);
    // a number of ours may have been given meanwhile to a row of another session: ours takes a new one, everywhere it is mentioned
    Object.keys(R.ins).forEach(function (t) {
      var k = R.ins[t][0], have = index_(DB.all(t), k), mine = R.ins[t][1].map(function (r) { return r[k]; }), max = 0;
      var clash = mine.filter(function (id) { return have[id]; }); if (!clash.length) return;
      Object.keys(have).concat(mine).forEach(function (id) { var m = /(\d+)$/.exec(id); if (m) max = Math.max(max, +m[1]); });
      clash.forEach(function (id) { var m = /^(.*?)(\d+)$/.exec(id), to = m[1] + pad_(++max, m[2].length);
        txt = txt.replace(new RegExp('(^|[^A-Za-z0-9-])' + id.replace(/[-]/g, '\\-') + '(?![0-9])', 'g'), function (_, a) { return a + to; }); });
    });
    R = JSON.parse(txt);
    Object.keys(R.ins).forEach(function (t) { if (R.ins[t][1].length) DB.insert(t, R.ins[t][1]); });
    [['asg', 'DB_TaskAssignments', 'AssignmentID'], ['ra', 'DB_RoutineAssignments', 'RAID'], ['pk', 'DB_ProjectKPIs', 'PKID']].forEach(function (x) {
      var at = index_(DB.all(x[1]), x[2]); (R[x[0]] || []).forEach(function (u) { if (at[u[0]]) DB.update(x[1], x[2], u[0], u[1]); }); });
    DB.update('DB_Sessions', 'SessionID', sessionId, Object.assign({}, R.ses, { Status: C.SES_SAVED, DraftJSON: R.draft || '', UndoJSON: R.undo ? JSON.stringify(R.undo) : '', UpdatedAt: DB.now(), ReopenedAt: '' }));
    DB.insert('DB_SessionHistory', [log_(nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6), s.ProjectID, sessionId, C.LOG_UNDO_EDIT, 'Session', sessionId, 'جلسة رقم ' + s.SessionNo, s.DataType)]);
    return { ok: true, sessionId: sessionId, projectId: s.ProjectID };
  });
}
/** A page draft rebuilt from what an older save stored (used only when that save kept no draft). */
function rebuildDraft_(s, undo) {
  var set = function (t) { var o = {}; (undo.ins[t] ? undo.ins[t][1] : []).forEach(function (id) { o[id] = 1; }); return o; };
  var A = set('DB_TaskAssignments'), R = set('DB_RoutineAssignments'), K = set('DB_KPIValues'), F = set('DB_ProjectProfiles');
  var d = { step: 1, mode: 'simple', sessionDate: s.SessionDate, planEnd: s.PlanEnd, reviews: {}, routineReviews: {}, kpiValues: {}, newProjectKPIs: {},
    diagnosis: { AreaID: s.FocusAreaID || '', ProblemID: s.FocusProblemID || '', ContinuedFocus: false, causes: {} },
    strategy: { PrimaryStrategyID: '', SupportingStrategyID: '', SupportJustification: '' }, readiness: s.Readiness || '', workloadNote: s.WorkloadNote || '',
    mentorSummary: s.MentorSummary || '', businessResultNote: s.BusinessResultNote || '' };
  d.newTasks = DB.all('DB_TaskAssignments').filter(function (a) { return A[a.AssignmentID] && !a.ParentAssignmentID; }).map(function (a) {
    var ed = a.Origin === C.ORIGIN_EDITED;
    return { TaskID: a.TaskID, TaskName: a.TaskID === 'CUSTOM' ? a.TaskName : '', EditedName: ed ? a.TaskName : '', EditedSteps: ed ? snapSteps_(a.StepsSnapshot) : undefined, CustomInstructions: a.CustomInstructions || '', Deadline: a.OriginalDeadline,
      Responsible: a.Responsible || '', Deliverable: a.TaskID === 'CUSTOM' ? (a.Deliverable || '') : '', OffStrategyReason: a.OffStrategyReason || '' }; });
  d.newRoutines = DB.all('DB_RoutineAssignments').filter(function (r) { return R[r.RAID]; }).map(function (r) {
    return { RoutineID: r.RoutineID, RoutineName: r.RoutineID === 'CUSTOM' ? r.RoutineName : '', FrequencyCode: r.FrequencyCode, WhenWhere: r.WhenWhere || '',
      CustomNote: r.CustomNote || '', Responsible: r.Responsible || '', StartDate: r.StartDate }; });
  DB.all('DB_KPIValues').filter(function (v) { return K[v.ValueID]; }).forEach(function (v) { d.kpiValues[v.KPIID] = { Value: v.Value, Source: v.Source || '' }; });
  var pf = DB.all('DB_ProjectProfiles').filter(function (r) { return F[r.ProfileID]; })[0];
  if (pf) { d.profile = {}; C.PROFILE_KEYS.forEach(function (k) { d.profile[k] = str_(pf[k]); }); }
  return d;
}

/* ------------------------------------------------------------------ weekly plan */
function apiGetPlan(sessionId) {
  var L = lib_();
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
  if (!s) throw AppError('الجلسة غير موجودة');
  if (s.Status !== C.SES_SAVED) throw AppError('احفظ الجلسة أولًا لتوليد الخطة');
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === s.ProjectID; })[0];
  var mentor = DB.all('DB_Mentors').filter(function (m) { return m.MentorID === s.MentorID; })[0] || {};
  var asg = DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === s.ProjectID; });
  var revs = DB.all('DB_TaskReviews').filter(function (r) { return r.SessionID === s.SessionID; });
  var revBy = index_(revs, 'AssignmentID');
  var dx = DB.all('DB_Diagnoses').filter(function (d) { return d.SessionID === s.SessionID && d.Classification !== C.DIAG_NA; });
  var strat = L.strategy[s.PrimaryStrategyID] || {};
  var newTasks = asg.filter(function (a) { return a.SessionID === s.SessionID; }).map(function (a) {
    var act = L.action[a.TaskID] || {};
    var steps = a.TaskID === 'CUSTOM' ? [] : a.Origin === C.ORIGIN_EDITED ? snapSteps_(a.StepsSnapshot).map(function (x, i) { return { StepNo: i + 1, StepTitle: x.title, Instruction: x.text }; }) : (L.steps[a.TaskID] || []);
    return { AssignmentID: a.AssignmentID, TaskID: a.TaskID, TaskName: a.TaskName, Why: act.Purpose || a.CustomInstructions, Summary: act.SummaryEg || '',
      Steps: steps.map(function (x) { return { no: x.StepNo, title: x.StepTitle, text: x.Instruction }; }),
      Snapshot: a.TaskID === 'CUSTOM' ? a.StepsSnapshot : '', CustomInstructions: a.CustomInstructions, Deadline: a.OriginalDeadline,
      Responsible: a.Responsible, Deliverable: a.Deliverable, Evidence: a.EvidenceRequired, Target: a.TargetNote, Alternative: act.LowResourceAlternative || '',
      Cautions: act.Cautions || '', Origin: a.Origin, Time: act.EstimatedTime || '' };
  });
  // reproduced from this session's own review records, so an old plan always shows what was decided at that time
  var continuing = asg.filter(function (a) { var r = revBy[a.AssignmentID]; return r && C.CLOSING_DECISIONS.indexOf(r.Decision) < 0; }).map(function (a) {
    var r = revBy[a.AssignmentID];
    return { AssignmentID: a.AssignmentID, TaskName: a.TaskName, AssignedSessionNo: a.SessionNo, PreviousStatus: r.Status, Decision: r.Decision,
      Deadline: r.NewDeadline, Adjustment: r.Adjustment, Paused: r.Decision === C.DEC_PAUSE, Summary: (L.action[a.TaskID] || {}).SummaryEg || a.CustomInstructions };
  });
  var ras = DB.all('DB_RoutineAssignments').filter(function (r) {
    return r.ProjectID === s.ProjectID && r.StartDate <= s.PlanEnd && (r.Status === C.RS_ACTIVE || (r.EndDate && r.EndDate > s.SessionDate)); });
  var groups = { DAILY: [], WEEKLY: [], BIWEEKLY: [], MONTHLY: [], PERIODIC: [] };
  ras.forEach(function (r) {
    var lr = L.routine[r.RoutineID] || {};
    (groups[r.FrequencyCode] || groups.PERIODIC).push({ RAID: r.RAID, RoutineName: r.RoutineName, RoutineType: r.RoutineType, Frequency: lr.FrequencyText || freqText_(r.FrequencyCode),
      WhenWhere: r.WhenWhere || '',
      Summary: lr.SummaryEg, Steps: (L.rsteps[r.RoutineID] || []).map(function (x) { return { no: x.StepNo, title: x.StepTitle, text: x.Instruction }; }),
      Output: lr.Output, Evidence: lr.Evidence, Responsible: r.Responsible, CustomNote: r.CustomNote, Paper: lr.PaperAlternative, IsNew: r.StartSessionID === s.SessionID });
  });
  return {
    header: { ProjectName: p.ProjectName, OwnerName: p.OwnerName, BusinessType: p.BusinessType, MentorName: mentor.MentorName || '', Round: s.Round,
      SessionNo: s.SessionNo, SessionDate: s.SessionDate, PlanStart: s.PlanStart, PlanEnd: s.PlanEnd, DataType: p.DataType, Readiness: s.Readiness },
    focus: { Area: (L.area[s.FocusAreaID] || {}).AreaName, Problem: (L.problem[s.FocusProblemID] || {}).ProblemName,
      Causes: dx.map(function (d) { return { text: (L.cause[d.CauseID] || {}).CauseText, cls: d.Classification }; }),
      Strategy: strat.StrategyName, StrategyAim: strat.Aim, Expected: strat.ExpectedResults,
      Supporting: (L.strategy[s.SupportingStrategyID] || {}).StrategyName || '', Continued: s.ContinuedFocus === C.YES },
    newTasks: newTasks, continuing: continuing.filter(function (c) { return !c.Paused; }), paused: continuing.filter(function (c) { return c.Paused; }),
    routines: groups, mentorSummary: s.MentorSummary, nextSession: s.PlanEnd,
    businessResult: s.BusinessResultNote, afterTrainingDay: s.AfterTrainingDay || ''
  };
}
function esc_(t) { return str_(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function apiPlanHtml(sessionId) {
  var P = apiGetPlan(sessionId), h = P.header, f = P.focus;
  var o = [];
  o.push('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
  o.push('<title>خطة الأسبوع — ' + esc_(h.ProjectName) + ' — جلسة ' + h.SessionNo + '</title><style>' +
    'body{font-family:"Noto Naskh Arabic","Segoe UI",Tahoma,Arial,sans-serif;color:#1d2a30;margin:0;padding:16px;line-height:1.7;font-size:15px;background:#fff}' +
    '.wrap{max-width:820px;margin:0 auto}h1{font-size:22px;margin:0 0 4px;color:#145a63}h2{font-size:17px;margin:22px 0 8px;padding:6px 10px;background:#e8f2f3;color:#145a63;border-radius:6px}' +
    '.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:4px 16px;font-size:13.5px;border:1px solid #d5e3e5;border-radius:8px;padding:10px 12px}' +
    '.meta b{color:#145a63}.card{border:1px solid #d5e3e5;border-radius:8px;padding:10px 12px;margin:10px 0;page-break-inside:avoid}' +
    '.card h3{margin:0 0 6px;font-size:16px}.tag{display:inline-block;font-size:12px;padding:1px 8px;border-radius:10px;background:#f3ead7;color:#7a5b16;margin-inline-start:6px}' +
    '.eg{background:#f6faf6;border-right:4px solid #3d8b5a;padding:6px 10px;border-radius:4px;margin:6px 0}' +
    'ol{margin:6px 0;padding-inline-start:22px}li{margin:3px 0}.kv{font-size:13.5px;margin:2px 0}.kv b{color:#145a63}' +
    '.muted{color:#5d6b70;font-size:13px}.test{background:#fff3cd;border:1px dashed #b38600;padding:4px 10px;border-radius:6px;font-size:13px;margin:6px 0}' +
    'table{width:100%;border-collapse:collapse;font-size:13.5px}td,th{border:1px solid #d5e3e5;padding:5px 7px;text-align:right;vertical-align:top}th{background:#f2f7f8}' +
    '@media print{body{padding:0}h2{break-after:avoid}.noprint{display:none}}</style></head><body><div class="wrap">');
  o.push('<h1>خطة العمل للأسبوع</h1><div class="muted">برنامج أثر لتسريع الأعمال — Athar Business Accelerator</div>');
  if (h.DataType === C.TEST) o.push('<div class="test">تنبيه: بيانات تجريبية للاختبار — ليست مشروعًا حقيقيًا</div>');
  o.push('<div class="meta"><div><b>المشروع:</b> ' + esc_(h.ProjectName) + '</div><div><b>صاحب المشروع:</b> ' + esc_(h.OwnerName) + '</div><div><b>المنتور:</b> ' + esc_(h.MentorName) +
    '</div><div><b>الدورة:</b> ' + esc_(h.Round) + '</div><div><b>رقم الجلسة:</b> ' + h.SessionNo + '</div><div><b>الفترة:</b> ' + esc_(h.PlanStart) + ' ← ' + esc_(h.PlanEnd) + '</div></div>');
  o.push('<h2>محور التركيز في هذه الفترة</h2><div class="card"><div class="kv"><b>المشكلة:</b> ' + esc_(f.Problem) + ' <span class="tag">' + esc_(f.Area) + '</span></div>');
  if (f.Causes.length) o.push('<div class="kv"><b>السبب:</b> ' + f.Causes.map(function (c) { return esc_(c.text) + ' <span class="muted">(' + esc_(c.cls) + ')</span>'; }).join('؛ ') + '</div>');
  o.push('<div class="kv"><b>طريقة العمل:</b> ' + esc_(f.Strategy) + (f.Supporting ? ' + ' + esc_(f.Supporting) : '') + '</div><div class="kv"><b>هدفها:</b> ' + esc_(f.StrategyAim) +
    '</div><div class="kv"><b>التحسن المتوقع:</b> ' + esc_(f.Expected) + '</div></div>');
  o.push('<h2>المهام الجديدة (' + P.newTasks.length + ')</h2>');
  if (!P.newTasks.length) o.push('<div class="muted">لا توجد مهام جديدة هذا الأسبوع؛ التركيز على استكمال المهام المستمرة والروتينات.</div>');
  P.newTasks.forEach(function (t, i) {
    o.push('<div class="card"><h3>' + (i + 1) + '. ' + esc_(t.TaskName) + (t.Origin && t.Origin.indexOf('مقسّمة') === 0 ? '<span class="tag">جزء من مهمة سابقة</span>' : '') + '</h3>');
    if (t.Why) o.push('<div class="kv"><b>لماذا هذه المهمة مهمة؟</b> ' + esc_(t.Why) + '</div>');
    if (t.Summary) o.push('<div class="eg">' + esc_(t.Summary) + '</div>');
    if (t.CustomInstructions) o.push('<div class="kv"><b>ملاحظة المنتور:</b> ' + esc_(t.CustomInstructions) + '</div>');
    if (t.Steps.length) o.push('<div class="kv"><b>الخطوات بالتفصيل:</b></div><ol>' + t.Steps.map(function (x) { return '<li><b>' + esc_(x.title) + ':</b> ' + esc_(x.text) + '</li>'; }).join('') + '</ol>');
    else if (t.Snapshot) o.push('<div class="kv"><b>الخطوات:</b><br>' + esc_(t.Snapshot).replace(/\n/g, '<br>') + '</div>');
    o.push('<div class="kv"><b>الموعد النهائي:</b> ' + esc_(t.Deadline) + ' &nbsp; <b>المسؤول:</b> ' + esc_(t.Responsible) + (t.Time ? ' &nbsp; <b>الوقت التقريبي:</b> ' + esc_(t.Time) : '') + '</div>');
    o.push('<div class="kv"><b>المُخرَج المطلوب:</b> ' + esc_(t.Deliverable) + '</div><div class="kv"><b>الدليل المطلوب في الجلسة القادمة:</b> ' + esc_(t.Evidence) + '</div>');
    if (t.Target) o.push('<div class="kv"><b>الرقم المستهدف:</b> ' + esc_(t.Target) + '</div>');
    if (t.Alternative) o.push('<div class="kv"><b>في حال محدودية الإمكانيات:</b> ' + esc_(t.Alternative) + '</div>');
    if (t.Cautions) o.push('<div class="muted">تنبيه: ' + esc_(t.Cautions) + '</div>');
    o.push('</div>');
  });
  o.push('<h2>مهام سابقة مستمرة (' + P.continuing.length + ')</h2>');
  if (!P.continuing.length) o.push('<div class="muted">لا توجد مهام سابقة مستمرة.</div>');
  else o.push('<table><tr><th>المهمة الأصلية</th><th>من جلسة</th><th>الحالة السابقة</th><th>القرار</th><th>الموعد الجديد</th><th>التعديل المطلوب</th></tr>' +
    P.continuing.map(function (c) { return '<tr><td>' + esc_(c.TaskName) + '</td><td>' + c.AssignedSessionNo + '</td><td>' + esc_(c.PreviousStatus) + '</td><td>' + esc_(c.Decision) +
      '</td><td>' + esc_(c.Deadline) + '</td><td>' + esc_(c.Adjustment) + '</td></tr>'; }).join('') + '</table>');
  var groupNames = { DAILY: 'كل يوم', WEEKLY: 'كل أسبوع', BIWEEKLY: 'كل أسبوعين', MONTHLY: 'كل شهر', PERIODIC: 'عند الحاجة / عند الحدث' };
  var rc = 0; Object.keys(P.routines).forEach(function (k) { rc += P.routines[k].length; });
  o.push('<h2>الروتين المستمر (' + rc + ')</h2>');
  ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'PERIODIC'].forEach(function (k) {
    if (!P.routines[k].length) return;
    o.push('<div class="kv" style="margin-top:8px"><b>' + groupNames[k] + ':</b></div>');
    P.routines[k].forEach(function (r) {
      o.push('<div class="card"><h3>' + esc_(r.RoutineName) + (r.IsNew ? '<span class="tag">جديد</span>' : '') + '<span class="tag">' + esc_(r.Frequency) + '</span></h3>');
      if (r.Summary) o.push('<div class="eg">' + esc_(r.Summary) + '</div>');
      if (r.CustomNote) o.push('<div class="kv"><b>ملاحظة المنتور:</b> ' + esc_(r.CustomNote) + '</div>');
      o.push('<ol>' + r.Steps.map(function (x) { return '<li><b>' + esc_(x.title) + ':</b> ' + esc_(x.text) + '</li>'; }).join('') + '</ol>');
      o.push('<div class="kv"><b>المسؤول:</b> ' + esc_(r.Responsible) + ' &nbsp; <b>الدليل:</b> ' + esc_(r.Evidence) + '</div>');
      if (r.Paper) o.push('<div class="kv"><b>بديل بسيط:</b> ' + esc_(r.Paper) + '</div>');
      o.push('</div>');
    });
  });
  if (P.paused.length) o.push('<h2>مهام موقوفة مؤقتًا</h2><div class="muted">' + P.paused.map(function (c) { return esc_(c.TaskName); }).join('، ') + '</div>');
  o.push('<h2>الجلسة القادمة</h2><div class="card"><div class="kv"><b>الموعد:</b> ' + esc_(P.nextSession) + '</div><div class="kv">يُرجى إحضار الأدلة المطلوبة (صور، الدفتر، لقطات شاشة) وأرقام الأسبوع لمراجعة كل مهمة معًا.</div>' +
    (P.mentorSummary ? '<div class="kv"><b>رأي المنتور في المشروع:</b> ' + esc_(P.mentorSummary) + '</div>' : '') + '</div>');
  o.push('<p class="muted">تم إنشاء الخطة من نظام أثر لإدارة المنتورينج — ' + esc_(DB.today()) + '</p></div></body></html>');
  return o.join('');
}

function apiPlanText(sessionId) {
  var P = apiGetPlan(sessionId), h = P.header, f = P.focus, o = [];
  o.push('*خطة الأسبوع — ' + h.ProjectName + '*');
  o.push('جلسة رقم ' + h.SessionNo + ' | من ' + h.PlanStart + ' لـ ' + h.PlanEnd);
  o.push('التركيز: ' + f.Problem + ' — بطريقة: ' + f.Strategy);
  o.push('');
  o.push('*المهام الجديدة:*');
  P.newTasks.forEach(function (t, i) {
    o.push((i + 1) + ') *' + t.TaskName + '* — الموعد النهائي ' + t.Deadline);
    if (t.Summary) o.push('   ' + t.Summary);
    o.push('   المطلوب: ' + t.Deliverable);
    o.push('   الدليل: ' + t.Evidence);
  });
  if (P.continuing.length) { o.push(''); o.push('*مهام مستمرة:*'); P.continuing.forEach(function (c) { o.push('• ' + c.TaskName + ' — ' + c.Decision + ' — ' + c.Deadline + (c.Adjustment ? ' (' + c.Adjustment + ')' : '')); }); }
  var names = { DAILY: 'كل يوم', WEEKLY: 'كل أسبوع', BIWEEKLY: 'كل أسبوعين', MONTHLY: 'كل شهر', PERIODIC: 'عند الحاجة' };
  var any = false;
  ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'PERIODIC'].forEach(function (k) { if (P.routines[k].length) { if (!any) { o.push(''); o.push('*الروتين:*'); any = true; }
    o.push(names[k] + ': ' + P.routines[k].map(function (r) { return r.RoutineName; }).join('، ')); } });
  o.push(''); o.push('*الجلسة القادمة:* ' + P.nextSession + ' — يُرجى إحضار الأدلة والأرقام.');
  return o.join('\n');
}

/* ------------------------------------------------------------------ session sheet (print) */
/**
 * The printed sheet «خطة العمل حتى الجلسة القادمة» (program template): project, mentor, session number,
 * every open task with all of its library steps (one tick box per step) and its evidence, and every active routine
 * with a tick box for each day of the week. The same layout prints empty as a handwritten template.
 */
function apiSessionSheet(sessionId) {
  var L = lib_();
  var s = DB.all('DB_Sessions').filter(function (x) { return x.SessionID === sessionId; })[0];
  if (!s) throw AppError('الجلسة غير موجودة');
  if (s.Status !== C.SES_SAVED) return draftSheet_(s);
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === s.ProjectID; })[0] || {};
  var mentor = DB.all('DB_Mentors').filter(function (m) { return m.MentorID === s.MentorID; })[0] || {};
  var asgAll = DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === s.ProjectID; });
  var revBy = index_(DB.all('DB_TaskReviews').filter(function (r) { return r.SessionID === sessionId; }), 'AssignmentID');
  var task = function (a, extra) {
    var act = L.action[a.TaskID] || {};
    var steps = a.Origin === C.ORIGIN_EDITED ? snapSteps_(a.StepsSnapshot) : (L.steps[a.TaskID] || []).map(function (x) { return { title: str_(x.StepTitle), text: str_(x.Instruction) }; });
    if (!steps.length) steps = str_(a.StepsSnapshot || a.CustomInstructions).split(/\n+/).map(function (l) { return l.replace(/^\s*\d+[.)\-]\s*/, '').trim(); })
      .filter(String).map(function (l) { return { title: '', text: l }; });
    var notes = [];
    if (a.TaskID !== 'CUSTOM' && str_(a.CustomInstructions)) notes.push('ملاحظة المنتور: ' + str_(a.CustomInstructions));
    if (str_(a.TargetNote)) notes.push('المستهدف: ' + str_(a.TargetNote));
    var deliverable = str_(a.Deliverable || act.Deliverable), evidence = str_(a.EvidenceRequired || act.Evidence);
    return { name: a.TaskName, deadline: extra.deadline || '', tag: extra.tag || '', notes: notes, steps: steps,
      evidence: evidence, deliverable: deliverable && deliverable !== evidence ? deliverable : '' };
  };
  var tasks = asgAll.filter(function (a) { return a.SessionID === sessionId; }).map(function (a) { return task(a, { deadline: a.OriginalDeadline }); });
  asgAll.filter(function (a) { var r = revBy[a.AssignmentID]; return r && C.CLOSING_DECISIONS.indexOf(r.Decision) < 0 && r.Decision !== C.DEC_PAUSE; })
    .forEach(function (a) { var r = revBy[a.AssignmentID]; tasks.push(task(a, { deadline: r.NewDeadline || a.CurrentDeadline, tag: 'مستمرة من الجلسة ' + a.SessionNo })); });
  var order = { DAILY: 1, WEEKLY: 2, BIWEEKLY: 3, MONTHLY: 4 };
  var routines = DB.all('DB_RoutineAssignments').filter(function (r) {
    return r.ProjectID === s.ProjectID && r.StartDate <= s.PlanEnd && (r.Status === C.RS_ACTIVE || (r.EndDate && r.EndDate > s.SessionDate)); })
    .sort(function (a, b) { return (order[a.FrequencyCode] || 9) - (order[b.FrequencyCode] || 9); })
    .map(function (r) { var lr = L.routine[r.RoutineID] || {};
      return { name: r.RoutineName, freq: lr.FrequencyText || freqText_(r.FrequencyCode), when: str_(r.WhenWhere), note: str_(r.CustomNote),
        steps: (L.rsteps[r.RoutineID] || []).map(function (x) { return { title: str_(x.StepTitle), text: str_(x.Instruction) }; }) }; });
  return { project: str_(p.OwnerName) || str_(p.ProjectName), projectName: str_(p.OwnerName) && str_(p.ProjectName) ? str_(p.ProjectName) : '',
    mentor: mentor.MentorName || '', sessionNo: s.SessionNo, sessionDate: s.SessionDate, nextSession: s.PlanEnd, tasks: tasks, routines: routines, net: netForSheet_(s) };
}
/** Open opportunities of the project, for the printed plan (those recorded up to this session). */
function netForSheet_(s) {
  var P = index_(DB.all('DB_Projects'), 'ProjectID'), cut = str_(s.SavedAt || s.UpdatedAt) || '9';
  return DB.all('DB_NetLinks').filter(function (l) { return (l.SupplierID === s.ProjectID || l.BuyerID === s.ProjectID) && l.Status !== 'غير مناسبة' && l.Status !== 'تعامل فعلي' &&
      (l.SessionID === s.SessionID || String(l.CreatedAt) <= cut); })
    .map(function (l) { var mine = l.SupplierID === s.ProjectID, oid = mine ? l.BuyerID : l.SupplierID, o = P[oid] || {}, ext = oid === C.NET_EXT;
      return { item: l.Item, dir: mine ? 'توريد إلى' : 'شراء من', other: ext ? str_(l.ExtName) + (str_(l.ExtType) ? ' (' + str_(l.ExtType) + ')' : ' (طرف خارجي)') : str_(o.OwnerName) || str_(o.ProjectName),
        phone: phone_(ext ? l.ExtPhone : o.Phone), status: l.Status, note: str_(l.Note) }; });
}

function dt_(d) { return '<bdi dir="ltr">' + esc_(d) + '</bdi>'; }

var SHEET_DAYS_ = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
var SHEET_CSS_ = '@page{size:A4;margin:9mm 9mm 10mm}*{box-sizing:border-box}html,body{margin:0;background:#fff}' +
  'body{font-family:Tajawal,"Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif;color:#1a1a1a;font-size:10.5pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
  '.sheet{max-width:192mm;margin:0 auto;padding:4mm 0}' +
  '.hd{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid #b72b35;padding-bottom:4mm;margin-bottom:4mm}' +
  '.hd img.a{height:12mm}.hd img.s{height:16mm}.hd .t{text-align:center;flex:1}.hd h1{color:#b72b35;font-size:21pt;margin:0;line-height:1.2;font-weight:800}.hd .sub{color:#777;font-size:9pt}' +
  '.meta{display:flex;align-items:center;gap:3mm;margin:0 0 4mm}.meta b{white-space:nowrap;font-size:10.5pt}' +
  '.pill{border:1.3px solid #b72b35;border-radius:6mm;min-height:9mm;padding:1mm 4mm;display:flex;align-items:center;font-weight:600}' +
  '.meta .p1{flex:3}.meta .p2{flex:2.2}.meta .p3{flex:0 0 17mm;justify-content:center}' +
  '.sec{display:flex;align-items:center;gap:3mm;margin:2mm 0 3mm;break-after:avoid;page-break-after:avoid}' +
  '.sec .pill{color:#b72b35;font-weight:800;font-size:12.5pt;min-height:8.5mm;padding:0 7mm}.sec .note{color:#555;font-size:9pt}' +
  'table.g{width:100%;border-collapse:collapse;margin-bottom:5mm}table.g thead{display:table-header-group}' +
  'table.g th{background:#b72b35;color:#fff;font-weight:700;text-align:right;padding:2.2mm 2.5mm;font-size:10.5pt;border:1px solid #b72b35}' +
  'table.g td{border:1px solid #d9c3c5;vertical-align:top;padding:2mm 2.5mm}table.g tr{break-inside:avoid;page-break-inside:avoid}' +
  'table.g td.done{width:13mm;vertical-align:middle;text-align:center}.big{display:inline-block;width:8.5mm;height:8.5mm;border:1.4px solid #b72b35;border-radius:2.2mm}' +
  'table.g td.num{width:8mm;text-align:center;vertical-align:middle;color:#b72b35;font-weight:800;font-size:13pt}' +
  'td.task{width:24%}td.task .n{font-weight:700;font-size:11pt}td.task .m{color:#666;font-size:8.8pt;margin-top:1mm}td.ev{width:19%;font-size:9.5pt}td.ev .m{color:#666;font-size:8.8pt;margin-top:1.5mm}' +
  '.cb{display:inline-block;flex:none;width:3.6mm;height:3.6mm;border:1.2px solid #b72b35;border-radius:1mm;margin-top:.9mm}' +
  '.st{display:flex;gap:2mm;align-items:flex-start;margin:0 0 1.6mm;font-size:9.8pt}.st:last-child{margin-bottom:0}.st b{font-weight:700}' +
  '.blank .st{min-height:5.6mm;align-items:center}.blank .ft img{height:17mm}.blank .ft{margin-top:-3mm}.blank table.g{margin-bottom:3.5mm}.blank .hd{margin-bottom:3mm}' +
  'table.r td.d{width:9.5mm;text-align:center;vertical-align:middle;padding:1.5mm 0}table.r th.d{width:9.5mm;text-align:center;padding:2mm 0;font-size:9pt}' +
  'table.r td.f{width:22mm;font-size:9.5pt;vertical-align:middle}table.r td.rn{vertical-align:top}table.r td.rn .m{color:#666;font-size:8.8pt}table.r td.rn .rs{font-size:8.6pt;line-height:1.35;margin-top:1mm;color:#222}table.r td.rn .rs b{font-weight:700}.blank table.r td{height:8.6mm}' +
  '.ft{display:flex;justify-content:space-between;align-items:flex-end;gap:6mm;break-inside:avoid;page-break-inside:avoid}.ft img{height:24mm;opacity:.9}.ft .nx{font-size:10pt;color:#444;padding-bottom:3mm}' +
  '.toolbar{position:sticky;top:0;background:#fff;padding:8px 0;border-bottom:1px solid #eee;margin-bottom:8px;text-align:left}' +
  '.toolbar button{font:inherit;padding:6px 14px;border-radius:8px;border:1px solid #b72b35;background:#b72b35;color:#fff;cursor:pointer}' +
  '.sheetbreak{break-before:page;page-break-before:always}@media print{.toolbar{display:none}.sheet{padding:0}}';

/** One sheet's body (no <html>): d = apiSessionSheet() result, or null for the empty handwritten template. */
function sheetBody_(d) {
  var blank = !d, A = typeof SHEET_ASSETS_ !== 'undefined' ? SHEET_ASSETS_ : {};
  d = d || { project: '', mentor: '', sessionNo: '', tasks: [], routines: [] };
  var cb = '<span class="cb"></span>', o = [];
  o.push('<div class="sheet' + (blank ? ' blank' : '') + '"><div class="hd">' + (A.athar ? '<img class="a" src="' + A.athar + '" alt="athar">' : '<span></span>') +
    '<div class="t"><h1>خطة العمل حتى الجلسة القادمة</h1><div class="sub">' + esc_(C.PROGRAM_NAME) + '</div></div>' +
    (A.stc ? '<img class="s" src="' + A.stc + '" alt="Save the Children">' : '<span></span>') + '</div>');
  o.push('<div class="meta"><b>اسم المشروع</b><div class="pill p1">' + esc_(d.project) +
    '</div><b>المنتور</b><div class="pill p2">' + esc_(d.mentor) + '</div><b>رقم الجلسة</b><div class="pill p3">' + esc_(d.sessionNo) + (d.draft ? ' (مسودة)' : '') + '</div></div>');
  // tasks
  o.push('<div class="sec"><span class="pill">المهام</span><span class="note">ضع علامة ✓ في المربع الكبير عند إنجاز المهمة، وفي المربع الصغير عند إنجاز كل خطوة.</span></div>');
  o.push('<table class="g"><thead><tr><th style="width:13mm">تمت</th><th style="width:8mm;text-align:center">#</th><th>المهمة</th><th>الخطوات</th><th>الدليل</th></tr></thead><tbody>');
  var tasks = blank ? [{}, {}, {}, {}] : d.tasks;
  if (!tasks.length) o.push('<tr><td colspan="5" style="color:#777;text-align:center;padding:4mm">لا توجد مهام جديدة في هذه الفترة — التركيز على الروتينات.</td></tr>');
  tasks.forEach(function (t, i) {
    var steps = blank ? [{}, {}, {}, {}] : (t.steps.length ? t.steps : [{ text: 'نفّذ المهمة وفق ما تم الاتفاق عليه في الجلسة' }]);
    var sub = [];
    if (t.tag) sub.push(esc_(t.tag));
    o.push('<tr><td class="done"><span class="big"></span></td><td class="num">' + (i + 1) + '</td><td class="task">' + (blank ? '' : '<div class="n">' + esc_(t.name) + '</div>' +
      (sub.length ? '<div class="m">' + sub.join(' · ') + '</div>' : '') + (t.notes || []).map(function (n) { return '<div class="m">' + esc_(n) + '</div>'; }).join('')) +
      '</td><td>' + steps.map(function (x) {
        return '<div class="st">' + cb + '<div>' + (x.title ? '<b>' + esc_(x.title) + (x.text ? ':' : '') + '</b> ' : '') + esc_(x.text || '') + '</div></div>'; }).join('') +
      '</td><td class="ev">' + (blank ? '' : esc_(t.evidence) + (t.deliverable ? '<div class="m">المُخرَج المطلوب: ' + esc_(t.deliverable) + '</div>' : '')) + '</td></tr>');
  });
  o.push('</tbody></table>');
  // routines
  o.push('<div class="sec"><span class="pill">الروتينات</span><span class="note">ضع علامة ✓ في كل يوم يُنفَّذ فيه الروتين.</span></div>');
  o.push('<table class="g r"><thead><tr><th>الروتين</th><th style="width:22mm">التكرار</th>' + SHEET_DAYS_.map(function (x) { return '<th class="d">' + x + '</th>'; }).join('') + '</tr></thead><tbody>');
  var routines = blank ? [{}, {}, {}, {}, {}] : d.routines;
  if (!routines.length) o.push('<tr><td colspan="9" style="color:#777;text-align:center;padding:4mm">لا توجد روتينات بعد.</td></tr>');
  routines.forEach(function (r) {
    var sub = [r.note || ''].filter(String);
    var rs = (r.steps || []).map(function (x, k) { return '<div class="rs">' + (k + 1) + '. ' + (x.title ? '<b>' + esc_(x.title) + (x.text ? ':' : '') + '</b> ' : '') + esc_(x.text) + '</div>'; }).join('');
    o.push('<tr><td class="rn">' + (blank ? '' : '<b>' + esc_(r.name) + '</b>' + rs + (sub.length ? '<div class="m">' + esc_(sub.join(' · ')) + '</div>' : '')) + '</td><td class="f">' + esc_(r.freq || '') + '</td>' +
      SHEET_DAYS_.map(function () { return '<td class="d">' + cb + '</td>'; }).join('') + '</tr>');
  });
  o.push('</tbody></table>');
  if (!blank && d.net && d.net.length) {
    o.push('<div class="sec"><span class="pill">فرص التشبيك</span><span class="note">مشروعات من البرنامج ممكن تتعامل معاها.</span></div>');
    o.push('<table class="g"><thead><tr><th>الفرصة</th><th>المشروع</th><th style="width:30mm">التليفون</th><th style="width:24mm">الحالة</th></tr></thead><tbody>' + d.net.map(function (x) {
      return '<tr><td><b>' + esc_(x.dir) + '</b> — ' + esc_(x.item) + (x.note ? '<div style="color:#666;font-size:8.8pt">' + esc_(x.note) + '</div>' : '') + '</td><td>' + esc_(x.other) + '</td><td>' + dt_(x.phone) + '</td><td>' + esc_(x.status) + '</td></tr>'; }).join('') + '</tbody></table>');
  }
  o.push('<div class="ft">' + (A.art ? '<img src="' + A.art + '" alt="">' : '<span></span>') +
    '<div class="nx"></div></div>');
  o.push('</div>');
  return o.join('');
}
/** On a phone screen, shrink the A4 page to fit the width (printing is always full size). */
var SHEET_FIT_ = '<script>(function(){function fit(){var w=document.documentElement.clientWidth,b=document.body;if(!b)return;b.style.zoom=w<760?String(Math.max(.4,(w-8)/740)):"";}' +
  'window.addEventListener("load",fit);window.addEventListener("resize",fit);window.addEventListener("beforeprint",function(){document.body.style.zoom="";});window.addEventListener("afterprint",fit);' +
  'if(window.matchMedia){var m=window.matchMedia("print");m.addListener&&m.addListener(function(e){e.matches?(document.body.style.zoom=""):fit();});}})();<\/script>';
function sheetDoc_(title, body, withToolbar) {
  return '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc_(title) + '</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">' +
    '<style>' + SHEET_CSS_ + '</style>' + SHEET_FIT_ + '</head><body>' + (withToolbar ? '<div class="toolbar"><button onclick="window.print()">طباعة</button></div>' : '') + body + '</body></html>';
}
function apiSessionSheetHtml(sessionId, forPdf) {
  var d = apiSessionSheet(sessionId);
  return sheetDoc_('خطة العمل حتى الجلسة القادمة — ' + d.project + ' — جلسة ' + d.sessionNo, sheetBody_(d), !forPdf);
}
/**
 * The sheet of a session not saved yet, built from its draft as the mentor left it: the new tasks and routines on the page,
 * the earlier tasks not marked done or cancelled, and the routines not ended or paused. Marked «مسودة» on the sheet.
 */
function draftSheet_(s) {
  var L = lib_(), d = {};
  try { d = s.DraftJSON ? JSON.parse(s.DraftJSON) : {}; } catch (e) { d = {}; }
  var p = DB.all('DB_Projects').filter(function (x) { return x.ProjectID === s.ProjectID; })[0] || {};
  var mentor = DB.all('DB_Mentors').filter(function (m) { return m.MentorID === s.MentorID; })[0] || {};
  var lines = function (t) { return str_(t).split(/\n+/).map(function (l) { return l.replace(/^\s*\d+[.)\-]\s*/, '').trim(); }).filter(String).map(function (l) { return { title: '', text: l }; }); };
  var libSteps = function (id) { return (L.steps[id] || []).map(function (x) { return { title: str_(x.StepTitle), text: str_(x.Instruction) }; }); };
  var tasks = (d.newTasks || []).map(function (t) {
    var act = L.action[t.TaskID] || {}, custom = t.TaskID === 'CUSTOM';
    if (!custom && !act.TaskName) return null;
    var notes = !custom && str_(t.CustomInstructions) ? ['ملاحظة المنتور: ' + str_(t.CustomInstructions)] : [];
    var ev = str_(act.Evidence), dl = str_(t.Deliverable || act.Deliverable);
    var ed = !custom && t.EditedSteps && t.EditedSteps.length;
    return { name: custom ? str_(t.TaskName) || 'مهمة يدوية' : str_(t.EditedName) || act.TaskName, tag: '', notes: notes, steps: custom ? lines(t.CustomInstructions) : ed ? t.EditedSteps.map(function (x) { return { title: str_(x.title), text: str_(x.text) }; }) : libSteps(t.TaskID),
      evidence: ev, deliverable: dl && dl !== ev ? dl : '' };
  }).filter(Boolean);
  var rv = d.reviews || {};
  DB.all('DB_TaskAssignments').filter(function (a) { return a.ProjectID === s.ProjectID && a.IsOpen === C.YES && a.SessionID !== s.SessionID; }).forEach(function (a) {
    var r = rv[a.AssignmentID] || {};
    if (r.Status === C.ST_DONE || C.CLOSING_DECISIONS.indexOf(r.Decision) >= 0 || r.Decision === C.DEC_PAUSE) return;
    var act = L.action[a.TaskID] || {}, ev = str_(a.EvidenceRequired || act.Evidence), dl = str_(a.Deliverable || act.Deliverable);
    tasks.push({ name: a.TaskName, tag: 'مستمرة من الجلسة ' + a.SessionNo, notes: [], steps: a.TaskID === 'CUSTOM' ? lines(a.StepsSnapshot || a.CustomInstructions) : a.Origin === C.ORIGIN_EDITED ? snapSteps_(a.StepsSnapshot) : libSteps(a.TaskID),
      evidence: ev, deliverable: dl && dl !== ev ? dl : '' });
  });
  var rr = d.routineReviews || {}, order = { DAILY: 1, WEEKLY: 2, BIWEEKLY: 3, MONTHLY: 4 };
  var routine = function (id, name, code, note) { var lr = L.routine[id] || {};
    return { code: code, name: name, freq: lr.FrequencyText || freqText_(code), note: str_(note), steps: (L.rsteps[id] || []).map(function (x) { return { title: str_(x.StepTitle), text: str_(x.Instruction) }; }) }; };
  var routines = DB.all('DB_RoutineAssignments').filter(function (r) {
    var dec = (rr[r.RAID] || {}).Decision;
    return r.ProjectID === s.ProjectID && r.StartSessionID !== s.SessionID && (r.Status === C.RS_ACTIVE ? [C.R_END, C.R_PAUSE].indexOf(dec) < 0 : dec === C.R_RESUME);
  }).map(function (r) { return routine(r.RoutineID, r.RoutineName, r.FrequencyCode, r.CustomNote); })
    .concat((d.newRoutines || []).map(function (r) {
      if (r.RoutineID === 'CUSTOM') return routine('CUSTOM', str_(r.RoutineName) || 'روتين يدوي', r.FrequencyCode, r.CustomNote);
      var lr = L.routine[r.RoutineID]; return lr ? routine(r.RoutineID, lr.RoutineName, lr.FrequencyCode, r.CustomNote) : null; }).filter(Boolean))
    .sort(function (a, b) { return (order[a.code] || 9) - (order[b.code] || 9); });
  return { project: str_(p.OwnerName) || str_(p.ProjectName), projectName: str_(p.OwnerName) && str_(p.ProjectName) ? str_(p.ProjectName) : '',
    mentor: mentor.MentorName || '', sessionNo: s.SessionNo, sessionDate: d.sessionDate || s.SessionDate, nextSession: s.PlanEnd, tasks: tasks, routines: routines, draft: true };
}
/** The same sheet with nothing filled in, for writing by hand. */
function apiBlankSheetHtml() { return sheetDoc_('خطة العمل حتى الجلسة القادمة — نموذج فارغ', sheetBody_(null), false); }

/* ------------------------------------------------------------------ dashboard */
function inRange_(d, from, to) { return d && (!from || d >= from) && (!to || d <= to); }
function rate_(a, b) { return b ? Math.round(a / b * 1000) / 10 : null; }

function apiDashboard(F) {
  F = F || {};
  var L = lib_();
  var projects = DB.all('DB_Projects').filter(function (p) {
    return (F.includeTest || p.DataType !== C.TEST) && (!F.projectId || p.ProjectID === F.projectId) && (!F.mentorId || p.MentorID === F.mentorId) && (!F.round || str_(p.Round) === str_(F.round));
  });
  var pset = {}; projects.forEach(function (p) { pset[p.ProjectID] = 1; });
  var okRow = function (r, dateField, areaField) {
    return pset[r.ProjectID] && (!F.mentorId || !r.MentorID || r.MentorID === F.mentorId) && (!F.round || !r.Round || str_(r.Round) === str_(F.round)) &&
      (!F.areaId || !areaField || r[areaField] === F.areaId) && (!F.sessionNo || !('SessionNo' in r) || +r.SessionNo === +F.sessionNo) &&
      (!dateField || inRange_(r[dateField], F.dateFrom, F.dateTo));
  };
  var sessions = DB.all('DB_Sessions').filter(function (s) { return s.Status === C.SES_SAVED && okRow(s, 'SessionDate', 'FocusAreaID'); });
  var asg = DB.all('DB_TaskAssignments').filter(function (a) { return a.TaskType === C.T_IMPROVE && okRow(a, 'AssignedDate', 'AreaID'); });
  var revs = DB.all('DB_TaskReviews').filter(function (r) { return okRow(r, 'ReviewDate', 'AreaID'); });
  var occ = DB.all('DB_RoutineOccurrences').filter(function (o) { return okRow(o, 'DueDate', 'AreaID'); });
  var diag = DB.all('DB_Diagnoses').filter(function (d) { return okRow(d, null, 'AreaID'); });
  var sesIds = {}; sessions.forEach(function (s) { sesIds[s.SessionID] = 1; });
  diag = diag.filter(function (d) { return sesIds[d.SessionID]; });

  var due = revs.filter(function (r) { return r.CountsAsDue === C.YES; });
  var completed = revs.filter(function (r) { return r.Status === C.ST_DONE; });
  var m = {
    activeProjects: projects.filter(function (p) { return p.Status === 'نشط'; }).length,
    projects: projects.length,
    sessions: sessions.length,
    tasksAssigned: asg.length,
    reviews: revs.length,
    completed: completed.length,
    partial: revs.filter(function (r) { return r.Status === C.ST_PART; }).length,
    inProgress: revs.filter(function (r) { return r.Status === C.ST_PROG; }).length,
    notImplemented: revs.filter(function (r) { return r.Status === C.ST_NOT || r.Status === C.ST_BLOCK; }).length,
    carriedForward: revs.filter(function (r) { return r.Decision === C.DEC_CARRY; }).length,
    dueCount: due.length,
    dueCompleted: due.filter(function (r) { return r.IsCompleted === C.YES; }).length,
    routinePlanned: occ.filter(function (o) { return o.IsPlanned === C.YES; }).length,
    routineDone: occ.filter(function (o) { return o.IsDone === C.YES; }).length,
    completedWithEvidence: completed.filter(function (r) { return r.HasEvidence === C.YES; }).length,
    outcomeDue: revs.filter(function (r) { return r.OutcomeDue === C.YES; }).length,
    outcomeRecorded: revs.filter(function (r) { return r.OutcomeRecorded === C.YES; }).length
  };
  m.completionRate = rate_(m.dueCompleted, m.dueCount);
  m.routineAdherence = rate_(m.routineDone, m.routinePlanned);
  m.evidenceCoverage = rate_(m.completedWithEvidence, m.completed);
  m.outcomeCoverage = rate_(m.outcomeRecorded, m.outcomeDue);
  if (F.detail) return dashDetail_(F.detail, { projects: projects, sessions: sessions, asg: asg, revs: revs, due: due, completed: completed, occ: occ });

  var barriers = {};
  revs.forEach(function (r) { str_(r.BarrierCategories).split('، ').forEach(function (b) { if (b) barriers[b] = (barriers[b] || 0) + 1; }); });
  var countBy = function (arr, key, nameFn) { var o = {}; arr.forEach(function (x) { if (x[key]) o[x[key]] = (o[x[key]] || 0) + 1; });
    return Object.keys(o).map(function (k) { return { id: k, name: nameFn(k), count: o[k] }; }).sort(function (a, b) { return b.count - a.count; }); };
  var topProblems = countBy(sessions, 'FocusProblemID', function (k) { return (L.problem[k] || {}).ProblemName || k; });
  var topStrategies = countBy(sessions, 'PrimaryStrategyID', function (k) { return (L.strategy[k] || {}).StrategyName || k; });
  var topCauses = countBy(diag.filter(function (d) { return d.Classification !== C.DIAG_NA; }), 'CauseID', function (k) { return (L.cause[k] || {}).CauseText || k; });

  var kv = DB.all('DB_KPIValues').filter(function (v) { return okRow(v, 'PeriodEnd', 'AreaID'); });
  var pname = index_(projects, 'ProjectID');
  var byPK = {};
  kv.forEach(function (v) { if (num_(v.Value) === null) return; var k = v.ProjectID + '|' + v.KPIID; (byPK[k] = byPK[k] || []).push(v); });
  var perf = Object.keys(byPK).map(function (k) {
    var vals = byPK[k].sort(function (a, b) { return a.PeriodEnd < b.PeriodEnd ? -1 : a.PeriodEnd > b.PeriodEnd ? 1 : a.SessionNo - b.SessionNo; });
    var f = vals[0], l = vals[vals.length - 1], kp = L.kpi[f.KPIID] || {};
    var ch = vals.length > 1 ? l.Value - f.Value : null;
    var good = ch === null || ch === 0 ? null : (kp.Direction === 'أعلى أفضل' ? ch > 0 : kp.Direction === 'أقل أفضل' ? ch < 0 : null);
    return { ProjectID: f.ProjectID, ProjectName: str_((pname[f.ProjectID] || {}).OwnerName || (pname[f.ProjectID] || {}).ProjectName || f.ProjectID), KPIID: f.KPIID, KPIName: kp.KPIName, Unit: kp.Unit,
      first: f.Value, firstDate: f.PeriodEnd, last: l.Value, lastDate: l.PeriodEnd, points: vals.length, change: ch,
      changePct: ch !== null && f.Value ? Math.round(ch / Math.abs(f.Value) * 1000) / 10 : null, improved: good,
      series: vals.map(function (v) { return v.Value; }) };
  }).sort(function (a, b) { return (a.ProjectName || '') < (b.ProjectName || '') ? -1 : 1; });

  var mentors = DB.all('DB_Mentors');
  var byMentor = mentors.map(function (mm) {
    var r = due.filter(function (x) { return x.MentorID === mm.MentorID; });
    var o = occ.filter(function (x) { return x.MentorID === mm.MentorID; });
    return { MentorID: mm.MentorID, MentorName: mm.MentorName, projects: projects.filter(function (p) { return p.MentorID === mm.MentorID; }).length,
      sessions: sessions.filter(function (s) { return s.MentorID === mm.MentorID; }).length,
      completionRate: rate_(r.filter(function (x) { return x.IsCompleted === C.YES; }).length, r.length),
      routineAdherence: rate_(o.filter(function (x) { return x.IsDone === C.YES; }).length, o.filter(function (x) { return x.IsPlanned === C.YES; }).length) };
  }).filter(function (x) { return x.projects || x.sessions; });

  return { filters: F, metrics: m, barriers: Object.keys(barriers).map(function (k) { return { name: k, count: barriers[k] }; }).sort(function (a, b) { return b.count - a.count; }),
    topProblems: topProblems, topStrategies: topStrategies, topCauses: topCauses.slice(0, 10), performance: perf, byMentor: byMentor,
    rounds: uniq_(DB.all('DB_Projects').map(function (p) { return str_(p.Round); })) };
}

/**
 * What stands behind one number of «جودة عملية المنتورينج»: the rows it counts (owner, mentor, session, task, status…)
 * and a breakdown by status, so a click on a tile shows e.g. the stalled, carried-forward and completed tasks.
 */
function dashDetail_(key, X) {
  var P = index_(DB.all('DB_Projects'), 'ProjectID'), M = {}, A = index_(DB.all('DB_TaskAssignments'), 'AssignmentID'), RA = index_(DB.all('DB_RoutineAssignments'), 'RAID');
  DB.all('DB_Mentors').forEach(function (m) { M[m.MentorID] = m.MentorName; });
  var own = function (pid) { var p = P[pid] || {}; return str_(p.OwnerName || p.ProjectName || pid); };
  var cols, rows, group = '';
  var rev = function (list, flag) { cols = ['صاحب المشروع', 'المنتور', 'الجلسة', 'التاريخ', 'المهمة', 'الحالة', 'القرار', 'ملاحظة'].concat(flag ? [flag.label] : []);
    rows = list.map(function (r) { return [own(r.ProjectID), M[r.MentorID] || '', r.SessionNo, r.ReviewDate, str_((A[r.AssignmentID] || {}).TaskName) || r.TaskID, r.Status, r.Decision,
      str_(r.ImplementationNote || r.BarrierNote || r.BarrierCategories).slice(0, 140)].concat(flag ? [flag.fn(r) ? 'نعم' : 'لا'] : []); }); group = 'الحالة'; };
  switch (key) {
    case 'activeProjects':
      cols = ['صاحب المشروع', 'المنتور', 'الدورة', 'المجال', 'القرية'];
      rows = X.projects.filter(function (p) { return p.Status === 'نشط'; }).map(function (p) { return [own(p.ProjectID), M[p.MentorID] || '', p.Round, p.BusinessType, p.Location]; }); group = 'المنتور'; break;
    case 'sessions':
      cols = ['صاحب المشروع', 'المنتور', 'الجلسة', 'التاريخ', 'الدورة'];
      rows = X.sessions.map(function (s) { return [own(s.ProjectID), M[s.MentorID] || '', s.SessionNo, s.SessionDate, s.Round]; }); group = 'الجلسة'; break;
    case 'tasksAssigned':
      cols = ['صاحب المشروع', 'المنتور', 'الجلسة', 'تاريخ الإسناد', 'المهمة', 'الحالة الحالية', 'آخر قرار', 'الموعد'];
      rows = X.asg.map(function (a) { return [own(a.ProjectID), M[a.MentorID] || '', a.SessionNo, a.AssignedDate, a.TaskName, a.CurrentStatus || 'جديدة', a.CurrentDecision, a.CurrentDeadline]; }); group = 'الحالة الحالية'; break;
    case 'completed': rev(X.completed); break;
    case 'partial': rev(X.revs.filter(function (r) { return r.Status === C.ST_PART; })); break;
    case 'notImplemented': rev(X.revs.filter(function (r) { return r.Status === C.ST_NOT || r.Status === C.ST_BLOCK; })); break;
    case 'carriedForward': rev(X.revs.filter(function (r) { return r.Decision === C.DEC_CARRY; })); break;
    case 'completionRate': rev(X.due, { label: 'اكتملت', fn: function (r) { return r.IsCompleted === C.YES; } }); group = 'اكتملت'; break;
    case 'evidenceCoverage': rev(X.completed, { label: 'بدليل', fn: function (r) { return r.HasEvidence === C.YES; } }); group = 'بدليل'; break;
    case 'outcomeCoverage': rev(X.revs.filter(function (r) { return r.OutcomeDue === C.YES; }), { label: 'سُجلت النتيجة', fn: function (r) { return r.OutcomeRecorded === C.YES; } }); group = 'سُجلت النتيجة'; break;
    case 'routineAdherence':
      cols = ['صاحب المشروع', 'المنتور', 'الجلسة', 'الروتين', 'الموعد', 'الحالة', 'نُفذ'];
      rows = X.occ.filter(function (o) { return o.IsPlanned === C.YES; }).map(function (o) { return [own(o.ProjectID), M[o.MentorID] || '', o.SessionNo, str_((RA[o.RAID] || {}).RoutineName) || o.RoutineID, o.PeriodLabel || o.DueDate, o.Status, o.IsDone === C.YES ? 'نعم' : 'لا']; }); group = 'الحالة'; break;
    default: throw AppError('مؤشر غير معروف');
  }
  var gi = cols.indexOf(group), counts = {};
  if (gi >= 0) rows.forEach(function (r) { var k = str_(r[gi]) || '—'; counts[k] = (counts[k] || 0) + 1; });
  rows.sort(function (a, b) { return String(b[3] || '').localeCompare(String(a[3] || '')); });
  return { key: key, cols: cols, rows: rows, group: group, counts: Object.keys(counts).map(function (k) { return { name: k, count: counts[k] }; }).sort(function (a, b) { return b.count - a.count; }) };
}

/* ------------------------------------------------------------------ integrity */
function apiIntegrityCheck() {
  var issues = [];
  var dupCheck = function (t, k) { var s = {}; DB.all(t).forEach(function (r) { if (s[r[k]]) issues.push(t + ': معرف مكرر ' + r[k]); s[r[k]] = 1; }); };
  DB_TABLES.forEach(function (t) { dupCheck(t, SCHEMA[t][0]); });
  var asg = DB.all('DB_TaskAssignments'), asgI = index_(asg, 'AssignmentID');
  var revs = DB.all('DB_TaskReviews');
  revs.forEach(function (r) { if (!asgI[r.AssignmentID]) issues.push('مراجعة بدون تكليف: ' + r.ReviewID); });
  var lastRev = {};
  revs.forEach(function (r) { if (!lastRev[r.AssignmentID] || +r.SessionNo > +lastRev[r.AssignmentID].SessionNo) lastRev[r.AssignmentID] = r; });
  asg.forEach(function (a) {
    var l = lastRev[a.AssignmentID];
    var shouldOpen = !l || C.CLOSING_DECISIONS.indexOf(l.Decision) < 0;
    if ((a.IsOpen === C.YES) !== shouldOpen) issues.push('حالة الفتح لا تطابق آخر قرار: ' + a.AssignmentID);
  });
  var open = {};
  asg.filter(function (a) { return a.IsOpen === C.YES && a.TaskID !== 'CUSTOM'; }).forEach(function (a) {
    var k = a.ProjectID + '|' + a.TaskID; if (open[k]) issues.push('مهمة مفتوحة مكررة لنفس المشروع: ' + a.TaskID + ' (' + a.ProjectID + ')'); open[k] = 1; });
  var act = {};
  DB.all('DB_RoutineAssignments').filter(function (r) { return r.Status !== C.RS_ENDED; }).forEach(function (r) {
    // routines written by hand all carry the id CUSTOM: two of them are the same routine only when the name is the same
    var own = r.RoutineID === 'CUSTOM', k = r.ProjectID + '|' + r.RoutineID + (own ? '|' + normAr_(r.RoutineName) : '');
    if (act[k]) issues.push('روتين مكرر غير منتهٍ: ' + (own ? '«' + str_(r.RoutineName) + '»' : r.RoutineID) + ' (' + r.ProjectID + ')'); act[k] = 1; });
  var sn = {};
  DB.all('DB_Sessions').forEach(function (s) { var k = s.ProjectID + '|' + s.SessionNo; if (sn[k]) issues.push('رقم جلسة مكرر: ' + k); sn[k] = 1; });
  var occK = {};
  DB.all('DB_RoutineOccurrences').forEach(function (o) { var k = o.RAID + '|' + o.DueDate + '|' + o.PeriodLabel; if (occK[k]) issues.push('تكرار روتين مسجل مرتين: ' + k); occK[k] = 1; });
  var projs = index_(DB.all('DB_Projects'), 'ProjectID');
  ['DB_Sessions', 'DB_TaskAssignments', 'DB_TaskReviews', 'DB_RoutineAssignments', 'DB_RoutineOccurrences', 'DB_KPIValues'].forEach(function (t) {
    DB.all(t).forEach(function (r) { var p = projs[r.ProjectID]; if (!p) issues.push(t + ': مشروع غير موجود ' + r.ProjectID);
      else if (p.DataType !== r.DataType) issues.push(t + ': نوع البيانات لا يطابق المشروع ' + r[SCHEMA[t][0]]); });
  });
  return { ok: issues.length === 0, issues: issues, checkedAt: DB.now() };
}

/* ------------------------------------------------------------------ API dispatcher */

/** All saved sessions across projects (records screen): search, filter and print. */
/** The list reads only the light columns: a session's saved page (DraftJSON) and its undo record are large, and reading them for every session
 *  took the server to its CPU limit. Whether an old save can really be edited is checked again when «تعديل الجلسة» is pressed. */
function apiListSessions(opts) {
  opts = opts || {};
  var L = lib_();
  var projects = index_(DB.all('DB_Projects'), 'ProjectID'), mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var tasks = group_(DB.all('DB_TaskAssignments'), 'SessionID'), all = DB.all('DB_Sessions'), top = {};
  all.forEach(function (s) { top[s.ProjectID] = Math.max(top[s.ProjectID] || 0, +s.SessionNo || 0); });
  return all.filter(function (s) {
    return (s.Status === C.SES_SAVED || s.Status === C.SES_DRAFT) && (opts.includeTest || s.DataType !== C.TEST) &&
      (!opts.mentorId || s.MentorID === opts.mentorId);
  }).map(function (s) {
    var draft = s.Status === C.SES_DRAFT, p = projects[s.ProjectID] || {};
    return { SessionID: s.SessionID, ProjectID: s.ProjectID, SessionNo: s.SessionNo, SessionDate: s.SessionDate, PlanEnd: s.PlanEnd,
      OwnerName: p.OwnerName || '', ProjectName: p.ProjectName || '', Governorate: p.Governorate || '', Location: p.Location || '',
      MentorID: s.MentorID, MentorName: (mentors[s.MentorID] || {}).MentorName || '',
      ProblemName: (function (pid) { return pid ? (L.problem[pid] || {}).ProblemName || '' : ''; })(s.FocusProblemID),
      NewTasks: (tasks[s.SessionID] || []).length, MentorSummary: s.MentorSummary || '',
      DataType: s.DataType, SavedAt: s.SavedAt, IsDraft: draft, IsReopened: draft && !!str_(s.ReopenedAt), CanEdit: !draft && (+s.SessionNo || 0) >= top[s.ProjectID],
      // when it was last saved: the save itself, or the latest draft save
      LastSaved: str_(draft ? (s.UpdatedAt || s.CreatedAt) : (s.SavedAt || s.UpdatedAt)) };
  }).sort(function (a, b) { return String(b.LastSaved).localeCompare(String(a.LastSaved)) || String(b.SessionDate).localeCompare(String(a.SessionDate)); });
}

/** Several session sheets in one printable document (each starts on a new page). */
function apiSessionSheetsHtml(sessionIds) {
  sessionIds = (sessionIds || []).slice(0, 40);
  if (!sessionIds.length) throw AppError('اختر جلسة واحدة على الأقل');
  var head = '', bodies = [];
  sessionIds.forEach(function (sid) {
    var h = apiSessionSheetHtml(sid, true);
    var bi = h.indexOf('<body>'), be = h.lastIndexOf('</body>');
    if (!head) head = h.slice(0, bi);
    bodies.push(h.slice(bi + 6, be));
  });
  return head.replace('</style>', '.sheetbreak{break-before:page;page-break-before:always}</style>') + '<body>' +
    bodies.map(function (b, i) { return i ? '<div class="sheetbreak">' + b + '</div>' : b; }).join('') + '</body></html>';
}

var API_ = { bootstrap: apiBootstrap, listProjects: apiListProjects, createProject: apiCreateProject, createMentor: apiCreateMentor, mentorsAdmin: apiMentorsAdmin, saveMentor: apiSaveMentor, setMentorDay: apiSetMentorDay, setMentorStar: apiSetMentorStar, deleteMentor: apiDeleteMentor, restoreMentor: apiRestoreMentor, setCoachStar: apiSetCoachStar,
  journey: apiProjectFile, startSession: apiStartSession, saveDraft: apiSaveDraft, getDraft: apiGetDraft, discardDraft: apiDiscardDraft, deleteSession: apiDeleteSession,
  suggest: apiSuggest, finalize: apiFinalizeOrEdit, plan: apiGetPlan, planHtml: apiPlanHtml, planText: apiPlanText,
  sessionSheet: apiSessionSheet, sessionSheetHtml: apiSessionSheetHtml, blankSheetHtml: apiBlankSheetHtml, listSessions: apiListSessions, reopenSession: apiReopenSession, undoEdit: apiUndoEdit, sessionLog: apiSessionLog, restoreSessionVersion: apiRestoreSessionVersion, coachNotes: apiCoachNotes, importCoachNotes: apiImportCoachNotes, replyCoachNote: apiReplyCoachNote, markCoachReplies: apiMarkCoachReplies, coachSaveReply: apiCoachSaveReply, movePage: apiMovePage, setGuidanceDay: apiSetGuidanceDay, setChainRole: apiSetChainRole, saveBaseline: apiSaveBaseline, netMatches: apiNetMatches, saveNetItems: apiSaveNetItems, addNetLink: apiAddNetLink, updateNetLink: apiUpdateNetLink, deleteNetLink: apiDeleteNetLink, baselineTemplate: apiBaselineTemplate, importBaseline: apiImportBaseline, coachNames: apiCoachNames, coachHome: apiCoachHome, coachProject: apiCoachProject, coachSaveVisit: apiCoachSaveVisit, coachVisits: apiCoachVisits, reportsOverview: apiReportsOverview, today: apiToday, templates: apiTemplates, saveTemplate: apiSaveTemplate, updateTemplate: apiUpdateTemplate, deleteTemplate: apiDeleteTemplate, saveTplCat: apiSaveTplCat, plans: apiPlans, savePlans: apiSavePlans, updatePlan: apiUpdatePlan, importPlanComments: apiImportPlanComments, savePlanComment: apiSavePlanComment, deletePlanComment: apiDeletePlanComment, setPlanComment: apiSetPlanComment, extContacts: apiExtContacts, saveExtContact: apiSaveExtContact, uxTrack: apiUxTrack, feedback: apiFeedback, updateProject: apiUpdateProject, deleteProject: apiDeleteProject, rounds: apiRounds, coaches: apiCoaches, saveCoach: apiSaveCoach, setProjectCoaches: apiSetProjectCoaches, matchSettings: apiMatchSettings, saveMatchSettings: apiSaveMatchSettings, applySchedule: apiApplySchedule, distribute: apiDistribute, mentorAreas: apiMentorAreas, projectFiles: apiProjectFiles, sessionSheetsHtml: apiSessionSheetsHtml,
  dashboard: apiDashboard, integrity: apiIntegrityCheck };

function dispatch_(fn, args) {
  if (!API_[fn]) throw AppError('عملية غير معروفة: ' + fn);
  return API_[fn].apply(null, args || []);
}
