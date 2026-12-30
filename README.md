# Student Management System — Cloudflare starter project

This is a complete starter project for a Cloudflare Worker + D1 + R2 student management application.

## Included
- Administrator login and student login
- D1-backed student records, departments, marks and attendance
- R2 photo upload with authenticated photo retrieval
- Department-wise PDF reports
- Date-range attendance CSV report
- JSON backup and restore for D1 student and attendance records
- Responsive browser interface

## Requirements
- Node.js LTS and npm
- A Cloudflare account
- Wrangler CLI

## 1. Install Wrangler
```bash
npm install -D wrangler
npx wrangler login
```

## 2. Create Cloudflare resources
```bash
npx wrangler d1 create student-management-db
npx wrangler r2 bucket create student-photos
```
Copy the D1 `database_id` from the command output into `wrangler.toml`.

## 3. Initialize the database
```bash
npx wrangler d1 execute student-management-db --remote --file=schema.sql
```

## 4. Configure secrets
Use two different long random values:
```bash
npx wrangler secret put AUTH_SECRET
npx wrangler secret put SETUP_KEY
```
Never put either secret in frontend code or commit them to Git.

## 5. Deploy
```bash
npx wrangler deploy
```

## 6. Create the first administrator
Open your deployed website, press F12, choose Console, and run the following command after replacing `YOUR_SETUP_KEY` with the value entered for `SETUP_KEY`:

```js
fetch("/api/setup-admin", {
  method: "POST",
  headers: {"Content-Type":"application/json"},
  body: JSON.stringify({
    setupKey: "YOUR_SETUP_KEY",
    username: "admin",
    password: "Use-A-Unique-Long-Password-123!"
  })
}).then(r => r.json()).then(console.log)
```
This endpoint only creates an administrator when none exists. Keep the setup key private.

## 7. Add student accounts
Log in as admin. Add a student and enter a student login password (minimum 8 characters). If the student already exists, use the student-password endpoint from the browser console while logged in as admin:

```js
fetch("/api/student-password", {
  method: "POST",
  headers: {"Content-Type":"application/json"},
  body: JSON.stringify({studentId:"101", password:"A-Unique-Student-Password"})
}).then(r => r.json()).then(console.log)
```

The student username is their student ID.

## Existing 120 student records
This project starts with an empty D1 database. It does NOT automatically import the 120 sample records from an earlier localStorage-based version. Import the existing records after exporting them from the old website. Do not invent real student details. The old browser localStorage is local to that browser and is not automatically visible to the Worker.

## Important limitations / production checklist
- This is a learning/project starter, not a security-audited production student information system.
- Use HTTPS (Cloudflare provides it for deployed Workers).
- Add rate limiting / login abuse protection and monitoring before public use.
- Add CSRF protection and consider a stricter session strategy before production. The cookie is HttpOnly, Secure and SameSite=Strict, but this starter does not implement CSRF tokens.
- Admin can view all students; a student can only view their own profile, attendance and photo.
- Backup exports D1 student and attendance data only. It does not export R2 photo object bytes or user password hashes. Store a separate R2 backup and preserve account credentials through a separate secure process if required.
- Restore replaces all student and attendance rows. Test with dummy data first.
- Department PDF and attendance CSV use a third-party jsPDF CDN for PDF generation; internet access is required for the PDF library.
- The interface uses authenticated photo URLs. If a photo fails to load, log in again and check that the student has a photo object in R2.
- Marks are stored as JSON. Validate your institution's actual subjects and grading policy before using for official records.
- Do not enter sensitive real student information until your institution approves the system and its security/privacy arrangements.
