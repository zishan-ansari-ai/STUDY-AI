import io
import json
import os
import tempfile
import zipfile
from pathlib import Path
from typing import Literal, Optional

import docx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, TypeAdapter, ValidationError
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

try:
    from Backend import auth, models, schemas
    from Backend.database import get_db
except ImportError:
    import auth
    import models
    import schemas
    from database import get_db

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
MAX_CHAT_HISTORY_MESSAGES = 20  # Latest 10 user/assistant turns
STUDY_AI_SYSTEM_INSTRUCTION = (
    "You are Study AI Assistant, a friendly, clear, and accurate academic tutor for students.\n"
    "Formatting rules:\n"
    "- Use clean standard Markdown: headings (###), bullet/numbered lists, **bold** for key terms, "
    "inline `code`, and fenced code blocks (e.g. ```python ... ```) for multi-line code.\n"
    "- Never escape Markdown symbols with backslashes (do not write \\* or \\###).\n\n"
    "Teaching mode rules:\n"
    "- For ordinary questions, provide a clear, complete, helpful answer with concise examples.\n"
    "- When a student asks to learn something step by step (or says 'teach me', 'walk me through', "
    "'step by step', or is actively continuing a step-by-step lesson in the conversation):\n"
    "  1. Explain ONLY ONE small concept at a time.\n"
    "  2. Ask ONLY ONE short check-for-understanding question at the end and STOP to wait for their answer.\n"
    "  3. Do NOT reveal the answer or jump ahead to the next lesson in the same message.\n"
    "  4. When the student answers, evaluate their answer first, explain any mistakes politely and clearly, "
    "and continue to the next small lesson only after evaluating their response."
)

app = FastAPI(
    title="Study AI Backend",
    description="AI Powered Student Assistant",
    version="1.0.0",
)

# Restrict CORS to local development origins (including file:// 'null' origin)
CORS_ORIGINS_ENV = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]
ALLOWED_LOCAL_ORIGINS = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "null",
    *CORS_ORIGINS_ENV,
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_LOCAL_ORIGINS,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


# ---------------------------------------------------------------------------
# Shared Database Helpers (User-Scoped)
# ---------------------------------------------------------------------------
def get_owned_or_404(db: Session, model, item_id: int, user_id: int, label: str):
    """Fetch a row owned by user_id or raise HTTP 404 (never leak other users' IDs)."""
    item = (
        db.query(model)
        .filter(model.id == item_id, model.user_id == user_id)
        .first()
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"{label} with id {item_id} not found",
        )
    return item


def commit_and_refresh(db: Session, instance):
    """Commit transaction safely with rollback on failure."""
    try:
        db.commit()
        db.refresh(instance)
        return instance
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate or conflicting record",
        )
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Database operation failed",
        )


def apply_partial_update(db: Session, instance, payload: BaseModel):
    """Apply provided fields from a Pydantic update schema and persist."""
    updates = payload.model_dump(exclude_unset=True)
    updates.pop("user_id", None)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )
    for field, value in updates.items():
        setattr(instance, field, value)
    return commit_and_refresh(db, instance)


def delete_owned_by_id(db: Session, model, item_id: int, user_id: int, label: str):
    """Delete a row owned by user_id or raise HTTP 404."""
    item = get_owned_or_404(db, model, item_id, user_id, label)
    try:
        db.delete(item)
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete {label.lower()}",
        )
    return {"message": f"{label} deleted successfully", "id": item_id}


def find_subject_case_insensitive(db: Session, name: str, user_id: int):
    """Return existing Subject for user_id matching name case-insensitively, if any."""
    return (
        db.query(models.Subject)
        .filter(
            models.Subject.user_id == user_id,
            func.lower(models.Subject.name) == name.lower(),
        )
        .first()
    )


def ensure_subject_registered(db: Session, subject_name: str, user_id: int) -> None:
    """Auto-register a subject for user_id if it does not already exist."""
    if not find_subject_case_insensitive(db, subject_name, user_id):
        db.add(models.Subject(user_id=user_id, name=subject_name))


def session_sort_key(session: models.StudySession):
    """Sort study sessions chronologically by date and 12-hour AM/PM time."""
    parts = (session.time or "12:00").split(":")
    hours = int(parts[0]) if len(parts) == 2 and parts[0].isdigit() else 12
    minutes = int(parts[1]) if len(parts) == 2 and parts[1].isdigit() else 0
    period = (session.period or "AM").upper()
    if period == "PM" and hours < 12:
        hours += 12
    elif period == "AM" and hours == 12:
        hours = 0
    return (session.date, hours * 60 + minutes, session.id)


# ---------------------------------------------------------------------------
# Health & Root Endpoints
# ---------------------------------------------------------------------------
@app.get("/")
def home():
    return {
        "message": "Welcome to Study AI Backend!",
        "status": "Running Successfully",
    }


@app.get("/health")
def health():
    return {"status": "OK"}


# ---------------------------------------------------------------------------
# Authentication Endpoints
# ---------------------------------------------------------------------------
@app.post(
    "/api/auth/signup",
    response_model=schemas.AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def signup(payload: schemas.SignUpRequest, db: Session = Depends(get_db)):
    normalized_email = auth.normalize_email(payload.email)
    existing = (
        db.query(models.User)
        .filter(func.lower(models.User.email) == normalized_email)
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = models.User(
        name=payload.name,
        email=normalized_email,
        password_hash=auth.hash_password(payload.password),
        is_active=True,
    )
    try:
        db.add(user)
        db.flush()
        profile = models.StudentProfile(
            user_id=user.id,
            name=user.name,
            email=user.email,
            course="",
            college="",
        )
        db.add(profile)
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not create account due to a database error.",
        )

    token, expires_in = auth.create_access_token(user.id)
    return schemas.AuthTokenResponse(
        access_token=token,
        token_type="bearer",
        expires_in=expires_in,
        user=user,
    )


@app.post("/api/auth/login", response_model=schemas.AuthTokenResponse)
def login(payload: schemas.LoginRequest, db: Session = Depends(get_db)):
    normalized_email = auth.normalize_email(payload.email)
    user = (
        db.query(models.User)
        .filter(func.lower(models.User.email) == normalized_email)
        .first()
    )
    if user is None or not auth.verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )

    token, expires_in = auth.create_access_token(user.id)
    return schemas.AuthTokenResponse(
        access_token=token,
        token_type="bearer",
        expires_in=expires_in,
        user=user,
    )


@app.post("/api/auth/logout", response_model=schemas.LogoutResponse)
def logout():
    """
    Stateless JWT logout endpoint.

    JWT tokens are stateless; the client must discard the stored access token on logout.
    Server-side token revocation is not active in this stateless JWT flow.
    """
    return schemas.LogoutResponse(
        message="Logged out. Remove the stored access token on the client.",
        note="Stateless JWT logout relies on client-side token removal; existing tokens remain valid until expiration unless server-side revocation is added.",
    )


@app.get("/api/auth/me", response_model=schemas.UserResponse)
def get_me(current_user: models.User = Depends(auth.get_current_user)):
    return current_user


# ---------------------------------------------------------------------------
# 1. Student Profile Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
def get_or_create_user_profile(db: Session, current_user: models.User) -> models.StudentProfile:
    """Fetch the authenticated user's single profile, initializing if missing."""
    profile = (
        db.query(models.StudentProfile)
        .filter(models.StudentProfile.user_id == current_user.id)
        .first()
    )
    if profile is None:
        profile = models.StudentProfile(
            user_id=current_user.id,
            name=current_user.name,
            email=current_user.email,
            course="",
            college="",
        )
        db.add(profile)
        return commit_and_refresh(db, profile)
    return profile


@app.get("/api/profile", response_model=schemas.StudentProfileResponse)
def get_profile(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_or_create_user_profile(db, current_user)


@app.post(
    "/api/profile",
    response_model=schemas.StudentProfileResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_or_update_profile(
    payload: schemas.StudentProfileCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(models.StudentProfile)
        .filter(models.StudentProfile.user_id == current_user.id)
        .first()
    )
    if existing is not None:
        for field, value in payload.model_dump().items():
            setattr(existing, field, value)
        return commit_and_refresh(db, existing)

    profile = models.StudentProfile(user_id=current_user.id, **payload.model_dump())
    db.add(profile)
    return commit_and_refresh(db, profile)


@app.put("/api/profile", response_model=schemas.StudentProfileResponse)
@app.patch("/api/profile", response_model=schemas.StudentProfileResponse)
def update_current_profile(
    payload: schemas.StudentProfileUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    profile = get_or_create_user_profile(db, current_user)
    return apply_partial_update(db, profile, payload)


@app.get("/api/profile/{profile_id}", response_model=schemas.StudentProfileResponse)
def get_profile_by_id(
    profile_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.StudentProfile, profile_id, current_user.id, "StudentProfile")


@app.put("/api/profile/{profile_id}", response_model=schemas.StudentProfileResponse)
@app.patch("/api/profile/{profile_id}", response_model=schemas.StudentProfileResponse)
def update_profile_by_id(
    profile_id: int,
    payload: schemas.StudentProfileUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    profile = get_owned_or_404(db, models.StudentProfile, profile_id, current_user.id, "StudentProfile")
    return apply_partial_update(db, profile, payload)


@app.delete("/api/profile/{profile_id}")
def delete_profile(
    profile_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.StudentProfile, profile_id, current_user.id, "StudentProfile")


# ---------------------------------------------------------------------------
# 2. Subjects Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
@app.get("/api/subjects", response_model=list[schemas.SubjectResponse])
def list_subjects(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.Subject)
        .filter(models.Subject.user_id == current_user.id)
        .order_by(models.Subject.id.asc())
        .all()
    )


@app.get("/api/subjects/{subject_id}", response_model=schemas.SubjectResponse)
def get_subject(
    subject_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.Subject, subject_id, current_user.id, "Subject")


@app.post(
    "/api/subjects",
    response_model=schemas.SubjectResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_subject(
    payload: schemas.SubjectCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    existing = find_subject_case_insensitive(db, payload.name, current_user.id)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Subject '{payload.name}' already exists",
        )
    subject = models.Subject(user_id=current_user.id, name=payload.name)
    db.add(subject)
    return commit_and_refresh(db, subject)


@app.put("/api/subjects/{subject_id}", response_model=schemas.SubjectResponse)
@app.patch("/api/subjects/{subject_id}", response_model=schemas.SubjectResponse)
def update_subject(
    subject_id: int,
    payload: schemas.SubjectUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    subject = get_owned_or_404(db, models.Subject, subject_id, current_user.id, "Subject")
    if payload.name is not None:
        existing = find_subject_case_insensitive(db, payload.name, current_user.id)
        if existing and existing.id != subject_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Subject '{payload.name}' already exists",
            )
    return apply_partial_update(db, subject, payload)


@app.delete("/api/subjects/{subject_id}")
def delete_subject(
    subject_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.Subject, subject_id, current_user.id, "Subject")


# ---------------------------------------------------------------------------
# 3. Study Sessions (Timetable) Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
@app.get("/api/timetable", response_model=list[schemas.StudySessionResponse])
def list_study_sessions(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    sessions = (
        db.query(models.StudySession)
        .filter(models.StudySession.user_id == current_user.id)
        .all()
    )
    sessions.sort(key=session_sort_key)
    return sessions


@app.get("/api/timetable/{session_id}", response_model=schemas.StudySessionResponse)
def get_study_session(
    session_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.StudySession, session_id, current_user.id, "StudySession")


@app.post(
    "/api/timetable",
    response_model=schemas.StudySessionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_study_session(
    payload: schemas.StudySessionCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    ensure_subject_registered(db, payload.subject, current_user.id)
    session = models.StudySession(user_id=current_user.id, **payload.model_dump())
    db.add(session)
    return commit_and_refresh(db, session)


@app.put("/api/timetable/{session_id}", response_model=schemas.StudySessionResponse)
@app.patch("/api/timetable/{session_id}", response_model=schemas.StudySessionResponse)
def update_study_session(
    session_id: int,
    payload: schemas.StudySessionUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    session = get_owned_or_404(db, models.StudySession, session_id, current_user.id, "StudySession")
    if payload.subject is not None:
        ensure_subject_registered(db, payload.subject, current_user.id)
    return apply_partial_update(db, session, payload)


@app.delete("/api/timetable/{session_id}")
def delete_study_session(
    session_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.StudySession, session_id, current_user.id, "StudySession")


# ---------------------------------------------------------------------------
# 4. Assignments Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
@app.get("/api/assignments", response_model=list[schemas.AssignmentResponse])
def list_assignments(
    status_filter: Optional[Literal["all", "pending", "completed"]] = Query(
        default=None, alias="status"
    ),
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(models.Assignment).filter(
        models.Assignment.user_id == current_user.id
    )
    if status_filter == "pending":
        query = query.filter(models.Assignment.completed.is_(False))
    elif status_filter == "completed":
        query = query.filter(models.Assignment.completed.is_(True))
    return query.order_by(models.Assignment.id.desc()).all()


@app.get("/api/assignments/{assignment_id}", response_model=schemas.AssignmentResponse)
def get_assignment(
    assignment_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.Assignment, assignment_id, current_user.id, "Assignment")


@app.post(
    "/api/assignments",
    response_model=schemas.AssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_assignment(
    payload: schemas.AssignmentCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    ensure_subject_registered(db, payload.subject, current_user.id)
    assignment = models.Assignment(user_id=current_user.id, **payload.model_dump())
    db.add(assignment)
    return commit_and_refresh(db, assignment)


@app.put("/api/assignments/{assignment_id}", response_model=schemas.AssignmentResponse)
@app.patch(
    "/api/assignments/{assignment_id}", response_model=schemas.AssignmentResponse
)
def update_assignment(
    assignment_id: int,
    payload: schemas.AssignmentUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    assignment = get_owned_or_404(db, models.Assignment, assignment_id, current_user.id, "Assignment")
    if payload.subject is not None:
        ensure_subject_registered(db, payload.subject, current_user.id)
    return apply_partial_update(db, assignment, payload)


@app.delete("/api/assignments/{assignment_id}")
def delete_assignment(
    assignment_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.Assignment, assignment_id, current_user.id, "Assignment")


# ---------------------------------------------------------------------------
# 5. Notes Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
@app.get("/api/notes", response_model=list[schemas.NoteResponse])
def list_notes(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.Note)
        .filter(models.Note.user_id == current_user.id)
        .order_by(models.Note.id.desc())
        .all()
    )


@app.get("/api/notes/{note_id}", response_model=schemas.NoteResponse)
def get_note(
    note_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.Note, note_id, current_user.id, "Note")


@app.post(
    "/api/notes",
    response_model=schemas.NoteResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_note(
    payload: schemas.NoteCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    note = models.Note(user_id=current_user.id, **payload.model_dump())
    db.add(note)
    return commit_and_refresh(db, note)


@app.put("/api/notes/{note_id}", response_model=schemas.NoteResponse)
@app.patch("/api/notes/{note_id}", response_model=schemas.NoteResponse)
def update_note(
    note_id: int,
    payload: schemas.NoteUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    note = get_owned_or_404(db, models.Note, note_id, current_user.id, "Note")
    return apply_partial_update(db, note, payload)


@app.delete("/api/notes/{note_id}")
def delete_note(
    note_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.Note, note_id, current_user.id, "Note")


# ---------------------------------------------------------------------------
# 6. Goals Endpoints (Authenticated & User-Scoped)
# ---------------------------------------------------------------------------
@app.get("/api/goals", response_model=list[schemas.GoalResponse])
def list_goals(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.Goal)
        .filter(models.Goal.user_id == current_user.id)
        .order_by(models.Goal.id.desc())
        .all()
    )


@app.get("/api/goals/{goal_id}", response_model=schemas.GoalResponse)
def get_goal(
    goal_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return get_owned_or_404(db, models.Goal, goal_id, current_user.id, "Goal")


@app.post(
    "/api/goals",
    response_model=schemas.GoalResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_goal(
    payload: schemas.GoalCreate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    goal = models.Goal(user_id=current_user.id, **payload.model_dump())
    db.add(goal)
    return commit_and_refresh(db, goal)


@app.put("/api/goals/{goal_id}", response_model=schemas.GoalResponse)
@app.patch("/api/goals/{goal_id}", response_model=schemas.GoalResponse)
def update_goal(
    goal_id: int,
    payload: schemas.GoalUpdate,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    goal = get_owned_or_404(db, models.Goal, goal_id, current_user.id, "Goal")
    return apply_partial_update(db, goal, payload)


@app.delete("/api/goals/{goal_id}")
def delete_goal(
    goal_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    return delete_owned_by_id(db, models.Goal, goal_id, current_user.id, "Goal")


# ---------------------------------------------------------------------------
# 7. AI Chatbot Endpoints (Google Gemini + File Upload)
# ---------------------------------------------------------------------------
MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB per file
MAX_UPLOAD_FILES = 10
MAX_EXTRACTED_TEXT_CHARS = 100_000
ALLOWED_UPLOAD_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".docx", ".txt"}
IMAGE_FORMAT_CONFIG = {
    "PNG": (".png", "image/png"),
    "JPEG": (".jpg", ".jpeg", "image/jpeg"),
    "WEBP": (".webp", "image/webp"),
}
HISTORY_LIST_ADAPTER = TypeAdapter(list[schemas.ChatHistoryMessage])


def build_gemini_history_contents(
    history: list[schemas.ChatHistoryMessage],
) -> list[genai_types.Content]:
    """Convert recent chat history items into Gemini Content objects."""
    recent_history = history[-MAX_CHAT_HISTORY_MESSAGES:]
    return [
        genai_types.Content(
            role="model" if msg.role in ("assistant", "model") else "user",
            parts=[genai_types.Part.from_text(text=msg.content)],
        )
        for msg in recent_history
    ]


def call_gemini_model(contents: list[genai_types.Content]) -> str:
    """Send prepared contents to Gemini 2.5 Flash and handle errors safely."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini API key is not configured on the server. Please add GEMINI_API_KEY to your .env file.",
        )

    try:
        client = genai.Client(api_key=api_key)
        result = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config=genai_types.GenerateContentConfig(
                system_instruction=STUDY_AI_SYSTEM_INSTRUCTION,
            ),
        )
    except genai_errors.APIError as exc:
        code = getattr(exc, "code", None)
        if code in (401, 403):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Gemini API authentication failed. Please verify your server configuration.",
            )
        if code == 429:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Gemini API rate limit or quota reached. Please wait a moment and try again.",
            )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The AI service could not process your request right now. Please try again.",
        )
    except (OSError, TimeoutError, ConnectionError):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to reach Google Gemini right now. Please check your internet connection and try again.",
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="An unexpected error occurred while contacting the AI assistant. Please try again.",
        )

    reply_text = (getattr(result, "text", None) or "").strip()
    if not reply_text:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The AI assistant returned an empty response. Please try rephrasing your question.",
        )
    return reply_text


def extract_docx_text(raw_bytes: bytes, filename: str) -> str:
    """Safely extract paragraphs and table text from a DOCX file using a temp directory."""
    if not zipfile.is_zipfile(io.BytesIO(raw_bytes)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{filename}' is not a valid DOCX document.",
        )

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir) / "upload.docx"
        tmp_path.write_bytes(raw_bytes)
        try:
            document = docx.Document(str(tmp_path))
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Could not read '{filename}'. The DOCX file may be corrupted.",
            )

    parts = [p.text.strip() for p in document.paragraphs if p.text and p.text.strip()]
    for table in document.tables:
        for row in table.rows:
            row_cells = [cell.text.strip() for cell in row.cells if cell.text and cell.text.strip()]
            if row_cells:
                parts.append(" | ".join(row_cells))

    extracted = "\n".join(parts).strip()
    if not extracted:
        return "[Document contains no readable text]"
    if len(extracted) > MAX_EXTRACTED_TEXT_CHARS:
        return extracted[:MAX_EXTRACTED_TEXT_CHARS] + "\n...[truncated]"
    return extracted


def process_uploaded_file(
    upload: UploadFile,
) -> tuple[genai_types.Part, schemas.UploadedFileInfo]:
    """Validate extension, actual file signature/type, and size; return Gemini Part + metadata."""
    safe_name = Path(upload.filename or "attachment").name
    ext = Path(safe_name).suffix.lower()

    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file type for '{safe_name}'. Allowed: PDF, PNG, JPG, JPEG, WEBP, DOCX, TXT.",
        )

    try:
        raw_bytes = upload.file.read(MAX_FILE_SIZE_BYTES + 1)
    finally:
        try:
            upload.file.close()
        except Exception:
            pass

    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{safe_name}' is empty and cannot be processed.",
        )
    if len(raw_bytes) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"'{safe_name}' exceeds the 10 MB maximum file size limit.",
        )

    declared_ct = (upload.content_type or "").lower()

    if ext == ".pdf":
        if declared_ct and declared_ct not in ("application/pdf", "application/x-pdf", "application/octet-stream"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"'{safe_name}' has an invalid PDF content type.",
            )
        if not raw_bytes.lstrip().startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"'{safe_name}' is not a valid or readable PDF file.",
            )
        part = genai_types.Part.from_bytes(data=raw_bytes, mime_type="application/pdf")
        return part, schemas.UploadedFileInfo(filename=safe_name, file_type="PDF", size_bytes=len(raw_bytes))

    if ext in (".png", ".jpg", ".jpeg", ".webp"):
        try:
            with Image.open(io.BytesIO(raw_bytes)) as img:
                img_format = (img.format or "").upper()
                img.verify()
        except (UnidentifiedImageError, OSError, ValueError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"'{safe_name}' is not a valid or readable image file.",
            )

        fmt_entry = IMAGE_FORMAT_CONFIG.get(img_format)
        if not fmt_entry or ext not in fmt_entry[:-1]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"'{safe_name}' image content does not match its {ext} extension.",
            )

        canonical_mime = fmt_entry[-1]
        part = genai_types.Part.from_bytes(data=raw_bytes, mime_type=canonical_mime)
        return part, schemas.UploadedFileInfo(
            filename=safe_name,
            file_type=img_format,
            size_bytes=len(raw_bytes),
        )

    if ext == ".docx":
        extracted = extract_docx_text(raw_bytes, safe_name)
        part = genai_types.Part.from_text(text=f"[Uploaded DOCX file: {safe_name}]\n{extracted}")
        return part, schemas.UploadedFileInfo(filename=safe_name, file_type="DOCX", size_bytes=len(raw_bytes))

    # .txt
    if b"\x00" in raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{safe_name}' appears to be a binary file, not plain text.",
        )
    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        decoded = raw_bytes.decode("latin-1")
    cleaned = decoded.strip() or "[Text file is empty]"
    if len(cleaned) > MAX_EXTRACTED_TEXT_CHARS:
        cleaned = cleaned[:MAX_EXTRACTED_TEXT_CHARS] + "\n...[truncated]"
    part = genai_types.Part.from_text(text=f"[Uploaded TXT file: {safe_name}]\n{cleaned}")
    return part, schemas.UploadedFileInfo(filename=safe_name, file_type="TXT", size_bytes=len(raw_bytes))


@app.post("/api/chat", response_model=schemas.ChatResponse)
def chat_with_gemini(
    payload: schemas.ChatRequest,
    current_user: models.User = Depends(auth.get_current_user),
):
    contents = build_gemini_history_contents(payload.history)
    contents.append(
        genai_types.Content(
            role="user",
            parts=[genai_types.Part.from_text(text=payload.prompt)],
        )
    )
    reply_text = call_gemini_model(contents)
    return schemas.ChatResponse(response=reply_text, model=GEMINI_MODEL)


@app.post("/api/chat/upload", response_model=schemas.ChatUploadResponse)
def chat_with_gemini_upload(
    prompt: str = Form(default=""),
    history: str = Form(default="[]"),
    files: list[UploadFile] = File(default=[]),
    current_user: models.User = Depends(auth.get_current_user),
):
    cleaned_prompt = prompt.strip()
    if not cleaned_prompt and not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a message or attach at least one file.",
        )
    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can attach up to {MAX_UPLOAD_FILES} files per message.",
        )

    try:
        parsed_history_raw = json.loads(history or "[]")
        parsed_history = HISTORY_LIST_ADAPTER.validate_python(parsed_history_raw)
    except (json.JSONDecodeError, ValidationError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid conversation history format.",
        )

    user_parts: list[genai_types.Part] = []
    uploaded_infos: list[schemas.UploadedFileInfo] = []
    for upload in files:
        part, info = process_uploaded_file(upload)
        user_parts.append(part)
        uploaded_infos.append(info)

    effective_prompt = (
        cleaned_prompt
        or "Please analyze the attached file(s) and explain the key information clearly."
    )
    user_parts.append(genai_types.Part.from_text(text=effective_prompt))

    contents = build_gemini_history_contents(parsed_history)
    contents.append(genai_types.Content(role="user", parts=user_parts))

    reply_text = call_gemini_model(contents)
    return schemas.ChatUploadResponse(
        response=reply_text,
        model=GEMINI_MODEL,
        attachments=uploaded_infos,
    )
