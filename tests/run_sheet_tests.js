/* The printed sheet «خطة العمل حتى الجلسة القادمة», the blank template, records, and sessions now that the
   routines checklist and the roadmap library are gone from the system. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const lib = JSON.parse(fs.readFileSync(path.join(__dirname, 'library.json'), 'utf8'));
const X = { console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN };
vm.createContext(X);
for (const f of ['Schema.gs', 'Core.gs', 'TestData.gs', 'Assets.gs', 'Coordinator.gs']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), X, { filename: f });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'MemoryDb.js'), 'utf8'), X, { filename: 'MemoryDb.js' });
X.DB = X.MemoryDb(JSON.parse(JSON.stringify(lib)), { clock: () => new Date('2026-11-16T10:00:00Z') });
const run = code => vm.runInContext(code, X);
const J = v => JSON.stringify(v);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL:', m); } };
const throws = (fn, re, msg) => { try { fn(); fail++; console.log('  ✗ FAIL (no error):', msg); } catch (e) { if (re.test(e.message)) pass++; else { fail++; console.log('  ✗ FAIL (wrong error):', msg, e.message); } } };
const text = h => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/src="data:[^"]*"/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const esc = t => run(`esc_(${J(t)})`);
const PF = { Product: 'دواجن تسمين', Market: 'الجيران', Marketing: 'واتساب', Operations: 'هي وابنها', Finance: 'غير معروف حتى الآن', Team: 'هي', Legal: 'من غير سجل', Growth: 'غير معروف حتى الآن' };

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
const r1 = run(`apiFinalizeSession('${c1.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, newTasks: tasks,
  newRoutines: [{ RoutineID: routines[0].RoutineID, WhenWhere: 'كل يوم قبل النوم' }, { RoutineID: routines[1].RoutineID }],
  checklist: [{ ItemID: 'RC-01', Value: 'لأ' }], projectMode: 'بينتج', reviews: [], routineReviews: [] })})`);
ok(r1.ok && r1.newTasks === 2 && r1.newRoutines === 2 && !('checklistPct' in r1), 'Assiut session saves; leftover checklist fields from old drafts are ignored');
ok(X.DB.tables.DB_RoutineAssignments.find(r => r.RoutineID === routines[0].RoutineID).WhenWhere === 'كل يوم قبل النوم', '«إمتى وفين» saved for an ordinary routine');


console.log('== A mentor\'s edited version of a library task (name + steps)');
{
  const pE = run(`apiCreateProject({ProjectName:'خياطة نجلاء',OwnerName:'نجلاء تعديل',BusinessType:'خياطة',MentorID:'${mentor.MentorID}',Governorate:'أسيوط',Location:'البورة',Round:'R',StartDate:'2026-10-01'})`);
  ok(run(`apiListProjects({}).filter(function(p){return p.ProjectID==='${pE.ProjectID}'})[0].Location`) === 'البورة', 'project list carries the village / centre');
  const cE = run(`apiStartSession('${pE.ProjectID}','','2026-10-05')`);
  const act = L.LIB_Actions.find(a => a.ProblemID === 'P-FN01'), other = L.LIB_Actions.filter(a => a.ProblemID === 'P-FN01')[1];
  const steps = [{ title: 'أول خطوة', text: 'اكتب كل البيع في الكشكول' }, { title: '', text: 'راجع آخر الأسبوع مع المنتور' }];
  const rE = run(`apiFinalizeSession('${cE.session.SessionID}', ${J({ profile: PF, mode: 'simple', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, reviews: [], routineReviews: [],
    newTasks: [{ TaskID: act.TaskID, Deadline: '2026-10-11', EditedName: 'دفتر البيع اليومي', EditedSteps: steps }, { TaskID: other.TaskID, Deadline: '2026-10-11' }] })})`);
  const A = X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === cE.session.SessionID);
  const ea = A.find(a => a.TaskID === act.TaskID), oa = A.find(a => a.TaskID === other.TaskID);
  ok(rE.ok && ea.TaskName === 'دفتر البيع اليومي' && ea.Origin === run('C.ORIGIN_EDITED') && /1\. أول خطوة: اكتب كل البيع/.test(ea.StepsSnapshot) && /2\. راجع آخر الأسبوع/.test(ea.StepsSnapshot), 'edited name and steps are what gets assigned');
  ok(oa.TaskName === other.TaskName && oa.Origin === 'جديدة', 'an unedited task stays as in the library');
  const sh = run(`apiSessionSheetHtml('${cE.session.SessionID}')`);
  ok(sh.includes('دفتر البيع اليومي') && sh.includes('اكتب كل البيع في الكشكول') && !sh.includes(String((L.LIB_ActionSteps.find(x => x.TaskID === act.TaskID) || {}).Instruction || '@@none')), 'the printed sheet shows the edited steps, not the library ones');
  const dr = run(`rebuildDraft_(DB.all('DB_Sessions').filter(function(x){return x.SessionID==='${cE.session.SessionID}'})[0], ${J({ ins: { DB_TaskAssignments: ['AssignmentID', A.map(a => a.AssignmentID)] } })})`);
  const nt = dr.newTasks.find(t => t.TaskID === act.TaskID);
  ok(nt && nt.EditedName === 'دفتر البيع اليومي' && nt.EditedSteps.length === 2 && nt.EditedSteps[0].title === 'أول خطوة', 'a session rebuilt for editing keeps the edit');
}

console.log('== يوم التوجيه and «توزيع المشروعات»');
{
  const pD = run(`apiCreateProject({ProjectName:'دواجن هالة',OwnerName:'هالة يوم',BusinessType:'دواجن',MentorID:'${mentor.MentorID}',Governorate:'أسيوط',Location:'ريفا',Round:'R',StartDate:'2026-10-01',GuidanceDay:'الخميس'})`);
  const lp = () => run(`apiListProjects({})`).find(p => p.ProjectID === pD.ProjectID);
  ok(lp().GuidanceDay === 'الخميس', 'a project keeps its guidance day');
  run(`apiSetGuidanceDay({projectIds:['${pD.ProjectID}'],day:'السبت'})`);
  ok(lp().GuidanceDay === 'السبت' && X.DB.tables.DB_SessionHistory.some(l => l.Action === 'تغيير يوم التوجيه' && l.Details === 'الخميس ← السبت'), 'the day can be changed (and the change is logged)');
  throws(() => run(`apiSetGuidanceDay({projectIds:['${pD.ProjectID}'],day:'يوم غلط'})`), /يوم غير معروف/, 'unknown day refused');
  ok(run('apiBootstrap({}).constants.days').length === 7, 'the page gets the list of days');
  const m2 = run(`apiCreateMentor({MentorName:'منتور توزيع'})`);
  const r = run(`apiDistribute(${J({ round: 'R9', create: [
    { OwnerName: 'سارة جديدة', Phone: '01011112222', BusinessType: 'خياطة', Location: 'البورة', Code: 'AS3-01', GuidanceDay: 'الجمعة', MentorID: m2.MentorID },
    { OwnerName: 'منى جديدة', Phone: '01033334444', BusinessType: 'دواجن', Location: 'موشا', MentorID: mentor.MentorID },
    { OwnerName: 'مكررة', Phone: '01011112222', BusinessType: 'خياطة', MentorID: m2.MentorID }],
    move: [{ ProjectID: pD.ProjectID, MentorID: m2.MentorID }] })})`);
  const P = X.DB.tables.DB_Projects, sa = P.find(p => p.ProjectID === 'R4G_AS3-01');
  ok(r.created.length === 2 && r.skipped.length === 1 && /مكررة/.test(r.skipped[0]) && r.moved === 1, 'two added, the repeated phone skipped, one moved: ' + JSON.stringify(r));
  ok(sa && sa.OwnerName === 'سارة جديدة' && sa.Round === 'R9' && sa.MentorID === m2.MentorID && sa.GuidanceDay === 'الجمعة' && sa.Governorate === 'أسيوط' && sa.Location === 'البورة', 'a new person becomes a project with the code, round, mentor, village and day');
  ok(P.find(p => p.ProjectID === pD.ProjectID).MentorID === m2.MentorID, 'an existing project moved to its new mentor');
  throws(() => run(`apiDistribute(${J({ create: [{ OwnerName: 'x', MentorID: 'M-NOPE' }] })})`), /منتور غير موجود/, 'unknown mentor refused');
}
console.log('== Printed sheet «خطة العمل حتى الجلسة القادمة»');
const d1 = run(`apiSessionSheet('${c1.session.SessionID}')`);
ok(d1.project === 'سهير حسين' && d1.mentor === 'منار محمود' && +d1.sessionNo === 1 && d1.nextSession === '2026-10-12', 'header: project (owner name), mentor, session number, next session');
ok(d1.tasks.length === 2 && d1.tasks.every(t => t.steps.length === (L.steps[tasks[0].TaskID] ? t.steps.length : 0) || t.steps.length), 'both new tasks listed');
const h1 = run(`apiSessionSheetHtml('${c1.session.SessionID}')`), t1 = text(h1);
ok(h1.includes('خطة العمل حتى الجلسة القادمة') && h1.includes('برنامج جذور النمو') && h1.includes('#b72b35'), 'title, program name and the template red');
ok((h1.match(/src="data:image\/png;base64,/g) || []).length === 3, 'Athar + Save the Children logos and the drawing embedded (no outside files)');
const allSteps = tasks.flatMap(t => L.steps[t.TaskID]);
ok(allSteps.length >= 4 && allSteps.every(st => h1.includes(esc(st.Instruction)) && h1.includes(esc(st.StepTitle))), 'every library step printed in full (' + allSteps.length + ' steps)');
ok((h1.match(/<span class="cb"><\/span><div>/g) || []).length === allSteps.length, 'one small tick box per step');
ok(tasks.every(t => { const a = L.action[t.TaskID]; return t1.includes(text(esc(a.TaskName))) && (!a.Evidence || h1.includes(esc(a.Evidence))); }), 'each task name and its evidence printed');
ok((h1.match(/class="big"/g) || []).length === 2, 'one big «خلصت» box per task');
ok(['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'].every(d => h1.includes('>' + d + '<')) && (h1.match(/<td class="d">/g) || []).length === 14, 'routines: 7 day boxes each (Saturday first)');
ok(h1.includes(esc(routines[0].RoutineName)) && !h1.includes('كل يوم قبل النوم') && !h1.includes('التوقيت والمكان') && h1.includes(esc(routines[0].FrequencyText)), 'routine name and frequency printed; no «التوقيت والمكان»');
{ const st = run('lib_()').rsteps[routines[0].RoutineID] || []; ok(st.length && h1.includes(esc(st[0].StepTitle)) && h1.includes('class="rs"'), 'routine steps printed under the routine name'); }
ok(!h1.includes('الموعد النهائي') && !h1.includes('2026-10-11'), 'no task deadline on the printed sheet');
ok(!/WhenWhere/.test(fs.readFileSync(path.join(SRC, 'Index.html'), 'utf8').replace(/WhenWhere===undefined\)r\.WhenWhere=''|WhenWhere:''/g, '')), 'no «التوقيت والمكان» input in the page');
ok(!/[يش]-[٠-٩]|أ[سب]-[٠-٩]|TEST-|PRJ-|RM-|ASG-|RA-0|-S0\d|تشيك ليست/.test(t1), 'no internal codes, IDs or checklist on the sheet');
ok(h1.includes('>طباعة<') && !run(`apiSessionSheetHtml('${c1.session.SessionID}', true)`).includes('>طباعة<'), 'print button on screen only, not in the Drive PDF');

console.log('== Continuing tasks carry over to the next sheet');
const c2 = run(`apiStartSession('${pA.ProjectID}','','2026-10-12')`);
const revs = c2.openAssignments.map((a, i) => ({ AssignmentID: a.AssignmentID, Status: i ? 'لم تبدأ' : 'مكتملة' }));
run(`apiFinalizeSession('${c2.session.SessionID}', ${J({ mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', planEnd: '2026-10-19', reviews: revs,
  routineReviews: c2.routines.map(r => ({ RAID: r.RAID, Decision: 'استمرار', occurrences: r.slots.map(sl => ({ DueDate: sl.DueDate, PeriodLabel: sl.PeriodLabel, Status: 'تم' })) })) })})`);
const d2 = run(`apiSessionSheet('${c2.session.SessionID}')`);
ok(d2.tasks.length === 1 && d2.tasks[0].tag === 'مستمرة من الجلسة 1' && d2.tasks[0].deadline === '2026-10-19', 'the unfinished task is on session 2\'s sheet, marked as carried over, new deadline');
ok(d2.routines.length === 2, 'active routines stay on the sheet');
ok(d1.routines.some(r => r.name === routines[1].RoutineName && r.freq === routines[1].FrequencyText), 'a weekly routine prints with its frequency');

console.log('== Hand-written routine');
{ const pc = run(`apiCreateProject({ProjectName:'محل',OwnerName:'منى',BusinessType:'تجارة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sc = run(`apiStartSession('${pc.ProjectID}','','2026-10-05')`);
  const P = (nr) => J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, newTasks: [], newRoutines: nr, reviews: [], routineReviews: [] });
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

console.log('== Project description («الوصف الحالي للمشروع»)');
{ const pp = run(`apiCreateProject({ProjectName:'ورشة',OwnerName:'نجلاء',BusinessType:'خياطة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const s1 = run(`apiStartSession('${pp.ProjectID}','','2026-10-05')`);
  ok(s1.isFirstSession && s1.profile === null && s1.profileAspects.length === 8 && s1.profileAspects[0][1] === 'المنتج أو الخدمة', 'first session: empty description, 8 aspects offered');
  const base = (pf) => J({ profile: pf, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', planEnd: '2026-12-31', diagnosis: { ProblemID: 'P-FN01' }, newTasks: [], reviews: [], routineReviews: [] });
  { const pe = run(`apiCreateProject({ProjectName:'بلا وصف',OwnerName:'سعاد',BusinessType:'بقالة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
    const se = run(`apiStartSession('${pe.ProjectID}','','2026-10-05')`);
    run(`apiFinalizeSession('${se.session.SessionID}', ${J({ profile: {}, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'ترتيب الرفوف' }], reviews: [], routineReviews: [] })})`);
    ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === se.session.SessionID).Status === 'محفوظة' && !X.DB.tables.DB_ProjectProfiles.some(r => r.ProjectID === pe.ProjectID),
      'description optional: a first session saves with it empty (nothing stored), and a hand-written task needs only its name');
    ok(run(`apiSessionSheetHtml('${se.session.SessionID}')`).includes('ترتيب الرفوف'), 'a hand-written task without steps still prints'); }
  run(`apiFinalizeSession('${s1.session.SessionID}', ${base(Object.assign({}, PF, { Product: 'فساتين (٨٠٠ لـ ١٢٠٠)' }))})`);
  let rows = X.DB.tables.DB_ProjectProfiles.filter(r => r.ProjectID === pp.ProjectID);
  ok(rows.length === 1 && rows[0].Product === 'فساتين (٨٠٠ لـ ١٢٠٠)' && rows[0].Finance === 'غير معروف حتى الآن' && +rows[0].SessionNo === 1, 'saved as a snapshot tied to session 1');
  const s2 = run(`apiStartSession('${pp.ProjectID}','','2026-10-12')`);
  ok(!s2.isFirstSession && s2.profile.values.Product === 'فساتين (٨٠٠ لـ ١٢٠٠)' && +s2.profile.SessionNo === 1, 'next session gets the latest description as a reminder');
  run(`apiFinalizeSession('${s2.session.SessionID}', ${base(s2.profile.values)})`);
  rows = X.DB.tables.DB_ProjectProfiles.filter(r => r.ProjectID === pp.ProjectID);
  ok(rows.length === 1, 'nothing changed → no new version');
  const s3 = run(`apiStartSession('${pp.ProjectID}','','2026-10-19')`);
  let e3 = ''; try { run(`apiFinalizeSession('${s3.session.SessionID}', ${J({ mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', planEnd: '2026-10-26', newTasks: [], reviews: [], routineReviews: [] })})`); } catch (e) { e3 = e.message; }
  ok(!/وصف المشروع/.test(e3), 'later sessions do not require the description');
  const s4 = run(`apiStartSession('${pp.ProjectID}','','2026-10-19')`);
  run(`apiFinalizeSession('${s4.session.SessionID}', ${base(Object.assign({}, s4.profile.values, { Finance: 'الدخل الأسبوعي حوالي ٣ آلاف' }))})`);
  rows = X.DB.tables.DB_ProjectProfiles.filter(r => r.ProjectID === pp.ProjectID);
  const latest = run(`latestProfile_('${pp.ProjectID}')`);
  ok(rows.length === 2 && latest.values.Finance === 'الدخل الأسبوعي حوالي ٣ آلاف' && latest.values.Product === 'فساتين (٨٠٠ لـ ١٢٠٠)' && +latest.SessionNo === +s4.session.SessionNo, 'an edit saves a new version; the latest one is used from then on');
  ok(X.DB.tables.DB_SessionHistory.some(l => l.Action === 'تحديث وصف المشروع' && /الإدارة المالية/.test(l.Details)), 'history records which aspects changed');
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

console.log('== No deadline picked by the mentor');
{
  const P = run(`normalizeSimple_({}, {mode:'simple', sessionDate:'2026-12-02', newTasks:[{TaskID:'X'},{TaskID:'Y',Deadline:'2026-11-01'}], reviews:[], routineReviews:[]})`);
  ok(P.planEnd === '2026-12-09' && P.newTasks.every(t => t.Deadline === '2026-12-09'), 'new tasks without a deadline are due by the end of the plan week');
  ok(!/P\+'Deadline'/.test(fs.readFileSync(path.join(SRC, 'Index.html'), 'utf8').split('function vSS')[1].split('function vSSBar')[0]), 'no deadline input on the session page');
}

console.log('== Numbers list (5 groups) and described achievements');
{
  const K = run('lib_()').LIB_KPIs, groups = [...new Set(K.map(k => k.Group))];
  ok(K.length === 27 && groups.length === 5 && groups[0] === 'النمو التجاري والمالي' && K.filter(k => k.KPIName === 'أخرى').length === 5, '27 numbers in 5 groups, each group with «أخرى»');
  const L2 = run('lib_()'), P = { planEnd: '2026-12-09', sessionDate: '2026-12-02', kpiValues: [{ KPIID: 'IN01', Value: 'تم استخراج السجل التجاري' }, { KPIID: 'GR01', Value: 'كتير' }] };
  const errs = run(`(function(){var e=[];(${J(P.kpiValues)}).forEach(function (k) { if (!lib_().kpi[k.KPIID]) e.push('x'); else if (lib_().kpi[k.KPIID].Unit !== 'وصف' && num_(k.Value) === null) e.push(k.KPIID); });return e;})()`);
  ok(errs.length === 1 && errs[0] === 'GR01', 'a described item accepts text; a number item still needs a number');
}

console.log('== Saving without choosing an area / problem');
{ const pn = run(`apiCreateProject({ProjectName:'بدون مجال',OwnerName:'هدى',BusinessType:'خياطة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const s1 = run(`apiStartSession('${pn.ProjectID}','','2026-10-05')`);
  const libTask = run('lib_()').LIB_Actions[0].TaskID;
  const r = run(`apiFinalizeSession('${s1.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [
      { TaskID: 'CUSTOM', TaskName: 'تصوير المنتجات', CustomInstructions: 'صوّر 10 قطع بخلفية بيضاء' }, { TaskID: libTask }],
    newRoutines: [{ RoutineID: 'CUSTOM', RoutineName: 'تسجيل المصروفات', FrequencyCode: 'DAILY' }], reviews: [], routineReviews: [] })})`);
  const sv = X.DB.tables.DB_Sessions.find(x => x.SessionID === s1.session.SessionID);
  ok(sv.Status === 'محفوظة' && sv.FocusProblemID === '' && sv.FocusAreaID === '', 'a session with a hand-written task (and a library task) saves with no area or problem chosen');
  const as = X.DB.tables.DB_TaskAssignments.filter(x => x.SessionID === s1.session.SessionID);
  ok(as.length === 2 && as.find(x => x.TaskID === 'CUSTOM').TaskName === 'تصوير المنتجات' && as.find(x => x.TaskID === libTask).StrategyID, 'both tasks assigned; the library task keeps its own strategy');
  const sh = run(`apiSessionSheetHtml('${s1.session.SessionID}')`);
  ok(sh.includes('تصوير المنتجات') && sh.includes('صوّر 10 قطع بخلفية بيضاء'), 'the hand-written task prints with its steps');
  const s2 = run(`apiStartSession('${pn.ProjectID}','','2026-10-12')`);
  ok(s2.openAssignments.length === 2, 'next session opens normally and reviews both tasks');
  const rv = {}; s2.openAssignments.forEach(a => rv[a.AssignmentID] = { Status: 'مكتملة' });
  run(`apiFinalizeSession('${s2.session.SessionID}', ${J({ mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [], newRoutines: [],
    reviews: s2.openAssignments.map(a => ({ AssignmentID: a.AssignmentID, Status: 'مكتملة' })), routineReviews: s2.routines.map(r => ({ RAID: r.RAID, Decision: 'استمرار', occurrences: r.slots.map(o => ({ ...o, Status: 'تم' })) })) })})`);
  ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === s2.session.SessionID).Status === 'محفوظة', 'second session also saves with no area');
  ok(run(`coordinatorData_('2026-10-13')`).overview.some(r => r[0] === 'هدى' && +r[6] === 2), 'coordinator sheet lists it');
}

console.log('== Editing a saved session (reopen → draft → save again)');
{ const pr = run(`apiCreateProject({ProjectName:'تعديل',OwnerName:'نوال',BusinessType:'خياطة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const Lb = run('lib_()'), acts = Lb.LIB_Actions.filter(a => a.ProblemID === 'P-FN01').slice(0, 2), daily = Lb.LIB_Routines.find(r => r.FrequencyCode === 'DAILY');
  const a1 = run(`apiStartSession('${pr.ProjectID}','','2026-10-05')`);
  run(`apiFinalizeSession('${a1.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: { ProblemID: 'P-FN01' }, newTasks: acts.map(a => ({ TaskID: a.TaskID })),
    newRoutines: [{ RoutineID: daily.RoutineID }], kpiValues: [{ KPIID: 'GR01', Value: 5 }], reviews: [], routineReviews: [], draftJSON: JSON.stringify({ note: 'page1' }) })})`);
  const a2 = run(`apiStartSession('${pr.ProjectID}','','2026-10-12')`);
  const TABLES = ['DB_TaskAssignments', 'DB_TaskReviews', 'DB_RoutineAssignments', 'DB_RoutineOccurrences', 'DB_KPIValues', 'DB_ProjectKPIs', 'DB_Diagnoses', 'DB_Evidence', 'DB_ProjectProfiles'];
  const snap = () => JSON.stringify(TABLES.map(t => (X.DB.tables[t] || []).filter(r => r.ProjectID === pr.ProjectID).map(r => JSON.stringify(r)).sort()));
  const beforeSave = snap();
  const P2 = { profile: Object.assign({}, PF, { Finance: 'تغيّر' }), mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'مهمة الجلسة 2' }], newRoutines: [],
    kpiValues: [{ KPIID: 'GR01', Value: 9 }, { KPIID: 'IN01', Value: 'تم السجل' }], mentorSummary: 'رأي أول', stopKPIs: ['GR01'],
    reviews: a2.openAssignments.map((a, i) => ({ AssignmentID: a.AssignmentID, Status: i ? 'لم تبدأ' : 'مكتملة' })),
    routineReviews: a2.routines.map(r => ({ RAID: r.RAID, Decision: 'إيقاف مؤقت', occurrences: r.slots.map(o => ({ ...o, Status: 'تم' })) })), draftJSON: JSON.stringify({ note: 'page2' }) };
  run(`apiFinalizeSession('${a2.session.SessionID}', ${J(P2)})`);
  ok(snap() !== beforeSave, 'saving session 2 changed tasks, routines and numbers');
  ok(X.DB.tables.DB_ProjectKPIs.find(k => k.ProjectID === pr.ProjectID && k.KPIID === 'GR01').Active === 'لا', 'a project number the mentor stopped following is no longer active (old values kept)');
  const recs = run(`apiListSessions({})`).filter(x => x.ProjectID === pr.ProjectID);
  ok(recs.find(x => x.SessionNo == 2).CanEdit === true && recs.find(x => x.SessionNo == 1).CanEdit === false, 'records: only the latest session of a project is editable');
  let e1 = ''; try { run(`apiReopenSession('${a1.session.SessionID}')`); } catch (e) { e1 = e.message; }
  ok(/بعدها جلسة أحدث/.test(e1), 'an earlier session cannot be reopened');
  run(`apiReopenSession('${a2.session.SessionID}')`);
  const s2 = X.DB.tables.DB_Sessions.find(x => x.SessionID === a2.session.SessionID);
  ok(s2.Status === 'مسودة' && JSON.parse(s2.DraftJSON).note === 'page2', 'reopened: back to a draft holding the page as the mentor left it');
  ok(snap() === beforeSave, 'reopen undoes exactly what the save wrote (reviews, task/routine states, occurrences, numbers, description)');
  let e2 = ''; try { run(`apiDiscardDraft('${a2.session.SessionID}')`); } catch (e) { e2 = e.message; }
  ok(/احفظها مرة أخرى/.test(e2), 'a reopened session cannot be thrown away as a draft');
  { // «إلغاء التعديل»: back to the last save exactly, whatever was typed since
    const sid = a2.session.SessionID, strip = r => { const o = { ...r }; delete o._row; delete o.UpdatedAt; delete o.UndoJSON; return o; };
    const all = () => { const T = X.DB.tables, o = {}; ['DB_TaskReviews', 'DB_TaskAssignments', 'DB_RoutineOccurrences', 'DB_RoutineAssignments', 'DB_ProjectKPIs', 'DB_KPIValues', 'DB_Diagnoses', 'DB_Evidence', 'DB_ProjectProfiles', 'DB_ProjectNumbers', 'DB_Sessions']
      .forEach(t => { o[t] = (T[t] || []).map(strip).map(r => { const q = {}; Object.keys(r).sort().forEach(k => { if (r[k] !== '' && r[k] !== null && r[k] !== undefined) q[k] = r[k]; }); return JSON.stringify(q); }).sort(); }); return o; };
    run(`apiFinalizeSession('${sid}', ${J(P2)})`);
    const was = all(); run(`apiReopenSession('${sid}')`);
    ok(run(`apiGetDraft('${sid}')`).session.Reopened === true, 'the page is told the session is a saved one open for editing');
    ok(run(`apiListProjects({includeTest:true})`).find(x => x.ProjectID === pr.ProjectID).DraftReopened === true, 'and so are the lists');
    run(`apiSaveDraft('${sid}', ${J({ note: 'changed by mistake' })})`); run(`apiUndoEdit('${sid}')`);
    const now = all(); Object.keys(was).forEach(t => ok(JSON.stringify(now[t]) === JSON.stringify(was[t]), 'edit cancelled: ' + t + ' is as the save left it'));
    ok(was.DB_TaskReviews.length > 0 && was.DB_RoutineOccurrences.length > 0, '(the save did write reviews and routine days)');
    let e3 = ''; try { run(`apiUndoEdit('${sid}')`); } catch (e) { e3 = e.message; } ok(/مش مفتوحة للتعديل/.test(e3), 'a saved session has no edit to cancel');
    // another session took the same numbers while this one was open
    run(`apiReopenSession('${sid}')`);
    const taken = JSON.parse(was.DB_TaskAssignments.find(r => JSON.parse(r).SessionID === sid)).AssignmentID;
    X.DB.tables.DB_TaskAssignments.push({ AssignmentID: taken, ProjectID: 'OTHER', SessionID: 'OTHER-S01', TaskName: 'مهمة مشروع تاني' });
    run(`apiUndoEdit('${sid}')`);
    const A = X.DB.tables.DB_TaskAssignments, mine = A.filter(r => r.SessionID === sid), s9 = X.DB.tables.DB_Sessions.find(x => x.SessionID === sid);
    ok(A.filter(r => r.AssignmentID === taken).length === 1 && A.find(r => r.AssignmentID === taken).ProjectID === 'OTHER' && mine.length === 1 && mine[0].AssignmentID !== taken, 'a number given meanwhile to another session is not taken back');
    ok(JSON.parse(s9.UndoJSON).ins.DB_TaskAssignments[1][0] === mine[0].AssignmentID, 'the undo record follows the new number');
    X.DB.tables.DB_TaskAssignments = A.filter(r => r.ProjectID !== 'OTHER');
    run(`apiReopenSession('${sid}')`); ok(snap() === beforeSave, 'after cancelling, the session can still be opened for editing again');
  }
  const c2 = run(`apiGetDraft('${a2.session.SessionID}')`);
  ok(c2.openAssignments.length === 2 && c2.routines.length === 1 && c2.draft.note === 'page2', 'reopened draft reviews the same earlier tasks and routines');
  run(`apiFinalizeSession('${a2.session.SessionID}', ${J(Object.assign({}, P2, { mentorSummary: 'رأي بعد التعديل', newTasks: [{ TaskID: 'CUSTOM', TaskName: 'مهمة معدلة' }] }))})`);
  const s2b = X.DB.tables.DB_Sessions.find(x => x.SessionID === a2.session.SessionID);
  const t2 = X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === a2.session.SessionID);
  ok(s2b.Status === 'محفوظة' && s2b.MentorSummary === 'رأي بعد التعديل' && t2.length === 1 && t2[0].TaskName === 'مهمة معدلة', 'saved again with the edits, no duplicates');
  ok(X.DB.tables.DB_TaskReviews.filter(r => r.SessionID === a2.session.SessionID).length === 2 && X.DB.tables.DB_KPIValues.filter(v => v.SessionID === a2.session.SessionID).length === 2
    && X.DB.tables.DB_ProjectProfiles.filter(r => r.ProjectID === pr.ProjectID).length === 2, 'reviews, numbers and description recorded once');
  // older saves (no undo record): a first session can still be reopened, its page rebuilt from what it saved
  run(`apiReopenSession('${a2.session.SessionID}')`); run(`apiFinalizeSession('${a2.session.SessionID}', ${J(P2)})`);
  const po = run(`apiCreateProject({ProjectName:'قديمة',OwnerName:'ليلى',BusinessType:'بقالة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const o1 = run(`apiStartSession('${po.ProjectID}','','2026-10-05')`);
  run(`apiFinalizeSession('${o1.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'جرد', CustomInstructions: 'عد البضاعة' }, { TaskID: acts[0].TaskID }],
    newRoutines: [{ RoutineID: 'CUSTOM', RoutineName: 'دفتر', FrequencyCode: 'DAILY', CustomNote: 'كل ليلة' }], kpiValues: [{ KPIID: 'GR02', Value: 1500 }], mentorSummary: 'قديمة', reviews: [], routineReviews: [] })})`);
  const so = X.DB.tables.DB_Sessions.find(x => x.SessionID === o1.session.SessionID); so.UndoJSON = ''; so.DraftJSON = '';
  run(`apiReopenSession('${o1.session.SessionID}')`);
  const dd = JSON.parse(X.DB.tables.DB_Sessions.find(x => x.SessionID === o1.session.SessionID).DraftJSON);
  ok(dd.newTasks.length === 2 && dd.newTasks[0].TaskName === 'جرد' && dd.newRoutines[0].RoutineName === 'دفتر' && dd.kpiValues.GR02.Value === 1500 && dd.profile.Product === PF.Product && dd.mentorSummary === 'قديمة',
    'older first session: reopened with tasks, routines, numbers, description and feedback rebuilt');
  ok(!X.DB.tables.DB_TaskAssignments.some(a => a.SessionID === o1.session.SessionID) && !X.DB.tables.DB_ProjectProfiles.some(r => r.ProjectID === po.ProjectID), 'older first session: its rows were removed until saved again');
}

console.log('== Drafts in the records list, printable');
{ const pd = run(`apiCreateProject({ProjectName:'مسودة',OwnerName:'رشا',BusinessType:'حلويات',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sd = run(`apiStartSession('${pd.ProjectID}','','2026-10-05')`);
  const act = run('lib_()').LIB_Actions[0];
  run(`apiSaveDraft('${sd.session.SessionID}', ${J(JSON.stringify({ sessionDate: '2026-10-05', newTasks: [{ TaskID: 'CUSTOM', TaskName: 'تسعير الحلويات', CustomInstructions: 'احسب التكلفة\nضع هامش' }, { TaskID: act.TaskID }],
    newRoutines: [{ RoutineID: 'CUSTOM', RoutineName: 'تسجيل الطلبات', FrequencyCode: 'DAILY', CustomNote: 'في الكشكول' }], mentorSummary: 'مبشر' }))})`);
  const rec = run(`apiListSessions({})`).find(x => x.SessionID === sd.session.SessionID);
  ok(rec && rec.IsDraft === true && rec.CanEdit === false, 'a draft is listed in the records (marked as draft)');
  const h = run(`apiSessionSheetHtml('${sd.session.SessionID}')`);
  ok(h.includes('تسعير الحلويات') && h.includes('احسب التكلفة') && h.includes(esc(act.TaskName)) && h.includes('تسجيل الطلبات') && h.includes('في الكشكول') && h.includes('(مسودة)'), 'a draft prints its tasks, steps and routines, marked «مسودة»');
  ok(run(`apiSessionSheetsHtml(['${sd.session.SessionID}'])`).includes('تسعير الحلويات'), 'drafts can be printed together with other sessions');
  const e = run(`apiStartSession('${pd.ProjectID}','','2026-10-05')`); ok(e.session.SessionID === sd.session.SessionID, 'the draft itself is unchanged and resumes normally');
}

console.log('== Records: newest save first (session save or draft save)');
{ const l = run(`apiListSessions({})`);
  ok(l.every(x => x.LastSaved !== undefined) && l.every((x, i) => i === 0 || String(l[i - 1].LastSaved) >= String(x.LastSaved)), 'records sorted by last save time, newest first');
  const pz = run(`apiCreateProject({ProjectName:'ترتيب',OwnerName:'زينب',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sz = run(`apiStartSession('${pz.ProjectID}','','2026-10-01')`);
  X.DB.tables.DB_Sessions.find(x => x.SessionID === sz.session.SessionID).UpdatedAt = '2099-01-01 09:00';
  ok(run(`apiListSessions({})`)[0].SessionID === sz.session.SessionID, 'a draft saved most recently comes first, whatever its session date');
  run(`apiDiscardDraft('${sz.session.SessionID}')`);
}

console.log('== Moving projects to another mentor (coordinator tool)');
{ const m2 = run(`apiCreateMentor({MentorName:'منتور ثاني'})`);
  const pa = run(`apiCreateProject({ProjectName:'مخبز سلوى',OwnerName:'سلوى',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const pb = run(`apiCreateProject({ProjectName:'مخبز عفاف',OwnerName:'عفاف',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sa = run(`apiStartSession('${pa.ProjectID}','','2026-10-05')`);
  const d = run('moveDialogData_()');
  ok(d.mentors.some(m => m.name === 'منتور ثاني') && d.projects.some(p => p.owner === 'سلوى' && p.mentorName === mentor.MentorName), 'window lists projects with their current mentor, and the mentors');
  const r = run(`apiMoveProjects(['${pa.ProjectID}','${pb.ProjectID}'], '${m2.MentorID}')`);
  ok(r.moved.length === 2 && r.mentor === 'منتور ثاني', 'two projects moved in one go');
  ok([pa, pb].every(p => X.DB.tables.DB_Projects.find(x => x.ProjectID === p.ProjectID).MentorID === m2.MentorID), 'projects now belong to the new mentor');
  ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === sa.session.SessionID).Status === 'مسودة', 'an open draft stays (the new mentor continues it)');
  ok(X.DB.tables.DB_SessionHistory.filter(l => l.Action === 'نقل المشروع لمنتور آخر' && /إلى منتور ثاني/.test(l.Details)).length === 2, 'each move is logged (from → to)');
  ok(run(`apiMoveProjects(['${pa.ProjectID}'], '${m2.MentorID}')`).moved.length === 0, 'moving to the same mentor changes nothing');
  let e = ''; try { run(`apiMoveProjects(['${pa.ProjectID}'], 'M-999')`); } catch (x) { e = x.message; } ok(/المنتور الجديد/.test(e), 'unknown mentor refused');
  ok(!run('API_').moveProjects, 'not reachable from the web page');
  ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === sa.session.SessionID).MentorID === m2.MentorID, 'the moved project\'s open draft now belongs to the new mentor');
  // a saved session recorded under the old mentor: aligned to the project's current mentor everywhere
  const pc = run(`apiCreateProject({ProjectName:'مخبز منى',OwnerName:'منى',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sc = run(`apiStartSession('${pc.ProjectID}','','2026-10-05')`);
  const act = run('lib_()').LIB_Actions[0], rt = run('lib_()').LIB_Routines[0];
  run(`apiFinalizeSession('${sc.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: act.TaskID }], newRoutines: [{ RoutineID: rt.RoutineID }], kpiValues: [{ KPIID: 'GR01', Value: 3 }], reviews: [], routineReviews: [] })})`);
  run(`apiMoveProjects(['${pc.ProjectID}'], '${m2.MentorID}')`);
  const r2 = run(`apiAlignSessionMentors(['${sc.session.SessionID}'])`);
  const mine = t => (X.DB.tables[t] || []).filter(x => (x.SessionID || x.StartSessionID) === sc.session.SessionID);
  ok(r2.length === 1 && ['DB_Sessions', 'DB_TaskAssignments', 'DB_RoutineAssignments', 'DB_KPIValues', 'DB_ProjectProfiles'].every(t => mine(t).length && mine(t).every(x => x.MentorID === m2.MentorID)),
    'saved session moved to the project\'s current mentor in sessions, tasks, routines, numbers and description');
  ok(run(`apiSessionSheet('${sc.session.SessionID}')`).mentor === 'منتور ثاني', 'its printed sheet shows the current mentor');
  ok(run(`apiAlignSessionMentors(['${sc.session.SessionID}'])`).length === 0, 'running it again changes nothing');
}

console.log('== Uploaded files are recorded with the session (and leave with it when it is reopened)');
{ const pf = run(`apiCreateProject({ProjectName:'ورشة',OwnerName:'منى',BusinessType:'خياطة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sf = run(`apiStartSession('${pf.ProjectID}','','2026-10-05')`);
  const files = [{ url: 'https://drive.google.com/file/d/abc/view', name: 'فاتورة.jpg', linkedType: 'session', linkedId: '' },
    { url: 'https://drive.google.com/file/d/def/view', name: 'دفتر.pdf', linkedType: 'task', linkedId: 'ASG-1' },
    { url: 'https://evil.example.com/x', name: 'x' }];
  run(`apiFinalizeSession('${sf.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'مهمة' }], reviews: [], routineReviews: [], files: files })})`);
  const ev = () => X.DB.tables.DB_Evidence.filter(e => e.SessionID === sf.session.SessionID && e.EvidenceType === 'ملف مرفوع');
  ok(ev().length === 2 && ev().some(e => e.LinkedType === 'مراجعة مهمة' && e.LinkedID === 'ASG-1') && ev().some(e => e.Description === 'فاتورة.jpg'), 'two Drive files recorded, the non-Drive link ignored');
  const pfl = run(`apiProjectFiles('${pf.ProjectID}')`), lp = run(`apiListProjects({includeTest:true})`).find(x => x.ProjectID === pf.ProjectID);
  ok(pfl.length === 2 && pfl.every(f => f.sessionNo === 1) && pfl.some(f => f.about === 'ملف إضافي' && f.name === 'فاتورة.jpg') && lp.FilesCount === 2, 'project files listed with their session; count on the project card');
  run(`apiReopenSession('${sf.session.SessionID}')`);
  ok(run(`apiProjectFiles('${pf.ProjectID}')`).length === 0, 'a session reopened for editing shows no files until saved again');
  ok(ev().length === 0, 'reopening for edit removes them (saved again with the session)');
}

console.log('== «ما الذي تغيّر» is required from the second session on');
{ const pq = run(`apiCreateProject({ProjectName:'محل',OwnerName:'سعاد',BusinessType:'تجارة',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const s1 = run(`apiStartSession('${pq.ProjectID}','','2026-10-05')`);
  run(`apiFinalizeSession('${s1.session.SessionID}', ${J({ profile: PF, mode: 'simple', diagnosis: {}, newTasks: [], reviews: [], routineReviews: [] })})`);
  ok(true, 'first session saves without it');
  const s2 = run(`apiStartSession('${pq.ProjectID}','','2026-10-12')`);
  let e = ''; try { run(`apiFinalizeSession('${s2.session.SessionID}', ${J({ profile: PF, mode: 'simple', diagnosis: {}, newTasks: [], reviews: [], routineReviews: [], businessResultNote: '  ' })})`); } catch (x) { e = x.message; }
  ok(/النتيجة الفعلية للأعمال/.test(e), 'second session refused while it is empty');
  run(`apiFinalizeSession('${s2.session.SessionID}', ${J({ profile: PF, mode: 'simple', diagnosis: {}, newTasks: [], reviews: [], routineReviews: [], businessResultNote: 'لا تغيير بعد' })})`);
  ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === s2.session.SessionID).Status === 'محفوظة', 'and saves once written');
}

console.log('== «نقل المشروعات» from the page (advanced mode)');
{ const pd = run(`apiCreateProject({ProjectName:'مخبز هدى',OwnerName:'هدى',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const pe = run(`apiCreateProject({ProjectName:'مخبز دعاء',OwnerName:'دعاء',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sd = run(`apiStartSession('${pd.ProjectID}','','2026-10-05')`);
  run(`apiFinalizeSession('${sd.session.SessionID}', ${J({ profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'مهمة' }], reviews: [], routineReviews: [] })})`);
  const r = run(`API_.movePage({projectIds:['${pd.ProjectID}','${pe.ProjectID}'], newMentorName:'منتور ثالث', alignSaved:true})`);
  const m3 = X.DB.tables.DB_Mentors.find(m => m.MentorName === 'منتور ثالث');
  ok(r.created && m3 && r.mentorId === m3.MentorID && r.moved.length === 2, 'new mentor created and the projects moved to them in one go');
  ok(X.DB.tables.DB_Sessions.find(x => x.SessionID === sd.session.SessionID).MentorID === m3.MentorID && r.sessions === 1, 'saved sessions follow when asked');
  const r2 = run(`API_.movePage({projectIds:['${pe.ProjectID}'], newMentorName:'  منتور  ثالث '})`);
  ok(!r2.created && r2.mentorId === m3.MentorID && X.DB.tables.DB_Mentors.filter(m => m.MentorName === 'منتور ثالث').length === 1, 'same name again reuses the mentor (no duplicate)');
  run(`API_.movePage({projectIds:['${pd.ProjectID}'], mentorId:'${mentor.MentorID}'})`);
  ok(X.DB.tables.DB_Projects.find(x => x.ProjectID === pd.ProjectID).MentorID === mentor.MentorID && X.DB.tables.DB_Sessions.find(x => x.SessionID === sd.session.SessionID).MentorID === m3.MentorID, 'without alignSaved, saved sessions keep their mentor');
  let e = ''; try { run(`API_.movePage({projectIds:['${pd.ProjectID}']})`); } catch (x) { e = x.message; } ok(/المنتور الجديد/.test(e), 'no target mentor refused');
}

console.log('== Saving again a session already saved (second tab, second press, page left open)');
{ const pq = run(`apiCreateProject({ProjectName:'مخبز سعاد',OwnerName:'سعاد علي',BusinessType:'خبز',MentorID:'${mentor.MentorID}',Round:'R',StartDate:'2026-10-01'})`);
  const sq = run(`apiStartSession('${pq.ProjectID}','','2026-10-05')`);
  const P1 = { profile: PF, mode: 'simple', businessResultNote: 'لا يوجد تغيير بعد', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'المهمة الأولى' }], reviews: [], routineReviews: [] };
  run(`API_.finalize('${sq.session.SessionID}', ${J(P1)})`);
  const d = run(`apiSaveDraft('${sq.session.SessionID}', ${J(JSON.stringify({ note: 'late autosave' }))})`);
  ok(d.ok && d.alreadySaved && X.DB.tables.DB_Sessions.find(x => x.SessionID === sq.session.SessionID).Status === 'محفوظة', 'autosave from a page left open: no error, the session stays saved');
  run(`API_.finalize('${sq.session.SessionID}', ${J(Object.assign({}, P1, { newTasks: [{ TaskID: 'CUSTOM', TaskName: 'المهمة بعد التعديل' }], mentorSummary: 'تعديل' }))})`);
  const t = X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === sq.session.SessionID);
  ok(t.length === 1 && t[0].TaskName === 'المهمة بعد التعديل' && X.DB.tables.DB_Sessions.find(x => x.SessionID === sq.session.SessionID).MentorSummary === 'تعديل', 'pressing save again saves the edits (no duplicates)');
  const s2 = run(`apiStartSession('${pq.ProjectID}','','2026-10-12')`);
  let e = ''; try { run(`API_.finalize('${sq.session.SessionID}', ${J(P1)})`); } catch (x) { e = x.message; }
  ok(/بعدها جلسة أحدث/.test(e) && X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === sq.session.SessionID)[0].TaskName === 'المهمة بعد التعديل', 'once a later session exists, the earlier one is not changed (and the message says why)');
  run(`apiDiscardDraft('${s2.session.SessionID}')`);
}

console.log('== Coordinator sheets («متابعة المشروعات» / «سجل الجلسات»)');
{
  const cd = run(`coordinatorData_('2026-12-02')`);
  const h = cd.overview[0], rowOf = owner => cd.overview.find(r => r[0] === owner);
  ok(h[0] === 'صاحب المشروع' && h[5] === 'المنتور الحالي' && h.indexOf('جلسة 1 — التاريخ') > 0 && h.indexOf('جلسة 2 — التطور') > 0, 'overview headers: owner, mentor, and per session date / mentor / progress');
  const ra = rowOf('سهير حسين');
  ok(ra && ra[5] === 'منار محمود' && +ra[6] >= 2, 'project row: current mentor and number of saved sessions');
  const i1 = h.indexOf('جلسة 1 — التاريخ');
  ok(ra[i1] === '2026-10-05' && ra[i1 + 1] === 'منار محمود' && /جلسة أولى/.test(ra[i1 + 2]) && /مهام جديدة: 2/.test(ra[i1 + 2]), 'session 1: date, mentor, progress text');
  ok(/أُنجزت \d+ من \d+ مهام/.test(ra[i1 + 5]), 'session 2 progress counts the reviewed tasks');
  ok(['منتظم', 'متأخر', 'لم تبدأ', 'جلسة مفتوحة لم تُحفظ'].indexOf(ra[11]) >= 0, 'status column');
  ok(cd.overview.every(r => r.length === h.length), 'every row has every column');
  ok(cd.overview.slice(1).every(r => !/TEST|R4G_|PF-|-S0/.test(r.join('|'))), 'no internal codes in the coordinator sheet');
  ok(cd.log[0][0] === 'تاريخ الجلسة' && cd.log.length - 1 === X.DB.tables.DB_Sessions.filter(s => s.Status === 'محفوظة' && s.DataType !== 'تجريبي').length, 'one log row per saved session');
  ok(cd.log.slice(2).every((r, i) => String(cd.log[i + 1][0]) >= String(r[0])), 'log is newest first');
}

console.log(`SHEET RESULT: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
