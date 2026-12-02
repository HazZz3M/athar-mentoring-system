/* The printed sheet «خطتك لحد الجلسة الجاية», the blank template, records, and sessions now that the
   routines checklist and the roadmap library are gone from the system. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const lib = JSON.parse(fs.readFileSync(path.join(__dirname, 'library.json'), 'utf8'));
const X = { console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN };
vm.createContext(X);
for (const f of ['Schema.gs', 'Core.gs', 'TestData.gs', 'Assets.gs']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), X, { filename: f });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'MemoryDb.js'), 'utf8'), X, { filename: 'MemoryDb.js' });
X.DB = X.MemoryDb(JSON.parse(JSON.stringify(lib)), { clock: () => new Date('2026-11-16T10:00:00Z') });
const run = code => vm.runInContext(code, X);
const J = v => JSON.stringify(v);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL:', m); } };
const text = h => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/src="data:[^"]*"/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const esc = t => run(`esc_(${J(t)})`);

console.log('== Checklist and roadmap are gone');
const L = run('lib_()');
ok(!L.checklist && !L.checkItem, 'library has no checklist');
ok(!L.roadmap && !Object.keys(L.routine).some(id => /^RM-/.test(id)), 'the practical tasks list is gone too: only library routines');
ok(!run('SCHEMA').DB_ChecklistScores && run('DB_TABLES').indexOf('DB_ChecklistScores') < 0 && run('SCHEMA').DB_Projects.indexOf('ProjectMode') < 0 &&
  run('SCHEMA').DB_Sessions.indexOf('ChecklistScorePct') < 0 && run('SCHEMA').DB_RoutineAssignments.indexOf('RoadmapCode') < 0, 'schema has no checklist / roadmap tables or columns');
const boot = run('apiBootstrap({})');
ok(!('LIB_RoadmapTasks' in boot.library) && !('LIB_RoadmapChecklist' in boot.library) && !boot.constants.checklistValues && !boot.constants.roadmapGovs, 'bootstrap sends nothing about the checklist or the task list');
const code = ['Core.gs', 'Code.gs', 'Index.html'].map(f => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
ok(!/checklist|roadmap|isRoadmap|ProjectMode|projectMode|RoadmapCode|IsTaskList/i.test(code.replace('delete d.checklist;delete d.projectMode;', '')), 'no checklist / project-type code left in the server or the page');

console.log('== Sessions save without any checklist (Assiut project too)');
const mentor = run(`apiCreateMentor({MentorName:'منار محمود'})`);
const pA = run(`apiCreateProject({ProjectName:'دواجن',OwnerName:'سهير حسين',BusinessType:'دواجن',MentorID:'${mentor.MentorID}',Governorate:'أسيوط',Round:'R',StartDate:'2026-10-01'})`);
X.DB.tables.DB_Projects.find(p => p.ProjectID === pA.ProjectID).ProjectName = '';   // like the projects pasted into the sheet: owner name only
const c1 = run(`apiStartSession('${pA.ProjectID}','','2026-10-05')`);
ok(!('isRoadmap' in c1) && !('checklistItems' in c1), 'session context has no checklist');
const tasks = L.LIB_Actions.filter(a => a.ProblemID === 'P-FN01').slice(0, 2).map(a => ({ TaskID: a.TaskID, Deadline: '2026-10-11' }));
const routines = L.LIB_Routines.filter(r => r.FrequencyCode === 'DAILY').slice(0, 1).concat(L.LIB_Routines.filter(r => r.FrequencyCode === 'WEEKLY').slice(0, 1));
const r1 = run(`apiFinalizeSession('${c1.session.SessionID}', ${J({ mode: 'simple', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, newTasks: tasks,
  newRoutines: [{ RoutineID: routines[0].RoutineID, WhenWhere: 'كل يوم قبل النوم' }, { RoutineID: routines[1].RoutineID }],
  checklist: [{ ItemID: 'RC-01', Value: 'لأ' }], projectMode: 'بينتج', reviews: [], routineReviews: [] })})`);
ok(r1.ok && r1.newTasks === 2 && r1.newRoutines === 2 && !('checklistPct' in r1), 'Assiut session saves; leftover checklist fields from old drafts are ignored');
ok(X.DB.tables.DB_RoutineAssignments.find(r => r.RoutineID === routines[0].RoutineID).WhenWhere === 'كل يوم قبل النوم', '«إمتى وفين» saved for an ordinary routine');

console.log('== Printed sheet «خطتك لحد الجلسة الجاية»');
const d1 = run(`apiSessionSheet('${c1.session.SessionID}')`);
ok(d1.project === 'سهير حسين' && d1.mentor === 'منار محمود' && +d1.sessionNo === 1 && d1.nextSession === '2026-10-12', 'header: project (owner name), mentor, session number, next session');
ok(d1.tasks.length === 2 && d1.tasks.every(t => t.steps.length === (L.steps[tasks[0].TaskID] ? t.steps.length : 0) || t.steps.length), 'both new tasks listed');
const h1 = run(`apiSessionSheetHtml('${c1.session.SessionID}')`), t1 = text(h1);
ok(h1.includes('خطتك لحد الجلسة الجاية') && h1.includes('برنامج جذور النمو') && h1.includes('#b72b35'), 'title, program name and the template red');
ok((h1.match(/src="data:image\/png;base64,/g) || []).length === 3, 'Athar + Save the Children logos and the drawing embedded (no outside files)');
const allSteps = tasks.flatMap(t => L.steps[t.TaskID]);
ok(allSteps.length >= 4 && allSteps.every(st => h1.includes(esc(st.Instruction)) && h1.includes(esc(st.StepTitle))), 'every library step printed in full (' + allSteps.length + ' steps)');
ok((h1.match(/<span class="cb"><\/span><div>/g) || []).length === allSteps.length, 'one small tick box per step');
ok(tasks.every(t => { const a = L.action[t.TaskID]; return t1.includes(text(esc(a.TaskName))) && (!a.Evidence || h1.includes(esc(a.Evidence))); }), 'each task name and its evidence printed');
ok((h1.match(/class="big"/g) || []).length === 2, 'one big «خلصت» box per task');
ok(['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'].every(d => h1.includes('>' + d + '<')) && (h1.match(/<td class="d">/g) || []).length === 14, 'routines: 7 day boxes each (Saturday first)');
ok(h1.includes(esc(routines[0].RoutineName)) && h1.includes('كل يوم قبل النوم') && h1.includes(esc(routines[0].FrequencyText)), 'routine name, frequency and «إمتى وفين» printed');
ok(!/[يش]-[٠-٩]|أ[سب]-[٠-٩]|TEST-|PRJ-|RM-|ASG-|RA-0|-S0\d|تشيك ليست/.test(t1), 'no internal codes, IDs or checklist on the sheet');
ok(h1.includes('>طباعة<') && !run(`apiSessionSheetHtml('${c1.session.SessionID}', true)`).includes('>طباعة<'), 'print button on screen only, not in the Drive PDF');

console.log('== Continuing tasks carry over to the next sheet');
const c2 = run(`apiStartSession('${pA.ProjectID}','','2026-10-12')`);
const revs = c2.openAssignments.map((a, i) => ({ AssignmentID: a.AssignmentID, Status: i ? 'لم تبدأ' : 'مكتملة' }));
run(`apiFinalizeSession('${c2.session.SessionID}', ${J({ mode: 'simple', planEnd: '2026-10-19', reviews: revs,
  routineReviews: c2.routines.map(r => ({ RAID: r.RAID, Decision: 'استمرار', occurrences: r.slots.map(sl => ({ DueDate: sl.DueDate, PeriodLabel: sl.PeriodLabel, Status: 'تم' })) })) })})`);
const d2 = run(`apiSessionSheet('${c2.session.SessionID}')`);
ok(d2.tasks.length === 1 && d2.tasks[0].tag === 'مكمّلة من الجلسة 1' && d2.tasks[0].deadline === '2026-10-19', 'the unfinished task is on session 2\'s sheet, marked as carried over, new deadline');
ok(d2.routines.length === 2, 'active routines stay on the sheet');
ok(d1.routines.some(r => r.name === routines[1].RoutineName && r.freq === routines[1].FrequencyText), 'a weekly routine prints with its frequency');

console.log('== Hand-written routine');
{ const pc = run(`apiCreateProject({ProjectName:'محل',OwnerName:'منى',BusinessType:'تجارة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sc = run(`apiStartSession('${pc.ProjectID}','','2026-10-05')`);
  const P = (nr) => J({ mode: 'simple', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, newTasks: [], newRoutines: nr, reviews: [], routineReviews: [] });
  let err = ''; try { run(`apiFinalizeSession('${sc.session.SessionID}', ${P([{ RoutineID: 'CUSTOM', RoutineName: '', FrequencyCode: 'DAILY' }])})`); } catch (e) { err = e.message; }
  ok(/اكتب اسم الروتين/.test(err), 'a hand-written routine needs a name');
  const rc = run(`apiFinalizeSession('${sc.session.SessionID}', ${P([{ RoutineID: 'CUSTOM', RoutineName: 'اكتب المصروف في الكشكول', FrequencyCode: 'WEEKLY', WhenWhere: 'الجمعة الصبح', CustomNote: 'بالقلم الأحمر' },
    { RoutineID: 'CUSTOM', RoutineName: 'عد الفلوس في الدرج', FrequencyCode: 'DAILY' }])})`);
  ok(rc.ok && rc.newRoutines === 2, 'two hand-written routines saved in one session');
  const ra = X.DB.tables.DB_RoutineAssignments.filter(r => r.ProjectID === pc.ProjectID);
  ok(ra.length === 2 && ra[0].RoutineID === 'CUSTOM' && ra[0].RoutineType === 'روتين مخصص' && ra[0].FrequencyCode === 'WEEKLY' && ra[0].WhenWhere === 'الجمعة الصبح', 'stored with its name, frequency and «إمتى وفين»');
  const dc = run(`apiSessionSheet('${sc.session.SessionID}')`);
  ok(dc.routines.length === 2 && dc.routines.some(r => r.name === 'اكتب المصروف في الكشكول' && r.freq === 'أسبوعي' && r.when === 'الجمعة الصبح' && r.note === 'بالقلم الأحمر'), 'printed on the sheet with frequency, when/where and note');
  const s2 = run(`apiStartSession('${pc.ProjectID}','','2026-10-12')`);
  ok(s2.routines.length === 2 && s2.routines.find(r => r.RoutineName === 'عد الفلوس في الدرج').slots.length >= 6, 'next session reviews it day by day like any routine');
}

console.log('== Blank template');
const b = run('apiBlankSheetHtml()'), tb = text(b);
ok((b.match(/class="big"/g) || []).length === 4 && (b.match(/<span class="cb"><\/span><div>/g) || []).length === 16, '4 empty tasks with 4 step boxes each');
ok((b.match(/<td class="d">/g) || []).length === 35, '5 empty routine rows × 7 days');
ok(b.includes('class="sheet blank"') && !tb.includes('سهير') && !tb.includes('منار') && (b.match(/src="data:image\/png;base64,/g) || []).length === 3, 'no data at all, same logos and layout');

console.log('== Records + several sheets at once');
const recs = run(`apiListSessions({includeTest:true})`).filter(x => x.ProjectID === pA.ProjectID);
ok(recs.length === 2 && recs[0].OwnerName === 'سهير حسين' && !('ChecklistScorePct' in recs[0]), 'records list both sessions, no checklist field');
const multi = run(`apiSessionSheetsHtml(${J(recs.map(x => x.SessionID))})`);
ok((multi.match(/<body>/g) || []).length === 1 && (multi.match(/class="sheetbreak"/g) || []).length === 1 && (multi.match(/class="sheet"/g) || []).length === 2 && multi.indexOf('class="toolbar"') < 0,
  'several sheets merge into one document, each on a new page');

console.log(`SHEET RESULT: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
