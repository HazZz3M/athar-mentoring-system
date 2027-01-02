/* The Supabase server's engine (edge/engine.mjs) driven the way edge/server.ts drives it — load what is needed, run,
   load more and run again, write in one go — against an in-memory store, compared step by step with the plain
   in-memory adapter used by the other tests. Usage: node tools/build_edge.js && node tests/run_edge_tests.mjs */
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import { createHash, randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(here, '..', 'src');
const { ENGINE_SRC } = await import(path.join(here, '..', 'edge', 'engine.mjs'));
const lib = JSON.parse(fs.readFileSync(path.join(here, 'library.json'), 'utf8'));
const CLOCK = () => new Date('2026-11-16T08:00:00Z');   // 10:00 in Cairo
console.error = () => {};   // the API logs every refused call
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL:', m); } };

// ---- the reference: the same files on the plain in-memory adapter
const X = { console, JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isNaN, Intl };
vm.createContext(X);
for (const f of ['Schema.gs', 'Core.gs', 'TestData.gs', 'Assets.gs']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), X, { filename: f });
vm.runInContext(fs.readFileSync(path.join(here, 'MemoryDb.js'), 'utf8'), X);
X.DB = X.MemoryDb(JSON.parse(JSON.stringify(lib)), { clock: () => new Date(CLOCK().getTime() + 2 * 3600000), user: 'منار' });   // MemoryDb prints UTC; the edge prints Cairo time
const ref = (fn, args) => { const m = { bootstrap: 'apiBootstrap', createMentor: 'apiCreateMentor', createProject: 'apiCreateProject', startSession: 'apiStartSession', saveDraft: 'apiSaveDraft',
  getDraft: 'apiGetDraft', finalize: 'apiFinalizeSession', reopenSession: 'apiReopenSession', undoEdit: 'apiUndoEdit', discardDraft: 'apiDiscardDraft', listProjects: 'apiListProjects', listSessions: 'apiListSessions', journey: 'apiProjectFile' }[fn];
  X.__args = args; return JSON.parse(JSON.stringify(vm.runInContext(m + '.apply(null, __args)', X))); };

// ---- the edge engine on an in-memory "Postgres"
const HOST = { sha256Bytes: s => Array.from(createHash('sha256').update(s, 'utf8').digest()), uuid: () => randomUUID(), b64: x => Buffer.from(String(x)).toString('base64'), clock: CLOCK };
const engine = new Function('HOST_', ENGINE_SRC + '\nreturn { runApi: runApi_, SCHEMA: SCHEMA, LIB_TABLES: LIB_TABLES };')(HOST);
const store = {}, kv = { LIB_VERSION: '7' }; let ord = 0, runs = 0, writesTotal = 0;
const put = (t, pk, data, heavy) => { (store[t] ||= new Map()).set(pk, { pk, data, heavy, ord: ++ord, deleted: false }); };
for (const t of Object.keys(lib)) lib[t].forEach((r, i) => put(t, String(Object.values(r)[0] || i) + (t === 'LIB_ActionSteps' || t === 'LIB_RoutineSteps' || t === 'LIB_Lists' ? '#' + i : ''), { ...r }, null));
const OLDKEYS = { DB_Mentors: ['MentorID', 'MentorName', 'Email', 'Phone', 'Active', 'DataType', 'CreatedAt'] };   // as stored on the live server: the columns from the first copy
const HEAVY = ['DraftJSON', 'UndoJSON'];
const loadT = (t, heavyAll, pks) => ({ keys: OLDKEYS[t] || engine.SCHEMA[t] || [], rows: [...(store[t] || new Map()).values()].filter(r => !r.deleted).sort((a, b) => a.ord - b.ord)
  .map(r => ({ pk: r.pk, data: { ...r.data }, heavy: (heavyAll || (pks || []).includes(r.pk)) ? { ...(r.heavy || {}) } : null })) });
const plans = {}; const ALLT = ['DB_Mentors', 'DB_Projects', 'DB_Sessions', 'DB_Diagnoses', 'DB_TaskAssignments', 'DB_TaskReviews', 'DB_RoutineAssignments', 'DB_RoutineOccurrences', 'DB_ProjectKPIs', 'DB_KPIValues', 'DB_Evidence', 'DB_SessionHistory', 'DB_ProjectProfiles', 'APP_PrintRequests', 'APP_MentorTaskEdits'].concat(Object.keys(engine.SCHEMA).filter(t => /^(DB_|APP_)/.test(t))).filter((t, i, a) => a.indexOf(t) === i);   // like allTables() in edge/server.ts
function edge(fn, args, user = 'منار', adv = '', coach = '') {
  const plan = plans[fn] ||= { tables: new Set(ALLT), heavy: false, lock: false }; const heavyPks = {}; let locked = plan.lock;
  for (let i = 0; i < 12; i++) {
    runs++;
    const tables = {}; for (const t of engine.LIB_TABLES) tables[t] = loadT(t);
    for (const t of plan.tables) if (!t.startsWith('LIB_')) tables[t] = loadT(t, plan.heavy && t === 'DB_Sessions', heavyPks[t]);
    const state = { tables, kv: { ...kv }, kvWrites: {}, writes: [], needs: [], locked, heavyAll: plan.heavy ? { DB_Sessions: true } : {}, lib: null, after: {} };
    const out = engine.runApi(state, { fn, args, user, adv, coach, host: 'test' });
    if (!state.needs.length) {
      if (state.writes.length && !locked) throw new Error('write without lock in ' + fn);
      for (const w of state.writes) {
        writesTotal++;
        if (w.op === 'ins') put(w.t, w.pk, { ...w.data }, Object.keys(w.heavy || {}).length ? { ...w.heavy } : null);
        else if (w.op === 'upd') { const r = store[w.t].get(w.pk); Object.assign(r.data, w.data); if (Object.keys(w.heavy || {}).length) r.heavy = { ...(r.heavy || {}), ...w.heavy }; }
        else if (w.op === 'del') store[w.t].get(w.pk).deleted = true;
      }
      for (const [k, v] of Object.entries(state.kvWrites)) { if (v.val === null) delete kv[k]; else kv[k] = v.val; }
      return JSON.parse(out);
    }
    if (process.env.EDGE_DEBUG) console.log('   need', fn, JSON.stringify(state.needs));
    for (const n of state.needs) {
      if (n.table) plan.tables.add(n.table);
      if (n.lock) { locked = true; plan.lock = true; }
      if (n.heavy) { (heavyPks[n.heavy] ||= []).push(n.pk); if (heavyPks[n.heavy].length > 3) plan.heavy = true; }
    }
  }
  throw new Error('no convergence ' + fn);
}
const strip = o => JSON.parse(JSON.stringify(o, (k, v) => (k === '_row' ? undefined : v)));
const same = (a, b, m) => { const A = JSON.stringify(strip(a)), B = JSON.stringify(strip(b)); ok(A === B, m + (A === B ? '' : '\n    edge: ' + A.slice(0, 400) + '\n    ref:  ' + B.slice(0, 400))); };

console.log('== Advanced login on the edge');
const bad = edge('advLogin', ['xx']); ok(!bad.ok && /كلمة السر/.test(bad.error), 'wrong password refused');
const tok = edge('advLogin', ['Athar@R4G']).data; ok(typeof tok === 'string' && tok.length === 64, 'right password gives the advanced pass');
ok(!edge('createMentor', [{ MentorName: 'منار محمود' }]).ok, 'creating a mentor needs the advanced pass');

console.log('== The same calls give the same answers as the plain adapter');
const m1 = edge('createMentor', [{ MentorName: 'منار محمود' }], 'منار', tok); const r1 = ref('createMentor', [{ MentorName: 'منار محمود' }]);
same(m1.data, r1, 'createMentor');
const PJ = { ProjectName: 'دواجن', OwnerName: 'سهير حسين عبده', BusinessType: 'دواجن', MentorID: r1.MentorID, Governorate: 'أسيوط', Location: 'البورة', Round: 'R1', StartDate: '2026-10-01' };
const p1 = edge('createProject', [PJ]); const rp = ref('createProject', [PJ]); same(p1.data, rp, 'createProject');
const PJ2 = Object.assign({}, PJ, { OwnerName: 'امانى محمد' }); same(edge('createProject', [PJ2]).data, ref('createProject', [PJ2]), 'second project');
same(edge('listProjects', [{}]).data, ref('listProjects', [{}]), 'listProjects');
const s1 = edge('startSession', [rp.ProjectID, '', '2026-10-05']); const rs = ref('startSession', [rp.ProjectID, '', '2026-10-05']); same(s1.data, rs, 'startSession');
const sid = rs.session.SessionID;
const D = { step: 2, note: 'مسودة', kpiValues: {}, x: 'ن'.repeat(3000) };
same(edge('saveDraft', [sid, D]).data, ref('saveDraft', [sid, D]), 'saveDraft (big saved page kept apart)');
same(edge('getDraft', [sid]).data, ref('getDraft', [sid]), 'getDraft brings the saved page back');
const L = lib;
const acts = L.LIB_Actions.filter(a => a.ProblemID === 'P-FN01').slice(0, 2), daily = L.LIB_Routines.find(r => r.FrequencyCode === 'DAILY');
const PF = { Product: 'دواجن', Market: 'الجيران', Marketing: 'واتساب', Operations: 'هي', Finance: 'غير معروف', Team: 'هي', Legal: 'لا', Growth: 'نعم' };
const P1 = { profile: PF, mode: 'simple', businessResultNote: 'لا يوجد', planEnd: '2026-10-12', diagnosis: { ProblemID: 'P-FN01' }, newTasks: acts.map(a => ({ TaskID: a.TaskID, Deadline: '2026-10-11' })),
  newRoutines: [{ RoutineID: daily.RoutineID }], kpiValues: [{ KPIID: 'GR01', Value: 5 }], reviews: [], routineReviews: [], draftJSON: JSON.stringify({ note: 'p1' }), printRequest: true };
same(edge('finalize', [sid, P1]).data, ref('finalize', [sid, P1]), 'finalize session 1');
const pr = edge('printRequests', []); ok(pr.ok && pr.data.pending.length === 1 && pr.data.pending[0].sid === sid, 'save + print request: listed in «السجلات»');
ok(edge('printClaim', [pr.data.pending[0].id]).data === true && edge('printClaim', [pr.data.pending[0].id]).data === false, 'a print request is claimed once');
same(edge('journey', [rp.ProjectID]).data, ref('journey', [rp.ProjectID]), 'journey after session 1');
const s2 = edge('startSession', [rp.ProjectID, '', '2026-10-12']); const rs2 = ref('startSession', [rp.ProjectID, '', '2026-10-12']); same(s2.data, rs2, 'startSession 2 (open tasks and routines)');
const sid2 = rs2.session.SessionID;
const P2 = { profile: PF, mode: 'simple', businessResultNote: 'زادت الطلبات', diagnosis: {}, newTasks: [{ TaskID: 'CUSTOM', TaskName: 'مهمة 2' }], newRoutines: [], stopKPIs: ['GR01'],
  kpiValues: [{ KPIID: 'IN01', Value: 'تم السجل' }], reviews: rs2.openAssignments.map((a, i) => ({ AssignmentID: a.AssignmentID, Status: i ? 'لم تبدأ' : 'مكتملة' })),
  routineReviews: rs2.routines.map(r => ({ RAID: r.RAID, Decision: 'استمرار', occurrences: r.slots.map(o => ({ ...o, Status: 'تم' })) })), draftJSON: JSON.stringify({ note: 'p2' }) };
same(edge('finalize', [sid2, P2]).data, ref('finalize', [sid2, P2]), 'finalize session 2 (reviews, routine days, stopped number)');
same(edge('listSessions', [{}]).data, ref('listSessions', [{}]), 'records list');
{ // one session read whole: its description, routine decisions, reviews and numbers are all in the project's file, by session
  const j = edge('journey', [rp.ProjectID]).data, by = L2 => L2.filter(x => x.SessionID === sid2);
  ok(j.profiles.length >= 1 && j.profiles[0].SessionID === sid && j.profiles[0].values.Product === 'دواجن', 'the project file has the description each session wrote');
  ok(P2.routineReviews.length > 0 && P2.routineReviews.every(r => j.rtDecisions[sid2 + '|' + r.RAID] === 'استمرار'), 'and what it decided for each routine');
  ok(j.assignments.flatMap(a => by(a.reviews)).length === P2.reviews.length && by(j.assignments)[0].TaskName === 'مهمة 2', 'and its reviews and new tasks');
  ok(Array.isArray(j.netLinks), 'and the networking chances');
  ok(!('rtDecisions' in edge('getDraft', [sid2]).data.journey), 'an open session does not carry them');
}
same(edge('reopenSession', [sid2]).data, ref('reopenSession', [sid2]), 'reopen session 2');
same(edge('getDraft', [sid2]).data, ref('getDraft', [sid2]), 'reopened draft = the page as it was');
same(edge('journey', [rp.ProjectID]).data, ref('journey', [rp.ProjectID]), 'reopen undid everything session 2 wrote');
same(edge('finalize', [sid2, P2]).data, ref('finalize', [sid2, P2]), 'saved again');
{ const jb = JSON.stringify(edge('journey', [rp.ProjectID]).data); edge('reopenSession', [sid2]); ref('reopenSession', [sid2]);
  edge('saveDraft', [sid2, { note: 'x' }]); ref('saveDraft', [sid2, { note: 'x' }]);
  same(edge('undoEdit', [sid2]).data, ref('undoEdit', [sid2]), 'the edit is cancelled');
  const ja = edge('journey', [rp.ProjectID]).data; same(ja, ref('journey', [rp.ProjectID]), 'and the project is the same on both');
  const nt = t => t.replace(/"UpdatedAt":"[^"]*"/g, ''); ok(nt(JSON.stringify(ja)) === nt(jb), 'and exactly as it was before the edit');
  ok(!edge('undoEdit', [sid2]).ok, 'nothing more to cancel'); }
{ // a page still open on a session saved meanwhile: it lists no earlier tasks
  const before = JSON.stringify(edge('journey', [rp.ProjectID]).data);
  const bad = edge('finalize', [sid2, { ...P2, reviews: [], routineReviews: [], draftJSON: '{}' }]);
  ok(!bad.ok && /لم تتم مراجعة المهمة/.test(bad.error), 'a save with unreviewed tasks is refused');
  ok(JSON.stringify(edge('journey', [rp.ProjectID]).data) === before, 'the refused save changed nothing: the session is still saved');
  const page = { note: 'p2', reviews: Object.fromEntries(P2.reviews.map(r => [r.AssignmentID, r])), routineReviews: Object.fromEntries(P2.routineReviews.map(r => [r.RAID, { occ: Object.fromEntries(r.occurrences.map(o => [o.DueDate + '#' + o.PeriodLabel, o.Status])), Decision: r.Decision }])) };
  const again = edge('finalize', [sid2, { ...P2, reviews: [], routineReviews: [], draftJSON: JSON.stringify(page) }]);
  ok(again.ok, 'the same page saves when its draft holds the reviews: ' + (again.error || ''));
  const st = d => JSON.stringify(d.assignments.map(a => [a.TaskName, a.CurrentStatus, a.IsOpen]).sort());
  ok(st(edge('journey', [rp.ProjectID]).data) === st(JSON.parse(before)), 'every task keeps the state it was saved with');
}
const s3 = edge('startSession', [rp.ProjectID, '', '2026-10-19']); ref('startSession', [rp.ProjectID, '', '2026-10-19']);
same(edge('discardDraft', [s3.data.session.SessionID]).data, ref('discardDraft', [s3.data.session.SessionID]), 'empty draft thrown away');
same(edge('listProjects', [{}]).data, ref('listProjects', [{}]), 'project list at the end');
const b = edge('bootstrap', [{}]); ok(b.ok && b.data.library && b.data.library.LIB_Actions.length === L.LIB_Actions.length && b.data.advOk === false, 'bootstrap sends the library');
ok(edge('bootstrap', [{ libVersion: '7' }]).data.library === null, 'library not sent again when the page has this version');

{ // the sessions list must not load the large saved pages (it took the live server to its CPU limit)
  delete plans.listSessions; const other = edge('listProjects', [{}]).data.find(x => x.ProjectID !== rp.ProjectID), dr = edge('startSession', [other.ProjectID, '', '2026-10-20']).data.session.SessionID;
  edge('saveDraft', [dr, { step: 1, mentorSummary: 'كلام' }]);
  const r1_ = runs, ls = edge('listSessions', [{}]); ok(ls.ok && runs - r1_ === 1 && !plans.listSessions.heavy, 'the list is made in one go, without the saved pages (' + (runs - r1_) + ')');
  ok(ls.data.some(x => x.IsDraft) && ls.data.some(x => x.CanEdit) && !ls.data.some(x => x.IsDraft && x.CanEdit), 'the latest saved session can be edited, a draft cannot');
  edge('discardDraft', [dr]);
}
console.log('== Heartbeat and time alert (cache in kv)');
ok(edge('sessionPing', [{ sid: sid2, mentor: 'منار', elapsed: 1 }]).data.saved === true && edge('openSessionsNow', [], 'حازم', tok).data.length === 0, 'a page left open on a saved session is told so and not listed as open');
edge('reopenSession', [sid2]); edge('sessionPing', [{ sid: sid2, mentor: 'منار', owner: 'سهير', no: 2, elapsed: 600000 }]);
const open = edge('openSessionsNow', [], 'حازم', tok).data; ok(open.length === 1 && open[0].sid === sid2 && Math.abs(open[0].now - open[0].start - 600000) < 5000, 'open session listed with its time');
edge('nudgeSession', [{ sid: sid2, silent: true }], 'حازم', tok); ok(edge('sessionPing', [{ sid: sid2, elapsed: 1 }]).data.nudge.silent === true, 'the alert reaches the page');

console.log("== Coaches' comments and the talk between mentor and coach");
{
  const c1 = edge('saveCoach', [{ CoachName: 'هدى سالم محمد', MentorIDs: [] }], 'حازم', tok).data.find(c => c.CoachName === 'هدى سالم محمد'), c2 = edge('saveCoach', [{ CoachName: 'كمال فؤاد', MentorIDs: [] }], 'حازم', tok).data.find(c => c.CoachName === 'كمال فؤاد');
  const nm = rp.OwnerName, rows = [[nm, '', '', nm, 'المكان مناسب. من وجهة نظر الكوتش الأعداد قليلة\n( كوتش \\ هدي )']];
  ok(!edge('importCoachNotes', [{ rows, includeTest: true }]).ok, 'the import needs the advanced mode');
  const i1 = edge('importCoachNotes', [{ rows, includeTest: true }], 'x', tok); ok(i1.ok && i1.data.added === 1 && !i1.data.noCoach.length, 'comment imported, signature matched: ' + JSON.stringify(i1));
  const get = () => edge('journey', [rp.ProjectID]).data.coachNotes; let n = get()[0];
  ok(n.CoachID === c1.CoachID && n.CoachName === 'هدى سالم محمد' && n.msgs.length === 0, 'shown with the project under the coach who signed it');
  ok(edge('importCoachNotes', [{ rows, includeTest: true }], 'x', tok).data.updated === 0, 'same sheet again changes nothing');
  ok(edge('replyCoachNote', [{ id: n.NoteID, text: 'أعمل إيه في المكان؟', by: 'منار', mentorId: rp.MentorID }]).data[0].msgs.length === 1, 'the mentor writes to the coach');
  ok(!edge('replyCoachNote', [{ id: n.NoteID, text: '  ' }]).ok, 'an empty message is refused');
  const as = c => { const t = edge('coachLogin', [c.CoachID, '']).data.token; return (f, a) => { const r = edge(f, a, '', '', t); return r; }; }, A = as(c1), B = as(c2);
  ok(A('coachHome', []).data.notes.length === 1 && A('coachHome', []).data.notes[0].msgs[0].Read === false && B('coachHome', []).data.notes.length === 0, 'it reaches that coach only');
  ok(!B('coachSaveReply', [{ id: n.NoteID, text: 'x' }]).ok && !edge('coachSaveReply', [{ id: n.NoteID, text: 'x' }]).ok, 'nobody else can answer in his name');
  const an = A('coachSaveReply', [{ id: n.NoteID, text: 'شوف الحوش' }]).data[0]; ok(an.msgs.length === 2 && an.msgs[0].Read && an.msgs[1].Side === 'كوتش', 'the coach answers');
  const lp = () => edge('listProjects', [{ includeTest: true }]).data.find(p => p.ProjectID === rp.ProjectID).CoachReplies;
  ok(lp() === 1, 'the mentor sees there is an answer'); edge('markCoachReplies', [rp.ProjectID]); ok(lp() === 0, 'and it is read once opened');
  edge('importCoachNotes', [{ rows: [[nm, '', '', nm, 'نص متعدل ( كوتش \\ هدى )']], includeTest: true }], 'x', tok); n = get()[0]; ok(n.Text.startsWith('نص متعدل') && n.msgs.length === 2, 'a comment changed in the sheet keeps its messages');
  edge('importCoachNotes', [{ rows: [[nm, '', '', nm, 'من غير توقيع']], includeTest: true }], 'x', tok); ok(!edge('replyCoachNote', [{ id: n.NoteID, text: 'x' }]).ok && get()[0].CoachID === '', 'an unsigned comment has nobody to write to');
}
console.log('== Versions of a session');
{
  ok(!edge('sessionLog', [{ sessionId: sid2 }]).ok && edge('sessionLog', [{ sessionId: sid2 }], 'x', tok).ok && !edge('restoreSessionVersion', [{ sessionId: sid2, id: 1, _v: { ms: 'x' } }]).ok, 'the log and putting a version back need the advanced mode');
  const v = { draft: JSON.stringify({ mentorSummary: 'النسخة الأولى', newTasks: [] }), ms: 'النسخة الأولى', br: 'تغيير', at: '2026-12-24 11:27' };
  ok(edge('restoreSessionVersion', [{ sessionId: sid2, id: 1, _v: v }], 'x', tok).data.saved === false && edge('getDraft', [sid2]).data.draft.mentorSummary === 'النسخة الأولى', 'an open session gets the whole earlier page');
  ok(!edge('restoreSessionVersion', [{ sessionId: sid2, id: 9 }], 'x', tok).ok, 'an unknown version is refused');
}
console.log('== Mentor task edits');
const te = edge('saveMentorTaskEdit', [{ mentorId: r1.MentorID, taskId: acts[0].TaskID, name: 'اسمي', steps: [{ title: 'أ', text: 'ب' }] }]);
ok(te.ok && te.data[acts[0].TaskID].name === 'اسمي', 'saved'); ok(edge('mentorTaskEdits', [r1.MentorID]).data[acts[0].TaskID].steps[0].text === 'ب', 'read back');
ok(Object.keys(edge('saveMentorTaskEdit', [{ mentorId: r1.MentorID, taskId: acts[0].TaskID, reset: true }]).data).length === 0, 'reset removes it');

console.log('== Problem reports');
const rp1 = edge('reportProblem', [{ kind: 'خطأ في النظام', message: 'رسالة خطأ', errorText: 'finalize: x', page: 'الجلسة' }], 'منار (M-001)');
ok(rp1.ok && rp1.data.id === 'RP-00001', 'report saved: ' + JSON.stringify(rp1));
ok(edge('reportProblem', [{ message: 'تحدي', kind: 'مشكلة أو تحدٍّ في العمل' }], 'منار (M-001)').data.id === 'RP-00002', 'second report numbered');
ok(!edge('reports', []).ok, 'the list needs the advanced mode');
const RL = edge('reports', [], 'حازم', tok).data; ok(RL.list.length === 2 && RL.list[0].ID === 'RP-00002' && RL.counts['جديد'] === 2, 'listed for the advanced mode');
ok(edge('reportsCount', [], 'حازم', tok).data.fresh === 2, 'badge count');
const RU = edge('reportUpdate', [{ id: 'RP-00001', status: 'قيد المتابعة', reply: 'شغالين عليها' }], 'حازم', tok).data;
ok(RU.Status === 'قيد المتابعة' && RU.Reply === 'شغالين عليها' && RU.HandledBy === 'حازم', 'followed up with a reply');
const MY = edge('myReports', [], 'منار (M-001)').data; ok(MY.length === 2 && MY[1].Reply === 'شغالين عليها', 'the mentor sees the reply');
ok(edge('myReports', [], 'غيره').data.length === 0, 'nobody else sees them');

console.log('== Columns added after the first copy are kept (mentor star, agreed days, marked days)');
const mst = edge('setMentorStar', [{ mentorId: r1.MentorID, on: true, includeTest: true }], 'حازم', tok);
ok(mst.ok && mst.data.mentors.find(m => m.MentorID === r1.MentorID).Star === true && store.DB_Mentors.get(r1.MentorID).data.Star === 'نعم', 'star saved');
ok(edge('bootstrap', [{}]).data.mentors.find(m => m.MentorID === r1.MentorID).Star === true, 'star reaches the page');
ok(edge('setMentorDay', [{ mentorId: r1.MentorID, date: '2020-01-05', on: true, includeTest: true }], 'حازم', tok).data.mentors.find(m => m.MentorID === r1.MentorID).days['2020-01-05'], 'marked day saved');
ok(!edge('setMentorStar', [{ mentorId: r1.MentorID, on: false }]).ok, 'needs the advanced mode');
console.log('== Deleting an open session');
{ const pr = [...store.DB_Projects.values()].map(x => x.data).find(p => ![...store.DB_Sessions.values()].some(x => !x.deleted && x.data.ProjectID === p.ProjectID && x.data.Status !== 'محفوظة'));
  const st = edge('startSession', [pr.ProjectID, '', '2027-03-01']), sid = st.ok && st.data.session.SessionID; ok(st.ok, 'opened: ' + st.error);
  ok(!edge('deleteSession', [sid]).ok, 'needs the advanced mode');
  const dl = edge('deleteSession', [sid], 'حازم', tok); ok(dl.ok && store.DB_Sessions.get(sid).deleted, 'open session removed: ' + dl.error); }
console.log('== Deleting a mentor');
const nm1 = edge('saveMentor', [{ MentorName: 'منتور للمسح', PlanDays: [], includeTest: true }], 'حازم', tok).data.mentors.find(m => m.MentorName === 'منتور للمسح');
ok(edge('deleteMentor', [{ mentorId: nm1.MentorID, includeTest: true }], 'حازم', tok).ok && store.DB_Mentors.get(nm1.MentorID).deleted, 'without sessions: removed for good');
const nm2 = edge('saveMentor', [{ MentorName: 'منتور بديل', PlanDays: [], includeTest: true }], 'حازم', tok).data.mentors.find(m => m.MentorName === 'منتور بديل');
ok(!edge('deleteMentor', [{ mentorId: r1.MentorID }]).ok, 'needs the advanced mode');
const dn = edge('deleteMentor', [{ mentorId: r1.MentorID }], 'حازم', tok); ok(!dn.ok && /مشروعاته/.test(dn.error), 'projects need a new mentor first');
const mine = edge('mentorsAdmin', [{ includeTest: true }], 'حازم', tok).data.mentors.find(m => m.MentorID === r1.MentorID);
const dd = edge('deleteMentor', [{ mentorId: r1.MentorID, moveTo: nm2.MentorID, includeTest: true }], 'حازم', tok);
if (dd.ok) { ok(!dd.data.mentors.some(m => m.MentorID === r1.MentorID) && dd.data.mentors.find(m => m.MentorID === nm2.MentorID).Projects >= mine.Projects, 'projects moved, name out of the lists');
  ok(edge('listSessions', [{ includeTest: true }]).data.filter(s => s.MentorID === r1.MentorID).every(s => s.MentorName), 'old sessions keep the name');
  ok(edge('restoreMentor', [{ mentorId: r1.MentorID, includeTest: true }], 'حازم', tok).data.mentors.some(m => m.MentorID === r1.MentorID), 'and can come back'); }
else ok(false, 'delete with projects: ' + dd.error);
console.log('== Second call of the same kind runs once (what it needs is remembered)');
let before = runs; edge('listProjects', [{}]); ok(runs - before === 1, 'listProjects ran once');
before = runs; edge('getDraft', [sid2]); ok(runs - before <= 2, 'getDraft ran at most twice (' + (runs - before) + ')');
console.log(`\nEDGE RESULT: ${pass} passed, ${fail} failed  (runs ${runs}, writes ${writesTotal})`);
process.exit(fail ? 1 : 0);
