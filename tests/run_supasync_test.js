/* supaApply_: changes from Supabase written into a sheet (update in place, new rows at the end, removed rows deleted). */
const fs = require('fs'), vm = require('vm'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
function fakeSheet(rows) {   // rows: 2D array including header rows
  const R = rows.map(r => r.slice());
  return { R,
    getLastRow: () => R.length, getLastColumn: () => Math.max(...R.map(r => r.length)),
    getRange: (r, c, nr, nc) => ({
      getValues: () => R.slice(r - 1, r - 1 + (nr || 1)).map(x => { const o = []; for (let j = 0; j < (nc || 1); j++) o.push(x[c - 1 + j] === undefined ? '' : x[c - 1 + j]); return o; }),
      getDisplayValues() { return this.getValues().map(x => x.map(v => v instanceof Date ? v.toISOString().slice(0, 10) : String(v))); },
      setValues: vals => { vals.forEach((v, i) => { R[r - 1 + i] = R[r - 1 + i] || []; v.forEach((x, j) => { R[r - 1 + i][c - 1 + j] = x; }); }); },
      setNumberFormat() { return this; } }),
    deleteRow: n => { R.splice(n - 1, 1); } };
}
const X = { console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN };
vm.createContext(X);
for (const f of ['Schema.gs', 'Core.gs', 'SheetDb.gs', 'SupaSync.gs']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), X, { filename: f });
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL:', m); } };
const keys = X.SCHEMA.DB_Mentors;
const sh = fakeSheet([keys.map(k => 'label'), keys, ['M-001', 'منار', '', '', 'نعم', 'فعلي', '2026-11-01 10:00'], ['M-002', 'عز', '', '', 'نعم', 'فعلي', ''], ['M-003', 'ندى', '', '', 'نعم', 'فعلي', '']]);
const ss = { getSheetByName: n => (n === 'DB_Mentors' ? sh : null) };
X.getSpreadsheet_ = () => ss;
X.__ch = [
  { tbl: 'DB_Mentors', pk: 'M-002', data: { MentorID: 'M-002', MentorName: 'عز أمين', Active: 'نعم', DataType: 'فعلي' }, deleted: false },
  { tbl: 'DB_Mentors', pk: 'M-004', data: { MentorID: 'M-004', MentorName: 'جديد', Active: 'نعم', DataType: 'فعلي' }, deleted: false },
  { tbl: 'DB_Mentors', pk: 'M-005', data: { MentorID: 'M-005', MentorName: 'جديد 2', Active: 'نعم', DataType: 'فعلي' }, deleted: false },
  { tbl: 'DB_Mentors', pk: 'M-005', data: { MentorID: 'M-005', MentorName: 'جديد 2 معدّل', Active: 'نعم', DataType: 'فعلي' }, deleted: false },
  { tbl: 'DB_Mentors', pk: 'M-003', deleted: true }];
vm.runInContext("supaApply_(getSpreadsheet_(), 'DB_Mentors', __ch)", X);
const ids = sh.R.slice(2).map(r => r[0] + ':' + r[1]);
ok(JSON.stringify(ids) === JSON.stringify(['M-001:منار', 'M-002:عز أمين', 'M-004:جديد', 'M-005:جديد 2 معدّل']), 'updated in place, new rows added once, removed row deleted: ' + ids.join(', '));
ok(sh.R[2][6] === '2026-11-01 10:00', 'untouched row stays');
console.log(`SUPASYNC RESULT: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
