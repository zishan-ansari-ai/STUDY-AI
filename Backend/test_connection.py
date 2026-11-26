import sys
import os
from sqlalchemy import text

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from Backend.database import engine, DB_NAME, DB_HOST, DB_PORT, DB_USER

def test_db_connection():
    print(f"Testing connection to MySQL at {DB_HOST}:{DB_PORT} as user '{DB_USER}'...")
    try:
        with engine.connect() as connection:
            result = connection.execute(text("SELECT DATABASE();"))
            current_db = result.fetchone()[0]
            print(f"SUCCESS: Successfully connected to MySQL database '{current_db}'!")
            return True
    except Exception as e:
        error_msg = str(e)
        if "Can't connect to MySQL server" in error_msg or "2003" in error_msg:
            print("STATUS: Cannot connect to MySQL server. The MySQL service is currently STOPPED.")
            print("ACTION NEEDED: Start the MySQL service in Windows Services (services.msc).")
        elif "Access denied for user" in error_msg or "1045" in error_msg:
            print(f"STATUS: Authentication failed for user '{DB_USER}'.")
            print("ACTION NEEDED: Update DB_PASSWORD in your .env file with your actual MySQL password.")
        elif "Unknown database" in error_msg or "1049" in error_msg:
            print(f"STATUS: Database '{DB_NAME}' does not exist on your MySQL server.")
            print(f"ACTION NEEDED: Create the database '{DB_NAME}' in MySQL Workbench.")
        else:
            print(f"STATUS: Connection failed ({error_msg.split('(')[0].strip()}).")
        return False

if __name__ == "__main__":
    test_db_connection()

