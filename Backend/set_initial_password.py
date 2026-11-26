"""
One-time CLI utility to set or update the password for an existing migrated user.

Usage (from project root):
    python Backend/set_initial_password.py
    python Backend/set_initial_password.py --email student@example.com
"""

import argparse
import getpass
import os
import sys

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import func

from Backend import auth, models
from Backend.database import SessionLocal

MIN_PASSWORD_LENGTH = 8


def set_user_password(email: str | None = None) -> None:
    db = SessionLocal()
    try:
        if email:
            normalized = auth.normalize_email(email)
            user = (
                db.query(models.User)
                .filter(func.lower(models.User.email) == normalized)
                .first()
            )
            if user is None:
                print(f"ERROR: No user found with email '{normalized}'.")
                sys.exit(1)
        else:
            users = db.query(models.User).order_by(models.User.id.asc()).all()
            if not users:
                print("ERROR: No users exist in the database. Run Backend/migrate_auth.py first.")
                sys.exit(1)
            if len(users) > 1:
                print("Multiple users found. Please pass --email <user_email>.")
                sys.exit(1)
            user = users[0]

        print(f"Setting password for account: {user.name} <{user.email}> (id={user.id})")
        password = getpass.getpass("Enter new password (min 8 characters): ")
        if len(password) < MIN_PASSWORD_LENGTH:
            print(f"ERROR: Password must be at least {MIN_PASSWORD_LENGTH} characters long.")
            sys.exit(1)

        confirm = getpass.getpass("Confirm new password: ")
        if password != confirm:
            print("ERROR: Passwords do not match.")
            sys.exit(1)

        user.password_hash = auth.hash_password(password)
        db.commit()
        print(f"SUCCESS: Password updated securely with Argon2id for '{user.email}'.")
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Set initial password for an existing Study AI user.")
    parser.add_argument("--email", help="Email address of the existing user account.", default=None)
    args = parser.parse_args()
    set_user_password(email=args.email)
