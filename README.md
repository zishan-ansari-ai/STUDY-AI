# STUDY AI — AI Powered Student Assistant

**STUDY AI** is a full-stack B.Tech academic productivity platform built with **HTML5, CSS3, JavaScript, FastAPI, MySQL, and Google Gemini AI**. It combines personal study management (subjects, timetable, assignments, notes, goals, and CS fundamentals quizzes) with a multi-user JWT-authenticated backend and an interactive Gemini-powered study assistant that supports multi-turn conversation memory and document/image analysis.

---

## Project Overview

Students often split coursework tracking, schedules, notes, and AI-assisted studying across disconnected tools. STUDY AI unifies these workflows inside a responsive dark-themed workspace backed by user-scoped MySQL persistence and a RESTful FastAPI server.

### Core Capabilities

- **Multi-User Authentication & Data Privacy**
  - Sign Up, Login, Logout, and session validation (`/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`).
  - Passwords hashed with **Argon2id** (`pwdlib[argon2]`) — never stored in plain text.
  - **HS256 JWT** Bearer token authentication via `PyJWT` with configurable expiration (`JWT_EXPIRE_MINUTES`).
  - Strict `user_id` ownership scoping across every profile, subject, timetable, assignment, note, and goal query.
- **Academic Workspace Modules**
  - **Dashboard:** Real-time statistics cards, assignment completion progress bar, and quick views for active subjects, upcoming study sessions, recent assignments, and goals.
  - **My Subjects:** Create, edit, and delete subjects with automatic assignment/session count rollups.
  - **Timetable:** Chronologically sorted 12-hour (`AM`/`PM`) study session scheduler with full CRUD support.
  - **Assignments & Tasks:** Track due dates, completion states (`All` / `Pending` / `Completed` filters), and overdue indicators.
  - **My Notes & Goals:** Create, edit, and organize revision notes and track semester goal progress percentages.
  - **Quiz & Tests:** Built-in interactive 5-question Computer Science fundamentals quiz with explanations and score breakdown.
  - **Student Profile:** Editable personal and academic profile (`name`, `email`, `course`, `college`) reflected across the UI.
- **Gemini AI Study Assistant (`/api/chat` & `/api/chat/upload`)**
  - Powered by **Google Gemini (`gemini-2.5-flash` via `google-genai`)** with guided step-by-step teaching instructions.
  - Keeps up to the latest **10 conversation turns** (20 messages) in request context for follow-up questions.
  - Safe client-side Markdown renderer (headings, lists, bold/italic, inline code, XSS escaping, and language-aware syntax-highlighted fenced code blocks).
  - **Multi-File Upload:** Attach up to 10 files (max **10 MB** per file) supporting **PDF**, **PNG**, **JPG/JPEG**, **WEBP** (analyzed natively via Gemini multimodal Parts), and **DOCX/TXT** (text-extracted securely on the backend via `python-docx`).
- **Responsive Dark SaaS Interface**
  - Glassmorphic dark workspace (`#0B0D0F` / `#121619` / `#191F23` with `#10B981` emerald & `#2DD4BF` teal accents), inline SVG iconography, and responsive layouts verified across `320px`, `375px`, `425px`, `768px`, `1024px`, and `1366px` viewports with a mobile slide-over navigation drawer.

---

## Technology Stack

| Layer | Technologies Used |
| --- | --- |
| **Frontend** | HTML5, CSS3 (Custom Properties, Grid, Flexbox, Media Queries), Vanilla JavaScript (ES6+), Google Fonts (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`) |
| **Backend** | Python 3, FastAPI `0.162.0`, Uvicorn `0.54.0`, Pydantic `2.14.2`, SQLAlchemy `2.1.6` |
| **Database** | MySQL (`PyMySQL` `1.2.3`) |
| **AI Integration** | Google Gemini API (`google-genai` `2.34.0`, model `gemini-2.5-flash`) |
| **File Processing** | `python-multipart`, `python-docx`, `Pillow` |
| **Security & Auth** | `pwdlib[argon2]` (`argon2-cffi`), `PyJWT`, `cryptography`, `python-dotenv` |

---

## Project Folder Structure

```text
STUDY AI/
├── Backend/
│   ├── auth.py                   # Argon2id password hashing, JWT creation/verification, get_current_user
│   ├── database.py               # SQLAlchemy engine, MySQL connection URL builder, SessionLocal & get_db
│   ├── main.py                   # FastAPI application, CORS config, Auth, CRUD, and Gemini AI routes
│   ├── migrate_auth.py           # Idempotent migration script adding users & user_id ownership to legacy DBs
│   ├── models.py                 # SQLAlchemy ORM models (users, student_profiles, subjects, study_sessions, assignments, notes, goals)
│   ├── schemas.py                # Pydantic v2 request/response validation schemas
│   ├── set_initial_password.py   # CLI utility to set an Argon2id password for a migrated user account
│   └── test_connection.py        # Standalone script to verify MySQL connectivity
├── index.html                    # Main SPA entry point (Auth view + Workspace pages + AI Assistant)
├── style.css                     # Complete dark SaaS theme, components, syntax tokens, and responsive rules
├── script.js                     # Frontend state, JWT auth client, CRUD handlers, Markdown/code renderer, file uploads
├── requirements.txt              # Pinned Python backend dependencies
├── .env.example                  # Template environment variables (safe placeholder values)
├── .gitignore                    # Excludes .env, __pycache__/, *.py[cod], .venv/, venv/, debug.log
└── README.md                     # Project documentation
```

---

## Setup & Installation Instructions

### 1. Prerequisites

- **Python 3.10+** (verified on Python 3.14)
- **MySQL 8.0+** running locally (`127.0.0.1:3306`)
- A **Google Gemini API key** from Google AI Studio

### 2. Clone the Repository

```bash
git clone https://github.com/zishan-ansari-ai/STUDY-AI.git
cd STUDY-AI
```

### 3. Python Environment & Dependencies Installation

Create and activate a virtual environment, then install dependencies from `requirements.txt`:

```bash
# Windows (PowerShell)
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 4. Environment Variable Configuration (`.env`)

Copy `.env.example` to `.env` in the project root and replace all placeholder values with your own local credentials:

```bash
# Windows (PowerShell)
Copy-Item .env.example .env
```

Reference template (`.env.example`):

```env
# MySQL Database Configuration
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password_here
DB_NAME=study_ai

# Gemini AI Configuration
GEMINI_API_KEY=your_gemini_api_key_here

# JWT Authentication Configuration
JWT_SECRET_KEY=replace_with_random_secret_key
JWT_EXPIRE_MINUTES=1440
```

Generate a strong random `JWT_SECRET_KEY` locally (for example, 64 hex characters):

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

> **Security Note:** Never commit `.env`, real passwords, `JWT_SECRET_KEY`, or `GEMINI_API_KEY` to GitHub. `.env` is excluded by `.gitignore`.

### 5. MySQL Database Setup

1. Ensure your MySQL server is running and create the database:

   ```sql
   CREATE DATABASE IF NOT EXISTS study_ai CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Verify database connectivity from the project root:

   ```bash
   python Backend/test_connection.py
   ```

3. Initialize all 7 tables (`users`, `student_profiles`, `subjects`, `study_sessions`, `assignments`, `notes`, `goals`) for a fresh database:

   ```bash
   python -c "from Backend.database import Base, engine; from Backend import models; Base.metadata.create_all(bind=engine)"
   ```

   *(If upgrading an older single-user `study_ai` database without the `users` table and `user_id` foreign keys, run `python Backend/migrate_auth.py` followed by `python Backend/set_initial_password.py` instead.)*

---

## Running the Application

### 1. Start the FastAPI Backend

Run from the project root (`STUDY AI/`):

```bash
uvicorn Backend.main:app --reload --host 127.0.0.1 --port 8000
```

- Health check: `http://127.0.0.1:8000/health`
- Interactive API docs (Swagger UI): `http://127.0.0.1:8000/docs`

### 2. Serve the Frontend

Serve the static frontend (`index.html`, `style.css`, `script.js`) using Python's HTTP server (or VS Code Live Server on port `5500`):

```bash
python -m http.server 5500
```

Then open `http://127.0.0.1:5500/index.html` in your browser. (`Backend/main.py` allows `localhost`/`127.0.0.1` origins via CORS; `script.js` targets `http://127.0.0.1:8000` automatically when served from another port.)

---

## Future Scope

- Persistent database storage for AI chat threads and uploaded study artifacts per user.
- Server-side JWT revocation / refresh token rotation and password reset flows.
- AI-generated personalized quizzes based on the student's saved notes and subjects.
- Calendar export (`.ics`) and deadline email/push reminders.

---

## Author & Academic Details

- **Author:** Zishan Ansari
- **GitHub:** [zishan-ansari-ai/STUDY-AI](https://github.com/zishan-ansari-ai/STUDY-AI)
- **Project Type:** B.Tech Academic Project — AI Powered Student Assistant & Productivity Platform
