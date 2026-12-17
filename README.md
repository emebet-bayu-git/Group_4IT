# School Information Management System

## Project structure

- `frontend/` contains the Vite/React application, public images, and Tailwind configuration.
- `backend/` contains the Express API, MySQL configuration, middleware, controllers, and routes.
- `shared/` contains code used by both the frontend and backend.

## Development

Install app dependencies with `npm run install:all` from the project root. This installs them under `backend/` and `frontend/` without root-level dependencies.

- `npm run dev` to start the frontend and backend together.
- `npm run dev:web` to start only the frontend.
- `npm run api` to start only the backend API.
- `npm run build` to build the frontend for production.

Copy `backend/.env.example` to `backend/.env` and set the shared MySQL connection values before starting the API. The backend loads `backend/.env` directly regardless of the shell's working directory. In local development, if `JWT_SECRET` is missing or still has the example placeholder, the API creates and persists a random secret in the ignored `backend/.jwt-secret` file. In production (`NODE_ENV=production`), set a unique random `JWT_SECRET` of at least 32 characters explicitly; the API will not generate a production secret. Restart the backend after changing configuration. For a new database, run `backend/schema.sql` and `backend/gallery_images.sql`. At startup, the API prepares authentication, upload storage, and admin-workspace schemas. The standalone `backend/admin_workspace.sql` remains available for manual installation. Check `/api/health` for database and schema readiness. The API listens on `127.0.0.1:API_PORT` (default `4000`); the Vite proxy targets `127.0.0.1:4000` by default.

The public homepage reads live counts from active student and school records, the number of enabled system roles, and the pass rate across approved student term summaries from `GET /api/home-stats`. The academic pass-rate metric is `N/A` until approved results exist. Published homepage notices are served from `GET /api/announcements` (optional `limit`, 1–100) and `GET /api/announcements/:id`; only active, published announcements whose publication time has arrived are returned. The `announcements` table is created during API startup; add a title and body, then set `status` to `published`, `is_active` to `TRUE`, and `published_at` to display a notice (with an optional event date). `GET /api/school-profile` continues to provide portal/school metadata from MySQL.

The public Services page and its navigation dropdown read active service records, localized titles/descriptions/categories, role options, and category options from `GET /api/public/services` (optional `role`, `category`, and `search` filters). Startup creates and seeds the `services` catalog with the initial SIMS service entries without replacing existing catalog rows; edit `services` records to change the public catalog. The Support page reads available role options from `GET /api/public-roles`. The Support form submits to `POST /api/support-tickets`; field validation errors return `400`, and a saved ticket returns `201` with a tracking ID. The `support_tickets` table is created during API startup and is also included in `backend/schema.sql`.

The public About page reads the school overview, history, mission, vision, and core values from `school_settings`, along with current school counts, active leadership, and featured school images, through `GET /api/public/about`. The Contact page reads public address, phone, email, operating-hours details, and `bannerImageUrl` through `GET /api/public/contact`; Super Admins can maintain the Amharic school name and verified public phone, email, and operating-hours details in **School Profile & Metadata**. Multiple phone numbers or email addresses can be separated with commas. Contact form messages are validated and saved through `POST /api/public/contact-messages`; invalid fields return `400`, successful submissions return `201` with a message reference, and the `contact_messages` table is created during API startup and included in `backend/schema.sql`.

Startup seeds a default active school only when the database has no schools, adds missing bilingual public-profile fields without overwriting configured values, and uses the repository’s school-assembly image as the featured banner only when no active featured image exists. The starter profile copy is generic to the 2019 E.C. SIMS context; verified phone numbers, email addresses, and operating hours are intentionally not fabricated and should be configured in `school_settings`.

Uploaded images and private transcript attachments are stored in MySQL. To import legacy local files, configure the shared database, then run `npm --prefix backend run migrate:uploads` from the project root. The importer keeps local originals in place; remove them only after verifying the imported files.

In local development, the API initializes a Super Admin account once on startup. The defaults are `admin@gmail.com` / `admin123`; the password is bcrypt-hashed. On first initialization only, an existing account with that exact email is normalized to the requested Super Admin credentials and enabled; later startups do not reset it. You can override the credentials in `backend/.env`, or explicitly run `npm run seed:admin --prefix backend`. Automatic default initialization is disabled in production. These requested demo credentials are weak and must be replaced before exposing the app outside a trusted local development environment.

The schema defines the two system administrator roles, `Super Admin` and `School Admin`, together with supporting staff and student roles. The default local `admin@gmail.com` account remains the system-wide Super Admin and cannot be changed through the normal management interfaces. Initial role task records and demo users are intended for local development only. Sign in with the numeric account ID or registered email address and password. The admin migration marks active pre-existing managed database accounts as admin-registered; future account records default to pending until created by an authorized admin/registrar workflow. Student enrollment records the registering admin/registrar, hashes the password, and saves the generated account ID as the Student ID with the complete student/guardian profile and optional photo. The Student directory reads records from the database. Registration and directory endpoints require a valid admin/registrar JWT.

## System Administrator workspace

The System Administration dashboard is available to Super Admins and to users with an active, explicitly delegated capability. It includes account enable/disable, role changes, password reset and lockout clearing; academic years, terms, Grade 9–12 sections, school metadata, logo/stamp uploads; login policy and session timeout controls; audit events; API/database health; graduate archival, guarded purge, and transcript verification. Delegations can last at most four hours and only Super Admins can grant or revoke them.

Backups are intentionally not implemented. Purging a graduate deletes the detailed user and student profile after archival; the random-code transcript verification endpoint retains only student ID/name, grade, section, year, and archive/purge timestamps. Treat the verification code as a bearer token. Existing role permissions remain subject to the backend JWT and database checks; disabling an account or changing its role takes effect on the next authenticated request.

The existing grade-entry and transcript screens still use demo UI data and do not yet have backend write/generation endpoints.
