from datetime import datetime, timedelta, timezone
import os
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pwdlib import PasswordHash
from sqlalchemy.orm import Session

try:
    from Backend import models
    from Backend.database import get_db
except ImportError:
    import models
    from database import get_db

JWT_ALGORITHM = "HS256"
DEFAULT_JWT_EXPIRE_MINUTES = 1440  # 24 hours

password_hasher = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)


def normalize_email(email: str) -> str:
    """Normalize email addresses consistently for lookup and storage."""
    return email.strip().lower()


def hash_password(password: str) -> str:
    """Hash a plain-text password using Argon2id."""
    return password_hasher.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plain-text password against a stored Argon2id hash."""
    if not password_hash or not password_hash.startswith("$argon2"):
        return False
    try:
        return password_hasher.verify(plain_password, password_hash)
    except Exception:
        return False


def get_jwt_secret() -> str:
    """Load JWT signing secret from environment; never fall back to hardcoded defaults."""
    secret = os.getenv("JWT_SECRET_KEY", "").strip()
    if len(secret) < 16:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication secret is not configured on the server.",
        )
    return secret


def get_jwt_expire_minutes() -> int:
    """Read token expiration duration in minutes from environment (default 24h)."""
    raw = os.getenv("JWT_EXPIRE_MINUTES", str(DEFAULT_JWT_EXPIRE_MINUTES)).strip()
    try:
        minutes = int(raw)
        return minutes if minutes > 0 else DEFAULT_JWT_EXPIRE_MINUTES
    except ValueError:
        return DEFAULT_JWT_EXPIRE_MINUTES


def create_access_token(
    user_id: int, expires_delta: Optional[timedelta] = None
) -> tuple[str, int]:
    """Create a signed HS256 JWT access token and return (token, expires_in_seconds)."""
    secret = get_jwt_secret()
    delta = expires_delta or timedelta(minutes=get_jwt_expire_minutes())
    now = datetime.now(timezone.utc)
    expire = now + delta
    payload = {
        "sub": str(user_id),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    token = jwt.encode(payload, secret, algorithm=JWT_ALGORITHM)
    return token, max(0, int(delta.total_seconds()))


def decode_access_token(token: str) -> int:
    """Decode and validate a JWT access token, returning the authenticated user ID."""
    secret = get_jwt_secret()
    auth_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate authentication credentials.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[JWT_ALGORITHM],
            options={"require": ["exp", "sub"]},
        )
        subject = payload.get("sub")
        user_id = int(subject)
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except (jwt.InvalidTokenError, TypeError, ValueError):
        raise auth_error
    return user_id


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    """FastAPI dependency that validates the Bearer JWT and returns the active User."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = decode_access_token(credentials.credentials)
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive.",
        )
    return user
