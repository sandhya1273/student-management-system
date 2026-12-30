const DEPARTMENTS = [
  ["CSE","Computer Science and Engineering"],
  ["ECE","Electronics and Communication Engineering"],
  ["IT","Information Technology"],
  ["EEE","Electrical and Electronics Engineering"],
  ["MECH","Mechanical Engineering"],
  ["CIVIL","Civil Engineering"]
];
const $ = id => document.getElementById(id);
let currentUser = null;
let students = [];
let attendanceRows = [];

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    credentials: "same-origin",
    ...options,
    headers: { ...(options.body && !(options.body instanceof FormData) ? {"Content-Type":"application/json"} : {}), ...(options.headers || {}) }
  });
  const type = response.headers.get("content-type") || "";
  if (!response.ok) {
    let message = "Request failed";
    if (type.includes("application/json")) message = (await response.json()).error || message;
    else message = await response.text();
    throw new Error(message);
  }
  if (type.includes("application/json")) return response.json();
  return response;
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function showMessage(message, error = false) {
  $("globalMessage").textContent = message;
  $("globalMessage").style.color = error ? "#b93845" : "#24764a";
}
function switchView(name) {
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $(name + "View").classList.remove("hidden");
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === name));
}
async function loadApp() {
  try {
    currentUser = await api("/me");
    $("loginView").classList.add("hidden");
    $("appView").classList.remove("hidden");
    $("logoutBtn").classList.remove("hidden");
    $("roleText").textContent = currentUser.role === "admin" ? "Administrator access" : "Student access";
    $("welcomeTitle").textContent = currentUser.role === "admin" ? "Administrator dashboard" : "Student portal";
    if (currentUser.role !== "admin") $("adminTabs").classList.add("hidden");
    await refreshStudents();
    if (currentUser.role === "admin") {
      renderDepartments();
      renderReports();
      populateAttendanceStudents();
      await refreshAttendance();
    } else {
      switchView("students");
      $("addStudentBtn").classList.add("hidden");
      $("studentSearch").classList.add("hidden");
      $("departmentFilter").classList.add("hidden");
    }
  } catch {
    $("loginView").classList.remove("hidden");
    $("appView").classList.add("hidden");
  }
}
async function refreshStudents() {
  students = await api("/students");
  $("totalStudents").textContent = students.length;
  renderStudentTable();
  populateAttendanceStudents();
}
function renderDepartments() {
  $("departmentGrid").innerHTML = DEPARTMENTS.map(([code, name]) => {
    const count = students.filter(s => s.department === code).length;
    return `<button class="department-card" data-dept="${code}"><strong>${code}</strong><small>${name}</small><small>${count} students</small></button>`;
  }).join("");
  $("departmentGrid").querySelectorAll("[data-dept]").forEach(btn => btn.addEventListener("click", () => {
    $("departmentFilter").value = btn.dataset.dept;
    switchView("students");
    renderStudentTable();
  }));
}
function renderStudentTable() {
  const term = ($("studentSearch").value || "").toLowerCase();
  const dept = $("departmentFilter").value;
  const list = students.filter(s => (!dept || s.department === dept) &&
    (s.name.toLowerCase().includes(term) || s.id.toLowerCase().includes(term)));
  if (!list.length) {
    $("studentTableWrap").innerHTML = `<p class="muted" style="padding:20px">No student records found.</p>`;
    return;
  }
  $("studentTableWrap").innerHTML = `<table><thead><tr><th>Student</th><th>ID</th><th>Department</th><th>Email</th><th>Actions</th></tr></thead><tbody>
  ${list.map(s => `<tr><td><div class="student-cell">${s.photoAvailable ? `<img class="avatar" src="/api/photos/${encodeURIComponent(s.id)}" alt="">` : '<div class="avatar" style="display:flex;align-items:center;justify-content:center;font-weight:700">${esc(s.name.split(" ").map(w=>w[0]).join("").slice(0,2))}</div>'}<strong>${esc(s.name)}</strong></div></td><td>${esc(s.id)}</td><td>${esc(s.department)}</td><td>${esc(s.email || "—")}</td><td><div class="action-row">${currentUser.role === "admin" ? `<button class="small-btn" data-edit="${esc(s.id)}">Edit</button><button class="small-btn" data-photo="${esc(s.id)}">Photo</button><button class="small-btn delete" data-delete="${esc(s.id)}">Delete</button>` : "View only"}</div></td></tr>`).join("")}
  </tbody></table>`;
  $("studentTableWrap").querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editStudent(b.dataset.edit));
  $("studentTableWrap").querySelectorAll("[data-photo]").forEach(b => b.onclick = () => openPhoto(b.dataset.photo));
  $("studentTableWrap").querySelectorAll("[data-delete]").forEach(b => b.onclick = () => deleteStudent(b.dataset.delete));
}
function populateAttendanceStudents() {
  if (!$("attendanceStudent")) return;
  $("attendanceStudent").innerHTML = students.map(s => `<option value="${esc(s.id)}">${esc(s.id)} — ${esc(s.name)}</option>`).join("");
}
function renderReports() {
  $("reportDepartments").innerHTML = DEPARTMENTS.map(([code, name]) => `<article class="report-card"><h3>${code}</h3><p>${name}</p><button class="btn btn-primary" data-pdf="${code}">Download PDF</button></article>`).join("");
  $("reportDepartments").querySelectorAll("[data-pdf]").forEach(b => b.onclick = () => downloadDepartmentPdf(b.dataset.pdf));
}
function openStudentDialog(student = null) {
  $("studentForm").reset();
  $("formStudentId").value = student?.id || "";
  $("formId").value = student?.id || "";
  $("formId").disabled = Boolean(student);
  $("studentDialogTitle").textContent = student ? "Edit student" : "Add student";
  $("formName").value = student?.name || "";
  $("formDepartment").value = student?.department || "";
  $("formEmail").value = student?.email || "";
  $("formPhone").value = student?.phone || "";
  const marks = student?.marks || {};
  $("markEnglish").value = marks.English ?? 0;
  $("markMathematics").value = marks.Mathematics ?? 0;
  $("markProgramming").value = marks.Programming ?? 0;
  $("markDBMS").value = marks.DBMS ?? 0;
  $("markNetworks").value = marks["Computer Networks"] ?? 0;
  $("studentDialog").showModal();
}
function editStudent(id) {
  const student = students.find(s => s.id === id);
  if (student) openStudentDialog(student);
}
async function deleteStudent(id) {
  const student = students.find(s => s.id === id);
  if (!student || !confirm(`Delete ${student.name} (${id})? This also deletes attendance and the stored photo.`)) return;
  try {
    await api("/students/" + encodeURIComponent(id), { method: "DELETE" });
    await refreshStudents();
    renderDepartments();
    await refreshAttendance();
    showMessage("Student deleted.");
  } catch (e) { showMessage(e.message, true); }
}
function openPhoto(id) {
  $("photoStudentId").value = id;
  $("photoFile").value = "";
  $("photoDialog").showModal();
}
async function refreshAttendance() {
  if (currentUser.role !== "admin") return;
  const all = [];
  for (const s of students) {
    const rows = await api("/attendance?studentId=" + encodeURIComponent(s.id));
    all.push(...rows.map(r => ({...r, studentName:s.name})));
  }
  attendanceRows = all.sort((a,b) => b.attendance_date.localeCompare(a.attendance_date));
  $("totalAttendance").textContent = attendanceRows.length;
  $("attendanceTable").innerHTML = attendanceRows.length ? `<table><thead><tr><th>Date</th><th>Student</th><th>ID</th><th>Status</th></tr></thead><tbody>${attendanceRows.slice(0,150).map(a => `<tr><td>${esc(a.attendance_date)}</td><td>${esc(a.studentName)}</td><td>${esc(a.student_id)}</td><td>${esc(a.status)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted" style="padding:20px">No attendance records yet.</p>`;
}
async function downloadDepartmentPdf(department) {
  try {
    const rows = await api("/reports/department?department=" + department);
    if (!window.jspdf) throw new Error("PDF library did not load. Check your internet connection.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({orientation:"landscape"});
    doc.setFontSize(18); doc.text(`${department} Department Student Report`, 14, 18);
    doc.setFontSize(9); doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 25);
    const columns = ["Student ID","Student Name","Email","Present","Absent","Late"];
    const widths = [30,55,75,25,25,20];
    let y = 37;
    let x = 14;
    doc.setFont(undefined,"bold");
    columns.forEach((c,i) => { doc.text(c,x,y); x += widths[i]; });
    doc.setFont(undefined,"normal");
    y += 8;
    rows.forEach(s => {
      if (y > 190) { doc.addPage(); y = 20; }
      const vals = [s.id,s.name,s.email || "-",String(s.present_days || 0),String(s.absent_days || 0),String(s.late_days || 0)];
      x = 14;
      vals.forEach((v,i) => { doc.text(String(v).slice(0,35),x,y); x += widths[i]; });
      y += 7;
    });
    doc.save(`${department}-department-report.pdf`);
  } catch(e) { showMessage(e.message,true); }
}
async function downloadAttendanceCsv() {
  const from = $("reportFrom").value, to = $("reportTo").value;
  if (!from || !to || from > to) return showMessage("Select a valid date range.", true);
  try {
    const rows = await api(`/reports/attendance?from=${from}&to=${to}`);
    const csvRows = [["ID","Name","Department","Present","Absent","Late","Marked"], ...rows.map(r => [r.id,r.name,r.department,r.present||0,r.absent||0,r.late||0,r.marked||0])];
    const csv = csvRows.map(row => row.map(v => `"${String(v ?? "").replaceAll('"','""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv],{type:"text/csv;charset=utf-8"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "attendance-report.csv"; a.click(); URL.revokeObjectURL(a.href);
  } catch(e) { showMessage(e.message,true); }
}

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("loginMessage").textContent = "";
  try {
    const data = await api("/login", { method:"POST", body:JSON.stringify({username:$("username").value.trim(),password:$("password").value}) });
    currentUser = data.user;
    await loadApp();
  } catch(error) { $("loginMessage").textContent = error.message; }
});
$("logoutBtn").onclick = async () => { await api("/logout",{method:"POST"}); location.reload(); };
document.querySelectorAll(".tab").forEach(t => t.onclick = () => switchView(t.dataset.view));
$("studentSearch").addEventListener("input",renderStudentTable);
$("departmentFilter").addEventListener("change",renderStudentTable);
$("addStudentBtn").onclick = () => openStudentDialog();
$("closeDialog").onclick = $("cancelStudent").onclick = () => $("studentDialog").close();
$("studentForm").addEventListener("submit", async e => {
  e.preventDefault();
  const id = $("formStudentId").value || $("formId").value.trim();
  const marks = {
    English:Number($("markEnglish").value), Mathematics:Number($("markMathematics").value),
    Programming:Number($("markProgramming").value), DBMS:Number($("markDBMS").value),
    "Computer Networks":Number($("markNetworks").value)
  };
  if (Object.values(marks).some(n => !Number.isFinite(n) || n < 0 || n > 100)) return showMessage("Each mark must be between 0 and 100.",true);
  const student = {id,name:$("formName").value.trim(),department:$("formDepartment").value,email:$("formEmail").value.trim(),phone:$("formPhone").value.trim(),marks,password:$("formPassword").value};
  try {
    if ($("formStudentId").value) await api("/students/" + encodeURIComponent(id),{method:"PUT",body:JSON.stringify(student)});
    else await api("/students",{method:"POST",body:JSON.stringify(student)});
    $("studentDialog").close(); $("formId").disabled = false;
    await refreshStudents(); renderDepartments(); showMessage("Student saved.");
  } catch(error) { showMessage(error.message,true); }
});
$("closePhotoDialog").onclick = $("cancelPhoto").onclick = () => $("photoDialog").close();
$("photoForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const file = $("photoFile").files[0], id = $("photoStudentId").value;
  if (!file) return;
  try {
    const form = new FormData(); form.append("photo",file);
    await api("/photos/"+encodeURIComponent(id),{method:"POST",body:form});
    $("photoDialog").close(); await refreshStudents(); showMessage("Photograph uploaded.");
  } catch(error) { showMessage(error.message,true); }
});
$("attendanceForm").addEventListener("submit",async e=>{
  e.preventDefault();
  try {
    await api("/attendance",{method:"POST",body:JSON.stringify({studentId:$("attendanceStudent").value,date:$("attendanceDate").value,status:$("attendanceStatus").value})});
    await refreshAttendance(); showMessage("Attendance saved.");
  } catch(error) { showMessage(error.message,true); }
});
$("attendanceReportBtn").onclick = downloadAttendanceCsv;
$("backupBtn").onclick = async()=>{
  try {
    const res = await api("/backup");
    const blob = await res.blob(); const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);a.download="student-management-backup.json";a.click();URL.revokeObjectURL(a.href);
    showMessage("Backup downloaded. Note: R2 photo files are not included.");
  } catch(e){showMessage(e.message,true);}
};
$("restoreBtn").onclick = async()=>{
  const file=$("backupFile").files[0];
  if(!file)return showMessage("Choose a backup JSON file.",true);
  if(!confirm("Restore replaces all current student and attendance records. Continue?"))return;
  try {
    const backup=JSON.parse(await file.text());
    const result=await api("/restore",{method:"POST",body:JSON.stringify(backup)});
    await refreshStudents();renderDepartments();await refreshAttendance();showMessage(result.message);
  }catch(e){showMessage(e.message,true);}
};
$("reportFrom").value = new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString().slice(0,10);
$("reportTo").value = new Date().toISOString().slice(0,10);
$("attendanceDate").value = new Date().toISOString().slice(0,10);
loadApp();
