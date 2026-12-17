const test=require('node:test');const assert=require('node:assert/strict');const bcrypt=require('bcryptjs');const ExcelJS=require('exceljs');const http=require('http');
const URL=process.env.TEST_DATABASE_URL;const skip=!URL&&'set TEST_DATABASE_URL to run database tests';if(URL)process.env.DATABASE_URL=URL;
const app=URL?require('../src/server'):null;const db=URL?require('../src/db'):null;const {listen,request}=require('./helpers');
const tag=`a${Date.now().toString(36)}`;const password=`Test-${tag}-9x`;const P={};let server,port,school;
const cookie=r=>(r.headers['set-cookie']||[])[0]?.split(';')[0];
const as=(who,method,path,body)=>request({port,method,path,body,cookie:P[who].cookie});
function upload(who,path,buf){return new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port,method:'POST',path,headers:{Cookie:P[who].cookie,'Content-Type':'application/octet-stream','Content-Length':buf.length,'X-File-Name':'marks.xlsx'}},x=>{let t='';x.on('data',c=>t+=c);x.on('end',()=>resolve({status:x.statusCode,json:JSON.parse(t||'{}')}))});r.on('error',reject);r.end(buf)})}

test.before(async()=>{if(!URL)return;({server,port}=await listen(app));school=await db('schools').where({code:'pre'}).first();const make=[['acad','acad',school.id],['head','head',school.id],['teacher','teacher',school.id],['teacher2','teacher',school.id],['bursar','bursar',school.id]];for(const [key,role,sid]of make){const username=`${key}_${tag}`.toLowerCase();const [u]=await db('users').insert({full_name:`Test ${key} ${tag}`,username,role,school_id:sid,password_hash:await bcrypt.hash(password,4),must_change_password:false}).returning('id');const r=await request({port,method:'POST',path:'/api/auth/login',body:{username,password}});P[key]={id:u.id,cookie:cookie(r)}}});
test.after(async()=>{if(URL){server.close();await db.destroy()}});

test('Expanded academic setup: subject syllabus, teacher assignment, teaching log and exam timetable',{skip},async()=>{
 let r=await as('acad','POST','/api/academic/subjects',{schoolId:school.id,name:`Kiswahili ${tag}`,stage:'primary'});assert.equal(r.status,201,JSON.stringify(r.json));const subject=r.json.subject;
 r=await as('acad','POST',`/api/academic/subjects/${subject.id}/syllabus`,{level:'P1',term:1,topics:['Sauti','Silabi','Ufahamu']});assert.equal(r.status,200,JSON.stringify(r.json));
 const [cls]=await db('classes').insert({school_id:school.id,level:'P1',name:'PRIMARY ONE',short_name:'P 1',stream:`E${tag}`.slice(0,20),curriculum:'new',created_by:P.acad.id}).returning('*');
 r=await as('acad','POST','/api/academic/assignments',{schoolId:school.id,classId:cls.id,subjectId:subject.id,teacherId:P.teacher.id});assert.equal(r.status,200,JSON.stringify(r.json));
 r=await as('teacher','POST','/api/academic/teaching-logs',{schoolId:school.id,classId:cls.id,subjectId:subject.id,topicName:'Sauti na silabi',understanding:82,term:1,studentObservation:'Most students understood; 3 need practice.',quizName:'Short Quiz 1',quizNotes:'Review writing'});assert.equal(r.status,201,JSON.stringify(r.json));
 r=await as('teacher','POST','/api/academic/quizzes',{schoolId:school.id,classId:cls.id,subjectId:subject.id,title:'Kusoma Quiz',kind:'typed',questions:[{sn:1,question:'Andika silabi mbili.',marks:10},{sn:2,question:'Soma sentensi.',marks:10}]});assert.equal(r.status,201,JSON.stringify(r.json));
 r=await as('acad','POST','/api/academic/exam-timetable',{schoolId:school.id,classId:cls.id,subjectId:subject.id,year:2026,term:1,title:'Midterm Exam',examDate:'2026-12-10',startsAt:'08:00',endsAt:'10:00',venue:'Classroom A',invigilatorIds:[P.teacher.id]});assert.equal(r.status,201,JSON.stringify(r.json));
 // A date outside the year of the exam is refused, by the single slot and by the grid.
 r=await as('acad','POST','/api/academic/exam-timetable',{schoolId:school.id,classId:cls.id,subjectId:subject.id,year:2027,term:1,title:'Midterm Exam',examDate:'2026-03-09',startsAt:'08:00',endsAt:'10:00'});assert.equal(r.status,400,JSON.stringify(r.json));assert.match(r.json.error,/not in 2027/);
 r=await as('acad','PUT','/api/exam-timetable/grid',{schoolId:school.id,year:2027,term:1,exam:'Set one',classIds:[cls.id],cells:[{classId:cls.id,subjectId:subject.id,date:'2026-03-09',starts:'08:00',ends:'10:00'}]});assert.equal(r.status,400,JSON.stringify(r.json));assert.match(r.json.error,/not in 2027/);
 r=await as('acad','GET','/api/academic/exam-timetable?school='+school.id+'&year=2026&term=1');assert.equal(r.status,200,JSON.stringify(r.json));assert.equal(r.json.entries.filter(e=>e.className.includes(`E${tag}`.slice(0,20))).length,1);
});

test('Academic subject, timetable and lesson plan workflow',{skip},async()=>{assert.equal((await as('bursar','POST','/api/academic/subjects',{schoolId:school.id,name:'Mathematics',stage:'primary'})).status,403);let r=await as('acad','POST','/api/academic/subjects',{schoolId:school.id,name:`Math ${tag}`,stage:'primary'});assert.equal(r.status,201,JSON.stringify(r.json));const subject=r.json.subject;const [cls]=await db('classes').insert({school_id:school.id,level:'P1',name:'PRIMARY ONE',short_name:'P 1',stream:`A${tag}`.slice(0,20),curriculum:'new',created_by:P.acad.id}).returning('*');r=await as('acad','POST','/api/academic/timetable',{schoolId:school.id,classId:cls.id,subjectId:subject.id,teacherId:P.teacher.id,year:2026,term:1,day:1,period:1,room:'Room 1'});assert.equal(r.status,201,JSON.stringify(r.json));r=await as('teacher','POST','/api/academic/plans',{schoolId:school.id,classId:cls.id,subjectId:subject.id,teacherId:P.teacher.id,year:2026,term:1,week:1,topic:'Numbers',objectives:'Count numbers',submit:true});assert.equal(r.status,201,JSON.stringify(r.json));r=await as('acad','POST',`/api/academic/plans/${r.json.plan.id}/review`,{approve:true});assert.equal(r.status,200)});

test('Question-by-question Excel marks, correction, submit and release',{skip},async()=>{const [cls]=await db('classes').insert({school_id:school.id,level:'P1',name:'PRIMARY ONE',short_name:'P 1',stream:`X${tag}`.slice(0,20),curriculum:'new',created_by:P.acad.id}).returning('*');const [subject]=await db('academic_subjects').insert({school_id:school.id,name:`Science ${tag}`,stage:'primary',created_by:P.acad.id}).returning('*');const [s1]=await db('students').insert({school_id:school.id,class_id:cls.id,admission_no:`ADM1${tag}`.slice(0,20),first_name:'Datius',middle_name:'Daniel',last_name:'Damian',full_name:`DATIUS DANIEL DAMIAN ${tag}`.toUpperCase(),sex:'M',created_by:P.acad.id,updated_by:P.acad.id}).returning('*');const [s2]=await db('students').insert({school_id:school.id,class_id:cls.id,admission_no:`ADM2${tag}`.slice(0,20),first_name:'Neema',last_name:'Moshi',full_name:`NEEMA MOSHI ${tag}`.toUpperCase(),sex:'F',created_by:P.acad.id,updated_by:P.acad.id}).returning('*');await db('class_subjects').insert({class_id:cls.id,subject_id:subject.id,teacher_id:P.teacher.id,created_by:P.acad.id});let r=await as('acad','POST','/api/academic/papers',{schoolId:school.id,classId:cls.id,subjectId:subject.id,teacherId:P.teacher.id,year:2026,term:1,title:`Exam ${tag}`,questions:[{sn:1,name:'One',maxMarks:18},{sn:2,name:'Two',maxMarks:20},{sn:3,name:'Three',maxMarks:30},{sn:4,name:'Four',maxMarks:32}]});assert.equal(r.status,201,JSON.stringify(r.json));const paper=r.json.paper;const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Marks');ws.addRow(['S/N','Admission No.','Student name','Q1 (18)','Q2 (20)','Q3 (30)','Q4 (32)']);ws.addRow([1,s1.admission_no,s1.full_name,18,20,30,30]);ws.addRow([2,s2.admission_no,s2.full_name,15,18,25,28]);const buf=Buffer.from(await wb.xlsx.writeBuffer());r=await upload('teacher',`/api/academic/papers/${paper.id}/upload`,buf);assert.equal(r.status,200,JSON.stringify(r.json));assert.equal(r.json.saved,2);r=await as('teacher','POST',`/api/academic/papers/${paper.id}/corrections`,{studentId:s1.id,questionSn:3,newMarks:29,reason:'Marking correction'});assert.equal(r.status,200,JSON.stringify(r.json));r=await as('teacher','POST',`/api/academic/papers/${paper.id}/submit`,{});assert.equal(r.status,200,JSON.stringify(r.json));assert.equal((await as('bursar','POST',`/api/academic/papers/${paper.id}/release`,{})).status,403);const act=(who,what,body={})=>as(who,'POST',`/api/academic/papers/${paper.id}/${what}`,body);
 // Checked by the Academic Master, then approved by the Head Master.
 assert.equal((await act('head','release')).status,409,'not checked yet');
 assert.equal((await act('teacher','review',{approve:true})).status,403);
 assert.equal((await act('head','review',{approve:true})).status,403,'the Head Master does not do the check');
 assert.equal((await act('acad','review',{approve:true})).status,200);
 assert.equal((await act('teacher','corrections',{studentId:s1.id,questionSn:3,newMarks:28,reason:'Second look'})).status,200);
 assert.equal((await act('head','release')).status,409,'a changed mark must be checked again');
 assert.equal((await act('head','review',{approve:false,note:'Check question 3'})).status,200,'the Head Master may send it back');
 assert.equal((await act('teacher','submit')).status,200);
 assert.equal((await act('acad','review',{approve:true})).status,200);
 assert.equal((await act('acad','release')).status,403,'the Academic Master does not approve');
 r=await as('head','POST',`/api/academic/papers/${paper.id}/release`,{});assert.equal(r.status,200,JSON.stringify(r.json));r=await as('acad','POST','/api/academic/report-cards/generate',{schoolId:school.id,classId:cls.id,year:2026,term:1});assert.equal(r.status,200,JSON.stringify(r.json));assert.equal((await as('acad','GET','/api/academic/plans?school='+school.id)).status,200,'teaching plans still list');
 const released=(await as('head','GET','/api/academic/papers?school='+school.id)).json.papers.find(x=>x.id===paper.id);
 assert.match(released.checkedBy,/Test acad/);assert.match(released.approvedBy,/Test head/);
 assert.equal((await act('teacher','submit')).status,409,'released results stay released');
 assert.equal((await as('acad','POST','/api/academic/report-cards/release',{schoolId:school.id,classId:cls.id,year:2026,term:1})).status,403);
 r=await as('head','POST','/api/academic/report-cards/release',{schoolId:school.id,classId:cls.id,year:2026,term:1});assert.equal(r.status,200,JSON.stringify(r.json));r=await as('head','GET','/api/academic/report-cards?school='+school.id+'&year=2026&term=1&class='+cls.id);assert.equal(r.status,200,JSON.stringify(r.json));assert.equal(r.json.cards.length,2);});

// Decimal marks (2026-12-08): halves and decimals up to 2 places, in Excel, on the screen and in corrections.
test('decimal marks: Excel, on-screen entry and corrections keep halves', {skip}, async () => {
  const [cls] = await db('classes').insert({ school_id: school.id, level: 'P1', name: 'PRIMARY ONE', short_name: 'P 1', stream: `D${tag}`.slice(0, 20), curriculum: 'new', created_by: P.acad.id }).returning('*');
  const [subject] = await db('academic_subjects').insert({ school_id: school.id, name: `English ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  const mk = (n, name) => ({ school_id: school.id, class_id: cls.id, admission_no: `DM${n}${tag}`.slice(0, 20), first_name: name, last_name: 'Test', full_name: `${name} TEST ${tag}`.toUpperCase(), sex: 'F', created_by: P.acad.id, updated_by: P.acad.id });
  const [s1, s2] = await db('students').insert([mk(1, 'Asha'), mk(2, 'Baraka')]).returning('*');
  let r = await as('acad', 'POST', '/api/academic/papers', { schoolId: school.id, classId: cls.id, subjectId: subject.id, teacherId: P.teacher.id, year: 2026, term: 1, title: `Decimals ${tag}`, questions: [{ sn: 1, maxMarks: 10 }, { sn: 2, maxMarks: 12.5 }] });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const paper = r.json.paper; assert.equal(paper.totalMarks, 22.5);
  assert.equal((await as('acad', 'POST', '/api/academic/papers', { schoolId: school.id, classId: cls.id, subjectId: subject.id, title: 'Bad', questions: [{ sn: 1, maxMarks: 10.125 }] })).status, 400, 'max marks: 2 places at most');
  // Excel: 7.5, a comma (6,25) and the float noise Excel can store
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Marks');
  ws.addRow(['S/N', 'Admission No.', 'Student name', 'Q1 (10)', 'Q2 (12.5)']);
  ws.addRow([1, s1.admission_no, s1.full_name, 7.5, '6,25']); ws.addRow([2, s2.admission_no, s2.full_name, 9.499999999999, 12.5]);
  r = await upload('teacher', `/api/academic/papers/${paper.id}/upload`, Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('teacher', 'GET', `/api/academic/papers/${paper.id}/marks`); assert.equal(r.status, 200, JSON.stringify(r.json));
  const a = r.json.students.find((s) => s.id === s1.id); const b = r.json.students.find((s) => s.id === s2.id);
  assert.equal(a.total, 13.75); assert.equal(a.marks['1'], 7.5); assert.equal(b.total, 22); assert.equal(b.marks['1'], 9.5);
  // Too many places and above the maximum are refused
  const bad = new ExcelJS.Workbook(); const bs = bad.addWorksheet('Marks'); bs.addRow(['S/N', 'Admission No.', 'Student name', 'Q1 (10)', 'Q2 (12.5)']); bs.addRow([1, s1.admission_no, s1.full_name, 7.125, 1]);
  r = await upload('teacher', `/api/academic/papers/${paper.id}/upload`, Buffer.from(await bad.xlsx.writeBuffer())); assert.equal(r.status, 400); assert.match(r.json.error, /2 decimal places/);
  // On the screen
  r = await as('teacher', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s2.id, marks: { 1: '8.5', 2: 11.75 } }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await as('teacher', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s2.id, marks: { 1: 10.5 } }] })).status, 400, 'above the maximum');
  assert.equal((await as('teacher2', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s2.id, marks: { 1: 5 } }] })).status, 403, 'not his paper');
  // Correction with a half
  r = await as('teacher', 'POST', `/api/academic/papers/${paper.id}/corrections`, { studentId: s1.id, questionSn: 2, newMarks: 6.5, reason: 'Half mark' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('teacher', 'GET', `/api/academic/papers/${paper.id}/marks`);
  assert.equal(r.json.students.find((s) => s.id === s1.id).total, 14); assert.equal(r.json.students.find((s) => s.id === s2.id).total, 20.25);
  const t = await request({ port, path: `/api/academic/papers/${paper.id}/template.xlsx`, cookie: P.teacher.cookie, binary: true });
  assert.equal(t.status, 200);
  // Saving the same marks again keeps the Academic Master's check; a real change clears it.
  await db('academic_exam_papers').where({ id: paper.id }).update({ checked_by: P.acad.id, checked_at: db.fn.now() });
  r = await as('teacher', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s2.id, marks: { 1: 8.5, 2: 11.75 } }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await db('academic_exam_papers').where({ id: paper.id }).first()).checked_by, P.acad.id, 'nothing changed, the check stays');
  r = await as('teacher', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s2.id, marks: { 1: 8, 2: 11.75 } }] });
  assert.equal((await db('academic_exam_papers').where({ id: paper.id }).first()).checked_by, null, 'a changed mark needs a new check');
  // A correction on a pupil marked absent makes the pupil present, so the mark counts.
  r = await as('teacher', 'PUT', `/api/academic/papers/${paper.id}/marks`, { rows: [{ studentId: s1.id, absent: true }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('teacher', 'POST', `/api/academic/papers/${paper.id}/corrections`, { studentId: s1.id, questionSn: 1, newMarks: 5, reason: 'Was there' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const fixed = await db('academic_exam_marks').where({ paper_id: paper.id, student_id: s1.id }).first();
  assert.equal(fixed.absent, false); assert.equal(Number(fixed.total), 5);
});
