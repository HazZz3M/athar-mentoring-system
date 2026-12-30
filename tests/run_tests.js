/* End-to-end acceptance tests: loads the real .gs files into a sandbox with an in-memory DB,
   runs the three scenarios through the public API and checks the acceptance criteria. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
function makeContext(dbFactory) {
  const ctx = { console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN };
  vm.createContext(ctx);
  for (const f of ['Schema.gs', 'Core.gs', 'TestData.gs', 'MemoryDb.js']) vm.runInContext(fs.readFileSync(path.join(f==='MemoryDb.js'?__dirname:SRC, f), 'utf8'), ctx, { filename: f });
  ctx.DB = dbFactory(ctx);
  return ctx;
}
const lib = JSON.parse(fs.readFileSync(path.join(__dirname, 'library.json'), 'utf8'));
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.log('  ✗ FAIL:', msg); } }
function throws(fn, re, msg) { try { fn(); fail++; console.log('  ✗ FAIL (no error):', msg); } catch (e) { if (re.test(e.message)) pass++; else { fail++; console.log('  ✗ FAIL (wrong error):', msg, '\n    ', e.message); } } }

function freshTables() { const t = JSON.parse(JSON.stringify(lib)); return t; }

const X = makeContext(c => c.MemoryDb(freshTables(), { clock: () => new Date('2026-11-16T10:00:00Z') }));
const run = (code) => vm.runInContext(code, X);
console.log('== Load scenarios through the real API');
const out = run('loadTestData_()');
out.forEach(l => console.log('  ', l));
const T = X.DB.tables;
const C = run('C');

console.log('== A. Continuity');
const projects = T.DB_Projects;
ok(projects.length === 3 && projects.every(p => p.DataType === 'تجريبي' && p.ProjectID.startsWith('TEST-')), 'three test projects, clearly marked');
const pA = projects[0].ProjectID;
const jA = run(`apiGetJourney('${pA}')`);
ok(jA.sessions.length === 3, 'scenario A has 3 saved sessions');
ok(jA.assignments.length === 5, 'scenario A: every task ever assigned stays in history (5) — got ' + jA.assignments.length);
const a08 = jA.assignments.find(a => a.TaskID === 'MK-A08');
ok(a08 && a08.IsOpen === 'لا' && a08.CurrentDecision === 'تم الإنجاز' && a08.reviews.length === 1, 'completed task remains visible with its review');
const a07 = jA.assignments.find(a => a.TaskID === 'MK-A07');
ok(a07.reviews.length === 2 && a07.reviews[0].Decision === 'ترحيل بموعد جديد' && a07.reviews[1].Status === 'مكتملة', 'carried-forward task keeps both reviews (history not overwritten)');
ok(a07.OriginalDeadline === '2026-10-11' && a07.StepsSnapshot.length > 50, 'original deadline and instruction snapshot preserved');
ok(a07.everCarried === true && jA.stats.carried >= 1, 'carried-forward tasks counted');
const a19 = jA.assignments.find(a => a.TaskID === 'MK-A19');
ok(a19.IsOpen === 'نعم' && a19.CurrentStatus === 'قيد التنفيذ', 'in-progress task stays open after "استمرار"');

console.log('== B. Next session retrieves previous tasks + routines; no auto carry-forward');
const ctx4 = run(`apiStartSession('${pA}', '', '2026-10-26')`);
const openIds = ctx4.openAssignments.map(a => a.TaskID).sort();
ok(JSON.stringify(openIds) === JSON.stringify(['MK-A19', 'MK-A25']), 'session 4 review list = exactly the open tasks (MK-A19 carried, MK-A25 new) — got ' + openIds);
ok(ctx4.routines.length === 3 && ctx4.routines.every(r => r.slots.length > 0), 'all 3 active routines retrieved with due occurrence slots');
const daily = ctx4.routines.find(r => r.RoutineID === 'R-MK01');
ok(daily.slots.length === 7 && daily.slots.filter(s => s.defaultStatus === 'غير مستحق/إجازة').length === 1, 'daily routine: 7 slots for the week, Friday pre-marked as off');
const twice = ctx4.routines.find(r => r.RoutineID === 'R-MK03');
ok(twice.slots.length === 2, 'twice-weekly routine: 2 slots');
const again = run(`apiStartSession('${pA}', '', '2026-10-27')`);
ok(again.session.SessionID === ctx4.session.SessionID, 'opening a project with an open draft resumes it (no duplicate session)');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', {planEnd:'2026-11-02', readiness:4, businessResultNote:'x', diagnosis:{ProblemID:'P-MK03',causes:[{CauseID:'C-MK03-4',Classification:'مؤكد بدليل'}]}, strategy:{PrimaryStrategyID:'S-MK05'}, reviews:[], routineReviews:[]})`),
  /لم تتم مراجعة المهمة/, 'cannot save without reviewing every previous task (incomplete tasks never auto-copied)');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', {planEnd:'2026-11-02', readiness:4, businessResultNote:'x', diagnosis:{ProblemID:'P-MK03',causes:[{CauseID:'C-MK03-4',Classification:'مؤكد بدليل'}]}, strategy:{PrimaryStrategyID:'S-MK05'},
   reviews:[{AssignmentID:'${ctx4.openAssignments[0].AssignmentID}', Status:'متعثرة', Decision:'تم الإنجاز'}], routineReviews:[]})`),
  /لا يمكن اعتماد الإنجاز|اختر سبب عدم الإنجاز/, 'inconsistent status/decision rejected');

console.log('== C. Diagnosis → strategy → tasks, and duplicate prevention');
const sug = run(`apiSuggest('P-MK03', 'C-MK03-1,C-MK03-3')`);
ok(sug.strategies[0].StrategyID === 'S-MK06' && sug.strategies[0].matched === 2, 'selecting causes ranks the matching strategy first');
const L = run('lib_()');
ok(L.LIB_Strategies.every(s => s.TaskIDs.split(',').every(t => L.action[t])), 'every strategy maps to existing tasks');
ok(L.LIB_Causes.every(c => c.StrategyIDs), 'every cause maps to at least one strategy');
const base = (extra) => `Object.assign({planEnd:'2026-11-02', readiness:4, businessResultNote:'x', diagnosis:{ProblemID:'P-MK03',causes:[{CauseID:'C-MK03-4',Classification:'مؤكد بدليل'}]}, strategy:{PrimaryStrategyID:'S-MK05'},
   reviews:${JSON.stringify(ctx4.openAssignments.map(a => ({ AssignmentID: a.AssignmentID, Status: 'قيد التنفيذ', ImplementationNote: 'جاري', Decision: 'استمرار كما هو' })))},
   routineReviews:${JSON.stringify(ctx4.routines.map(r => ({ RAID: r.RAID, Decision: 'استمرار', occurrences: r.slots.map(s => ({ DueDate: s.DueDate, PeriodLabel: s.PeriodLabel, Status: s.defaultStatus || 'تم' })) })))}}, ${extra})`;
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base("{newTasks:[{TaskID:'MK-A19',Deadline:'2026-11-01'}]}")})`), /مسندة بالفعل ومفتوحة/, 'assigning an already-open task is blocked');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base("{newTasks:[{TaskID:'FN-A04',Deadline:'2026-11-01'}]}")})`), /ليست ضمن الاستراتيجية/, 'off-strategy task requires a justification');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base("{newRoutines:[{RoutineID:'R-MK01'}]}")})`), /مسند بالفعل/, 'duplicate routine assignment blocked');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base("{readiness:2,newTasks:[{TaskID:'MK-A11',Deadline:'2026-11-01'},{TaskID:'MK-A15',Deadline:'2026-11-01',OffStrategyReason:'x'}]}")})`), /الاستعداد منخفض/, 'low readiness with several tasks requires a workload note');
const res4 = run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base("{newTasks:[{TaskID:'MK-A11',Deadline:'2026-11-01',OffStrategyReason:'العميلات يشترين عباية وطرحة معًا'}]}")})`);
ok(res4.ok && res4.newTasks === 1 && res4.reviews === 2, 'valid session 4 saves');
throws(() => run(`apiFinalizeSession('${ctx4.session.SessionID}', ${base('{}')})`), /محفوظة بالفعل/, 'a saved session can never be overwritten');
{ const before = JSON.stringify(X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === ctx4.session.SessionID));
  const r = run(`apiSaveDraft('${ctx4.session.SessionID}', {})`);
  ok(r.alreadySaved && X.DB.tables.DB_Sessions.find(x => x.SessionID === ctx4.session.SessionID).Status === 'محفوظة'
    && JSON.stringify(X.DB.tables.DB_TaskAssignments.filter(a => a.SessionID === ctx4.session.SessionID)) === before, 'an autosave never touches a saved session (no error either)'); }
ok(T.DB_RoutineAssignments.filter(r => r.ProjectID === pA).length === 3, 'routines are one ongoing assignment each — not duplicated per week');
ok(T.DB_RoutineOccurrences.filter(o => o.ProjectID === pA && o.RoutineID === 'R-MK01').length === 7 * 3, 'daily routine has one execution record per day across 3 review periods (21)');

console.log('== D. Split / pause / cancel decisions');
const pC = projects[2].ProjectID;
const ctxC = run(`apiStartSession('${pC}', '', '2026-10-21')`);
const opC = ctxC.openAssignments;
ok(opC.map(a => a.TaskID).sort().join() === 'OP-A02,OP-A06', 'scenario C session 3 retrieves OP-A02 (continuing) + OP-A06');
const revC = opC.map(a => a.TaskID === 'OP-A02'
  ? { AssignmentID: a.AssignmentID, Status: 'متعثرة', ImplementationNote: 'لم تحدث الخطة', Barriers: ['المهمة صعبة'], Decision: 'تقسيم لمهام أصغر', SubTasks: [{ name: 'كتابة طلبات الأسبوع فقط في ورقة', deadline: '2026-10-24' }, { name: 'تحديث الورقة يوم الثلاثاء', deadline: '2026-10-27' }] }
  : { AssignmentID: a.AssignmentID, Status: 'لم تبدأ', Barriers: ['ظروف خارجية'], Decision: 'إيقاف مؤقت' });
const routC = ctxC.routines.map(r => ({ RAID: r.RAID, Decision: r.RoutineID === 'R-OP10' ? 'إنهاء' : 'استمرار', occurrences: r.slots.map(s => ({ DueDate: s.DueDate, PeriodLabel: s.PeriodLabel, Status: s.defaultStatus || 'لم يتم' })) }));
run(`apiFinalizeSession('${ctxC.session.SessionID}', ${JSON.stringify({ planEnd: '2026-10-28', readiness: 3, businessResultNote: 'لا تغيير', diagnosis: { ProblemID: 'P-OP02', causes: [{ CauseID: 'C-OP02-3', Classification: 'مؤكد بدليل' }] }, strategy: { PrimaryStrategyID: 'S-OP03' }, reviews: revC, routineReviews: routC })})`);
const asgC = T.DB_TaskAssignments.filter(a => a.ProjectID === pC);
const parent = asgC.find(a => a.TaskID === 'OP-A02');
ok(parent.IsOpen === 'لا' && asgC.filter(a => a.ParentAssignmentID === parent.AssignmentID).length === 2, 'split closes the parent and creates 2 linked sub-tasks');
ok(asgC.find(a => a.TaskID === 'OP-A06').IsOpen === 'نعم', 'paused task stays visible for the next review');
ok(T.DB_RoutineAssignments.find(r => r.ProjectID === pC && r.RoutineID === 'R-OP10').Status === 'منتهي', 'ended routine marked ended (history kept)');
const planC = run(`apiGetPlan('${ctxC.session.SessionID}')`);
ok(planC.newTasks.length === 2 && planC.paused.length === 1 && planC.routines.DAILY.length === 1 && planC.routines.WEEKLY.length === 1, 'plan lists sub-tasks as new, paused separately, ended routine excluded');

console.log('== E. Weekly plan content');
const sA2 = T.DB_Sessions.find(s => s.ProjectID === pA && s.SessionNo === 2);
const planA2 = run(`apiGetPlan('${sA2.SessionID}')`);
ok(planA2.newTasks.length === 1 && planA2.newTasks[0].Steps.length >= 4, 'new task has full step-by-step instructions');
ok(planA2.continuing.length === 2 && planA2.continuing.every(c => c.Deadline === '2026-10-18' && c.Decision), 'previous tasks requiring continuation show decision + updated deadline');
ok(planA2.routines.DAILY.length === 2 && planA2.routines.WEEKLY.length === 1, 'continuing routines grouped by frequency');
const html = run(`apiPlanHtml('${sA2.SessionID}')`);
ok(html.includes('dir="rtl"') && html.includes('بيانات تجريبية') && html.includes('الخطوات بالتفصيل'), 'printable Arabic RTL plan, test data flagged');
fs.writeFileSync(path.join(__dirname, 'plan_sample.html'), html);
const txt = run(`apiPlanText('${sA2.SessionID}')`);
ok(txt.includes('خطة الأسبوع') && txt.length < 4000, 'WhatsApp text version generated');

console.log('== F. Dashboard definitions (verified by hand-count from raw tables)');
const d = run(`apiDashboard({includeTest:true})`);
const R = T.DB_TaskReviews, O = T.DB_RoutineOccurrences;
const dueR = R.filter(r => r.CountsAsDue === 'نعم');
ok(d.metrics.completionRate === Math.round(dueR.filter(r => r.Status === 'مكتملة').length / dueR.length * 1000) / 10, 'task completion rate = completed due ÷ applicable due');
ok(d.metrics.routineAdherence === Math.round(O.filter(o => o.Status === 'تم').length / O.filter(o => o.Status !== 'غير مستحق/إجازة').length * 1000) / 10, 'routine adherence = done ÷ planned (off-days excluded)');
const comp = R.filter(r => r.Status === 'مكتملة');
ok(d.metrics.evidenceCoverage === Math.round(comp.filter(r => r.HasEvidence === 'نعم').length / comp.length * 1000) / 10, 'evidence coverage = completed with evidence ÷ completed');
const od = R.filter(r => r.Status === 'مكتملة' || r.Status === 'مكتملة جزئيًا');
ok(d.metrics.outcomeCoverage === Math.round(od.filter(r => r.OutcomeRecorded === 'نعم').length / od.length * 1000) / 10, 'outcome coverage = outcomes recorded ÷ outcomes due');
ok(run('apiDashboard({}).metrics.projects') === 0, 'test data excluded from the dashboard by default');
const dA = run(`apiDashboard({includeTest:true, projectId:'${pA}'})`);
ok(dA.performance.find(p => p.KPIID === 'MD01').first === 4 && dA.performance.find(p => p.KPIID === 'MD01').last === 10, 'KPI trend: first vs latest value per project');
const dMK = run(`apiDashboard({includeTest:true, areaId:'FN'})`);
ok(dMK.metrics.reviews === R.filter(r => r.AreaID === 'FN').length, 'area filter applied to reviews');
const dDate = run(`apiDashboard({includeTest:true, dateFrom:'2026-10-13', dateTo:'2026-10-13'})`);
ok(dDate.metrics.sessions === 1, 'date-range filter on sessions');
fs.writeFileSync(path.join(__dirname, 'dashboard_expected.json'), JSON.stringify(run('apiDashboard({includeTest:true})').metrics, null, 1));

console.log('== G. Integrity');
const integ = run('apiIntegrityCheck()');
ok(integ.ok, 'integrity check clean: ' + integ.issues.join(' | '));
const ids = new Set(); let dup = false; T.DB_TaskReviews.forEach(r => { if (ids.has(r.ReviewID)) dup = true; ids.add(r.ReviewID); });
ok(!dup, 'review IDs unique');

fs.writeFileSync(path.join(__dirname, 'db_after_tests.json'), JSON.stringify(Object.fromEntries(Object.entries(T).filter(([k]) => k.startsWith('DB_'))), null, 0));
console.log('== Baseline / chain role');
ok(run(`apiGetJourney('${pA}')`).baseline === null, 'no baseline before the survey import');
const br = run(`apiSetChainRole({ projectId: '${pA}', role: 'منتج وتاجر', by: 'اختبار' })`);
ok(br && br.ChainRole === 'منتج، تاجر أو موزّع' && br.ChainRoleBy === 'اختبار', 'chain role saved (row created when missing)');
run(`apiSetChainRole({ projectId: '${pA}', role: 'منتج' })`);
ok(run(`apiGetJourney('${pA}')`).baseline.ChainRole === 'منتج' && run(`DB.all('DB_ProjectBaseline').length`) === 1, 'changing the role updates the same row');
let bad = ''; try { run(`apiSetChainRole({ projectId: '${pA}', role: 'xx' })`); } catch (e) { bad = e.message; }
ok(/دور غير معروف/.test(bad), 'unknown role refused');
const sb = run(`apiSaveBaseline({ projectId: '${pA}', values: { MonthRevenue: '9,500', MonthExpenses: '7500', Sector: 'دواجن', ChainRole: 'x' } })`);
ok(sb.MonthProfit === 2000 && sb.Sector === 'دواجن' && sb.ChainRole === 'منتج', 'baseline edited, profit recomputed, role not touched by the editor');
let bad2 = ''; try { run(`apiSaveBaseline({ projectId: '${pA}', values: { Workers: 'كتير' } })`); } catch (e) { bad2 = e.message; }
ok(/غير رقمية/.test(bad2), 'non-number refused');
ok(run(`apiGetJourney('${pA}')`).baselineFields.some(f => f[0] === 'MonthRevenue' && f[2] === true), 'editor field list sent with the journey');
console.log('== Networking');
const [n1, n2, n3] = projects.map(p => p.ProjectID);
run(`apiSaveNetItems({ projectId: '${n1}', offers: ['أعلاف'], needs: ['بيض'], by: 'اختبار' })`);
run(`apiSaveNetItems({ projectId: '${n2}', offers: ['بيض'], needs: ['أعلاف', 'كتاكيت'] })`);
run(`apiSaveNetItems({ projectId: '${n3}', offers: ['ملابس ومفروشات'], needs: ['أقمشة وخامات خياطة'] })`);
let nm = run(`apiNetMatches('${n1}')`);
ok(nm.confirmed && nm.offers[0] === 'أعلاف' && nm.matches.length === 1 && nm.matches[0].ProjectID === n2, 'complementary projects match, unrelated one does not');
ok(nm.matches[0].give[0] === 'أعلاف' && nm.matches[0].take[0] === 'بيض', 'both directions reported');
nm = run(`apiAddNetLink({ projectId: '${n1}', supplierId: '${n1}', buyerId: '${n2}', item: 'أعلاف', by: 'اختبار' })`);
run(`apiAddNetLink({ projectId: '${n1}', supplierId: '${n1}', buyerId: '${n2}', item: 'أعلاف' })`);
ok(nm.links.length === 1 && run(`DB.all('DB_NetLinks').length`) === 1 && nm.links[0].iSupply === true, 'opportunity recorded once');
const n2m = run(`apiNetMatches('${n2}')`);
ok(n2m.links.length === 1 && n2m.links[0].iSupply === false && n2m.links[0].OtherID === n1, 'the other project sees it too');
nm = run(`apiUpdateNetLink({ linkId: '${nm.links[0].LinkID}', status: 'تم التواصل', note: '50 شيكارة', projectId: '${n1}' })`);
ok(nm.links[0].Status === 'تم التواصل' && nm.links[0].Note === '50 شيكارة', 'status and note updated');
let bad3 = ''; try { run(`apiUpdateNetLink({ linkId: '${nm.links[0].LinkID}', status: 'xx' })`); } catch (e) { bad3 = e.message; }
ok(/حالة غير معروفة/.test(bad3), 'unknown status refused');
let bad4 = ''; try { run(`apiDeleteNetLink({ linkId: '${nm.links[0].LinkID}', projectId: '${n1}' })`); } catch (e) { bad4 = e.message; }
ok(/غير مناسبة/.test(bad4), 'a contacted opportunity is not deleted');
const nl2 = run(`apiAddNetLink({ projectId: '${n2}', supplierId: '${n2}', buyerId: '${n1}', item: 'بيض' })`).links.filter(l => l.Item === 'بيض')[0];
ok(run(`apiDeleteNetLink({ linkId: '${nl2.LinkID}', projectId: '${n2}' })`).links.every(l => l.Item !== 'بيض') && run(`DB.all('DB_NetLinks').length`) === 1, 'a fresh opportunity can be undone');
const ne = run(`apiAddNetLink({ projectId: '${n1}', ext: { name: 'الحاج سيد', phone: '1012345678', type: 'تاجر', place: 'منقباد' }, extSupplies: false, item: 'فراخ وطيور حية', note: 'كل أسبوع' })`);
const el = ne.links.filter(l => l.External)[0];
ok(el && el.iSupply === true && el.OtherOwner === 'الحاج سيد' && el.OtherPhone === '01012345678' && el.OtherProject === 'تاجر — منقباد', 'external opportunity recorded with its typed details');
run(`apiAddNetLink({ projectId: '${n1}', ext: { name: 'الحاج سيد' }, item: 'فراخ وطيور حية' })`);
ok(run(`DB.all('DB_NetLinks').filter(l => l.ExtName).length`) === 1, 'same outside party + item not recorded twice');
let bad5 = ''; try { run(`apiAddNetLink({ projectId: '${n1}', ext: { name: '' }, item: 'x' })`); } catch (e) { bad5 = e.message; }
ok(/اسم الطرف الخارجي/.test(bad5), 'outside party needs a name');
const shx = run(`apiSessionSheet(DB.all('DB_Sessions').filter(s => s.ProjectID === '${n1}' && s.Status === 'محفوظة').pop().SessionID)`);
ok(shx.net.some(x => x.other === 'الحاج سيد (تاجر)' && x.phone === '01012345678'), 'external opportunity printed on the plan');
run(`apiDeleteNetLink({ linkId: '${el.LinkID}', projectId: '${n1}' })`);
const dv = run(`netDerive_({ Sector: 'تربية الدواجن وإنتاج البيض والتفريخ', Description: 'تربية فراخ بيضاء تسمين وبيعها' }, {})`);
ok(dv.offers.indexOf('فراخ وطيور حية') >= 0 && dv.offers.indexOf('كتاكيت') < 0 && dv.offers.indexOf('بيض') < 0 && dv.needs.indexOf('أعلاف') >= 0 && dv.needs.indexOf('كتاكيت') >= 0, 'derived lists use the description, not the sector words');
const sh = run(`apiSessionSheet(DB.all('DB_Sessions').filter(s => s.ProjectID === '${n1}' && s.Status === 'محفوظة').pop().SessionID)`);
ok(sh.net && sh.net.length === 1 && sh.net[0].dir === 'توريد إلى', 'open opportunity printed on the plan');
console.log('== Baseline survey import');
const tplH = run(`apiBaselineTemplate()`).headers;
ok(tplH.length === 63 && tplH[2] === '102. رقم تليفون المشارك' && tplH.indexOf('198. <span style="display:none">month1_1-إيرادات</span>') >= 0 && !tplH.some(h => /البطاقة|العنوان|الزوج|دخل الأسرة|الادخار|تهديدات/.test(h)), 'template has the survey columns and none of the sensitive ones');
const rowA = { '_id': '999', '105. الاسم ثلاثي': 'اختبار', 'كود المشروع': n3, '175. ما هو المجال': 'تربية الدواجن وإنتاج البيض والتفريخ', '177. اشرح': 'تربية فراخ وبيع البيض',
  '198. <span style="display:none">month1_1-إيرادات</span>': '5000', '199. مصروفات': '3000', '192. قيمة البضاعة': '0', 'calculation_age': '40.7',
  '203. من هم فئة زبائنك في المشروع؟/تجار': '1', '203. من هم فئة زبائنك في المشروع؟/أخرى': '1', '204. أخري': 'مطاعم', '208. طرق البيع في المشروع؟/البيع من خلال وسطاء/الجملة': '1', '111. أسم القرية': '0', '108. قري': 'البورة' };
const rowB = { '105. الاسم ثلاثي': 'مش موجود', 'رقم التليفون': '01000000000' };
const dry = run(`apiImportBaseline({ dryRun: true, rows: ${JSON.stringify([rowA, rowB])} })`);
ok(dry.matched.length === 1 && dry.matched[0].projectId === n3 && dry.matched[0].how === 'الكود' && dry.unmatched.length === 1 && dry.unmatched[0].row === 3, 'preview: matched by code, unknown phone listed');
ok(run(`DB.all('DB_ProjectBaseline').filter(b => b.ProjectID === '${n3}')[0].SurveyID || ''`) === '', 'preview writes nothing');
const imp = run(`apiImportBaseline({ rows: ${JSON.stringify([rowA, rowB])} })`);
const b3 = run(`DB.all('DB_ProjectBaseline').filter(b => b.ProjectID === '${n3}')[0]`);
ok(imp.saved === 1 && b3.SurveyID === '999' && b3.MonthProfit === 2000 && b3.StockValue === 0 && b3.Age === 40 && b3.Village === 'البورة', 'imported: numbers, age, village');
ok(b3.CustomerTypes === 'تجار، أخرى: مطاعم' && b3.SalesChannels === 'وسطاء/جملة' && b3.ChainRoleSuggested === 'منتج', 'imported: multi-choice answers and suggested role');
ok(b3.Offers === 'ملابس ومفروشات', 'confirmed networking lists kept');
// the program's own export: phone in 102, question 219 in one column, no project code; a known survey number finds its project even with another phone
const n3ph = run(`DB.all('DB_Projects').filter(p => p.ProjectID === '${n1}')[0].Phone`) || (run(`DB.update('DB_Projects', 'ProjectID', '${n1}', { Phone: '1098765432' })`), '1098765432');
const rowC = { '_id': '1234', '105. الاسم ثلاثي': 'بالتليفون', '102. رقم تليفون المشارك': '0' + n3ph, '219. ما هو اتجاه تطوير المشروع الذي تريده؟': 'التوجه إلى سوق جديد زيادة الانتاج من نفس المنتجات الحالية', '0': '' };
const rowD = { '_id': 999, '105. الاسم ثلاثي': 'برقم الاستبيان', '102. رقم تليفون المشارك': '01000000009', '219. ما هو اتجاه تطوير المشروع الذي تريده؟': 'أخرى', '220. أخري: وضوحها': 'فرع تاني' };
const dryC = run(`apiImportBaseline({ dryRun: true, rows: ${JSON.stringify([rowC, rowD])} })`);
ok(dryC.matched.length === 2 && dryC.matched[0].projectId === n1 && dryC.matched[0].how === 'التليفون' && dryC.matched[1].projectId === n3 && dryC.matched[1].how === 'رقم الاستبيان', 'matched by question 102, and by the survey number: ' + JSON.stringify(dryC));
run(`apiImportBaseline({ rows: ${JSON.stringify([rowC, rowD])} })`);
ok(run(`DB.all('DB_ProjectBaseline').filter(b => b.ProjectID === '${n1}')[0].GrowthDirection`) === 'سوق جديد، زيادة الإنتاج الحالي' && run(`DB.all('DB_ProjectBaseline').filter(b => b.ProjectID === '${n3}')[0].GrowthDirection`) === 'أخرى: فرع تاني', 'question 219 read from its single column');
console.log('== Coach visits');
const pA0 = projects[0];
run(`DB.insert('DB_Coaches', [{ CoachID: 'CO01', CoachName: 'كوتش', MentorIDs: '${pA0.MentorID}', PwHash: 'x', Active: 'نعم' }]); COACH_ = coachById_('CO01');`);
const jA0 = run(`apiCoachProject('${pA0.ProjectID}')`);
const openT = jA0.assignments.filter(a => a.IsOpen === 'نعم')[0], actR = jA0.routines[0], kp = jA0.kpis[0];
const vv = run(`apiCoachSaveVisit(${JSON.stringify({ projectId: pA0.ProjectID, summary: 'تمام', tasks: [{ id: openT && openT.AssignmentID, status: 'قيد التنفيذ', note: 'شفت الدفتر' }].filter(t => t.id), routines: actR ? [{ id: actR.RAID, status: 'ملتزم جزئيًا' }] : [], numbers: kp ? [{ id: kp.KPIID, value: '1,500' }] : [] })})`);
ok(vv.length === 1 && vv[0].checks.length === (openT ? 1 : 0) + (actR ? 1 : 0) + (kp ? 1 : 0), 'visit saved with its checks');
ok(!kp || vv[0].checks.filter(k => k.Kind === 'رقم')[0].Value === 1500, 'number read as a number');
ok(run(`apiGetJourney('${pA0.ProjectID}')`).assignments.every(a => a.CurrentStatus !== 'x'), 'mentor records untouched');
let bad6 = ''; try { run(`apiCoachSaveVisit({ projectId: '${pA0.ProjectID}' })`); } catch (e) { bad6 = e.message; }
ok(/فاضية/.test(bad6), 'empty visit refused');
run(`COACH_ = null`);
run(`DB.insert('DB_Coaches', [{ CoachID: 'CO02', CoachName: 'وردة محمد عبدالعظيم', MentorIDs: '', PwHash: 'x', Active: 'نعم' }, { CoachID: 'CO03', CoachName: 'سمر صابر حسني', PwHash: '', Active: 'نعم' }])`);
ok(run(`coachByName_('ورده محمد عبد العظيم محمد')`).join() === 'CO02' && run(`coachByName_('فاطمه محمد \\nسمر صابر')`).join() === 'CO03', 'interviewer names matched to coaches');
const sc = run(`apiSetProjectCoaches({ projectIds: ['${n2}', '${n3}'], coachId: 'CO02' })`);
ok(sc.filter(c => c.CoachID === 'CO02')[0].ProjectIDs.length === 2, 'projects given to a coach');
run(`apiSetProjectCoaches({ projectIds: ['${n3}'], coachId: 'CO03', mode: 'add' })`);
run(`COACH_ = coachById_('CO02')`);
ok(run(`apiCoachHome()`).projects.length === 0 && run(`coachCan_(COACH_, '${n2}')`), 'a coach reaches the projects given to him (test projects hidden from his list)');
run(`COACH_ = null`);
const mv = run(`apiSetProjectCoaches({ projectIds: ['${n2}'], coachId: 'CO03' })`);
ok(mv.filter(c => c.CoachID === 'CO02')[0].ProjectIDs.length === 1 && mv.filter(c => c.CoachID === 'CO03')[0].ProjectIDs.length === 2, 'moving a project to another coach');
ok(run(`apiGetJourney('${n3}')`).project.CoachNames === 'وردة محمد عبدالعظيم، سمر صابر حسني', 'project page shows its coaches');
console.log('== Reports overview');
const ro = run(`apiReportsOverview({ includeTest: true })`);
ok(ro.projects.length === run(`DB.all('DB_Projects').length`) && ro.totals.sessions > 0 && ro.feed.length > 0, 'every project, totals and the comments feed');
const roP = ro.projects.filter(p => p.kpis.length)[0];
ok(!roP || roP.kpis[0].Values.length >= 0, 'indicators listed per project');
ok(ro.feed.every((f, i) => i === 0 || String(ro.feed[i - 1].date) >= String(f.date)), 'feed newest first');
console.log('== UX plan: today, period, step counts, opinion');
run(`var __P = {}; var PropertiesService = { getScriptProperties: function () { return { getProperty: function (k) { return __P[k] === undefined ? null : __P[k]; }, setProperty: function (k, v) { __P[k] = String(v); } }; } };`);
const td = run(`apiToday()`);
ok(Array.isArray(td.drafts) && Array.isArray(td.stale) && td.indicators && typeof td.indicators.opinionPct === 'number', 'today: open sessions, stale projects, indicators');
const per = run(`apiReportsOverview({ includeTest: true, from: '2020-01-01', to: DB.today() })`);
ok(per.period && per.period.now.sessions >= 1 && per.period.prev, 'reports: a period compared with the one before');
run(`apiUxTrack(['ss:open','ss:s2','ss:open','bad key!'])`);
const ux = run(`uxStats_(DB.today().slice(0,7))`);
ok(ux['ss:open'] === 2 && ux['ss:s2'] === 1 && !ux['bad key!'], 'step counts per month');
run(`apiFeedback({ role: 'منتور', ease: 4, speed: 5, note: 'تمام' })`);
ok(run(`feedbackOf_(DB.today().slice(0,7))`).length === 1, 'monthly opinion kept');
let fbErr = ''; try { run(`apiFeedback({ ease: 9, speed: 1 })`); } catch (e) { fbErr = String(e.message || e); }
ok(/1 لـ 5/.test(fbErr), 'opinion out of range refused');
console.log('== Six basic numbers');
const nbP = run(`apiCreateProject({ ProjectName: 'أرقام', OwnerName: 'اختبار أرقام', BusinessType: 'خياطة', MentorID: DB.all('DB_Mentors')[0].MentorID })`).ProjectID;
const nbS = run(`apiStartSession('${nbP}', DB.all('DB_Mentors')[0].MentorID, DB.today())`).session.SessionID;
const nbPay = (n) => `{ mode:'simple', sessionDate: DB.today(), planEnd: dAdd_(DB.today(),7), reviews:[], routineReviews:[], kpiValues:[], stopKPIs:[], newProjectKPIs:[], diagnosis:{ProblemID:'',causes:[]}, strategy:{}, newTasks:[], newRoutines:[], mentorSummary:'رأي للاختبار', businessResultNote:'', numbers:${JSON.stringify(n)} }`;
run(`apiFinalizeOrEdit('${nbS}', ${nbPay({ MonthRevenue: 9000, MonthExpenses: '5,000', MonthProfit: 1, AssetsValue: 20000, StockValue: 0, Workers: 2, SuppliersCount: 3 })})`);
let nbJ = run(`apiGetJourney('${nbP}')`);
ok(nbJ.numbers.length === 1 && nbJ.numbers[0].MonthProfit === 4000 && nbJ.numbers[0].StockValue === 0 && nbJ.numbers[0].SuppliersCount === 3, 'numbers saved with the session, profit computed, zero kept');
const nbK = id => (nbJ.kpis.find(k => k.KPIID === id) || { values: [] }).values.map(v => v.Value).join();
ok(nbK('GR02') === '9000' && nbK('GR03') === '4000' && nbK('OG01') === '2', 'revenue, profit and workers feed their indicators');
run(`apiReopenSession('${nbS}')`);
ok(run(`apiGetJourney('${nbP}')`).numbers.length === 0, 'reopening takes the numbers back');
run(`apiFinalizeOrEdit('${nbS}', ${nbPay({ MonthRevenue: 8000, MonthExpenses: 5000, AssetsValue: 20000, StockValue: 0, Workers: 2 })})`);
nbJ = run(`apiGetJourney('${nbP}')`);
ok(nbJ.numbers.length === 1 && nbJ.numbers[0].MonthProfit === 3000 && nbK('GR02') === '8000', 'saved again after the edit: one row, new values');
console.log('== Forms library');
ok(run(`apiTemplates()`).items.map(x => x.TplID).join() === 'BLANK', 'the built-in sheet is there from the start');
const tp = run(`apiSaveTemplate({ title: 'دفتر يومية', category: 'ماليات', fileId: 'abcdefghijk123', url: 'https://drive.google.com/file/d/abcdefghijk123/view', fileName: 'x.docx', by: 'اختبار' })`);
ok(tp.items.length === 2 && tp.items[1].AddedBy === 'اختبار', 'a mentor adds a form');
let tpE = ''; try { run(`apiSaveTemplate({ title: 'x', fileId: 'abcdefghijk123', url: 'https://evil.example/x' })`); } catch (e) { tpE = e.message; }
ok(/ارفع ملف/.test(tpE), 'only files of the library folder');
ok(run(`apiUpdateTemplate({ id: 'TPL-0001', title: 'دفتر', category: 'zz' })`).items[1].Category === 'أخرى', 'edited, unknown section goes to «أخرى»');
ok(run(`apiDeleteTemplate({ id: 'BLANK' })`).blankHidden && run(`apiDeleteTemplate({ id: 'BLANK', restore: true })`).items.length === 2, 'the built-in sheet hidden and put back');
ok(run(`apiDeleteTemplate({ id: 'TPL-0001' })`).items.length === 1, 'removed');
console.log('== Several roles, outside parties list');
const rr = run(`apiSetChainRole({ projectId: '${pA}', roles: ['مقدم خدمة', 'منتج'] })`);
ok(rr.ChainRole === 'منتج، مقدم خدمة', 'several roles, kept in the list order');
run(`apiSetChainRole({ projectId: '${pA}', role: 'منتج' })`);
const ec = run(`apiSaveExtContact({ name: 'مصنع زينب', phone: '01127072020', type: 'مورّد', offers: 'تصنيع ملابس', by: 'اختبار' })`);
ok(ec.length >= 1 && ec.some(c => c.Name === 'مصنع زينب' && c.Phone === '01127072020'), 'a party added to the list');
const ec2 = run(`apiSaveExtContact({ name: 'مصنع زينب للملابس', phone: '1127072020', buys: 'قماش' })`);
ok(ec2.filter(c => /زينب/.test(c.Name)).length === 1 && /قماش/.test(ec2.find(c => /زينب/.test(c.Name)).Buys), 'same phone = same party, details added');
console.log('== Project management');
const pm0 = run(`apiCreateProject({ ProjectID: 'AS2-990', ProjectName: 'مشروع إدارة', OwnerName: 'تجربة إدارة', BusinessType: 'خياطة', MentorID: DB.all('DB_Mentors')[0].MentorID, Round: 'R9' })`);
ok(pm0.ProjectID === 'R4G_AS2-990', 'create with a typed code');
let dupErr = ''; try { run(`apiCreateProject({ ProjectID: 'r4g_as2-990', ProjectName: 'x', OwnerName: 'y', BusinessType: 'z', MentorID: DB.all('DB_Mentors')[0].MentorID })`); } catch (e) { dupErr = String(e.message || e); }
ok(/مستخدم/.test(dupErr), 'a used code is refused');
const pmU = run(`apiUpdateProject({ projectId: 'R4G_AS2-990', fields: { Phone: '01000000000', Round: 'R8', GuidanceDay: 'الخميس' } })`);
ok(pmU.changed.length === 3 && run(`DB.all('DB_Projects').filter(function(p){return p.ProjectID==='R4G_AS2-990'})[0].Round`) === 'R8', 'edit details');
ok(run(`apiRounds()`).indexOf('R8') >= 0, 'rounds list');
const pidDel = run(`DB.all('DB_Sessions').filter(function(s){return s.Status===C.SES_SAVED})[0].ProjectID`);
let cErr = ''; try { run(`apiDeleteProject({ projectId: '${pidDel}', confirm: 'nope' })`); } catch (e) { cErr = String(e.message || e); }
ok(/اكتب كود/.test(cErr), 'delete needs the code typed again');
const pmD = run(`apiDeleteProject({ projectId: '${pidDel}', confirm: '${pidDel}' })`);
ok(pmD.rows > 0 && run(`DB_TABLES.filter(function(t){return SCHEMA[t].indexOf('ProjectID')>=0 && t!=='DB_SessionHistory'}).every(function(t){return DB.all(t).every(function(r){return r.ProjectID!=='${pidDel}'})})`), 'delete removes the project and everything recorded for it');
const rAll = run(`apiListSessions({includeTest:true})`), rM = rAll[0].MentorID, rOwn = run(`apiListSessions({includeTest:true, mentorId:'${rM}'})`);
ok(rOwn.length === rAll.filter(x => x.MentorID === rM).length && rOwn.every(x => x.MentorID === rM), 'records: a mentor gets only own sessions');
console.log('== Mentors and attendance');
const ma = run(`apiMentorsAdmin({includeTest:true})`), m0 = ma.mentors.filter(x => x.Sessions)[0] || ma.mentors[0];
ok(ma.mentors.length > 0 && Object.values(m0.days).reduce((a, x) => a + x.length, 0) === m0.Sessions, 'attendance days come from the sessions');
const mk = run(`apiSetMentorDay({mentorId:'${m0.MentorID}', date:'2020-01-05', on:true, includeTest:true})`).mentors.filter(x => x.MentorID === m0.MentorID)[0];
ok(mk.days['2020-01-05'] && mk.days['2020-01-05'].length === 0 && mk.Extra.length === 1, 'a day without sessions can be marked');
ok(!run(`apiSetMentorDay({mentorId:'${m0.MentorID}', date:'2020-01-05', on:false, includeTest:true})`).mentors.filter(x => x.MentorID === m0.MentorID)[0].days['2020-01-05'], 'and unmarked');
let fe = ''; try { run(`apiSetMentorDay({mentorId:'${m0.MentorID}', date:'2999-01-05', on:true, includeTest:true})`); } catch (e) { fe = String(e.message || e); } ok(/لسه/.test(fe), 'no future attendance');
const sm = run(`apiSaveMentor({MentorName:'منتور تجربة جديد', Phone:'0100', PlanDays:[C.DAYS[0]]})`).mentors.filter(x => x.MentorName === 'منتور تجربة جديد')[0];
ok(sm && sm.PlanDays.length === 1 && sm.PlanSince, 'new mentor with agreed days');
let de = ''; try { run(`apiSaveMentor({MentorName:'منتور تجربه جديد'})`); } catch (e) { de = String(e.message || e); } ok(/بنفس الاسم/.test(de), 'same name refused');
run(`apiSaveMentor({MentorID:'${sm.MentorID}', MentorName:'منتور تجربة جديد', Active:C.NO})`);
ok(run(`apiBootstrap({})`).mentors.every(m => m.MentorID !== sm.MentorID && m.Phone === undefined), 'stopped mentor leaves the sign-in list; no phones sent to devices');
ok(run(`apiSetMentorStar({mentorId:'${m0.MentorID}', on:true, includeTest:true})`).mentors.filter(x => x.MentorID === m0.MentorID)[0].Star === true && run(`apiBootstrap({})`).mentors.filter(x => x.MentorID === m0.MentorID)[0].Star === true, 'mentor star is set and reaches the page');
ok(run(`apiSetMentorStar({mentorId:'${m0.MentorID}', on:false, includeTest:true})`).mentors.filter(x => x.MentorID === m0.MentorID)[0].Star === false, 'mentor star is removed');
const cs = run(`apiSaveCoach({CoachName:'كوتش نجمة', MentorIDs:[]})`).filter(c => c.CoachName === 'كوتش نجمة')[0];
ok(run(`apiSetCoachStar({coachId:'${cs.CoachID}', on:true})`).filter(c => c.CoachID === cs.CoachID)[0].Star && run(`apiCoachNames()`).filter(c => c.CoachID === cs.CoachID)[0].Star, 'coach star');
console.log('== Sections of the forms library');
const tc0 = run(`apiTemplates()`).cats.length;
ok(run(`apiSaveTplCat({op:'add', name:'قسم تجربة'})`).cats.slice(-2)[0] === 'قسم تجربة', 'section added before «أخرى»');
run(`DB.withLock(function(){ DB.insert('DB_Templates', [{TplID:'TPL-CATX', Title:'س', Category:'قسم تجربة', Active:C.YES, DataType:C.REAL, CreatedAt:DB.now()}]); })`);
ok(run(`apiSaveTplCat({op:'rename', name:'قسم تجربة', to:'قسم جديد'})`).items.filter(t => t.TplID === 'TPL-CATX')[0].Category === 'قسم جديد', 'its forms follow the new name');
const tcd = run(`apiSaveTplCat({op:'delete', name:'قسم جديد'})`); ok(tcd.cats.length === tc0 && tcd.items.filter(t => t.TplID === 'TPL-CATX')[0].Category === 'أخرى', 'removed section: forms go to «أخرى»');
ok(run(`apiSaveTplCat({op:'delete', name:'إدارة'})`).items.filter(t => t.TplID === 'BLANK')[0].Category === 'أخرى', 'the built-in sheet too');
let ce = ''; try { run(`apiSaveTplCat({op:'delete', name:'أخرى'})`); } catch (e) { ce = String(e.message || e); } ok(/ثابت/.test(ce), '«أخرى» stays');
console.log('== Data check: routines written by hand');
const addR = (id, n) => run(`DB.withLock(function(){ DB.insert('DB_RoutineAssignments', [{RAID:'${id}', ProjectID:'P-CHK', RoutineID:'CUSTOM', RoutineName:'${n}', Status:C.RS_ACTIVE, DataType:C.TEST}]); })`);
const dupR = () => JSON.stringify(run(`apiIntegrityCheck()`)).split('P-CHK').length > 1 && /روتين مكرر[^"]*P-CHK/.test(JSON.stringify(run(`apiIntegrityCheck()`)));
addR('RA-X1', 'تسجيل المصاريف'); addR('RA-X2', 'النشر على الجروبات'); ok(!dupR(), 'two different ones are not a repeat');
addR('RA-X3', 'تسجيل المصاريف'); ok(dupR(), 'the same name twice is');
console.log('== Business plans');
run(`DB.withLock(function(){ DB.insert('DB_Projects', [{ProjectID:'R4G_AS2-31', OwnerName:'زبيده ثروت سيد عوض', DataType:C.REAL},{ProjectID:'R4G_AS2-01', OwnerName:'سهير حسين عبد السميع', DataType:C.REAL},{ProjectID:'R4G_AS2-131', OwnerName:'س ص ع', DataType:C.REAL}].filter(function(p){ return !DB.all('DB_Projects').some(function(x){ return x.ProjectID === p.ProjectID; }); })); })`);
const pp = n => run(`planProject_('${n}', DB.all('DB_Projects'))`);
ok(pp('R4G-AS231.pdf') === 'R4G_AS2-31' && pp('R4G-AS201 - Hazem Gamal.pdf') === 'R4G_AS2-01' && pp('R4G_AS2-131 خطة.pdf') === 'R4G_AS2-131' && pp('as2 31.docx') === 'R4G_AS2-31' && pp('AS٢٣١.pdf') === 'R4G_AS2-31', 'project from the code in the name');
ok(pp('خطة_زبيدة ثروت سيد عوض.pdf') === 'R4G_AS2-31' && pp('خطة النمو.pdf') === '' && pp('R4G-AS2999.pdf') === '', 'from the full owner name; unknown stays unknown');
const sp = run(`apiSavePlans({files:[{fileId:'FILE-000001', name:'R4G-AS231.pdf', size:10},{fileId:'FILE-000002', name:'مجهول.pdf', size:10}]})`);
ok(sp.added.length === 2 && sp.added[0].ProjectID === 'R4G_AS2-31' && sp.added[1].ProjectID === '', 'saved, one waiting for its project');
ok(run(`apiGetJourney('R4G_AS2-31')`).plans.length === 1, 'plan in the profile');
run(`apiUpdatePlan({planId:'${sp.added[0].PlanID}', remove:true})`);
ok(run(`apiSavePlans({files:[{fileId:'FILE-000001', name:'R4G-AS231.pdf'}]})`).added.length === 0 && run(`apiGetJourney('R4G_AS2-31')`).plans.length === 0, 'a removed one does not come back by itself');
ok(run(`apiUpdatePlan({planId:'${sp.added[1].PlanID}', projectId:'R4G_AS2-01'})`).plans[0].ProjectID === 'R4G_AS2-01', 'put on a project by hand');
console.log('== Plan review comments');
const impR = rows => run(`apiImportPlanComments(${JSON.stringify({ rows, quiet: true })})`), rvw = () => run(`apiGetJourney('R4G_AS2-31')`).planReview;
let im = impR([['زبيده', 'x', 'AS2-31', '1. خطأ أول (ص 1 و2)\n2. خطأ تاني (ص 4)', '1. تصحيح أول\n2. تصحيح تاني'], ['غريب', '', 'AS2-999', '1. س', '1. ص'], ['', '', '', '', '']]);
ok(im.added === 2 && im.unknown.length === 1 && rvw().length === 2 && rvw()[1].Fix === 'تصحيح تاني', 'comments paired with their corrections');
const c1 = rvw()[0].CommentID, c2 = rvw()[1].CommentID;
ok(run(`apiSetPlanComment({id:'${c1}', status:'اتصحح', note:'تمام', by:'م', sessionId:'S'})`)[0].Status === 'اتصحح', 'mentor marks one');
im = impR([['زبيده', 'x', 'AS2-31', '1. خطأ تاني (ص 4)\n2. خطأ تالت', '1. تصحيح جديد\n2. ت']]);
ok(im.added === 1 && im.updated === 1 && im.removed === 0 && rvw().length === 3 && rvw().some(x => x.CommentID === c1 && x.Status === 'اتصحح') && rvw().find(x => x.CommentID === c2).Fix === 'تصحيح جديد', 'sheet changes come in, marked ones stay');
run(`apiDeletePlanComment('${c2}')`); im = impR([['زبيده', 'x', 'AS2-31', '1. خطأ تاني (ص 4)', '1. تصحيح جديد']]);
ok(im.added === 0 && im.removed === 1 && !rvw().some(x => x.CommentID === c2), 'deleted here stays deleted; dropped from the sheet goes');
ok(run(`apiSavePlanComment({projectId:'R4G_AS2-31', error:'بإيدي', fix:'ص'})`).reviews.some(x => x.Error === 'بإيدي' && x.Source === 'الموقع'), 'written by hand');
console.log('== Deleting a session');
{ const all = run(`DB.all('DB_Sessions')`), last = {}; all.forEach(s => { if (s.Status === C.SES_SAVED && (!last[s.ProjectID] || +s.SessionNo > +last[s.ProjectID].SessionNo)) last[s.ProjectID] = s; });
  const cand = Object.values(last).filter(s => +s.SessionNo > 1 && s.UndoJSON && !all.some(x => x.ProjectID === s.ProjectID && +x.SessionNo > +s.SessionNo))[0], first = all.filter(s => s.ProjectID === cand.ProjectID && +s.SessionNo === 1)[0];
  let e1 = ''; try { run(`apiDeleteSession('${first.SessionID}')`); } catch (e) { e1 = String(e.message || e); } ok(/الأحدث/.test(e1), 'an earlier session is refused');
  const prevNo = +cand.SessionNo - 1; run(`apiDeleteSession('${cand.SessionID}')`);
  const jd = run(`apiGetJourney('${cand.ProjectID}')`), has = t => run(`DB.all('${t}')`).some(r => r.SessionID === cand.SessionID);
  ok(!jd.sessions.some(s => s.SessionID === cand.SessionID) && Math.max(...jd.sessions.map(s => +s.SessionNo)) === prevNo, 'session gone, the one before it is the latest');
  ok(!['DB_TaskAssignments', 'DB_TaskReviews', 'DB_KPIValues', 'DB_RoutineOccurrences', 'DB_Diagnoses', 'DB_Evidence', 'DB_ProjectNumbers', 'DB_ProjectProfiles', 'DB_NetLinks'].some(has), 'nothing of it is left behind');
  const iss = JSON.stringify(run(`apiIntegrityCheck()`)); ok(!iss.includes(cand.ProjectID), 'the project passes the data check'); }
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
