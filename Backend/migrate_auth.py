"""
Safe, non-destructive, idempotent database migration for Phase 1 Authentication.

Run from project root:
    python Backend/migrate_auth.py
"""

import os
import sys

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import inspect, text

from Backend.database import engine
from Backend.models import User

LOCKED_INITIAL_HASH = "!PASSWORD_NOT_SET_RUN_SET_INITIAL_PASSWORD!"
OWNED_TABLES = [
    "student_profiles",
    "subjects",
    "study_sessions",
    "assignments",
    "notes",
    "goals",
]


def get_row_counts(conn) -> dict[str, int]:
    inspector = inspect(conn)
    existing = set(inspector.get_table_names())
    counts: dict[str, int] = {}
    for tbl in ["users", *OWNED_TABLES]:
        if tbl in existing:
            counts[tbl] = conn.execute(text(f"SELECT COUNT(*) FROM `{tbl}`")).scalar() or 0
    return counts


def ensure_initial_user(conn) -> int:
    """Ensure one initial user exists matching the preserved student profile."""
    existing_user = conn.execute(
        text("SELECT id, name, email FROM users ORDER BY id ASC LIMIT 1")
    ).fetchone()
    if existing_user:
        return int(existing_user[0])

    profile_row = conn.execute(
        text("SELECT id, name, email FROM student_profiles ORDER BY id ASC LIMIT 1")
    ).fetchone()

    if profile_row:
        name = (profile_row[1] or "Student").strip()[:60] or "Student"
        raw_email = (profile_row[2] or "").strip().lower()[:80]
        email = raw_email if "@" in raw_email else "student@studyai.local"
    else:
        name = "Student"
        email = "student@studyai.local"

    conn.execute(
        text(
            """
            INSERT INTO users (name, email, password_hash, is_active)
            VALUES (:name, :email, :password_hash, 1)
            """
        ),
        {
            "name": name,
            "email": email,
            "password_hash": LOCKED_INITIAL_HASH,
        },
    )
    user_id = conn.execute(
        text("SELECT id FROM users WHERE email = :email LIMIT 1"),
        {"email": email},
    ).scalar()
    if not user_id:
        raise RuntimeError("Failed to locate newly created initial user.")
    return int(user_id)


def migrate() -> None:
    print("Starting non-destructive Phase 1 authentication migration...")

    with engine.connect() as conn:
        before_counts = get_row_counts(conn)
    print("Pre-migration row counts:", before_counts)

    for tbl in OWNED_TABLES:
        if tbl not in before_counts:
            raise RuntimeError(f"Expected table '{tbl}' is missing. Aborting safely.")

    # 1. Create users table safely (checkfirst=True never drops/recreates)
    User.__table__.create(bind=engine, checkfirst=True)

    with engine.begin() as conn:
        initial_user_id = ensure_initial_user(conn)
        print(f"Initial user ID for backfill: {initial_user_id}")

        inspector = inspect(conn)

        for tbl in OWNED_TABLES:
            cols = {c["name"]: c for c in inspector.get_columns(tbl)}

            # 2a. Add nullable user_id column if absent
            if "user_id" not in cols:
                conn.execute(text(f"ALTER TABLE `{tbl}` ADD COLUMN `user_id` INT NULL"))
                print(f"  + Added user_id column to {tbl}")

            # 2b. Backfill NULL user_id values to initial_user_id
            conn.execute(
                text(f"UPDATE `{tbl}` SET `user_id` = :uid WHERE `user_id` IS NULL"),
                {"uid": initial_user_id},
            )

            # Verify no NULL rows remain before tightening NOT NULL
            remaining_nulls = (
                conn.execute(
                    text(f"SELECT COUNT(*) FROM `{tbl}` WHERE `user_id` IS NULL")
                ).scalar()
                or 0
            )
            if remaining_nulls > 0:
                raise RuntimeError(f"Aborting: {remaining_nulls} NULL user_id rows remain in {tbl}.")

            # 2c. Enforce NOT NULL on user_id
            col_info = inspect(conn).get_columns(tbl)
            uid_col = next(c for c in col_info if c["name"] == "user_id")
            if uid_col["nullable"]:
                conn.execute(text(f"ALTER TABLE `{tbl}` MODIFY COLUMN `user_id` INT NOT NULL"))
                print(f"  + Set {tbl}.user_id to NOT NULL")

            # 2d. Add index on user_id if missing
            existing_indexes = {idx["name"] for idx in inspect(conn).get_indexes(tbl)}
            idx_name = f"ix_{tbl}_user_id"
            if idx_name not in existing_indexes:
                conn.execute(text(f"CREATE INDEX `{idx_name}` ON `{tbl}` (`user_id`)"))
                print(f"  + Created index {idx_name}")

            # 2e. Add unique user_id on student_profiles
            if tbl == "student_profiles":
                uqs = {uq["name"] for uq in inspect(conn).get_unique_constraints(tbl)}
                if "uq_student_profiles_user_id" not in uqs:
                    conn.execute(
                        text(
                            "ALTER TABLE `student_profiles` "
                            "ADD CONSTRAINT `uq_student_profiles_user_id` UNIQUE (`user_id`)"
                        )
                    )
                    print("  + Added unique constraint uq_student_profiles_user_id")

            # 2f. Add foreign key to users(id) if missing
            fks = {fk["name"] for fk in inspect(conn).get_foreign_keys(tbl)}
            fk_name = f"fk_{tbl}_user_id"
            if fk_name not in fks:
                conn.execute(
                    text(
                        f"ALTER TABLE `{tbl}` ADD CONSTRAINT `{fk_name}` "
                        "FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE"
                    )
                )
                print(f"  + Added foreign key {fk_name}")

        # 3. Replace global UNIQUE(name) on subjects with composite UNIQUE(user_id, name)
        subj_indexes = {idx["name"]: idx for idx in inspect(conn).get_indexes("subjects")}
        if "name" in subj_indexes and subj_indexes["name"].get("unique"):
            conn.execute(text("ALTER TABLE `subjects` DROP INDEX `name`"))
            print("  + Dropped global unique index subjects.name")

        subj_uqs = {uq["name"] for uq in inspect(conn).get_unique_constraints("subjects")}
        if "uq_subjects_user_name" not in subj_uqs:
            conn.execute(
                text(
                    "ALTER TABLE `subjects` "
                    "ADD CONSTRAINT `uq_subjects_user_name` UNIQUE (`user_id`, `name`)"
                )
            )
            print("  + Added composite unique constraint uq_subjects_user_name")

    with engine.connect() as conn:
        after_counts = get_row_counts(conn)
        for tbl in OWNED_TABLES:
            if after_counts.get(tbl) != before_counts.get(tbl):
                raise RuntimeError(
                    f"Row count mismatch on {tbl}: before={before_counts.get(tbl)}, after={after_counts.get(tbl)}"
                )

    print("Post-migration row counts:", after_counts)
    print("Migration completed safely with all existing records preserved.")


if __name__ == "__main__":
    migrate()
