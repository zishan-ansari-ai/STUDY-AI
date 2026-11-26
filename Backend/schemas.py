import datetime as dt
import re
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

TIME_12H_PATTERN = re.compile(r"^(0?[1-9]|1[0-2]):([0-5][0-9])$")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_12h_time(value: Optional[str]) -> Optional[str]:
    """Validate and normalize 12-hour time strings (e.g. '7:30' -> '07:30')."""
    if value is None:
        return None
    match = TIME_12H_PATTERN.match(value.strip())
    if not match:
        raise ValueError("Time must be in 12-hour HH:MM format between 01:00 and 12:59")
    hours, minutes = int(match.group(1)), int(match.group(2))
    return f"{hours:02d}:{minutes:02d}"


def validate_optional_email(value: Optional[str]) -> Optional[str]:
    """Allow empty/blank email values, or validate basic email format when provided."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return ""
    if not EMAIL_PATTERN.match(cleaned):
        raise ValueError("Invalid email address format")
    return cleaned


class _TrimmedBaseModel(BaseModel):
    """Base schema that strips surrounding whitespace from string inputs."""

    model_config = ConfigDict(str_strip_whitespace=True)


# ---------------------------------------------------------------------------
# 1. StudentProfile Schemas
# ---------------------------------------------------------------------------
class StudentProfileBase(_TrimmedBaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    email: Optional[str] = Field(default="", max_length=80)
    course: Optional[str] = Field(default="", max_length=80)
    college: Optional[str] = Field(default="", max_length=100)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: Optional[str]) -> Optional[str]:
        return validate_optional_email(value)


class StudentProfileCreate(StudentProfileBase):
    pass


class StudentProfileUpdate(_TrimmedBaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    email: Optional[str] = Field(default=None, max_length=80)
    course: Optional[str] = Field(default=None, max_length=80)
    college: Optional[str] = Field(default=None, max_length=100)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: Optional[str]) -> Optional[str]:
        return validate_optional_email(value)


class StudentProfileResponse(StudentProfileBase):
    id: int
    updated_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 2. Subject Schemas
# ---------------------------------------------------------------------------
class SubjectBase(_TrimmedBaseModel):
    name: str = Field(..., min_length=1, max_length=80)


class SubjectCreate(SubjectBase):
    pass


class SubjectUpdate(_TrimmedBaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)


class SubjectResponse(SubjectBase):
    id: int
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 3. StudySession Schemas (Timetable)
# ---------------------------------------------------------------------------
class StudySessionBase(_TrimmedBaseModel):
    subject: str = Field(..., min_length=1, max_length=80)
    topic: str = Field(..., min_length=1, max_length=120)
    date: dt.date
    time: str = Field(..., min_length=4, max_length=5)
    period: Literal["AM", "PM"]

    @field_validator("time")
    @classmethod
    def check_time(cls, value: str) -> str:
        result = normalize_12h_time(value)
        assert result is not None
        return result


class StudySessionCreate(StudySessionBase):
    pass


class StudySessionUpdate(_TrimmedBaseModel):
    subject: Optional[str] = Field(default=None, min_length=1, max_length=80)
    topic: Optional[str] = Field(default=None, min_length=1, max_length=120)
    date: Optional[dt.date] = None
    time: Optional[str] = Field(default=None, min_length=4, max_length=5)
    period: Optional[Literal["AM", "PM"]] = None

    @field_validator("time")
    @classmethod
    def check_time(cls, value: Optional[str]) -> Optional[str]:
        return normalize_12h_time(value)


class StudySessionResponse(StudySessionBase):
    id: int
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 4. Assignment Schemas
# ---------------------------------------------------------------------------
class AssignmentBase(_TrimmedBaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    subject: str = Field(..., min_length=1, max_length=80)
    date: dt.date
    completed: bool = False


class AssignmentCreate(AssignmentBase):
    pass


class AssignmentUpdate(_TrimmedBaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    subject: Optional[str] = Field(default=None, min_length=1, max_length=80)
    date: Optional[dt.date] = None
    completed: Optional[bool] = None


class AssignmentResponse(AssignmentBase):
    id: int
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 5. Note Schemas
# ---------------------------------------------------------------------------
class NoteBase(_TrimmedBaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=1)
    date: str = Field(
        default_factory=lambda: dt.date.today().strftime("%b %d, %Y"),
        min_length=1,
        max_length=30,
    )


class NoteCreate(NoteBase):
    pass


class NoteUpdate(_TrimmedBaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    content: Optional[str] = Field(default=None, min_length=1)
    date: Optional[str] = Field(default=None, min_length=1, max_length=30)


class NoteResponse(NoteBase):
    id: int
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 6. Goal Schemas
# ---------------------------------------------------------------------------
class GoalBase(_TrimmedBaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    completed: bool = False


class GoalCreate(GoalBase):
    pass


class GoalUpdate(_TrimmedBaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    completed: Optional[bool] = None


class GoalResponse(GoalBase):
    id: int
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# 7. AI Chatbot Schemas
# ---------------------------------------------------------------------------
class ChatHistoryMessage(_TrimmedBaseModel):
    role: Literal["user", "model", "assistant"]
    content: str = Field(..., min_length=1, max_length=8000)


class ChatRequest(_TrimmedBaseModel):
    prompt: str = Field(..., min_length=1, max_length=4000)
    history: list[ChatHistoryMessage] = Field(default_factory=list)


class ChatResponse(BaseModel):
    response: str
    model: str


class UploadedFileInfo(BaseModel):
    filename: str
    file_type: str
    size_bytes: int


class ChatUploadResponse(ChatResponse):
    attachments: list[UploadedFileInfo] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 8. Authentication Schemas
# ---------------------------------------------------------------------------
class SignUpRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    email: str = Field(..., min_length=3, max_length=80)
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Name is required")
        return cleaned

    @field_validator("email")
    @classmethod
    def clean_and_validate_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not EMAIL_PATTERN.match(cleaned):
            raise ValueError("Please enter a valid email address")
        return cleaned

    @model_validator(mode="after")
    def verify_passwords_match(self):
        if self.password != self.confirm_password:
            raise ValueError("Password and confirm password do not match")
        return self


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=80)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_login_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not EMAIL_PATTERN.match(cleaned):
            raise ValueError("Please enter a valid email address")
        return cleaned


class UserResponse(BaseModel):
    id: int
    name: str
    email: str
    is_active: bool
    created_at: dt.datetime

    model_config = ConfigDict(from_attributes=True)


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse


class LogoutResponse(BaseModel):
    message: str
    note: str
