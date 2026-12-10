/**
 * Coordinator view, inside the main spreadsheet (no website needed):
 *  - «متابعة المشروعات»: one row per project — owner, mentor, how many sessions, last one, and per session its date, mentor and progress.
 *  - «سجل الجلسات»: one row per saved session, newest first, easy to filter.
 * Rebuilt after every saved session and from the menu. Read-only views: editing them changes nothing in the system.
 */
var COORD_SHEET_ = 'متابعة المشروعات';
var COORD_LOG_SHEET_ = 'سجل الجلسات';
var COORD_LATE_DAYS_ = 14;   // no session for more than this many days → «متأخر»

/** Pure data (testable): { overview: rows[][], log: rows[][], maxSessions } — headers included. */
function coordinatorData_(today) {
  var L = lib_();
  today = today || dFmt_(Date.now());
  var real = function (r) { return r.DataType !== C.TEST; };
  var mentors = index_(DB.all('DB_Mentors'), 'MentorID');
  var mName = function (id) { return id && mentors[id] ? mentors[id].MentorName : ''; };
  var projects = DB.all('DB_Projects').filter(real);
  var sessions = DB.all('DB_Sessions').filter(real);
  var saved = sessions.filter(function (s) { return s.Status === C.SES_SAVED; });
  var byProject = group_(saved, 'ProjectID');
  var drafts = {}; sessions.forEach(function (s) { if (s.Status === C.SES_DRAFT) drafts[s.ProjectID] = s; });
  var files = {}; DB.all('DB_Evidence').forEach(function (e) { if (e.EvidenceType === 'ملف مرفوع') files[e.SessionID] = (files[e.SessionID] || 0) + 1; });
  var reviews = group_(DB.all('DB_TaskReviews').filter(real), 'SessionID');
  var occs = group_(DB.all('DB_RoutineOccurrences').filter(real), 'SessionID');
  var asg = group_(DB.all('DB_TaskAssignments').filter(real), 'SessionID');

  /** What happened in one session, in figures. */
  function stats(s) {
    var rv = (reviews[s.SessionID] || []).filter(function (r) { return r.CountsAsDue !== C.NO; });
    var done = rv.filter(function (r) { return r.Status === C.ST_DONE; }).length;
    var oc = (occs[s.SessionID] || []).filter(function (o) { return o.IsPlanned !== C.NO && o.Status !== C.OCC_NA; });
    var odone = oc.filter(function (o) { return o.Status === C.OCC_DONE; }).length;
    var p = L.problem[s.FocusProblemID];
    var newTasks = (asg[s.SessionID] || []).length;
    return { prevDue: rv.length, prevDone: done, rDue: oc.length, rDone: odone, focus: p ? p.ProblemName : '', newTasks: newTasks,
      newNames: (asg[s.SessionID] || []).map(function (a) { return a.TaskName; }) };
  }
  function progressText(s, st) {
    var parts = [];
    if (+s.SessionNo === 1) parts.push('جلسة أولى');
    if (st.prevDue) parts.push('أُنجزت ' + st.prevDone + ' من ' + st.prevDue + ' مهام');
    if (st.rDue) parts.push('الروتين ' + st.rDone + ' من ' + st.rDue);
    if (st.focus) parts.push('التركيز: ' + st.focus);
    parts.push('مهام جديدة: ' + st.newTasks);
    return parts.join(' · ');
  }

  var maxS = 4;
  Object.keys(byProject).forEach(function (k) { byProject[k].sort(function (a, b) { return a.SessionNo - b.SessionNo; }); maxS = Math.max(maxS, byProject[k].length); });

  var head = ['صاحب المشروع', 'اسم المشروع', 'المجال', 'القرية', 'الدورة', 'المنتور الحالي', 'عدد الجلسات', 'آخر جلسة', 'أيام منذ آخر جلسة',
    'إنجاز المهام', 'الالتزام بالروتين', 'الحالة'];
  for (var i = 1; i <= maxS; i++) head.push('جلسة ' + i + ' — التاريخ', 'جلسة ' + i + ' — المنتور', 'جلسة ' + i + ' — التطور');
  var overview = [head];
  var log = [['تاريخ الجلسة', 'صاحب المشروع', 'اسم المشروع', 'الدورة', 'رقم الجلسة', 'المنتور', 'المهام السابقة المنجزة', 'الالتزام بالروتين',
    'المشكلة محل التركيز', 'المهام الجديدة', 'رأي المنتور في المشروع', 'ملفات مرفوعة']];

  projects.slice().sort(function (a, b) {
    return String(mName(a.MentorID)).localeCompare(String(mName(b.MentorID)), 'ar') || String(a.OwnerName).localeCompare(String(b.OwnerName), 'ar');
  }).forEach(function (p) {
    var ss = byProject[p.ProjectID] || [], last = ss[ss.length - 1];
    var tDue = 0, tDone = 0, rDue = 0, rDone = 0, cells = [];
    ss.forEach(function (s) {
      var st = stats(s);
      tDue += st.prevDue; tDone += st.prevDone; rDue += st.rDue; rDone += st.rDone;
      cells.push(s.SessionDate, mName(s.MentorID), progressText(s, st));
      log.push([s.SessionDate, p.OwnerName, p.ProjectName, p.Round, +s.SessionNo, mName(s.MentorID),
        st.prevDue ? st.prevDone + ' من ' + st.prevDue : '—', st.rDue ? st.rDone + ' من ' + st.rDue : '—',
        st.focus, st.newNames.join('، '), str_(s.MentorSummary), files[s.SessionID] || '']);
    });
    while (cells.length < maxS * 3) cells.push('');
    var days = last ? dDiff_(last.SessionDate, today) : '';
    var status = drafts[p.ProjectID] ? 'جلسة مفتوحة لم تُحفظ' : !last ? 'لم تبدأ' : days > COORD_LATE_DAYS_ ? 'متأخر' : 'منتظم';
    overview.push([p.OwnerName, p.ProjectName, p.BusinessType, p.Location, p.Round, mName(p.MentorID), ss.length, last ? last.SessionDate : '',
      days, tDue ? Math.round(tDone / tDue * 100) / 100 : '', rDue ? Math.round(rDone / rDue * 100) / 100 : '', status].concat(cells));
  });
  log = [log[0]].concat(log.slice(1).sort(function (a, b) { return String(b[0]).localeCompare(String(a[0])) || String(a[1]).localeCompare(String(b[1]), 'ar'); }));
  return { overview: overview, log: log, maxSessions: maxS };
}

/** Writes both views into the spreadsheet (Apps Script only). */
function refreshCoordinatorSheets_() {
  if (typeof SpreadsheetApp === 'undefined') return;
  var d = coordinatorData_(), ss = getSpreadsheet_();
  coordWrite_(ss, COORD_SHEET_, d.overview, function (sh, n) {
    sh.getRange(2, 10, Math.max(1, n - 1), 2).setNumberFormat('0%');
    sh.setColumnWidth(1, 170); sh.setColumnWidth(2, 160); sh.setColumnWidth(6, 120); sh.setColumnWidth(12, 150);
    for (var i = 0; i < d.maxSessions; i++) { sh.setColumnWidth(13 + i * 3, 95); sh.setColumnWidth(14 + i * 3, 110); sh.setColumnWidth(15 + i * 3, 320); }
    sh.setFrozenColumns(1);
    var st = sh.getRange(2, 12, Math.max(1, n - 1), 1);
    var rules = [['متأخر', '#f6d5d7'], ['منتظم', '#d9efe0'], ['لم تبدأ', '#eeeeee'], ['جلسة مفتوحة لم تُحفظ', '#fff2cc']].map(function (x) {
      return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(x[0]).setBackground(x[1]).setRanges([st]).build(); });
    sh.setConditionalFormatRules(rules);
  });
  coordWrite_(ss, COORD_LOG_SHEET_, d.log, function (sh) {
    sh.setColumnWidth(2, 170); sh.setColumnWidth(3, 160); sh.setColumnWidth(9, 220); sh.setColumnWidth(10, 280); sh.setColumnWidth(11, 320);
  });
}
function coordWrite_(ss, name, rows, style) {
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name, 0); sh.setRightToLeft(true); }
  sh.clear();
  if (sh.getFilter()) sh.getFilter().remove();
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows).setVerticalAlignment('top').setWrap(true);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold').setFontColor('#ffffff').setBackground('#b72b35').setVerticalAlignment('middle');
  sh.setFrozenRows(1);
  sh.getRange(1, 1, rows.length, rows[0].length).createFilter();
  style(sh, rows.length);
  sh.getRange(1, rows[0].length + 1).setValue('آخر تحديث: ' + Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd HH:mm')).setFontColor('#888888');
}
/** Menu: «تحديث شيت المتابعة». */
function menuRefreshCoordinator() {
  useSheets_();
  refreshCoordinatorSheets_();
  SpreadsheetApp.getActive().toast('تم تحديث «' + COORD_SHEET_ + '» و«' + COORD_LOG_SHEET_ + '»', 'أثر', 5);
}
