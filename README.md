# AttendGuard — QR + Face + Location Attendance System

Full-stack classroom attendance web application built with **React (Vite) + Tailwind CSS**, **Supabase (Auth, Postgres with RLS, Realtime, Edge Functions)**, and **in-browser face embeddings** (`@vladmandic/face-api`, a maintained ESM drop-in fork of `face-api.js`).

---

## Key Security & Architecture Decisions

1. **Zero `service_role` in Frontend**: Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are exposed to the browser. All privileged operations (`students_master` signup check, `roll_no → email` resolution, rotating token generation, attendance inserts, and `audit_log` writes) run inside Supabase Edge Functions using `SUPABASE_SERVICE_ROLE_KEY`.
2. **Column-Protected Rotating Tokens**: `current_token` and `token_expires_at` on `class_sessions` are column-revoked from `anon` and `authenticated` roles in [002_rls_policies.sql](supabase/migrations/002_rls_policies.sql), preventing students from reading active session tokens directly from Postgres. Teachers receive tokens exclusively via the `rotate-token` Edge Function.
3. **Embeddings-Only Biometrics**: Video frames stay strictly in browser memory (`<canvas>`/`ImageData`) for quality checks and 128-D descriptor extraction, then are discarded. Only numerical `float[128][]` vectors are saved in `face_templates`.
4. **Server-Side Attendance Verification (`mark-attendance`)**: Verifies JWT, active student status, open session, constant-time rotating token + server-side `token_expires_at`, duplicate prevention (`UNIQUE(session_id, student_id)`), GPS accuracy cap (`MAX_GPS_ACCURACY_M`), Haversine geofence radius, Euclidean face-matching threshold (`FACE_MATCH_THRESHOLD`), and per-user/IP rate limits backed by `audit_log`.
5. **HTTPS-Ready**: Browser camera (`getUserMedia`) and Geolocation require a secure context (`https://` or `localhost`). Use `npm run dev:https` for testing on phones over LAN.

---

## Project Structure

```text
├── public/models/               # Local face-api weights (no external CDN needed)
├── src/
│   ├── __tests__/               # Vitest unit tests (haversine, embeddings, face quality, CSV)
│   ├── components/              # Layout, ProtectedRoute, QrTokenScannerModal
│   ├── context/                 # AuthContext
│   ├── lib/                     # supabase client, faceApi, faceQuality, geo, embeddings, csv
│   └── pages/                   # Login, Signup, EnrollFace, ClassCheckin, TeacherDashboard, AdminDashboard
└── supabase/
    ├── config.toml
    ├── migrations/              # 001_initial_schema.sql .. 004_enrollment_reset_rpc.sql
    └── functions/               # signup-student, resolve-roll-email, rotate-token, mark-attendance
```

---

## Setup Instructions

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Frontend Environment
```bash
cp .env.example .env
```
Fill in `.env`:
```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
VITE_ENABLE_HTTPS=false
```
> **Never** place `SUPABASE_SERVICE_ROLE_KEY` in `.env` or any `VITE_*` variable.

### 3. Apply Database Migrations
Run the SQL files in order inside your Supabase Dashboard **SQL Editor** (or via Supabase CLI `supabase db push`):
1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_rls_policies.sql`
3. `supabase/migrations/003_seed_example.sql` *(optional sample roster + room)*
4. `supabase/migrations/004_enrollment_reset_rpc.sql`

### 4. Configure Supabase Auth (Email OTP)
In Supabase Dashboard → **Authentication → Providers → Email**:
- Enable **Confirm email**.
- Ensure your **Confirm signup** email template includes `{{ .Token }}` so students receive a 6-digit OTP code.

### 5. Set Edge Function Secrets & Deploy Functions
Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` into deployed Edge Functions. Set optional verification/CORS tuning secrets:
```bash
supabase secrets set FACE_MATCH_THRESHOLD=0.55
supabase secrets set MAX_GPS_ACCURACY_M=100
supabase secrets set ATTENDANCE_RATE_LIMIT_MAX=8
supabase secrets set ATTENDANCE_RATE_LIMIT_WINDOW_MIN=5
# Optional strict CORS origin in production:
# supabase secrets set ALLOWED_ORIGIN=https://your-app-domain.com
```

Deploy all four Edge Functions:
```bash
supabase functions deploy signup-student
supabase functions deploy resolve-roll-email
supabase functions deploy rotate-token
supabase functions deploy mark-attendance
```

### 6. Bootstrap First Admin & Teacher Accounts
1. Create an admin user in Supabase Dashboard → **Authentication → Users** (or sign up normally).
2. Promote the user in **SQL Editor**:
```sql
UPDATE public.profiles
SET role = 'admin', status = 'active'
WHERE email = 'admin@college.edu';
```
3. Once signed in as Admin, you can:
   - Upload your `students_master` CSV (`roll_no,name,college_email,department,batch`).
   - Add classrooms with GPS coordinates + geofence radius and download printable classroom QR codes (`/class/:roomId`).
   - Promote teachers (`role = 'teacher'`, `status = 'active'`) and approve enrolled students.

---

## Running Locally & Testing

### Development Server
```bash
# HTTP on localhost
npm run dev

# Self-signed HTTPS on LAN (required for mobile camera + GPS testing)
npm run dev:https
```

### Unit Tests & Production Build
```bash
npm test
npm run build
```

---

## Production HTTPS Checklist
- Host the built `dist/` folder on an HTTPS provider (Vercel, Netlify, Cloudflare Pages, or behind an HTTPS reverse proxy) with SPA fallback rewrites to `index.html` for `/class/:roomId`.
- Set `ALLOWED_ORIGIN` in Supabase Edge Function secrets to your deployed HTTPS origin.
- Set Supabase Auth **Site URL** and **Redirect URLs** to your production HTTPS URL.
