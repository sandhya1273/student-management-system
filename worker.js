const encoder = new TextEncoder();
const decoder = new TextDecoder();
const DEPARTMENTS = ["CSE", "ECE", "IT", "EEE", "MECH", "CIVIL"];
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const SESSION_SECONDS = 60 * 60 * 8;

function response(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}
function b64url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function fromB64url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256
  );
  return `${b64url(salt)}.${b64url(bits)}`;
}
async function checkPassword(password, stored) {
  const [salt, expected] = String(stored).split(".");
  if (!salt || !expected) return false;
  const actual = (await hashPassword(password, fromB64url(salt))).split(".")[1];
  return actual === expected;
}
function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const part = cookies.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
}
function sessionCookie(value, maxAge = SESSION_SECONDS) {
  return `sms_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
async function createSession(user, env) {
  const payload = b64url(encoder.encode(JSON.stringify({
    uid: user.id, role: user.role, studentId: user.student_id || null,
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS
  })));
  return `${payload}.${await hmac(payload, env.AUTH_SECRET)}`;
}
async function getSession(request, env) {
  const token = cookieValue(request, "sms_session");
  if (!token || !env.AUTH_SECRET) return null;
  try {
    const [payload, signature] = token.split(".");
    if (!payload || !signature || await hmac(payload, env.AUTH_SECRET) !== signature) return null;
    const data = JSON.parse(decoder.decode(fromB64url(payload)));
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch { return null; }
}
async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}
function validDepartment(value) { return DEPARTMENTS.includes(value); }
function safeStudent(row) {
  return {
    id: row.id, name: row.name, department: row.department, email: row.email,
    phone: row.phone, photoAvailable: Boolean(row.photo_key),
    marks: JSON.parse(row.marks_json || "{}")
  };
}
async function requireAdmin(session) {
  return Boolean(session && session.role === "admin");
}
async function listStudents(env, department) {
  const query = department
    ? env.DB.prepare("SELECT * FROM students WHERE department=? ORDER BY name").bind(department)
    : env.DB.prepare("SELECT * FROM students ORDER BY department,name");
  const result = await query.all();
  return result.results.map(safeStudent);
}
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (path === "/api/health" && method === "GET") {
    return response({ ok: true, service: "Student Management System API" });
  }

  if (path === "/api/setup-admin" && method === "POST") {
    const data = await readJson(request);
    if (!data || !env.SETUP_KEY || data.setupKey !== env.SETUP_KEY) {
      return response({ error: "Invalid setup key." }, 403);
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").first();
    if (count.n > 0) return response({ error: "Administrator already exists." }, 409);
    if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(data.username || "") ||
        typeof data.password !== "string" || data.password.length < 12) {
      return response({ error: "Use a 3–40 character username and a password of at least 12 characters." }, 400);
    }
    const digest = await hashPassword(data.password);
    await env.DB.prepare("INSERT INTO users(username,password_hash,role) VALUES(?,?,'admin')")
      .bind(data.username, digest).run();
    return response({ message: "Administrator created. You can now log in." }, 201);
  }

  if (path === "/api/login" && method === "POST") {
    const data = await readJson(request);
    if (!data?.username || !data?.password) return response({ error: "Enter username and password." }, 400);
    const user = await env.DB.prepare("SELECT * FROM users WHERE username=?").bind(data.username).first();
    if (!user || !(await checkPassword(data.password, user.password_hash))) {
      return response({ error: "Invalid username or password." }, 401);
    }
    const token = await createSession(user, env);
    return response({ user: { username: user.username, role: user.role, studentId: user.student_id } }, 200, {
      "Set-Cookie": sessionCookie(token)
    });
  }

  if (path === "/api/logout" && method === "POST") {
    return response({ message: "Logged out." }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }

  const session = await getSession(request, env);
  if (!session) return response({ error: "Please log in." }, 401);

  if (path === "/api/me" && method === "GET") {
    return response({ role: session.role, studentId: session.studentId });
  }

  if (path === "/api/students" && method === "GET") {
    if (session.role === "student") {
      const row = await env.DB.prepare("SELECT * FROM students WHERE id=?").bind(session.studentId).first();
      return response(row ? [safeStudent(row)] : []);
    }
    const department = url.searchParams.get("department");
    if (department && !validDepartment(department)) return response({ error: "Unknown department." }, 400);
    return response(await listStudents(env, department));
  }

  if (path === "/api/students" && method === "POST") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const s = await readJson(request);
    if (!s || !s.id || !s.name || !validDepartment(s.department)) {
      return response({ error: "Student ID, name and valid department are required." }, 400);
    }
    if (typeof s.id !== "string" || s.id.length > 30 || typeof s.name !== "string" || s.name.length > 100) {
      return response({ error: "Invalid student ID or name." }, 400);
    }
    const marks = s.marks && typeof s.marks === "object" ? s.marks : {};
    try {
      await env.DB.prepare(
        "INSERT INTO students(id,name,department,email,phone,marks_json) VALUES(?,?,?,?,?,?)"
      ).bind(s.id.trim(), s.name.trim(), s.department, s.email || null, s.phone || null, JSON.stringify(marks)).run();
      if (s.password) {
        if (s.password.length < 8) return response({ error: "Student password must be at least 8 characters." }, 400);
        const digest = await hashPassword(s.password);
        await env.DB.prepare(
          "INSERT INTO users(username,password_hash,role,student_id) VALUES(?,?,'student',?)"
        ).bind(s.id.trim(), digest, s.id.trim()).run();
      }
    } catch (e) {
      return response({ error: "Could not add student. Check that the ID and username are unique." }, 409);
    }
    return response({ message: "Student added." }, 201);
  }

  const studentMatch = path.match(/^\/api\/students\/([^/]+)$/);
  if (studentMatch && method === "PUT") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const id = decodeURIComponent(studentMatch[1]);
    const s = await readJson(request);
    if (!s?.name || !validDepartment(s.department)) return response({ error: "Name and valid department are required." }, 400);
    await env.DB.prepare(
      "UPDATE students SET name=?,department=?,email=?,phone=?,marks_json=? WHERE id=?"
    ).bind(s.name.trim(), s.department, s.email || null, s.phone || null, JSON.stringify(s.marks || {}), id).run();
    return response({ message: "Student updated." });
  }
  if (studentMatch && method === "DELETE") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const id = decodeURIComponent(studentMatch[1]);
    const row = await env.DB.prepare("SELECT photo_key FROM students WHERE id=?").bind(id).first();
    await env.DB.prepare("DELETE FROM attendance WHERE student_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM users WHERE student_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM students WHERE id=?").bind(id).run();
    if (row?.photo_key) await env.PHOTOS.delete(row.photo_key);
    return response({ message: "Student deleted." });
  }

  if (path === "/api/student-password" && method === "POST") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const data = await readJson(request);
    if (!data?.studentId || typeof data.password !== "string" || data.password.length < 8) {
      return response({ error: "Student ID and password of at least 8 characters are required." }, 400);
    }
    const exists = await env.DB.prepare("SELECT id FROM students WHERE id=?").bind(data.studentId).first();
    if (!exists) return response({ error: "Student not found." }, 404);
    const digest = await hashPassword(data.password);
    await env.DB.prepare(
      `INSERT INTO users(username,password_hash,role,student_id) VALUES(?,?,'student',?)
       ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash,role='student',student_id=excluded.student_id`
    ).bind(data.studentId, digest, data.studentId).run();
    return response({ message: "Student login password saved." });
  }

  if (path === "/api/attendance" && method === "POST") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const a = await readJson(request);
    if (!a?.studentId || !/^\d{4}-\d{2}-\d{2}$/.test(a.date) ||
        !["Present", "Absent", "Late"].includes(a.status)) return response({ error: "Invalid attendance details." }, 400);
    await env.DB.prepare(
      `INSERT INTO attendance(student_id,attendance_date,status) VALUES(?,?,?)
       ON CONFLICT(student_id,attendance_date) DO UPDATE SET status=excluded.status`
    ).bind(a.studentId, a.date, a.status).run();
    return response({ message: "Attendance saved." });
  }

  if (path === "/api/attendance" && method === "GET") {
    const studentId = session.role === "student" ? session.studentId : url.searchParams.get("studentId");
    if (!studentId) return response({ error: "Select a student." }, 400);
    const rows = await env.DB.prepare(
      "SELECT student_id,attendance_date,status FROM attendance WHERE student_id=? ORDER BY attendance_date DESC"
    ).bind(studentId).all();
    return response(rows.results);
  }

  const photoMatch = path.match(/^\/api\/photos\/([^/]+)$/);
  if (photoMatch && method === "POST") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const id = decodeURIComponent(photoMatch[1]);
    const student = await env.DB.prepare("SELECT photo_key FROM students WHERE id=?").bind(id).first();
    if (!student) return response({ error: "Student not found." }, 404);
    const form = await request.formData();
    const file = form.get("photo");
    if (!file || typeof file.stream !== "function") return response({ error: "Choose an image file." }, 400);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_PHOTO_BYTES) {
      return response({ error: "Use JPG, PNG or WEBP, maximum 2 MB." }, 400);
    }
    const key = `students/${id}/${crypto.randomUUID()}`;
    await env.PHOTOS.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
    if (student.photo_key) await env.PHOTOS.delete(student.photo_key);
    await env.DB.prepare("UPDATE students SET photo_key=? WHERE id=?").bind(key, id).run();
    return response({ message: "Photograph uploaded." });
  }
  if (photoMatch && method === "GET") {
    const id = decodeURIComponent(photoMatch[1]);
    if (session.role === "student" && session.studentId !== id) return response({ error: "Access denied." }, 403);
    const student = await env.DB.prepare("SELECT photo_key FROM students WHERE id=?").bind(id).first();
    if (!student?.photo_key) return response({ error: "Photograph not found." }, 404);
    const object = await env.PHOTOS.get(student.photo_key);
    if (!object) return response({ error: "Photograph not found." }, 404);
    return new Response(object.body, {
      headers: {
        "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }

  if (path === "/api/reports/department" && method === "GET") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const department = url.searchParams.get("department");
    if (!validDepartment(department)) return response({ error: "Choose a valid department." }, 400);
    const students = await env.DB.prepare(
      `SELECT s.id,s.name,s.department,s.email,s.marks_json,
       COUNT(a.id) AS days_marked,
       SUM(CASE WHEN a.status='Present' THEN 1 ELSE 0 END) AS present_days,
       SUM(CASE WHEN a.status='Late' THEN 1 ELSE 0 END) AS late_days,
       SUM(CASE WHEN a.status='Absent' THEN 1 ELSE 0 END) AS absent_days
       FROM students s LEFT JOIN attendance a ON a.student_id=s.id
       WHERE s.department=? GROUP BY s.id ORDER BY s.name`
    ).bind(department).all();
    return response(students.results.map(s => ({
      ...s, marks: JSON.parse(s.marks_json || "{}"), marks_json: undefined
    })));
  }

  if (path === "/api/reports/attendance" && method === "GET") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      return response({ error: "Provide a valid from and to date." }, 400);
    }
    const rows = await env.DB.prepare(
      `SELECT s.id,s.name,s.department,
       SUM(CASE WHEN a.status='Present' THEN 1 ELSE 0 END) AS present,
       SUM(CASE WHEN a.status='Absent' THEN 1 ELSE 0 END) AS absent,
       SUM(CASE WHEN a.status='Late' THEN 1 ELSE 0 END) AS late,
       COUNT(a.id) AS marked
       FROM students s LEFT JOIN attendance a
       ON a.student_id=s.id AND a.attendance_date BETWEEN ? AND ?
       GROUP BY s.id ORDER BY s.department,s.name`
    ).bind(from, to).all();
    return response(rows.results);
  }

  if (path === "/api/backup" && method === "GET") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const students = await env.DB.prepare("SELECT * FROM students").all();
    const attendance = await env.DB.prepare("SELECT * FROM attendance").all();
    // User accounts and passwords are deliberately excluded from this export.
    return new Response(JSON.stringify({
      format: "sms-backup-v1", createdAt: new Date().toISOString(),
      students: students.results, attendance: attendance.results
    }, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="student-management-backup.json"',
        "Cache-Control": "no-store"
      }
    });
  }

  if (path === "/api/restore" && method === "POST") {
    if (!await requireAdmin(session)) return response({ error: "Administrator access required." }, 403);
    const backup = await readJson(request);
    if (backup?.format !== "sms-backup-v1" || !Array.isArray(backup.students) || !Array.isArray(backup.attendance)) {
      return response({ error: "This is not a supported backup file." }, 400);
    }
    if (backup.students.length > 5000 || backup.attendance.length > 200000) {
      return response({ error: "Backup exceeds the allowed size." }, 400);
    }
    for (const s of backup.students) {
      if (!s.id || !s.name || !validDepartment(s.department)) return response({ error: "Backup contains invalid student data." }, 400);
    }
    for (const a of backup.attendance) {
      if (!a.student_id || !/^\d{4}-\d{2}-\d{2}$/.test(a.attendance_date) ||
          !["Present", "Absent", "Late"].includes(a.status)) return response({ error: "Backup contains invalid attendance data." }, 400);
    }
    const statements = [
      env.DB.prepare("DELETE FROM attendance"),
      env.DB.prepare("DELETE FROM students")
    ];
    for (const s of backup.students) {
      statements.push(env.DB.prepare(
        `INSERT INTO students(id,name,department,email,phone,photo_key,marks_json)
         VALUES(?,?,?,?,?,?,?)`
      ).bind(s.id, s.name, s.department, s.email || null, s.phone || null, s.photo_key || null,
        typeof s.marks_json === "string" ? s.marks_json : JSON.stringify(s.marks || {})));
    }
    for (const a of backup.attendance) {
      statements.push(env.DB.prepare(
        "INSERT INTO attendance(student_id,attendance_date,status) VALUES(?,?,?)"
      ).bind(a.student_id, a.attendance_date, a.status));
    }
    await env.DB.batch(statements);
    return response({ message: "Student and attendance records restored. Photograph objects must also exist in R2." });
  }

  return response({ error: "API endpoint not found." }, 404);
}

function corsHeaders(request, env) {
  // Same-origin deployment is recommended. No permissive cross-origin access is enabled.
  return {};
}

export default {
  async fetch(request, env) {
    try {
      if (new URL(request.url).pathname.startsWith("/api/")) return await handleApi(request, env);
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("Worker error:", error);
      return response({ error: "Unexpected server error." }, 500);
    }
  }
};
