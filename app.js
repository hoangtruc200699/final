/* ===========================================================================
   LỚP HỌC TRỰC TUYẾN — APP (bản Supabase, lưu trữ thật)
   =========================================================================== */

const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

const State = {
  user: null,        // auth user
  profile: null,     // {id, full_name, role}
  view: { name: "home" },
  timer: null,
  cache: {}          // cache nhẹ cho courses/levels
};

const $ = id => document.getElementById(id);
const $app = () => $("app");
const norm = s => (s||"").toString().trim().toLowerCase().replace(/\s+/g," ")
                 .replace(/[.?!,]+$/,"").replace(/[’']/g,"'");
const esc = s => (s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ===========================================================================
   AUTHENTICATION
   =========================================================================== */
const Auth = {
  tab(which){
    const login = which==="login";
    $("segLogin").classList.toggle("on",login);
    $("segReg").classList.toggle("on",!login);
    $("formLogin").classList.toggle("hidden",!login);
    $("formReg").classList.toggle("hidden",login);
    Auth.msg("");
  },
  msg(text,type){ const m=$("authMsg"); m.textContent=text; m.className="auth-msg "+(type||""); },

  async register(){
    const name=$("rg_name").value.trim(), email=$("rg_email").value.trim(),
          pass=$("rg_pass").value, role=document.querySelector('input[name=rg_role]:checked').value;
    if(!name) return Auth.msg("Vui lòng nhập họ tên.","err");
    if(!email||!pass) return Auth.msg("Vui lòng nhập email và mật khẩu.","err");
    if(pass.length<6) return Auth.msg("Mật khẩu tối thiểu 6 ký tự.","err");
    Auth.msg("Đang tạo tài khoản...");
    const {data,error}=await sb.auth.signUp({
      email,password:pass,
      options:{ data:{ full_name:name, role } }
    });
    if(error) return Auth.msg(error.message,"err");
    if(data.user && !data.session){
      return Auth.msg("✓ Đã tạo tài khoản! Kiểm tra email để xác nhận, sau đó đăng nhập.","ok");
    }
    // nếu không bật email confirm → vào thẳng
    Auth.msg("✓ Tạo tài khoản thành công!","ok");
  },

  async login(){
    const email=$("li_email").value.trim(), pass=$("li_pass").value;
    if(!email||!pass) return Auth.msg("Nhập email và mật khẩu.","err");
    Auth.msg("Đang đăng nhập...");
    const {error}=await sb.auth.signInWithPassword({email,password:pass});
    if(error) return Auth.msg(error.message==="Invalid login credentials"?"Sai email hoặc mật khẩu.":error.message,"err");
    Auth.msg("");
  },

  async logout(){ await sb.auth.signOut(); }
};

/* Theo dõi trạng thái đăng nhập */
sb.auth.onAuthStateChange(async (_event, session)=>{
  if(session?.user){
    State.user = session.user;
    await loadProfile();
    showApp();
  } else {
    State.user=null; State.profile=null;
    $("authScreen").classList.remove("hidden");
    $("mainApp").classList.add("hidden");
  }
});

async function loadProfile(){
  // Thử đọc profile, có thử lại vì trigger tạo profile có thể chạy trễ vài trăm ms
  for(let attempt=0; attempt<3; attempt++){
    const {data} = await sb.from("profiles").select("*").eq("id",State.user.id).maybeSingle();
    if(data){ State.profile = data; return; }
    await new Promise(r=>setTimeout(r, 400));
  }
  // Vẫn chưa có profile → tự tạo, lấy role/tên từ metadata lúc đăng ký
  const meta = State.user.user_metadata || {};
  const role = meta.role==="teacher" ? "teacher" : "student";
  const full_name = meta.full_name || "";
  const {data:created} = await sb.from("profiles")
    .upsert({id:State.user.id, full_name, role},{onConflict:"id"})
    .select().maybeSingle();
  State.profile = created || {id:State.user.id, full_name, role};
}

function showApp(){
  $("authScreen").classList.add("hidden");
  $("mainApp").classList.remove("hidden");
  const p=State.profile;
  $("whoami").textContent = (p.role==="teacher"?"👩‍🏫 ":"🎓 ")+(p.full_name||State.user.email)
    + (p.role==="teacher"?" (Giáo viên)":"");
  go({name:"home"});
}

const isTeacher = ()=> State.profile?.role==="teacher";

async function becomeTeacher(){
  if(!confirm("Chuyển tài khoản này thành Giáo viên?")) return;
  const {error}=await sb.from("profiles").update({role:"teacher"}).eq("id",State.user.id);
  if(error){ alert("Lỗi: "+error.message); return; }
  State.profile.role="teacher";
  showApp();
}

/* ===========================================================================
   NAVIGATION
   =========================================================================== */
function go(view){ State.view=view; stopTimer(); render(); }
function loading(){ $app().innerHTML='<div class="spinner"></div>'; }

async function render(){
  const v=State.view;
  if(v.name==="home")      return renderHome();
  if(v.name==="class")     return renderClass(v.classId, v.tab||"daily");
  if(v.name==="exercise")  return renderExercise(v.classId, v.lessonId);
}

/* ===========================================================================
   HOME
   =========================================================================== */
async function renderHome(){
  loading();
  const {data:courses}=await sb.from("courses").select("*").order("sort");
  const {data:levels}=await sb.from("levels").select("*");
  State.cache.courses=courses; State.cache.levels=levels;

  // lớp của tôi: giáo viên → lớp mình tạo; học viên → lớp đã ghi danh
  let classes=[];
  if(isTeacher()){
    const {data}=await sb.from("classes").select("*").eq("teacher_id",State.user.id).order("created_at");
    classes=data||[];
  } else {
    const {data:enr}=await sb.from("enrollments").select("class_id").eq("student_id",State.user.id);
    const ids=(enr||[]).map(e=>e.class_id);
    if(ids.length){ const {data}=await sb.from("classes").select("*").in("id",ids); classes=data||[]; }
  }

  const lvCount={}; (levels||[]).forEach(l=>lvCount[l.course_id]=(lvCount[l.course_id]||0)+1);
  const cards=(courses||[]).map(c=>{
    const n=lvCount[c.id]||0, ready=n>0;
    return `<div class="ccard" style="--c:${c.color}" ${ready?`onclick="openCourse('${c.id}')"`:""}>
      <div class="ico">${c.name.charAt(0)}</div><h3>${c.name}</h3>
      <div class="meta">${ready? n+" levels · tối đa 24 bài/level":"Đang xây dựng"}</div>
      ${ready?`<div class="go">${isTeacher()?"Quản lý lớp":"Vào học"} →</div>`:`<div class="badge-soon">Sắp ra mắt</div>`}
    </div>`;
  }).join("");

  const cRows=classes.map(cl=>{
    const c=courses.find(x=>x.id===cl.course_id), lv=levels.find(x=>x.id===cl.level_id);
    return `<tr onclick="go({name:'class',classId:'${cl.id}'})" style="cursor:pointer">
      <td class="lname">${esc(cl.name)}</td><td><code>${esc(cl.code)}</code></td>
      <td class="course-mini">${c?.name||""}</td><td>${lv?.name||""}</td></tr>`;
  }).join("");

  const roleLine = `<div style="font-size:13px;color:var(--muted);margin-bottom:10px">
    Bạn đang đăng nhập với vai trò: <b style="color:${isTeacher()?'var(--green-d)':'var(--blue)'}">${isTeacher()?'Giáo viên':'Học viên'}</b>
    ${!isTeacher()?` · <a onclick="becomeTeacher()" style="color:var(--blue);cursor:pointer;text-decoration:underline">Tôi là giáo viên, chuyển vai trò</a>`:''}
  </div>`;

  const studentJoin = !isTeacher()
    ? `<div class="row-actions"><button class="btn primary" onclick="openJoinClass()">+ Vào lớp bằng mã</button></div>`
    : `<div class="row-actions"><button class="btn primary" onclick="openNewClass()">+ Tạo lớp mới</button></div>`;

  $app().innerHTML=`<div class="wrap">
    <div class="page-title">Khóa học</div>
    <div class="grid">${cards}</div>
    <div class="page-title" style="margin-top:34px">Lớp học của tôi</div>
    ${roleLine}
    ${studentJoin}
    <div class="card"><table>
      <thead><tr><th>Tên lớp</th><th>Mã lớp</th><th>Khóa học</th><th>Level</th></tr></thead>
      <tbody>${cRows||`<tr><td colspan="4" style="text-align:center;color:#9aa">${isTeacher()?'Chưa có lớp. Bấm “Tạo lớp mới”.':'Chưa vào lớp nào. Bấm “Vào lớp bằng mã” và nhập mã lớp giáo viên cấp.'}</td></tr>`}</tbody>
    </table></div>
  </div>`;
}

async function openCourse(courseId){
  // giáo viên: tới lớp đầu của khóa hoặc tạo mới; học viên: tới lớp ghi danh thuộc khóa
  if(isTeacher()){
    const {data}=await sb.from("classes").select("*").eq("teacher_id",State.user.id).eq("course_id",courseId).limit(1);
    if(data&&data.length) return go({name:"class",classId:data[0].id});
    return openNewClass(courseId);
  } else {
    const {data:enr}=await sb.from("enrollments").select("class_id").eq("student_id",State.user.id);
    const ids=(enr||[]).map(e=>e.class_id);
    if(ids.length){
      const {data}=await sb.from("classes").select("*").in("id",ids).eq("course_id",courseId).limit(1);
      if(data&&data.length) return go({name:"class",classId:data[0].id});
    }
    openJoinClass();
  }
}

/* ===========================================================================
   CLASS PAGE
   =========================================================================== */
async function renderClass(classId, tab){
  loading();
  const {data:cl}=await sb.from("classes").select("*").eq("id",classId).single();
  if(!cl){ $app().innerHTML='<div class="wrap"><div class="empty-state"><div class="ic">⚠️</div><h3>Không tìm thấy lớp</h3></div></div>'; return; }
  const courses=State.cache.courses||[], levels=State.cache.levels||[];
  const c=courses.find(x=>x.id===cl.course_id), lv=levels.find(x=>x.id===cl.level_id);

  const tabs=[["info","Thông tin chung"]];
  if(isTeacher()) tabs.push(["students","Danh sách học viên"]);
  tabs.push(["daily","Daily Challenge"]);
  tabs.push(["report","Báo cáo học tập"]);

  const tabBar=tabs.map(([id,label])=>
    `<button class="tab ${tab===id?'active':''}" onclick="go({name:'class',classId:'${classId}',tab:'${id}'})">${label}</button>`).join("");

  let body="";
  if(tab==="info")     body=await classInfo(cl,c,lv);
  if(tab==="students") body=await classStudents(cl);
  if(tab==="daily")    body=await classDaily(cl,c,lv);
  if(tab==="report")   body=await classReport(cl);

  $app().innerHTML=`
  <div class="crumb"><a onclick="go({name:'home'})">🏠</a><span class="sep">/</span>
    <a onclick="go({name:'home'})">Lớp học trực tuyến</a><span class="sep">/</span>
    <span class="cur">${esc(cl.name)}</span></div>
  <div class="tabs">${tabBar}</div>
  <div class="wrap">${body}</div>`;
}

async function classInfo(cl,c,lv){
  const {count}=await sb.from("enrollments").select("*",{count:"exact",head:true}).eq("class_id",cl.id);
  return `<div class="page-title">Thông tin chung</div>
  <div class="card" style="padding:24px"><table><tbody>
    <tr><td style="width:200px;color:var(--muted);font-weight:700">Tên lớp</td><td class="lname">${esc(cl.name)}</td></tr>
    <tr><td style="color:var(--muted);font-weight:700">Mã lớp (cấp cho HV)</td><td><code style="font-size:16px;background:#f1f3f9;padding:4px 10px;border-radius:6px">${esc(cl.code)}</code></td></tr>
    <tr><td style="color:var(--muted);font-weight:700">Khóa học</td><td>${c?.name||""}</td></tr>
    <tr><td style="color:var(--muted);font-weight:700">Level</td><td>${lv?.name||""} (${lv?.short||""})</td></tr>
    <tr><td style="color:var(--muted);font-weight:700">Sĩ số</td><td>${count||0} học viên</td></tr>
  </tbody></table></div>`;
}

async function classStudents(cl){
  const {data:enr}=await sb.from("enrollments").select("id,student_id,profiles(full_name)").eq("class_id",cl.id);
  const rows=(enr||[]).map((e,i)=>`<tr>
    <td>${i+1}</td><td class="lname">${esc(e.profiles?.full_name||"(chưa đặt tên)")}</td>
    <td><button class="icbtn del" title="Xóa khỏi lớp" onclick="removeEnroll('${e.id}','${cl.id}')">🗑</button></td>
  </tr>`).join("");
  return `<div class="page-title">Danh sách học viên</div>
  <div class="info">ℹ️ <div>Học viên tự vào lớp bằng <b>mã lớp</b> (xem ở tab Thông tin chung). Bạn cấp mã <b>${esc(cl.code)}</b> cho học viên.</div></div>
  <div class="card"><table>
    <thead><tr><th style="width:50px">STT</th><th>Họ tên học viên</th><th style="width:120px">Thao tác</th></tr></thead>
    <tbody>${rows||`<tr><td colspan="3" style="text-align:center;color:#9aa">Chưa có học viên vào lớp</td></tr>`}</tbody>
  </table></div>`;
}

/* ---- DAILY CHALLENGE ---- */
async function classDaily(cl,c,lv){
  const {data:lessons}=await sb.from("lessons").select("*").eq("level_id",cl.level_id).order("buoi");
  const byBuoi={}; (lessons||[]).forEach(l=>byBuoi[l.buoi]=l);

  // điểm
  let myDone={}, classCounts={};
  if(isTeacher()){
    const lessonIds=(lessons||[]).map(l=>l.id);
    if(lessonIds.length){
      const {data:subs}=await sb.from("submissions").select("lesson_id").eq("class_id",cl.id).in("lesson_id",lessonIds);
      (subs||[]).forEach(s=>classCounts[s.lesson_id]=(classCounts[s.lesson_id]||0)+1);
    }
    var {count:nStu}=await sb.from("enrollments").select("*",{count:"exact",head:true}).eq("class_id",cl.id);
  } else {
    const lessonIds=(lessons||[]).map(l=>l.id);
    if(lessonIds.length){
      const {data:subs}=await sb.from("submissions").select("lesson_id,score,total").eq("student_id",State.user.id).in("lesson_id",lessonIds);
      (subs||[]).forEach(s=>myDone[s.lesson_id]={score:s.score,total:s.total});
    }
  }

  let rows="";
  for(let b=1;b<=24;b++){
    const ls=byBuoi[b];
    const empty=!ls;
    let statusCell="";
    if(isTeacher()){
      const done=ls?(classCounts[ls.id]||0):0;
      statusCell=`<span class="tag ${done?'done':'todo'}">${done}/${nStu||0} đã nộp</span>`;
    } else {
      const r=ls?myDone[ls.id]:null;
      statusCell=r?`<span class="tag done">${r.score}/${r.total} điểm</span>`:`<span class="tag todo">Chưa nộp</span>`;
    }
    const timeBox=isTeacher()&&ls?`<input class="numbox" value="${ls.time_limit_min}" onchange="setLesson('${ls.id}','time_limit_min',this.value)">`:(ls?ls.time_limit_min+"′":"—");
    const dayBox=isTeacher()&&ls?`<input class="numbox" value="${ls.days_to_do}" onchange="setLesson('${ls.id}','days_to_do',this.value)">`:(ls?ls.days_to_do:"—");

    let tools="";
    if(!empty) tools+=`<button class="icbtn view" title="Làm bài/Xem" onclick="go({name:'exercise',classId:'${cl.id}',lessonId:'${ls.id}'})">👁</button>`;
    if(isTeacher()){
      tools+=`<button class="icbtn edit" title="${empty?'Soạn bài':'Sửa bài'}" onclick="openLessonEditor('${cl.level_id}','${cl.course_id}',${b},${ls?`'${ls.id}'`:'null'})">✎</button>`;
      if(!empty) tools+=`<button class="icbtn del" title="Xóa bài" onclick="deleteLesson('${ls.id}')">🗑</button>`;
    }

    rows+=`<tr>
      <td>${b}</td><td style="text-align:center">${b}</td>
      <td class="lname">${ls?esc(ls.title):`Review lesson ${b}`}${empty?` <span class="tag empty">Chưa có nội dung</span>`:''}</td>
      <td class="course-mini">${lv?.short||""}</td>
      <td style="white-space:nowrap">${tools}</td>
      <td style="text-align:center">${timeBox}</td><td style="text-align:center">${dayBox}</td>
      <td>${statusCell}</td>
    </tr>`;
  }

  const note=isTeacher()
    ? `<div class="info">ℹ️ <div>Bấm <b>✎</b> để soạn/sửa nội dung bài. Cột <b>Phút</b> = giới hạn thời gian, <b>Số ngày làm</b> chỉnh trực tiếp. Bài "Chưa có nội dung" là buổi chưa soạn.</div></div>`
    : `<div class="info">ℹ️ <div>Bấm 👁 để làm bài. Có đếm giờ; hết giờ tự nộp. Nộp xong xem điểm và đáp án ngay. Điểm được lưu vĩnh viễn.</div></div>`;

  return `<div class="page-title">Danh sách Daily Challenge</div>${note}
  <div class="card"><table>
    <thead><tr><th style="width:48px">STT</th><th style="width:60px">Buổi</th><th>Tên challenge</th>
      <th>Khóa học</th><th style="width:130px">Công cụ</th>
      <th style="width:74px;text-align:center">Phút</th><th style="width:90px;text-align:center">Số ngày làm</th>
      <th>${isTeacher()?"Trạng thái nộp":"Kết quả của tôi"}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

async function classReport(cl){
  const {data:lessons}=await sb.from("lessons").select("id,buoi").eq("level_id",cl.level_id).order("buoi");
  if(!lessons||!lessons.length) return `<div class="empty-state"><div class="ic">📊</div><h3>Chưa có bài tập</h3></div>`;
  const lessonIds=lessons.map(l=>l.id);

  if(isTeacher()){
    const {data:enr}=await sb.from("enrollments").select("student_id,profiles(full_name)").eq("class_id",cl.id);
    const {data:subs}=await sb.from("submissions").select("lesson_id,student_id,score,total").eq("class_id",cl.id).in("lesson_id",lessonIds);
    const map={}; (subs||[]).forEach(s=>{(map[s.student_id]=map[s.student_id]||{})[s.lesson_id]={score:s.score,total:s.total};});
    const head=lessons.map(l=>`<th style="text-align:center">B${l.buoi}</th>`).join("");
    const rows=(enr||[]).map(e=>{
      const cells=lessons.map(l=>{const r=map[e.student_id]?.[l.id];
        return `<td style="text-align:center">${r?`<b style="color:var(--green-d)">${r.score}/${r.total}</b>`:'<span style="color:#c2c8d6">—</span>'}</td>`;}).join("");
      return `<tr><td class="lname">${esc(e.profiles?.full_name||"")}</td>${cells}</tr>`;}).join("");
    return `<div class="page-title">Báo cáo học tập</div>
      <div class="card" style="overflow-x:auto"><table><thead><tr><th>Học viên</th>${head}</tr></thead>
      <tbody>${rows||`<tr><td colspan="${lessons.length+1}" style="text-align:center;color:#9aa">Chưa có học viên</td></tr>`}</tbody></table></div>`;
  } else {
    const {data:subs}=await sb.from("submissions").select("lesson_id,score,total,submitted_at").eq("student_id",State.user.id).in("lesson_id",lessonIds);
    const map={}; (subs||[]).forEach(s=>map[s.lesson_id]=s);
    const rows=lessons.map(l=>{const r=map[l.id];
      return `<tr><td class="lname">Buổi ${l.buoi}</td>
        <td>${r?`<b style="color:var(--green-d)">${r.score}/${r.total}</b>`:'<span style="color:#c2c8d6">Chưa làm</span>'}</td>
        <td>${r?new Date(r.submitted_at).toLocaleDateString('vi-VN'):'—'}</td></tr>`;}).join("");
    return `<div class="page-title">Kết quả của tôi</div>
      <div class="card"><table><thead><tr><th>Bài</th><th>Điểm</th><th>Ngày nộp</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
}

/* ===========================================================================
   EXERCISE — làm bài + timer + chấm + lưu
   =========================================================================== */
async function renderExercise(classId, lessonId){
  loading();
  const {data:ls}=await sb.from("lessons").select("*").eq("id",lessonId).single();
  const {data:cl}=await sb.from("classes").select("*").eq("id",classId).single();
  const {data:prev}=await sb.from("submissions").select("*").eq("lesson_id",lessonId).eq("student_id",State.user.id).maybeSingle();
  const submitted=!!prev;
  const tasks=(ls.content?.tasks)||[];

  let qIndex=0;
  const tasksHTML=tasks.map(t=>{
    const bank=t.bank?`<div class="bank">${t.bank.map(w=>`<span class="w">${esc(w)}</span>`).join("")}</div>`:"";
    const qs=t.questions.map(q=>{
      const idx=qIndex++;
      let input="";
      if(q.type==="choice"){
        input=`<div class="ans"><div class="choice">${q.options.map((o,oi)=>{
          const ck=submitted&&String(prev.answers[idx])===String(oi)?"checked":"";
          return `<label><input type="radio" name="q${idx}" value="${oi}" ${ck} ${submitted?'disabled':''}> ${esc(o)}</label>`;}).join("")}</div></div>`;
      } else {
        const val=submitted?(prev.answers[idx]||""):"";
        input=`<div class="ans"><input id="q${idx}" value="${esc(val)}" placeholder="Nhập câu trả lời..." ${submitted?'disabled':''}></div>`;
      }
      return `<div class="q" id="qrow${idx}"><div class="prompt">${esc(q.prompt)}</div>${input}</div>`;
    }).join("");
    return `<div class="task"><div class="th">${esc(t.title)}</div>${t.sub?`<div class="ts">${esc(t.sub)}</div>`:""}${bank}${qs}</div>`;
  }).join("");

  const totalQ=tasks.reduce((n,t)=>n+t.questions.length,0);
  $app().innerHTML=`
  <div class="crumb"><a onclick="go({name:'home'})">🏠</a><span class="sep">/</span>
    <a onclick="go({name:'class',classId:'${classId}',tab:'daily'})">${esc(cl.name)}</a><span class="sep">/</span>
    <span class="cur">${esc(ls.title)}</span></div>
  <div class="wrap" style="padding-bottom:120px">
    <div class="exhead">
      <div><h2>${esc(ls.title)}</h2>
      <div class="sub">${totalQ} câu · Giới hạn ${ls.time_limit_min} phút${isTeacher()?' · (Giáo viên xem thử — không lưu điểm)':''}</div></div>
      <div class="timer" id="timer"><div class="t" id="tval">--:--</div><div class="lab">Thời gian còn lại</div></div>
    </div>
    <div id="tasks">${tasksHTML||'<div class="empty-state"><div class="ic">📝</div><h3>Bài chưa có nội dung</h3></div>'}</div>
  </div>
  <div class="scorebar">
    <div id="scoreLeft" style="color:var(--muted);font-size:13.5px">${submitted?'Đã nộp bài. Xem đáp án bên dưới.':'Hoàn thành rồi bấm Nộp bài.'}</div>
    <div style="display:flex;gap:10px">
      <button class="btn ghost" onclick="go({name:'class',classId:'${classId}',tab:'daily'})">← Về danh sách</button>
      ${submitted
        ? `<button class="btn ghost" onclick="retry('${classId}','${lessonId}')">Làm lại</button>`
        : `<button class="btn green lg" onclick="grade('${classId}','${lessonId}',false)">Nộp bài</button>`}
    </div>
  </div>`;

  if(submitted){ showGraded(tasks,prev); }
  else if(totalQ>0){ startTimer(ls.time_limit_min*60, ()=>grade(classId,lessonId,true)); }
}

function startTimer(seconds,onEnd){
  stopTimer(); let left=seconds;
  const el=$("tval"), box=$("timer");
  const tick=()=>{const m=String(Math.floor(left/60)).padStart(2,"0"),s=String(left%60).padStart(2,"0");
    if(el)el.textContent=`${m}:${s}`; if(box)box.classList.toggle("warn",left<=30);
    if(left<=0){stopTimer();onEnd&&onEnd();return;} left--;};
  tick(); State.timer=setInterval(tick,1000);
}
function stopTimer(){ if(State.timer){clearInterval(State.timer);State.timer=null;} }

async function grade(classId, lessonId, auto){
  stopTimer();
  const {data:ls}=await sb.from("lessons").select("*").eq("id",lessonId).single();
  const tasks=ls.content.tasks||[];
  let idx=0,score=0,total=0; const answers=[];
  tasks.forEach(t=>t.questions.forEach(q=>{
    total++; let val="",ok=false;
    if(q.type==="choice"){const sel=document.querySelector(`input[name="q${idx}"]:checked`);val=sel?sel.value:"";ok=String(q.correct)===val;}
    else {val=$("q"+idx)?.value||"";ok=(q.answers||[]).some(a=>norm(a)===norm(val));}
    if(ok)score++; answers[idx]=val; idx++;
  }));

  if(isTeacher()){ // giáo viên xem thử: không lưu, chỉ hiện kết quả
    renderExercise(classId,lessonId).then(()=>{}); 
    // hiển thị tạm bằng cách lưu vào DOM-less: gọi showGraded với object giả
    const fake={answers,score,total};
    // render lại view ở chế độ "đã nộp giả": dùng overlay kết quả
    setTimeout(()=>showGradedPreview(tasks,fake,classId,lessonId),50);
    return;
  }

  // học viên: upsert vào DB
  const {error}=await sb.from("submissions").upsert({
    lesson_id:lessonId, student_id:State.user.id, class_id:classId,
    answers, score, total, auto_submit:!!auto, submitted_at:new Date().toISOString()
  },{onConflict:"lesson_id,student_id"});
  if(error){ alert("Lỗi khi lưu bài: "+error.message); return; }
  renderExercise(classId,lessonId);
  if(auto) setTimeout(()=>alert("⏰ Hết giờ! Bài đã được tự động nộp."),120);
}

function showGraded(tasks,res){
  let idx=0;
  tasks.forEach(t=>t.questions.forEach(q=>{
    const row=$("qrow"+idx); const val=res.answers[idx]||"";
    let ok=false,corr="";
    if(q.type==="choice"){ok=String(q.correct)===String(val);corr=q.options[q.correct];}
    else{ok=(q.answers||[]).some(a=>norm(a)===norm(val));corr=(q.answers||[])[0];}
    if(row){row.classList.add(ok?"correct":"wrong");
      const ans=row.querySelector(".ans"); const fb=document.createElement("div");
      fb.className="fb "+(ok?"ok":"no");
      fb.innerHTML=ok?"✓ Chính xác":`✗ Chưa đúng · Đáp án: <span class="corr">${esc(corr)}</span>`;
      ans&&ans.appendChild(fb);}
    idx++;
  }));
  const pct=Math.round(res.score/res.total*100);
  const color=pct>=80?"#2e9e5b":pct>=50?"#f0a020":"#e53935";
  $("scoreLeft").innerHTML=`<div class="scoreview"><div class="scorering" style="background:${color}">${pct}%</div>
    <div><div class="lab">Kết quả</div><div class="big">${res.score}/${res.total} câu đúng</div></div></div>`;
  if($("tval"))$("tval").textContent="✓"; if($("timer"))$("timer").style.borderColor=color;
}
// xem thử cho giáo viên (không lưu): hiển thị kết quả ngay trên view hiện tại
function showGradedPreview(tasks,res,classId,lessonId){
  // khóa input
  document.querySelectorAll('#tasks input').forEach(i=>i.disabled=true);
  showGraded(tasks,res);
  $("scoreLeft").innerHTML+=' <span style="color:var(--amber);font-weight:700">(Xem thử — không lưu)</span>';
}

async function retry(classId,lessonId){
  if(!confirm("Làm lại sẽ xóa kết quả cũ. Tiếp tục?")) return;
  await sb.from("submissions").delete().eq("lesson_id",lessonId).eq("student_id",State.user.id);
  renderExercise(classId,lessonId);
}

/* ===========================================================================
   TEACHER ACTIONS — lớp, học viên, soạn bài
   =========================================================================== */
async function setLesson(id,field,val){ await sb.from("lessons").update({[field]:parseInt(val)||1}).eq("id",id); }
async function deleteLesson(id){ if(confirm("Xóa bài này? (Các bài nộp liên quan cũng bị xóa)")){await sb.from("lessons").delete().eq("id",id); render();} }
async function removeEnroll(id,classId){ if(confirm("Xóa học viên khỏi lớp?")){await sb.from("enrollments").delete().eq("id",id); render();} }

function modal(html){const o=document.createElement("div");o.className="overlay";o.id="ov";
  o.innerHTML=`<div class="modal">${html}</div>`;o.onclick=e=>{if(e.target===o)closeModal();};document.body.appendChild(o);}
function closeModal(){$("ov")?.remove();}

function openNewClass(presetCourse){
  const courses=(State.cache.courses||[]).filter(c=>(State.cache.levels||[]).some(l=>l.course_id===c.id));
  const opts=courses.map(c=>`<option value="${c.id}" ${c.id===presetCourse?'selected':''}>${esc(c.name)}</option>`).join("");
  modal(`<h3>Tạo lớp mới</h3>
    <div class="field" style="margin-bottom:14px"><label style="font-size:13px;font-weight:700">Tên lớp</label><input id="m_name" placeholder="VD: Lớp giao tiếp tối T2-4-6"></div>
    <div class="field" style="margin-bottom:14px"><label style="font-size:13px;font-weight:700">Mã lớp (HV dùng để vào)</label><input id="m_code" placeholder="VD: GBA2L-4650"></div>
    <div class="field" style="margin-bottom:14px"><label style="font-size:13px;font-weight:700">Khóa học</label><select id="m_course" onchange="syncLevels()">${opts}</select></div>
    <div class="field" style="margin-bottom:14px"><label style="font-size:13px;font-weight:700">Level</label><select id="m_level"></select></div>
    <div class="modal-actions"><button class="btn ghost" onclick="closeModal()">Hủy</button><button class="btn primary" onclick="createClass()">Tạo lớp</button></div>`);
  syncLevels();
}
function syncLevels(){const cid=$("m_course").value;
  $("m_level").innerHTML=(State.cache.levels||[]).filter(l=>l.course_id===cid).map(l=>`<option value="${l.id}">${esc(l.name)}</option>`).join("");}
async function createClass(){
  const name=$("m_name").value.trim(), code=$("m_code").value.trim(), course=$("m_course").value, level=$("m_level").value;
  if(!name||!code) return alert("Nhập tên lớp và mã lớp.");
  const {error}=await sb.from("classes").insert({name,code,course_id:course,level_id:level,teacher_id:State.user.id});
  if(error) return alert("Lỗi: "+(error.message.includes("duplicate")?"Mã lớp đã tồn tại, chọn mã khác.":error.message));
  closeModal(); render();
}

function openJoinClass(){
  modal(`<h3>Vào lớp bằng mã</h3>
    <div class="field" style="margin-bottom:14px"><label style="font-size:13px;font-weight:700">Nhập mã lớp giáo viên cấp</label><input id="j_code" placeholder="VD: GBA2L-4650"></div>
    <div class="modal-actions"><button class="btn ghost" onclick="closeModal()">Hủy</button><button class="btn primary" onclick="joinClass()">Vào lớp</button></div>`);
}
async function joinClass(){
  const code=$("j_code").value.trim();
  if(!code) return alert("Nhập mã lớp.");
  const {data:cl}=await sb.from("classes").select("id").eq("code",code).maybeSingle();
  if(!cl) return alert("Không tìm thấy lớp với mã này.");
  const {error}=await sb.from("enrollments").insert({class_id:cl.id,student_id:State.user.id});
  if(error&&!error.message.includes("duplicate")) return alert("Lỗi: "+error.message);
  closeModal(); go({name:"class",classId:cl.id});
}

/* ---- LESSON EDITOR (soạn bài bằng JSON, có ví dụ sẵn) ---- */
async function openLessonEditor(levelId,courseId,buoi,lessonId){
  let title=`Review lesson ${buoi}`, time=15, days=3, content={tasks:[]};
  if(lessonId){
    const {data}=await sb.from("lessons").select("*").eq("id",lessonId).single();
    if(data){title=data.title;time=data.time_limit_min;days=data.days_to_do;content=data.content;}
  }
  const sample=JSON.stringify(content.tasks.length?content:SAMPLE_CONTENT,null,2);
  modal(`<h3>${lessonId?'Sửa':'Soạn'} bài — Buổi ${buoi}</h3>
    <div class="field" style="margin-bottom:12px"><label style="font-size:13px;font-weight:700">Tên bài</label><input id="e_title" value="${esc(title)}"></div>
    <div style="display:flex;gap:12px;margin-bottom:12px">
      <div class="field" style="flex:1"><label style="font-size:13px;font-weight:700">Phút làm bài</label><input id="e_time" type="number" value="${time}"></div>
      <div class="field" style="flex:1"><label style="font-size:13px;font-weight:700">Số ngày làm</label><input id="e_days" type="number" value="${days}"></div>
    </div>
    <div class="field"><label style="font-size:13px;font-weight:700">Nội dung (JSON các task) — sửa theo mẫu, hoặc gửi file cho trợ lý nhập giúp</label>
      <textarea id="e_content" style="min-height:240px;font-family:monospace;font-size:12.5px">${esc(sample)}</textarea></div>
    <div class="modal-actions"><button class="btn ghost" onclick="closeModal()">Hủy</button>
      <button class="btn primary" onclick="saveLesson('${levelId}','${courseId}',${buoi},${lessonId?`'${lessonId}'`:'null'})">Lưu bài</button></div>`);
}
async function saveLesson(levelId,courseId,buoi,lessonId){
  const title=$("e_title").value.trim();
  let tasks;
  try{ const parsed=JSON.parse($("e_content").value); tasks=parsed.tasks||parsed; }
  catch(e){ return alert("JSON chưa hợp lệ: "+e.message); }
  const payload={course_id:courseId,level_id:levelId,buoi,title,
    time_limit_min:parseInt($("e_time").value)||15,days_to_do:parseInt($("e_days").value)||3,
    content:{tasks},created_by:State.user.id};
  let res;
  if(lessonId) res=await sb.from("lessons").update(payload).eq("id",lessonId);
  else res=await sb.from("lessons").insert(payload);
  if(res.error) return alert("Lỗi: "+res.error.message);
  closeModal(); render();
}

const SAMPLE_CONTENT={tasks:[{
  title:"TASK 1: Tiêu đề task",
  sub:"Mô tả ngắn (tiếng Việt).",
  bank:["(tùy chọn) từ gợi ý 1","từ gợi ý 2"],
  questions:[
    {type:"fill",prompt:"1. Câu hỏi điền từ →",answers:["đáp án đúng","biến thể đáp án"]},
    {type:"choice",prompt:"2. Câu trắc nghiệm?",options:["A","B","C"],correct:1}
  ]
}]};

/* ---- KHỞI ĐỘNG: kiểm tra cấu hình ---- */
if(window.SUPABASE_URL.includes("YOUR-PROJECT")){
  document.body.innerHTML='<div style="max-width:560px;margin:80px auto;font-family:sans-serif;padding:24px;background:#fff4e0;border-radius:14px;border:1px solid #f0c060"><h2>⚙️ Chưa cấu hình Supabase</h2><p>Mở file <b>config.js</b> và điền <b>SUPABASE_URL</b> và <b>SUPABASE_ANON_KEY</b> từ dự án Supabase của bạn. Xem hướng dẫn trong file <b>HUONG-DAN.md</b>.</p></div>';
}
