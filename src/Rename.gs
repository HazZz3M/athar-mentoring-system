/**
 * One-off: project codes and rounds from the attendance sheet (Attendance_R_02AS).
 * Every cell of every DB_ table that holds an old code (a ProjectID, a SessionID «<code>-S01», text inside the saved
 * page / undo data, the history) gets the new code; the Round of each listed project is set in all of its rows.
 * The owners' Drive folders («name — code») and their FF_ script properties follow.
 * Guarded by a token and run once (RENAME_ATT_DONE); dryRun reports what would change without writing.
 */
var RENAME_TOKEN_ = 'att-r02as-7f3c91';

function renameIdsInText_(s, map) {
  return String(s).replace(/R4G_AS(\d{3})(?!\d)/g, function (m) { return map[m] || m; });
}

function apiRenameProjects(o) {
  o = o || {};
  if (o.token !== RENAME_TOKEN_) throw AppError('غير مسموح.');
  var P = PropertiesService.getScriptProperties();
  if (!o.dryRun && P.getProperty('RENAME_ATT_DONE')) throw AppError('تم التنفيذ من قبل: ' + P.getProperty('RENAME_ATT_DONE'));
  var map = o.map || {}, rounds = o.rounds || {};   // map: old → new code; rounds: old code → round
  var olds = Object.keys(map), news = {};
  olds.forEach(function (k) { if (!/^R4G_AS\d{3}$/.test(k)) throw AppError('كود قديم غير صالح: ' + k);
    var n = map[k]; if (news[n]) throw AppError('كود جديد مكرر: ' + n); news[n] = k; });
  var ss = getSpreadsheet_();
  return DB.withLock(function () {
    var report = { tables: {}, drafts: [], cells: 0 };
    var pRows = DB.all('DB_Projects'), have = {};
    pRows.forEach(function (p) { have[p.ProjectID] = 1; });
    olds.forEach(function (k) { if (!have[k]) throw AppError('مشروع غير موجود: ' + k); });
    Object.keys(news).forEach(function (n) { if (have[n]) throw AppError('الكود الجديد مستخدم بالفعل: ' + n); });
    DB.all('DB_Sessions').forEach(function (s) {
      if (s.Status !== C.SES_SAVED && map[s.ProjectID]) report.drafts.push({ id: s.SessionID, status: s.Status, updated: s.UpdatedAt || s.CreatedAt });
    });
    DB_TABLES.forEach(function (t) {
      var sh = ss.getSheetByName(t); if (!sh) return;
      var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
      if (lastRow <= SHEETDB_HEADER_ROWS) return;
      var keys = sh.getRange(SHEETDB_HEADER_ROWS, 1, 1, lastCol).getValues()[0].map(function (k) { return String(k).trim(); });
      var data = sh.getRange(SHEETDB_HEADER_ROWS + 1, 1, lastRow - SHEETDB_HEADER_ROWS, lastCol).getValues();
      var pidCol = keys.indexOf('ProjectID'), rCol = keys.indexOf('Round'), changed = {}, n = 0;
      data.forEach(function (row, i) {
        var pid = pidCol >= 0 ? String(row[pidCol]) : '';
        row.forEach(function (v, j) {
          if (typeof v !== 'string' || v.indexOf('R4G_AS') < 0) return;
          var nv = renameIdsInText_(v, map);
          if (nv !== v) { row[j] = nv; (changed[j] = changed[j] || {})[i] = 1; n++; }
        });
        if (rCol >= 0 && pid && rounds[pid] && String(row[rCol]) !== rounds[pid]) { row[rCol] = rounds[pid]; (changed[rCol] = changed[rCol] || {})[i] = 1; n++; }
      });
      report.tables[t] = { cells: n, columns: Object.keys(changed).map(function (j) { return keys[j] + ':' + Object.keys(changed[j]).length; }) };
      report.cells += n;
      if (o.dryRun || !n) return;
      // write only the changed cells, in runs of consecutive rows per column (other cells are never rewritten)
      Object.keys(changed).forEach(function (j) {
        var rows = Object.keys(changed[j]).map(Number).sort(function (a, b) { return a - b; }), k = 0;
        while (k < rows.length) {
          var st = rows[k], en = st; while (k + 1 < rows.length && rows[k + 1] === en + 1) { k++; en = rows[k]; }
          var vals = []; for (var r = st; r <= en; r++) vals.push([data[r][j]]);
          sh.getRange(SHEETDB_HEADER_ROWS + 1 + st, Number(j) + 1, vals.length, 1).setValues(vals);
          k++;
        }
      });
    });
    // Drive: owner folders «name — code» and the remembered folder ids
    var drive = { renamed: 0, props: 0 };
    try {
      var root = filesRoot_(), it = root.getFolders();
      while (it.hasNext()) {
        var f = it.next(), nm = f.getName(), m = nm.match(/ — (R4G_AS\d{3})$/);
        if (m && map[m[1]]) { if (!o.dryRun) f.setName(nm.slice(0, -m[1].length) + map[m[1]]); drive.renamed++; }
      }
      olds.forEach(function (k) {
        var id = P.getProperty('FF_' + k); if (!id) return;
        drive.props++;
        if (!o.dryRun) { P.setProperty('FF_' + map[k], id); P.deleteProperty('FF_' + k); }
      });
    } catch (e) { drive.error = String(e && e.message || e); }
    report.drive = drive;
    if (!o.dryRun) {
      DB.invalidate();
      var gen = nextId_('DB_SessionHistory', 'LogID', 'LOG-', 6);
      DB.insert('DB_SessionHistory', olds.map(function (k) {
        return log_(gen, map[k], '', 'تعديل كود المشروع', 'Project', map[k], 'الكود السابق: ' + k.replace('R4G_', '') + (rounds[k] ? ' — الدورة: ' + rounds[k] : ''), C.REAL);
      }));
      P.setProperty('RENAME_ATT_DONE', DB.now() + ' — ' + olds.length + ' مشروع');
    }
    return report;
  });
}

/**
 * Pages opened before the rename still send the old codes (a project, its sessions): every call's arguments are read
 * through this map (old → new), built once from the history rows the rename wrote and kept in the script properties.
 */
var RENAME_ALIAS_ = null;
function renameAlias_() {
  if (RENAME_ALIAS_) return RENAME_ALIAS_;
  var P = PropertiesService.getScriptProperties(), raw = P.getProperty('RENAME_ALIAS');
  if (raw) { try { return (RENAME_ALIAS_ = JSON.parse(raw)); } catch (e) { /* rebuild */ } }
  if (!P.getProperty('RENAME_ATT_DONE')) return (RENAME_ALIAS_ = {});
  var map = {};
  DB.all('DB_SessionHistory').forEach(function (r) {
    if (r.Action !== 'تعديل كود المشروع') return;
    var m = /AS(\d{3})/.exec(str_(r.Details)); if (m) map['R4G_AS' + m[1]] = str_(r.EntityID);
  });
  try { P.setProperty('RENAME_ALIAS', JSON.stringify(map)); } catch (e) { console.warn('alias not kept', e); }
  return (RENAME_ALIAS_ = map);
}
function aliasArgs_(fn, argsJson) {
  if (!argsJson || fn === 'renameProjects' || !/R4G_AS\d{3}(?!\d)/.test(argsJson)) return argsJson;
  var map = renameAlias_(); if (!Object.keys(map).length) return argsJson;
  return renameIdsInText_(argsJson, map);
}

/** Read-only check: for every session, the new tasks on its saved page vs the tasks actually written (finds tasks that went missing). */
function apiTaskAudit() {
  var asg = DB.all('DB_TaskAssignments'), bySes = {};
  asg.forEach(function (a) { if (a.Origin === 'جديدة' || a.Origin === 'مخصصة' || !a.ParentAssignmentID) (bySes[a.SessionID] = bySes[a.SessionID] || []).push(a); });
  var P = index_(DB.all('DB_Projects'), 'ProjectID'), out = [];
  DB.all('DB_Sessions').forEach(function (s) {
    var d = null; try { d = s.DraftJSON ? JSON.parse(s.DraftJSON) : null; } catch (e) { d = null; }
    var want = d && d.newTasks ? d.newTasks.length : null, got = (bySes[s.SessionID] || []).length;
    if (s.Status === C.SES_SAVED ? (want !== null && want !== got) || num_(s.NewTasksCount) !== got : (want || 0) > 0)
      out.push({ sid: s.SessionID, owner: str_((P[s.ProjectID] || {}).OwnerName), status: s.Status, onPage: want, counted: s.NewTasksCount, written: got,
        names: d && d.newTasks ? d.newTasks.map(function (t) { return t.TaskID === 'CUSTOM' ? 'يدوية: ' + str_(t.TaskName) : t.TaskID; }) : [], updated: s.UpdatedAt || s.SavedAt });
  });
  return out;
}
