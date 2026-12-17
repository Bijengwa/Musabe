const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { checkFile } = require('../lib/uploads');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { sendExcel, readRows } = require('../lib/excel');
const { uploadLimit } = require('../lib/guard');
const { yearOrCurrent } = require('../lib/academic-year');

const router = express.Router(); router.use(requireAuth);
const clean=(v,n)=>String(v??'').trim().replace(/\s+/g,' ').slice(0,n);
const all=(u)=>ROLES[u.role]?.scope==='all';
const schoolOf=(u,w)=>all(u)?(Number(w)||null):u.school_id;
const int=(v,min,max,name)=>{const n=Number(v);if(!Number.isInteger(n)||n<min||n>max)throw new HttpError(400,`${name} is outside the allowed range.`);return n};

// Marks may have halves and other decimals (2026-12-08): up to 2 places, e.g. 7.5 or 12.25. A comma works too (7,5).
// Excel sometimes stores 7.5 as 7.499999999, so the number is rounded to 2 places before it is checked.
const r2=(n)=>Math.round(Number(n)*100)/100;
function markValue(v,max,where){const text=String(v??'').trim().replace(',','.');if(!text)return null;const n=Number(text);if(!Number.isFinite(n))throw new HttpError(400,`${where}: "${String(v).slice(0,20)}" is not a number.`);const m=r2(n);if(Math.abs(m*100-Math.round(n*100))>1e-6||Math.abs(n-m)>0.0001)throw new HttpError(400,`${where}: use at most 2 decimal places (for example 7.5).`);if(m<0||m>Number(max))throw new HttpError(400,`${where}: marks must be from 0 to ${Number(max)}.`);return m}
// The questions of a paper and what it is out of: 1 to 30 questions, each above 0 and at most 100 marks.
function questionsOf(list){const questions=Array.isArray(list)?list:[];if(!questions.length||questions.length>30)throw new HttpError(400,'Add between 1 and 30 questions.');let total=0;const seen=new Set();const qs=questions.map((q,i)=>{const sn=int(q.sn||i+1,1,30,'Question number');if(seen.has(sn))throw new HttpError(400,`Question ${sn} is written twice.`);seen.add(sn);const max=r2(q.maxMarks);if(!Number.isFinite(max)||max<=0||max>100||Math.abs(max-Number(q.maxMarks))>0.0001)throw new HttpError(400,`Question ${sn}: maximum marks must be above 0 and at most 100.`);total=r2(total+max);return{sn,max,name:clean(q.name,120)||`Question ${sn}`,topic:clean(q.topic,160)||null}});return{qs,total}}
async function scopedSchool(req,wanted){const id=schoolOf(req.user,wanted);if(!id)throw new HttpError(400,'Choose a school.');return id}
const PG=require('../lib/primary-grade');
const grade=(pct,mins)=>PG.gradeWith(pct,mins);

const FIXED_PRIMARY=[['BABY','BABY CLASS','BC'],['PP1','PREP ONE','PP 1'],['PP2','PREP TWO','PP 2'],['P1','PRIMARY ONE','P 1'],['P2','PRIMARY TWO','P 2'],['P3','PRIMARY THREE','P 3'],['P4','PRIMARY FOUR','P 4'],['P5','PRIMARY FIVE','P 5'],['P6','PRIMARY SIX','P 6'],['P7','PRIMARY SEVEN','P 7']];
const FIXED_SECONDARY=[['F1','FORM ONE','F 1'],['F2','FORM TWO','F 2'],['F3','FORM THREE','F 3'],['F4','FORM FOUR','F 4']];
// Classes of the school, one row per stream, in school order (2026-11-23: was one row per class level,
// so P 3 PINK and P 3 BLUE showed as one class).
const pagesAny=(...p)=>(req,res,next)=>p.some(x=>pageAccess(req.user.role,x))?next():res.status(403).json({error:'Your account cannot open this page.'});
router.get('/class-list', pagesAny('students','academics'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school);const schoolRow=await db('schools').where({id:school}).first('code');const code=String(schoolRow?.code||'').toLowerCase();const fixed=(code==='boys'||code==='girls')?FIXED_SECONDARY:FIXED_PRIMARY;
 const order=fixed.map(f=>f[0]);const rank=c=>{const i=order.indexOf(c.level);return i<0?999:i};
 const own=req.user.role==='teacher'?await db('class_subjects').where({teacher_id:req.user.id,active:true}).pluck('class_id'):null;
 const saved=(await db('classes').where({school_id:school,active:true}).modify(q=>{if(own)q.whereIn('id',own)})).sort((a,b)=>rank(a)-rank(b)||String(a.stream||'').localeCompare(String(b.stream||'')));
 const rows=saved.map(c=>({id:c.id,key:c.level,level:c.level,name:c.name,shortName:c.short_name,short_name:c.short_name,stream:c.stream||null,curriculum:c.curriculum||null,label:[c.short_name,c.stream].filter(Boolean).join(' ')}));
 res.json({classes:rows,stage:(code==='boys'||code==='girls')?'secondary':'primary'});
});

// Subjects of the school. Each class level has its own list (Students -> Classes -> a class), so every subject
// carries its level and curriculum; ?class=ID gives only the subjects taught in that class.
router.get('/subjects', requirePage('marks'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school);
 let q=db('academic_subjects').where(w=>w.where({school_id:school}).orWhereNull('school_id')).where({active:true});
 if(req.query.class){const c=await db('classes').where({id:int(req.query.class,1,2147483647,'Class'),school_id:school}).first();if(!c)throw new HttpError(404,'Class not found.');q=q.where({level:c.level,curriculum:c.curriculum})}
 const rows=await q.orderBy('level').orderBy('sn').orderBy('name');
 res.json({subjects:rows.map(x=>({id:x.id,name:x.name,code:x.code,shortName:x.short_name||x.code,stage:x.stage,level:x.level,curriculum:x.curriculum,parentId:x.parent_id}))});
});
router.post('/subjects', requirePage('marks','f'), async(req,res)=>{
 if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or Head Master creates academic subjects.');
 const school=await scopedSchool(req,req.body.schoolId); const name=clean(req.body.name,80); const stage=clean(req.body.stage,10);
 if(name.length<2)throw new HttpError(400,'Write the subject name.'); if(!['pre','primary','secondary'].includes(stage))throw new HttpError(400,'Choose the stage.');
 let row;try{[row]=await db('academic_subjects').insert({school_id:school,name,code:clean(req.body.code,30)||null,stage,created_by:req.user.id}).returning('*')}catch(e){if(e.code==='23505')throw new HttpError(409,'This subject already exists.');throw e}
 await audit(req,'academic.subject',`${name} (${stage}) subject created`,{schoolId:school,detail:{subjectId:row.id}});res.status(201).json({subject:{id:row.id,name:row.name,code:row.code,stage:row.stage}});
});

router.post('/subjects/:id/syllabus', requirePage('marks','f'), async(req,res)=>{
 if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or Head Master manages syllabus topics.');
 const subject=await db('academic_subjects').where({id:int(req.params.id,1,2147483647,'Subject')}).first(); if(!subject)throw new HttpError(404,'Subject not found.');
 const school=subject.school_id; if(!all(req.user)&&school&&school!==req.user.school_id)throw new HttpError(404,'Subject not found.');
 const level=clean(req.body.level,10); const term=int(req.body.term,1,2,'Term'); const topics=Array.isArray(req.body.topics)?req.body.topics:[];
 if(!level||!topics.length||topics.length>100)throw new HttpError(400,'Choose the class level and add between 1 and 100 syllabus topics.');
 await db.transaction(async trx=>{for(let i=0;i<topics.length;i++){const name=clean(typeof topics[i]==='string'?topics[i]:topics[i].name,200);if(name.length<2)continue;const sn=int(typeof topics[i]==='object'&&topics[i].sn?topics[i].sn:i+1,1,100,'Topic number');await trx('academic_syllabus_topics').insert({subject_id:subject.id,level,term,sn,name,created_by:req.user.id}).onConflict(['subject_id','level','term','sn']).merge({name,active:true})}});
 await audit(req,'academic.syllabus.setup',`Syllabus topics saved for ${subject.name}: level ${level}, term ${term}`,{schoolId:school||undefined,detail:{subjectId:subject.id}});res.json({ok:true});
});
router.get('/subjects/:id/syllabus', requirePage('marks'), async(req,res)=>{const subject=await db('academic_subjects').where({id:int(req.params.id,1,2147483647,'Subject')}).first();if(!subject)throw new HttpError(404,'Subject not found.');const level=clean(req.query.level,10);const term=int(req.query.term||1,1,2,'Term');const topics=await db('academic_syllabus_topics').where({subject_id:subject.id,level,term,active:true}).orderBy('sn');res.json({topics:topics.map(t=>({id:t.id,sn:t.sn,name:t.name}))});});

router.get('/assignments', requirePage('marks'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school); const rows=await db('class_subjects as cs').join('classes as c','c.id','cs.class_id').join('academic_subjects as s','s.id','cs.subject_id').leftJoin('users as u','u.id','cs.teacher_id').where('c.school_id',school).where('cs.active',true).select('cs.*','c.name as class_name','c.short_name','c.stream','s.name as subject','u.full_name as teacher');
 res.json({assignments:rows.map(r=>({id:r.id,classId:r.class_id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subjectId:r.subject_id,subject:r.subject,teacherId:r.teacher_id,teacher:r.teacher}))});
});
router.post('/assignments', requirePage('marks','f'), async(req,res)=>{
 if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or Head Master assigns teachers.');
 const school=await scopedSchool(req,req.body.schoolId); const classId=int(req.body.classId,1,2147483647,'Class'); const subjectId=int(req.body.subjectId,1,2147483647,'Subject'); const teacherId=int(req.body.teacherId,1,2147483647,'Teacher');
 const [c,s,t]=await Promise.all([db('classes').where({id:classId,school_id:school}).first(),db('academic_subjects').where({id:subjectId}).first(),db('users').where({id:teacherId,school_id:school,active:true,role:'teacher'}).first()]);
 if(!c||!s||!t)throw new HttpError(400,'The class, subject or teacher was not found in this school.');
 let row;try{[row]=await db('class_subjects').insert({class_id:classId,subject_id:subjectId,teacher_id:teacherId,created_by:req.user.id}).onConflict(['class_id','subject_id']).merge({teacher_id:teacherId,active:true}).returning('*')}catch(e){throw e}
 await audit(req,'academic.assign',`${t.full_name} assigned ${s.name} for ${c.short_name}${c.stream?' '+c.stream:''}`,{schoolId:school,detail:{classId,subjectId,teacherId}});res.json({assignment:{id:row.id,classId,subjectId,teacherId}});
});

router.get('/timetable', requirePage('year'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school); const year=int(req.query.year||await yearOrCurrent(db, school),2000,2100,'Year'); const term=int(req.query.term||1,1,2,'Term'); const classId=req.query.class?int(req.query.class,1,2147483647,'Class'):null;
 let q=db('academic_timetable_entries as e').join('classes as c','c.id','e.class_id').join('academic_subjects as s','s.id','e.subject_id').leftJoin('users as u','u.id','e.teacher_id').where('e.school_id',school).where({ 'e.year':year,'e.term':term}); if(classId)q=q.where('e.class_id',classId);
 if(['teacher','disc','second'].includes(req.user.role))q=q.where('e.teacher_id',req.user.id);
 const rows=await q.select('e.*','c.name as class_name','c.short_name','c.stream','s.name as subject','u.full_name as teacher').orderBy('e.day').orderBy('e.period');
 res.json({year,term,entries:rows.map(r=>({id:r.id,classId:r.class_id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subjectId:r.subject_id,subject:r.subject,teacher:r.teacher,teacherId:r.teacher_id,day:r.day,period:r.period,room:r.room,note:r.note}))});
});
router.post('/timetable', requirePage('year','f'), async(req,res)=>{
 if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'The Academic Master or Head Master manages the timetable.');
 const school=await scopedSchool(req,req.body.schoolId); const [cls,sub]=await Promise.all([db('classes').where({id:int(req.body.classId,1,2147483647,'Class'),school_id:school}).first(),db('academic_subjects').where({id:int(req.body.subjectId,1,2147483647,'Subject')}).first()]);if(!cls||!sub)throw new HttpError(400,'Class or subject not found.');
 const body={school_id:school,class_id:cls.id,subject_id:sub.id,teacher_id:req.body.teacherId?int(req.body.teacherId,1,2147483647,'Teacher'):null,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),day:int(req.body.day,1,7,'Day'),period:int(req.body.period,1,12,'Period'),room:clean(req.body.room,60)||null,note:clean(req.body.note,200)||null,created_by:req.user.id,updated_by:req.user.id};
 let row;try{[row]=await db('academic_timetable_entries').insert(body).returning('*')}catch(e){if(e.code==='23505')throw new HttpError(409,'This class already has a subject in that timetable slot.');throw e}
 await audit(req,'academic.timetable',`Timetable: ${sub.name}, ${cls.short_name}${cls.stream?' '+cls.stream:''}, day ${body.day}, period ${body.period}`,{schoolId:school,detail:{entryId:row.id}});res.status(201).json({entry:row});
});

router.get('/plans', requirePage('support'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school); let q=db('academic_lesson_plans as p').join('classes as c','c.id','p.class_id').join('academic_subjects as s','s.id','p.subject_id').join('users as u','u.id','p.teacher_id').where('p.school_id',school); if(req.user.role==='teacher')q=q.where('p.teacher_id',req.user.id); if(req.query.class)q=q.where('p.class_id',int(req.query.class,1,2147483647,'Class'));
 const rows=await q.select('p.*','c.short_name','c.stream','s.name as subject','u.full_name as teacher').orderBy('p.year','desc').orderBy('p.term').orderBy('p.week');res.json({plans:rows.map(r=>({id:r.id,classId:r.class_id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subject:r.subject,teacher:r.teacher,year:r.year,term:r.term,week:r.week,lessonDate:r.lesson_date,topic:r.topic,objectives:r.objectives,activities:r.activities,resources:r.resources,status:r.status}))});
});
router.post('/plans', requirePage('support','f'), async(req,res)=>{
 if(!['teacher','acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only a teacher or Academic Master writes teaching plans.');
 const school=await scopedSchool(req,req.body.schoolId); const teacherId=req.user.role==='teacher'?req.user.id:int(req.body.teacherId,1,2147483647,'Teacher'); const [c,s,teacher]=await Promise.all([db('classes').where({id:int(req.body.classId,1,2147483647,'Class'),school_id:school}).first(),db('academic_subjects').where({id:int(req.body.subjectId,1,2147483647,'Subject')}).first(),db('users').where({id:teacherId,school_id:school,active:true}).first()]);if(!c||!s||!teacher)throw new HttpError(400,'Class, subject or teacher not found.');
 const topic=clean(req.body.topic,200);if(topic.length<3)throw new HttpError(400,'Write the lesson topic.');
 const [row]=await db('academic_lesson_plans').insert({school_id:school,class_id:c.id,subject_id:s.id,teacher_id:teacherId,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),week:int(req.body.week,1,52,'Week'),lesson_date:req.body.lessonDate||null,topic,objectives:clean(req.body.objectives,3000)||null,activities:clean(req.body.activities,3000)||null,resources:clean(req.body.resources,3000)||null,status:req.body.submit?'submitted':'draft',created_by:req.user.id}).returning('*');await audit(req,'academic.plan',`Teaching plan ${topic} for ${c.short_name}${c.stream?' '+c.stream:''}`,{schoolId:school,detail:{planId:row.id}});res.status(201).json({plan:row});
});
router.get('/teaching-logs', requirePage('support'), async(req,res)=>{const school=await scopedSchool(req,req.query.school);let q=db('academic_teaching_logs as l').join('classes as c','c.id','l.class_id').join('academic_subjects as s','s.id','l.subject_id').join('users as u','u.id','l.teacher_id').where('l.school_id',school);if(req.user.role==='teacher')q=q.where('l.teacher_id',req.user.id);const rows=await q.select('l.*','c.short_name','c.stream','s.name as subject','u.full_name as teacher').orderBy('l.taught_date','desc');res.json({logs:rows.map(r=>({id:r.id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subject:r.subject,teacher:r.teacher,date:r.taught_date,topic:r.topic_name,understanding:Number(r.understanding),observation:r.student_observation,quizName:r.quiz_name,quizNotes:r.quiz_notes}))});});
router.post('/teaching-logs', requirePage('support','f'), async(req,res)=>{if(!['teacher','acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the assigned teacher or Academic Master writes a teaching log.');const school=await scopedSchool(req,req.body.schoolId);const teacherId=req.user.role==='teacher'?req.user.id:int(req.body.teacherId,1,2147483647,'Teacher');const classId=int(req.body.classId,1,2147483647,'Class');const subjectId=int(req.body.subjectId,1,2147483647,'Subject');const topic=clean(req.body.topicName,200);if(topic.length<2)throw new HttpError(400,'Write the topic taught.');const understanding=int(req.body.understanding||0,0,100,'Understanding');const [c,s]=await Promise.all([db('classes').where({id:classId,school_id:school}).first(),db('academic_subjects').where({id:subjectId}).first()]);if(!c||!s)throw new HttpError(400,'Class or subject not found.');if(req.user.role==='teacher'){const assigned=await db('class_subjects').where({class_id:classId,subject_id:subjectId,teacher_id:req.user.id,active:true}).first();if(!assigned)throw new HttpError(403,'You are not assigned to teach this subject in this class.')}const [row]=await db('academic_teaching_logs').insert({school_id:school,class_id:classId,subject_id:subjectId,topic_id:req.body.topicId?int(req.body.topicId,1,2147483647,'Topic'):null,teacher_id:teacherId,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),taught_date:req.body.taughtDate||new Date().toISOString().slice(0,10),topic_name:topic,understanding,student_observation:clean(req.body.studentObservation,3000)||null,quiz_name:clean(req.body.quizName,160)||null,quiz_notes:clean(req.body.quizNotes,3000)||null,created_by:req.user.id}).returning('*');await audit(req,'academic.teaching',`${topic}: ${understanding}% understanding`,{schoolId:school,detail:{teachingLogId:row.id,classId,subjectId}});res.status(201).json({log:row});});

router.get('/quizzes', requirePage('support'), async(req,res)=>{const school=await scopedSchool(req,req.query.school);let q=db('academic_quizzes as q').join('classes as c','c.id','q.class_id').join('academic_subjects as s','s.id','q.subject_id').join('users as u','u.id','q.teacher_id').leftJoin('academic_quiz_documents as d','d.quiz_id','q.id').where('q.school_id',school);if(req.user.role==='teacher')q=q.where('q.teacher_id',req.user.id);const rows=await q.select('q.*','c.short_name','c.stream','s.name as subject','u.full_name as teacher','d.id as document_id','d.file_name as document_name','d.mime as document_mime').orderBy('q.id','desc');res.json({quizzes:rows.map(r=>({id:r.id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subject:r.subject,teacher:r.teacher,title:r.title,kind:r.kind,questions:r.questions,year:r.year,term:r.term,documentId:r.document_id,documentName:r.document_name,documentMime:r.document_mime}))});});
router.post('/quizzes', requirePage('support','f'), async(req,res)=>{if(!['teacher','acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only an assigned teacher or academic leader creates quizzes.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const subjectId=int(req.body.subjectId,1,2147483647,'Subject');const teacherId=req.user.role==='teacher'?req.user.id:int(req.body.teacherId,1,2147483647,'Teacher');const title=clean(req.body.title,160);if(title.length<2)throw new HttpError(400,'Write the quiz title.');const questions=Array.isArray(req.body.questions)?req.body.questions.map((q,i)=>({sn:int(q.sn||i+1,1,100,'Question'),question:clean(q.question,1000),marks:Number(q.marks)||null})).filter(q=>q.question):[];const kind=clean(req.body.kind,12)||'typed';if(!['typed','document','typed_document'].includes(kind))throw new HttpError(400,'Choose a valid quiz kind.');const [row]=await db('academic_quizzes').insert({school_id:school,class_id:classId,subject_id:subjectId,topic_id:req.body.topicId?int(req.body.topicId,1,2147483647,'Topic'):null,teacher_id:teacherId,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),title,kind,questions:JSON.stringify(questions),created_by:req.user.id}).returning('*');await audit(req,'academic.quiz',`Quiz created: ${title}`,{schoolId:school,detail:{quizId:row.id,classId,subjectId}});res.status(201).json({quiz:{id:row.id,title,kind,questions}});});
router.post('/quizzes/:id/document', requirePage('support','f'), uploadLimit, express.raw({type:()=>true,limit:'10mb'}), async(req,res)=>{const quiz=await db('academic_quizzes').where({id:int(req.params.id,1,2147483647,'Quiz')}).first();if(!quiz||(!all(req.user)&&quiz.school_id!==req.user.school_id))throw new HttpError(404,'Quiz not found.');if(req.user.role==='teacher'&&quiz.teacher_id!==req.user.id)throw new HttpError(403,'This is not your quiz.');if(!Buffer.isBuffer(req.body)||req.body.length<10)throw new HttpError(400,'The document is empty.');const checked=await checkFile(req.body,['pdf','jpg','png'],10*1024*1024);const mime=checked.mime;const name=decodeURIComponent(req.get('X-File-Name')||'quiz-document').replace(/[^\w .()\-]/g,'_').slice(0,200);await db('academic_quiz_documents').insert({quiz_id:quiz.id,mime,data:checked.data,file_name:name,uploaded_by:req.user.id});await db('academic_quizzes').where({id:quiz.id}).update({kind:'typed_document',updated_at:db.fn.now()});await audit(req,'academic.quiz.document',`Quiz document uploaded: ${name}`,{schoolId:quiz.school_id,detail:{quizId:quiz.id}});res.json({ok:true,fileName:name});});
router.get('/quiz-documents/:id', requirePage('support'), async(req,res)=>{const d=await db('academic_quiz_documents as d').join('academic_quizzes as q','q.id','d.quiz_id').where('d.id',int(req.params.id,1,2147483647,'Document')).select('d.*','q.school_id','q.teacher_id').first();if(!d||(!all(req.user)&&d.school_id!==req.user.school_id)||(req.user.role==='teacher'&&d.teacher_id!==req.user.id))throw new HttpError(404,'Document not found.');res.set({'Content-Type':d.mime,'Content-Disposition':`inline; filename="${d.file_name}"`,'Cache-Control':'private, no-store'});res.send(d.data)});

router.post('/plans/:id/review', requirePage('support','f'), async(req,res)=>{
 if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or Head Master reviews plans.'); const approve=req.body.approve===true;const note=clean(req.body.note,300);const p=await db('academic_lesson_plans').where({id:int(req.params.id,1,2147483647,'Plan')}).first();if(!p)throw new HttpError(404,'Plan not found.');if(!all(req.user)&&p.school_id!==req.user.school_id)throw new HttpError(404,'Plan not found.');if(!approve&&!note)throw new HttpError(400,'Write why the plan needs correction.');await db('academic_lesson_plans').where({id:p.id,status:'submitted'}).update({status:approve?'approved':'rejected',reviewed_by:req.user.id,reviewed_at:db.fn.now(),activities:approve?p.activities:(clean(note,300)?`${p.activities||''}\nCorrection: ${note}`.slice(0,3000):p.activities)});res.json({ok:true});
});

router.get('/syllabus', requirePage('classes'), async(req,res)=>{
 const school=await scopedSchool(req,req.query.school); const classId=req.query.class?int(req.query.class,1,2147483647,'Class'):null;const subjectId=req.query.subject?int(req.query.subject,1,2147483647,'Subject'):null;const year=int(req.query.year||await yearOrCurrent(db, school),2000,2100,'Year');const term=int(req.query.term||1,1,2,'Term');
 if(!classId||!subjectId)throw new HttpError(400,'Choose a class and subject.');const cls=await db('classes').where({id:classId,school_id:school}).first();if(!cls)throw new HttpError(404,'Class not found.');
 const topics=await db('academic_syllabus_topics').where({subject_id:subjectId,level:cls.level,term}).where({active:true}).orderBy('sn');const progress=await db('academic_syllabus_progress').where({class_id:classId,subject_id:subjectId,year,term});const map=Object.fromEntries(progress.map(p=>[p.topic_id,p]));res.json({year,term,topics:topics.map(t=>({id:t.id,sn:t.sn,name:t.name,status:map[t.id]?.status||'not_started',coverage:Number(map[t.id]?.coverage||0),taughtDate:map[t.id]?.taught_date||null,note:map[t.id]?.note||null}))});
});
router.post('/syllabus/progress', requirePage('classes','f'), async(req,res)=>{
 if(!['teacher','acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only teachers and academic leaders update syllabus progress.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const topicId=int(req.body.topicId,1,2147483647,'Topic');const subjectId=int(req.body.subjectId,1,2147483647,'Subject');const cls=await db('classes').where({id:classId,school_id:school}).first();const topic=await db('academic_syllabus_topics').where({id:topicId,subject_id:subjectId}).first();if(!cls||!topic)throw new HttpError(400,'Class or topic not found.');const status=clean(req.body.status,12);if(!['not_started','in_progress','completed'].includes(status))throw new HttpError(400,'Choose progress status.');const coverage=int(req.body.coverage||0,0,100,'Coverage');const teacherId=req.user.role==='teacher'?req.user.id:(req.body.teacherId?int(req.body.teacherId,1,2147483647,'Teacher'):req.user.id);await db('academic_syllabus_progress').insert({school_id:school,class_id:classId,subject_id:subjectId,topic_id:topicId,teacher_id:teacherId,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),taught_date:req.body.taughtDate||null,status,coverage,note:clean(req.body.note,300)||null}).onConflict(['class_id','subject_id','topic_id','year','term']).merge({taught_date:req.body.taughtDate||null,status,coverage,note:clean(req.body.note,300)||null,teacher_id:teacherId,updated_at:db.fn.now()});await audit(req,'academic.syllabus',`Syllabus progress: ${topic.name} — ${status}, ${coverage}%`,{schoolId:school,detail:{classId,topicId}});res.json({ok:true});
});

const UNCHECKED={checked_by:null,checked_at:null};
async function paperAccess(req,id){const p=await db('academic_exam_papers').where({id:int(id,1,2147483647,'Paper')}).first();if(!p||(!all(req.user)&&p.school_id!==req.user.school_id))throw new HttpError(404,'Exam paper not found.');return p}
router.get('/papers', requirePage('marks'), async(req,res)=>{const school=await scopedSchool(req,req.query.school);let q=db('academic_exam_papers as p').join('classes as c','c.id','p.class_id').join('academic_subjects as s','s.id','p.subject_id').leftJoin('users as u','u.id','p.teacher_id').leftJoin('users as k','k.id','p.checked_by').leftJoin('users as a','a.id','p.released_by').where('p.school_id',school);if(req.user.role==='teacher')q=q.where('p.teacher_id',req.user.id);const rows=await q.select('p.*','c.short_name','c.stream','s.name as subject','u.full_name as teacher','k.full_name as checker','a.full_name as approver').orderBy('p.year','desc').orderBy('p.term').orderBy('p.id','desc');res.json({papers:rows.map(p=>({id:p.id,classId:p.class_id,className:[p.short_name,p.stream].filter(Boolean).join(' '),subject:p.subject,teacher:p.teacher,year:p.year,term:p.term,title:p.title,examDate:p.exam_date,totalMarks:Number(p.total_marks),status:p.status,checkedBy:p.checker,approvedBy:p.approver}))});});
router.post('/papers', requirePage('marks','f'), async(req,res)=>{if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master creates exam papers.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const subjectId=int(req.body.subjectId,1,2147483647,'Subject');const teacherId=req.body.teacherId?int(req.body.teacherId,1,2147483647,'Teacher'):null;const [c,s]=await Promise.all([db('classes').where({id:classId,school_id:school}).first(),db('academic_subjects').where({id:subjectId}).first()]);if(!c||!s)throw new HttpError(400,'Class or subject not found.');const {qs,total}=questionsOf(req.body.questions);const title=clean(req.body.title,160);if(title.length<3)throw new HttpError(400,'Write the exam title.');const paper=await db.transaction(async trx=>{const [p]=await trx('academic_exam_papers').insert({school_id:school,class_id:classId,subject_id:subjectId,teacher_id:teacherId,year:int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year'),term:int(req.body.term||1,1,2,'Term'),title,exam_date:req.body.examDate||null,total_marks:total,created_by:req.user.id,status:'draft'}).returning('*');await trx('academic_exam_questions').insert(qs.map(q=>({paper_id:p.id,sn:q.sn,name:q.name,max_marks:q.max,topic:q.topic})));return p});await audit(req,'academic.paper',`${title}: ${qs.length} questions, total ${total}`,{schoolId:school,detail:{paperId:paper.id}});res.status(201).json({paper:{id:paper.id,title,status:paper.status,totalMarks:total,questions:qs}});});

router.get('/papers/:id/template.xlsx', requirePage('marks'), async(req,res)=>{const p=await paperAccess(req,req.params.id);if(req.user.role==='teacher'&&p.teacher_id!==req.user.id)throw new HttpError(403,'This is not your subject paper.');const qs=await db('academic_exam_questions').where({paper_id:p.id}).orderBy('sn');const students=await pupilsOfPaper(p);const saved=new Map((await db('academic_exam_marks').where({paper_id:p.id})).map(m=>[m.student_id,m]));const cell=(s,q)=>{const m=saved.get(s.id);if(!m)return null;if(m.absent)return 'ABS';const v=m.question_marks?.[q.sn];return v==null?null:Number(v)};const cols=[{header:'S/N',key:'sn',type:'int',width:6},{header:'Admission No.',key:'admissionNo',width:18},{header:'Student name',key:'name',width:28},...qs.map(q=>({header:`Q${q.sn} (${Number(q.max_marks)})`,key:`q${q.sn}`,type:'mark',width:12}))];await sendExcel(res,`marks-${p.title}-${p.id}`,[{name:'Marks',title:`${p.title}: enter one mark per question. A pupil who missed the paper: write ABS (or leave the row blank).`,columns:cols,rows:students.map((s,i)=>({sn:i+1,admissionNo:s.admission_no,name:s.full_name,...Object.fromEntries(qs.map(q=>[`q${q.sn}`,cell(s,q)]))})),notes:['Marks already saved are filled in. Change what is wrong, add what is missing, then upload the file: only the changed pupils are updated. An empty row never removes saved marks.','Enter the marks of each question. Halves and decimals are allowed (for example 7.5), at most 2 decimal places. Never enter more than the number in brackets.','Do not change the Admission No. or Student name columns.','Upload this file back on Exam sets & marks.']}])});

router.post('/papers/:id/upload', requirePage('marks','f'), uploadLimit, express.raw({ type:()=>true, limit:'5mb' }), async(req,res)=>{
  const p=await paperAccess(req,req.params.id);
  if(req.user.role==='teacher'&&p.teacher_id!==req.user.id)throw new HttpError(403,'This is not your subject paper.');
  if(p.status==='released')throw new HttpError(409,'Released marks cannot be uploaded again.');
  const qs=await db('academic_exam_questions').where({paper_id:p.id}).orderBy('sn');
  const students=await db('students').where({school_id:p.school_id,class_id:p.class_id,status:'active'});
  const raw=await readRows(req.body);
  const headerRow=raw.rows.findIndex(r=>r.cells.some(h=>/^ADMISSION\s*NO/i.test(String(h).trim())));
  if(headerRow<0)throw new HttpError(400,'This file does not contain the Admission No. marks-template header. Download a fresh template.');
  const header=raw.rows[headerRow]?.cells||[];
  const columnOf=(sn)=>header.findIndex(h=>new RegExp(`^Q${sn}(\\s|\\(|$)`,`i`).test(String(h).trim()));
  if(header.length<3)throw new HttpError(400,'This file does not contain the marks template columns.');
  const byAdm=new Map(students.map(s=>[s.admission_no.toLowerCase(),s])); let saved=0; let unchanged=0;const mins=await PG.minsOf(p.school_id);
  await db.transaction(async trx=>{
    for(const line of raw.rows.slice(headerRow+1)){
      const admission=clean(line.cells[1],20).toLowerCase(); if(!admission)continue;
      const student=byAdm.get(admission); if(!student)throw new HttpError(400,`Row ${line.row}: Admission No. ${line.cells[1]} was not found in this class.`);
      const qm={}; let total=0;
      // A pupil who missed the paper: ABS in a mark box, or the whole row left blank.
      const cells=qs.map(q=>{const ci=columnOf(q.sn);return ci>=0?line.cells[ci]:''});
      const blank=cells.every(v=>!String(v??'').trim());
      const old=await trx('academic_exam_marks').where({paper_id:p.id,student_id:student.id}).first();
      if(blank&&old){unchanged+=1;continue;}   // an empty row never removes saved marks
      const absent=blank||cells.some(v=>/^\s*abs/i.test(String(v??'')));
      for(const [i,q] of qs.entries()){const n=absent?null:markValue(cells[i],q.max_marks,`Row ${line.row}, Q${q.sn}`);qm[q.sn]=n;if(n!=null)total+=n}
      total=r2(total);
      if(old&&old.absent===absent&&qs.every(q=>{const was=old.question_marks?.[q.sn];return (was==null?null:Number(was))===qm[q.sn]})){unchanged+=1;continue;}
      const pct=absent?null:p.total_marks?total/Number(p.total_marks)*100:0;
      const row={question_marks:JSON.stringify(qm),total,percent:pct,grade:absent?null:grade(pct,mins),absent};
      await trx('academic_exam_marks').insert({paper_id:p.id,student_id:student.id,...row,entered_by:req.user.id}).onConflict(['paper_id','student_id']).merge({...row,corrected_by:req.user.id,corrected_at:trx.fn.now(),updated_at:trx.fn.now()});saved+=1;
    }
    if(!saved)return;
    await trx('academic_exam_papers').where({id:p.id,status:'draft'}).update({status:'marks_pending'});
    await trx('academic_exam_papers').where({id:p.id}).update(UNCHECKED);
  });
  await audit(req,'academic.marks',`Marks uploaded for ${p.title}: ${saved} students`,{schoolId:p.school_id,detail:{paperId:p.id}});res.json({saved,unchanged});
});

router.get('/exam-timetable', requirePage('year'), async(req,res)=>{const school=await scopedSchool(req,req.query.school);const year=int(req.query.year||await yearOrCurrent(db, school),2000,2100,'Year');const term=int(req.query.term||1,1,2,'Term');const rows=await db('academic_exam_timetable as e').join('classes as c','c.id','e.class_id').join('academic_subjects as s','s.id','e.subject_id').where('e.school_id',school).where({'e.year':year,'e.term':term}).select('e.*','c.short_name','c.stream','s.name as subject').orderBy('e.exam_date').orderBy('e.starts_at');res.json({year,term,entries:rows.map(r=>({id:r.id,className:[r.short_name,r.stream].filter(Boolean).join(' '),subject:r.subject,paperId:r.paper_id,title:r.title,date:r.exam_date,startsAt:r.starts_at,endsAt:r.ends_at,venue:r.venue,invigilatorIds:r.invigilator_ids}))});});
router.post('/exam-timetable', requirePage('year','f'), async(req,res)=>{if(!['acad','head','super','director'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or Head Master creates the exam timetable.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const subjectId=int(req.body.subjectId,1,2147483647,'Subject');const cls=await db('classes').where({id:classId,school_id:school}).first();const subject=await db('academic_subjects').where({id:subjectId}).first();if(!cls||!subject)throw new HttpError(400,'Class or subject not found.');const date=clean(req.body.examDate,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new HttpError(400,'Choose a valid exam date.');const year=int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year');if(!date.startsWith(year+'-'))throw new HttpError(400,`The exam date ${date} is not in ${year}. Correct the date or the year.`);const title=clean(req.body.title,160)||`${subject.name} Exam`;const invigilators=Array.isArray(req.body.invigilatorIds)?req.body.invigilatorIds.map(Number).filter(Number.isInteger).join(','):'';let row;try{[row]=await db('academic_exam_timetable').insert({school_id:school,class_id:classId,subject_id:subjectId,paper_id:req.body.paperId?int(req.body.paperId,1,2147483647,'Paper'):null,year,term:int(req.body.term||1,1,2,'Term'),title,exam_date:date,starts_at:req.body.startsAt||null,ends_at:req.body.endsAt||null,venue:clean(req.body.venue,120)||null,invigilator_ids:invigilators||null,created_by:req.user.id}).returning('*')}catch(e){if(e.code==='23505')throw new HttpError(409,'This subject already has an exam slot for this class and date.');throw e}await audit(req,'academic.exam.timetable',`${title}: ${cls.short_name}${cls.stream?' '+cls.stream:''}, ${date}`,{schoolId:school,detail:{examTimetableId:row.id,classId,subjectId}});res.status(201).json({entry:row});});

// The pupils on a paper. A released paper keeps the pupils who sat it, even after they move up a class.
function pupilsOfPaper(p) {
  const q = db('students').where({ school_id: p.school_id }).orderBy('full_name');
  return p.status === 'released' ? q.whereIn('id', db('academic_exam_marks').where({ paper_id: p.id }).select('student_id')) : q.where({ class_id: p.class_id, status: 'active' });
}

// Topics to offer when writing the questions: those used before in this subject and level, then the syllabus.
async function topicList(p, cls, subject) {
  const used = await db('academic_exam_questions as q').join('academic_exam_papers as e', 'e.id', 'q.paper_id')
    .where({ 'e.school_id': p.school_id, 'e.subject_id': p.subject_id }).whereNotNull('q.topic').distinct('q.topic').limit(100);
  const syllabus = subject ? (await require('./class-subjects').topicsFor(subject, cls?.level)).topics.map((t) => String(t.text || t.main_text || '').slice(0, 160)) : [];
  return [...new Set([...used.map((x) => x.topic), ...syllabus].filter(Boolean))].slice(0, 150);
}

// Marks on the screen (2026-12-08): the whole class with one box per question, no Excel needed.
// GET gives the students of the class and the marks saved so far; PUT saves the rows sent (same rules as the Excel upload).
router.get('/papers/:id/marks', requirePage('marks'), async (req, res) => {
  const p = await paperAccess(req, req.params.id);
  if (req.user.role === 'teacher' && p.teacher_id !== req.user.id) throw new HttpError(403, 'This is not your subject paper.');
  const [qs, students, marks, cls, subject] = await Promise.all([
    db('academic_exam_questions').where({ paper_id: p.id }).orderBy('sn'),
    pupilsOfPaper(p),
    db('academic_exam_marks').where({ paper_id: p.id }),
    db('classes').where({ id: p.class_id }).first(),
    db('academic_subjects').where({ id: p.subject_id }).first(),
  ]);
  const byStudent = new Map(marks.map((m) => [m.student_id, m]));
  res.json({
    paper: { id: p.id, title: p.title, status: p.status, totalMarks: Number(p.total_marks), term: p.term, year: p.year,
      className: [cls?.short_name, cls?.stream].filter(Boolean).join(' '), subject: subject?.name || '' },
    questions: qs.map((q) => ({ sn: q.sn, name: q.name, max: Number(q.max_marks), topic: q.topic })),
    topicList: await topicList(p, cls, subject),
    students: students.map((s) => {
      const m = byStudent.get(s.id);
      return { id: s.id, name: s.full_name, admissionNo: s.admission_no, marks: m ? m.question_marks : null,
        total: m ? Number(m.total) : null, percent: m && m.percent != null ? Number(m.percent) : null, grade: m?.grade || null, absent: !!m?.absent };
    }),
    canEdit: p.status !== 'released' && pageAccess(req.user.role, 'marks') === 'f',
  });
});

// The questions of a paper (2026-12-09): the subject teacher (or the Academic Master) sets them, and so what the paper is
// out of, until the first marks are typed. Papers of an exam set start as one question out of 100.
router.put('/papers/:id/questions', requirePage('marks', 'f'), async (req, res) => {
  const p = await paperAccess(req, req.params.id);
  if (req.user.role === 'teacher' && p.teacher_id !== req.user.id) throw new HttpError(403, 'This is not your subject paper.');
  if (!['teacher', 'acad', 'head'].includes(req.user.role)) throw new HttpError(403, 'The subject teacher or the Academic Master sets the questions.');
  if (!['draft', 'marks_pending'].includes(p.status)) throw new HttpError(409, 'The marks of this paper were sent: the questions cannot be changed.');
  const n = await db('academic_exam_marks').where({ paper_id: p.id }).count({ n: 'id' }).first();
  if (Number(n.n)) throw new HttpError(409, 'Marks are already typed for this paper: the questions cannot be changed.');
  const { qs, total } = questionsOf(req.body.questions);
  const before = await db('academic_exam_questions').where({ paper_id: p.id }).orderBy('sn').select('sn', 'name', 'max_marks', 'topic');
  await db.transaction(async (trx) => {
    await trx('academic_exam_questions').where({ paper_id: p.id }).del();
    await trx('academic_exam_questions').insert(qs.map((q) => ({ paper_id: p.id, sn: q.sn, name: q.name, max_marks: q.max, topic: q.topic })));
    await trx('academic_exam_papers').where({ id: p.id }).update({ total_marks: total, updated_at: trx.fn.now() });
  });
  await audit(req, 'academic.paper', `${p.title}: questions set, ${qs.length} questions out of ${total}`, { schoolId: p.school_id, detail: { paperId: p.id, before } });
  res.json({ ok: true, totalMarks: total, questions: qs });
});

router.put('/papers/:id/marks', requirePage('marks', 'f'), async (req, res) => {
  const p = await paperAccess(req, req.params.id);
  if (req.user.role === 'teacher' && p.teacher_id !== req.user.id) throw new HttpError(403, 'This is not your subject paper.');
  if (p.status === 'released') throw new HttpError(409, 'Released marks cannot be changed.');
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!rows.length || rows.length > 500) throw new HttpError(400, 'Send the marks of 1 to 500 students.');
  const qs = await db('academic_exam_questions').where({ paper_id: p.id }).orderBy('sn');
  const students = await db('students').where({ school_id: p.school_id, class_id: p.class_id, status: 'active' });
  const byId = new Map(students.map((s) => [s.id, s]));
  const prepared = rows.map((r) => {
    const student = byId.get(Number(r.studentId));
    if (!student) throw new HttpError(400, 'A student in the list is not in this class.');
    const given = r.marks && typeof r.marks === 'object' ? r.marks : {};
    const qm = {}; let total = 0; let any = false;
    const absent = r.absent === true;
    for (const q of qs) {
      const n = absent ? null : markValue(given[q.sn], q.max_marks, `${student.full_name}, Q${q.sn}`);
      qm[q.sn] = n; if (n != null) { total += n; any = true; }
    }
    total = r2(total);
    return { student, qm, total, any: any || absent, absent };
  }).filter((x) => x.any);
  const mins = await PG.minsOf(p.school_id);
  let changed = 0;
  await db.transaction(async (trx) => {
    for (const { student, qm, total, absent } of prepared) {
      const pct = absent ? null : p.total_marks ? total / Number(p.total_marks) * 100 : 0;
      const row = { question_marks: JSON.stringify(qm), total, percent: pct, grade: absent ? null : grade(pct, mins), absent };
      const old = await trx('academic_exam_marks').where({ paper_id: p.id, student_id: student.id }).first();
      if (old) {
        if (JSON.stringify(old.question_marks) === JSON.stringify(qm) && old.absent === absent) continue;   // unchanged row: no correction stamp
        await trx('academic_exam_marks').where({ id: old.id }).update({ ...row, corrected_by: req.user.id, corrected_at: trx.fn.now(), updated_at: trx.fn.now() });
      } else {
        await trx('academic_exam_marks').insert({ paper_id: p.id, student_id: student.id, ...row, entered_by: req.user.id });
      }
      changed += 1;
    }
    await trx('academic_exam_papers').where({ id: p.id, status: 'draft' }).update({ status: 'marks_pending' });
    // Only a real change needs the Academic Master to check again; a save with nothing new keeps the check.
    if (changed) await trx('academic_exam_papers').where({ id: p.id }).update(UNCHECKED);
  });
  await audit(req, 'academic.marks', `Marks typed for ${p.title}: ${prepared.length} students`, { schoolId: p.school_id, detail: { paperId: p.id } });
  res.json({ saved: prepared.length });
});

// Checked by the Academic Master, then approved by the Head Master (release). Both may send the marks back.
// The Head Master's marks page is view only: checking the role here gives him these two decisions and nothing else.
router.post('/papers/:id/review', requirePage('marks'), async(req,res)=>{if(!['acad','head'].includes(req.user.role))throw new HttpError(403,'Only the Academic Master or the Head Master decides on submitted marks.');
if(req.body.approve===true&&req.user.role!=='acad')throw new HttpError(403,'The Academic Master checks the marks. The Head Master approves them by releasing.');const p=await paperAccess(req,req.params.id);if(p.status!=='submitted')throw new HttpError(409,'This paper is not submitted for review.');const approve=req.body.approve===true;const note=clean(req.body.note,500)||null;if(!approve&&!note)throw new HttpError(400,'Write a correction note for the teacher.');await db.transaction(async trx=>{await trx('academic_mark_reviews').insert({paper_id:p.id,reviewer_id:req.user.id,status:approve?'approved':'returned',note});await trx('academic_exam_papers').where({id:p.id}).update(approve?{checked_by:req.user.id,checked_at:trx.fn.now()}:{status:'revision',...UNCHECKED})});await audit(req,approve?'academic.marks.checked':'academic.marks.returned',`${p.title} ${approve?'checked':'returned for correction'}${note?': '+note:''}`,{schoolId:p.school_id,detail:{paperId:p.id}});res.json({ok:true});});

router.post('/papers/:id/corrections', requirePage('marks','f'), async(req,res)=>{const p=await paperAccess(req,req.params.id);if(req.user.role==='teacher'&&p.teacher_id!==req.user.id)throw new HttpError(403,'This is not your subject paper.');if(p.status==='released')throw new HttpError(409,'Released marks cannot be corrected.');const studentId=int(req.body.studentId,1,2147483647,'Student');const questionSn=int(req.body.questionSn,1,30,'Question');const newMarks=Number(req.body.newMarks);const m=await db('academic_exam_marks').where({paper_id:p.id,student_id:studentId}).first();if(!m)throw new HttpError(404,'Student marks not found.');const q=await db('academic_exam_questions').where({paper_id:p.id,sn:questionSn}).first();if(!q)throw new HttpError(400,'Question not found.');if(req.body.newMarks===''||req.body.newMarks==null||markValue(req.body.newMarks,q.max_marks,'New marks')!==newMarks)throw new HttpError(400,`New marks must be 0 to ${Number(q.max_marks)}, at most 2 decimal places.`);const old=Number(m.question_marks?.[questionSn]??0);await db.transaction(async trx=>{const qm={...m.question_marks,[questionSn]:newMarks};const total=r2(Number(m.total)-old+newMarks);const percent=p.total_marks?total/Number(p.total_marks)*100:0;await trx('academic_exam_marks').where({id:m.id}).update({question_marks:JSON.stringify(qm),total,percent,grade:grade(percent,await PG.minsOf(p.school_id,trx)),absent:false,corrected_by:req.user.id,corrected_at:trx.fn.now(),updated_at:trx.fn.now()});await trx('academic_exam_papers').where({id:p.id}).update(UNCHECKED);await trx('academic_mark_corrections').insert({mark_id:m.id,question_sn:questionSn,old_marks:old,new_marks:newMarks,reason:clean(req.body.reason,300)||'Teacher correction',corrected_by:req.user.id});});await audit(req,'academic.correction',`Marks corrected: paper ${p.id}, student ${studentId}, Q${questionSn}: ${old} -> ${newMarks}`,{schoolId:p.school_id,detail:{paperId:p.id,studentId}});res.json({ok:true});});

router.post('/papers/:id/submit', requirePage('marks','f'), async(req,res)=>{const p=await paperAccess(req,req.params.id);if(req.user.role==='teacher'&&p.teacher_id!==req.user.id)throw new HttpError(403,'This is not your subject paper.');if(p.status==='released')throw new HttpError(409,'These results are already released.');const n=await db('academic_exam_marks').where({paper_id:p.id}).count({n:'id'}).first();const total=await db('students').where({school_id:p.school_id,class_id:p.class_id,status:'active'}).count({n:'id'}).first();if(Number(n.n)!==Number(total.n))throw new HttpError(409,`Marks are incomplete: ${n.n} of ${total.n} students have marks.`);await db('academic_exam_papers').where({id:p.id}).update({status:'submitted',submitted_by:req.user.id,submitted_at:db.fn.now(),...UNCHECKED});await audit(req,'academic.paper.submit',`${p.title} submitted for Academic Master review`,{schoolId:p.school_id,detail:{paperId:p.id}});res.json({ok:true});});

router.post('/papers/:id/release', requirePage('marks'), async(req,res)=>{if(req.user.role!=='head')throw new HttpError(403,'Only the Head Master approves and releases results.');const p=await paperAccess(req,req.params.id);if(p.status!=='submitted')throw new HttpError(409,'The paper must first be submitted by the teacher.');if(!p.checked_by)throw new HttpError(409,'The Academic Master has not checked these marks yet.');// The release and the parents' notices go together: if a notice cannot be saved, nothing is released.
await db.transaction(async trx=>{await trx('academic_exam_papers').where({id:p.id}).update({status:'released',released_by:req.user.id,released_at:trx.fn.now()});const marks=await trx('academic_exam_marks').where({paper_id:p.id}).select('student_id');if(marks.length)await trx('parent_notices').insert(marks.map(m=>({student_id:m.student_id,school_id:p.school_id,kind:'report',title:`${p.title} results released`,body:`Results for ${p.title} are now available on the parents app.`,ref:String(p.id)})))});require('../lib/parents').pulse(p.school_id);await audit(req,'academic.paper.release',`${p.title} released`,{schoolId:p.school_id,detail:{paperId:p.id}});res.json({ok:true});});

router.post('/report-cards/generate', requirePage('marks','f'), async(req,res)=>{if(req.user.role!=='acad')throw new HttpError(403,'The Academic Master makes and checks the report cards.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const year=int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year');const term=int(req.body.term||1,1,2,'Term');const cls=await db('classes').where({id:classId,school_id:school}).first();if(!cls||!['P1','P2','P3','P4','P5','P6','P7','PP1','PP2','BABY'].includes(cls.level))throw new HttpError(400,'Primary report cards require a primary or pre-primary class.');const students=await db('students').where({school_id:school,class_id:classId,status:'active'});const papers=await db('academic_exam_papers as p').join('academic_subjects as s','s.id','p.subject_id').where({'p.school_id':school,'p.class_id':classId,'p.year':year,'p.term':term,'p.status':'released'}).select('p.id','p.total_marks','s.name as subject','s.counts_in_total');if(!papers.length)throw new HttpError(409,'No released subject papers exist for this class and term.');const mins=await PG.minsOf(school);await db.transaction(async trx=>{const allCards=[];for(const student of students){const subjects=[];const got=new Map();for(const paper of papers){const mark=await trx('academic_exam_marks').where({paper_id:paper.id,student_id:student.id}).first();if(mark&&!mark.absent){const list=got.get(paper.subject)||[];list.push({total:Number(mark.total),max:Number(paper.total_marks),percent:Number(mark.percent),counted:paper.counts_in_total!==false});got.set(paper.subject,list)}}
// One line for each subject, out of 100: several papers of a term (tests, weekly tests, exam) are averaged, so the card total adds like with like.
for(const [subject,list] of got){const percent=r2(list.reduce((x,m)=>x+m.percent,0)/list.length);subjects.push({subject,total:percent,max:100,percent,grade:grade(percent,mins),counted:list.some(m=>m.counted!==false)})}if(!subjects.length)continue;const counted=subjects.filter(s=>s.counted!==false);const total=counted.reduce((x,s)=>x+s.total,0);const average=counted.length?counted.reduce((x,s)=>x+s.percent,0)/counted.length:0;allCards.push({school_id:school,class_id:classId,student_id:student.id,year,term,subjects:JSON.stringify(subjects),total,average,grade:grade(average,mins),status:'ready',checked_by:req.user.id,checked_at:trx.fn.now()})}for(const card of allCards)await trx('academic_primary_report_cards').insert(card).onConflict(['school_id','class_id','student_id','year','term']).merge({subjects:card.subjects,total:card.total,average:card.average,grade:card.grade,status:'ready',checked_by:card.checked_by,checked_at:card.checked_at,released_by:null,released_at:null,updated_at:trx.fn.now()});const cards=await trx('academic_primary_report_cards').where({school_id:school,class_id:classId,year,term,status:'ready'}).orderBy('average','desc').orderBy('student_id');let last=null,pos=0,out=cards.length;for(let i=0;i<cards.length;i++){if(last!==Number(cards[i].average)){pos=i+1;last=Number(cards[i].average)}await trx('academic_primary_report_cards').where({id:cards[i].id}).update({position:pos,out_of:out})}});await audit(req,'academic.report.generate',`Primary report cards generated for ${cls.short_name}${cls.stream?' '+cls.stream:''}, term ${term} ${year}`,{schoolId:school,detail:{classId,year,term}});res.json({ok:true});});
router.post('/report-cards/release', requirePage('marks'), async(req,res)=>{if(req.user.role!=='head')throw new HttpError(403,'Only the Head Master approves and releases report cards.');const school=await scopedSchool(req,req.body.schoolId);const classId=int(req.body.classId,1,2147483647,'Class');const year=int(req.body.year||await yearOrCurrent(db, school),2000,2100,'Year');const term=int(req.body.term||1,1,2,'Term');await db.transaction(async trx=>{const cards=await trx('academic_primary_report_cards').where({school_id:school,class_id:classId,year,term,status:'ready'});if(!cards.length)throw new HttpError(409,'No ready report cards found. Generate them first.');if(cards.some(c=>!c.checked_by))throw new HttpError(409,'The Academic Master has not checked these cards. Ask for them to be generated again.');await trx('academic_primary_report_cards').where({school_id:school,class_id:classId,year,term,status:'ready'}).update({status:'released',released_by:req.user.id,released_at:trx.fn.now()});await trx('parent_notices').insert(cards.map(card=>({student_id:card.student_id,school_id:school,kind:'report',title:`Primary report card — Term ${term} ${year}`,body:`Your child's term ${term} primary report card has been released.`,ref:String(card.id)})))});require('../lib/parents').pulse(school);await audit(req,'academic.report.release',`Primary report cards released for class ${classId}, term ${term} ${year}`,{schoolId:school,detail:{classId,year,term}});res.json({ok:true});});

router.get('/report-cards', requirePage('academics'), async(req,res)=>{if(['teacher','bursar','librarian','acc','aacc'].includes(req.user.role))throw new HttpError(403,'Your account is not allowed to do this.');const school=await scopedSchool(req,req.query.school);const cls=req.query.class?int(req.query.class,1,2147483647,'Class'):null;const year=int(req.query.year||await yearOrCurrent(db, school),2000,2100,'Year');const term=int(req.query.term||1,1,2,'Term');let q=db('academic_primary_report_cards as r').join('students as s','s.id','r.student_id').join('classes as c','c.id','r.class_id').leftJoin('users as k','k.id','r.checked_by').leftJoin('users as a','a.id','r.released_by').where('r.school_id',school).where({ 'r.year':year,'r.term':term});if(cls)q=q.where('r.class_id',cls);const rows=await q.select('r.*','s.full_name','s.admission_no','c.short_name','c.stream','k.full_name as checker','a.full_name as approver').orderBy('r.position').orderBy('s.full_name');res.json({cards:rows.map(r=>({id:r.id,studentId:r.student_id,student:r.full_name,admissionNo:r.admission_no,className:[r.short_name,r.stream].filter(Boolean).join(' '),subjects:r.subjects,total:Number(r.total),average:Number(r.average),position:r.position,outOf:r.out_of,grade:r.grade,teacherRemark:r.teacher_remark,headRemark:r.head_remark,status:r.status,checkedBy:r.checker,approvedBy:r.approver}))});});

module.exports=router;

// Primary grading of the school (2026-12-09): the Academic Master or the Head Master sets where A, B, C and D start.
router.get('/primary-scale', requirePage('academics'), async (req, res) => {
  const school = await scopedSchool(req, req.query.school);
  const row = await db('primary_grade_scales').where({ school_id: school }).first('updated_at');
  res.json({ mins: await PG.minsOf(school), standard: PG.DEFAULT, changedAt: row?.updated_at || null, canEdit: ['acad', 'head'].includes(req.user.role) });
});
router.put('/primary-scale', requirePage('academics'), async (req, res) => {
  if (!['acad', 'head'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master changes the grading.');
  const school = await scopedSchool(req, req.body.schoolId);
  let mins; try { mins = PG.check(req.body.mins); } catch (e) { throw new HttpError(400, e.message); }
  const old = await PG.minsOf(school);
  await db('primary_grade_scales').insert({ school_id: school, mins: JSON.stringify(mins), updated_by: req.user.id, updated_at: db.fn.now() }).onConflict('school_id').merge();
  await audit(req, 'academic.scale', `Primary grading changed: A from ${mins.A}, B ${mins.B}, C ${mins.C}, D ${mins.D}`, { schoolId: school, detail: { old, mins } });
  res.json({ ok: true, mins });
});
module.exports.grade=grade;
