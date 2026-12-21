"""SQLite database initialization, seeding, and record persistence."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import DB_PATH
from .reference_data import REFERENCE_PRICE_SEED


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path | None = None) -> None:
    """Create all five specification tables and seed reference prices if empty."""
    conn = get_connection(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                purchase_date TEXT NOT NULL,
                purchase_price REAL NOT NULL,
                expected_life_years REAL NOT NULL,
                repair_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS quotes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                raw_image_path TEXT NOT NULL DEFAULT '',
                total_amount REAL NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS quote_line_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                quote_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                quantity REAL NOT NULL DEFAULT 1,
                unit_price REAL NOT NULL DEFAULT 0,
                amount REAL NOT NULL DEFAULT 0,
                confidence REAL NOT NULL DEFAULT 1.0,
                FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS reference_prices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                item_alias TEXT NOT NULL,
                low REAL NOT NULL,
                high REAL NOT NULL,
                basis TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS assessments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL,
                quote_id INTEGER NOT NULL,
                suggestion TEXT NOT NULL,
                repair_to_residual_ratio REAL NOT NULL,
                rule_id TEXT NOT NULL,
                reason TEXT NOT NULL,
                estimated_overpay REAL NOT NULL DEFAULT 0,
                age_years REAL NOT NULL DEFAULT 0,
                residual_value REAL NOT NULL DEFAULT 0,
                remaining_years REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                assessment_snapshot_json TEXT,
                FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
                FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
            );
            """
        )

        schema_version = int(conn.execute("PRAGMA user_version").fetchone()[0])
        if schema_version < 1:
            assessment_columns = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(assessments)").fetchall()
            }
            if "assessment_snapshot_json" not in assessment_columns:
                conn.execute(
                    "ALTER TABLE assessments ADD COLUMN assessment_snapshot_json TEXT"
                )
            conn.execute("PRAGMA user_version = 1")

        conn.execute("""CREATE TABLE IF NOT EXISTS feedback (
            id INTEGER PRIMARY KEY, category TEXT, city TEXT, project TEXT,
            quoted REAL, actual REAL, result TEXT, warranty TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS reference_details (
            price_id INTEGER PRIMARY KEY REFERENCES reference_prices(id), unit TEXT,
            region TEXT DEFAULT '未细分', source_url TEXT, scope TEXT,
            status TEXT DEFAULT '演示参考 · 未独立核实', version TEXT DEFAULT 'ee4f925-demo')""")
        # A one-time additive migration. Never replace locally edited prices.
        conn.execute("CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)")
        if not conn.execute(
            "SELECT 1 FROM migrations WHERE name='v2-prices'"
        ).fetchone():
            for r in REFERENCE_PRICE_SEED:
                conn.execute(
                    """INSERT INTO reference_prices(category,item_alias,low,high,basis,updated_at)
                    SELECT :category,:item_alias,:low,:high,:basis,:updated_at
                    WHERE NOT EXISTS (SELECT 1 FROM reference_prices WHERE category=:category
                        AND item_alias=:item_alias)""",
                    r,
                )
            conn.execute("INSERT INTO migrations VALUES('v2-prices')")
        for r in conn.execute("SELECT * FROM reference_prices"):
            unit = "米" if "铜管" in r["item_alias"] else "次"
            scope = (
                "含工时"
                if any(x in r["basis"] for x in ["含人工", "及工时", "含工时"])
                else "人工及配件范围请另核实"
            )
            conn.execute(
                "INSERT OR IGNORE INTO reference_details(price_id,unit,scope) VALUES(?,?,?)",
                (r["id"], unit, scope),
            )
        conn.commit()
    finally:
        conn.close()


def fetch_reference_prices(
    category: str | None = None, db_path: Path | None = None
) -> list[dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        rows = conn.execute(
            """SELECT p.*, d.unit,d.region,d.source_url,d.scope,d.status,d.version
            FROM reference_prices p JOIN reference_details d ON p.id=d.price_id
            WHERE (? IS NULL OR p.category=?) ORDER BY p.id""",
            (category, category),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def save_assessment_record(
    *,
    item_data: dict[str, Any],
    raw_image_path: str,
    total_amount: float,
    quote_items: list[dict[str, Any]],
    decision: dict[str, Any],
    depreciation: dict[str, Any],
    assessment_snapshot: dict[str, Any] | None = None,
    record_id: int | None = None,
    db_path: Path | None = None,
) -> tuple[int, str]:
    """Insert a new assessment record or update an existing one in-place."""
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection(db_path)
    try:
        if record_id is not None:
            existing = conn.execute(
                "SELECT id, item_id, quote_id, created_at FROM assessments WHERE id = ?",
                (record_id,),
            ).fetchone()
            if existing is None:
                raise LookupError(f"评估记录不存在: {record_id}")
        else:
            existing = None

        if existing is not None:
            item_id = existing["item_id"]
            quote_id = existing["quote_id"]
            conn.execute(
                """
                UPDATE items
                SET name = ?, category = ?, purchase_date = ?, purchase_price = ?,
                    expected_life_years = ?, repair_count = ?
                WHERE id = ?
                """,
                (
                    item_data["name"],
                    item_data["category"],
                    item_data["purchase_date"],
                    item_data["purchase_price"],
                    item_data["expected_life_years"],
                    item_data["repair_count"],
                    item_id,
                ),
            )
            conn.execute(
                """
                UPDATE quotes
                SET raw_image_path = ?, total_amount = ?
                WHERE id = ?
                """,
                (raw_image_path, total_amount, quote_id),
            )
            conn.execute("DELETE FROM quote_line_items WHERE quote_id = ?", (quote_id,))
            conn.executemany(
                """
                INSERT INTO quote_line_items
                    (quote_id, name, description, quantity, unit_price, amount, confidence)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        quote_id,
                        qi["name"],
                        qi.get("description", ""),
                        qi["quantity"],
                        qi["unit_price"]
                        if qi["unit_price"] is not None
                        else abs(qi["amount"] / qi["quantity"]),
                        qi["amount"],
                        qi.get("confidence", 1.0),
                    )
                    for qi in quote_items
                ],
            )
            conn.execute(
                """
                UPDATE assessments
                SET suggestion = ?, repair_to_residual_ratio = ?, rule_id = ?,
                    reason = ?, estimated_overpay = ?, age_years = ?,
                    residual_value = ?, remaining_years = ?, created_at = ?,
                    assessment_snapshot_json = ?
                WHERE id = ?
                """,
                (
                    decision["suggestion"],
                    decision["repair_to_residual_ratio"],
                    decision["rule_id"],
                    decision["reason"],
                    decision["estimated_overpay"],
                    depreciation["age_years"],
                    depreciation["residual_value"],
                    depreciation["remaining_years"],
                    now,
                    _serialize_snapshot(assessment_snapshot, int(record_id), now),
                    record_id,
                ),
            )
            conn.commit()
            return int(record_id), now

        cur = conn.execute(
            """
            INSERT INTO items
                (name, category, purchase_date, purchase_price, expected_life_years, repair_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_data["name"],
                item_data["category"],
                item_data["purchase_date"],
                item_data["purchase_price"],
                item_data["expected_life_years"],
                item_data["repair_count"],
                now,
            ),
        )
        item_id = int(cur.lastrowid)

        cur = conn.execute(
            """
            INSERT INTO quotes (raw_image_path, total_amount, created_at)
            VALUES (?, ?, ?)
            """,
            (raw_image_path, total_amount, now),
        )
        quote_id = int(cur.lastrowid)

        conn.executemany(
            """
            INSERT INTO quote_line_items
                (quote_id, name, description, quantity, unit_price, amount, confidence)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    quote_id,
                    qi["name"],
                    qi.get("description", ""),
                    qi["quantity"],
                    qi["unit_price"]
                    if qi["unit_price"] is not None
                    else abs(qi["amount"] / qi["quantity"]),
                    qi["amount"],
                    qi.get("confidence", 1.0),
                )
                for qi in quote_items
            ],
        )

        cur = conn.execute(
            """
            INSERT INTO assessments
                (item_id, quote_id, suggestion, repair_to_residual_ratio, rule_id,
                 reason, estimated_overpay, age_years, residual_value, remaining_years, created_at,
                 assessment_snapshot_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                quote_id,
                decision["suggestion"],
                decision["repair_to_residual_ratio"],
                decision["rule_id"],
                decision["reason"],
                decision["estimated_overpay"],
                depreciation["age_years"],
                depreciation["residual_value"],
                depreciation["remaining_years"],
                now,
                None,
            ),
        )
        new_id = int(cur.lastrowid)
        if assessment_snapshot is not None:
            conn.execute(
                "UPDATE assessments SET assessment_snapshot_json = ? WHERE id = ?",
                (_serialize_snapshot(assessment_snapshot, new_id, now), new_id),
            )
        conn.commit()
        return new_id, now
    finally:
        conn.close()


def list_records(limit: int = 50, db_path: Path | None = None) -> list[dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        rows = conn.execute(
            """
            SELECT
                a.id,
                a.created_at,
                a.suggestion,
                a.assessment_snapshot_json IS NULL AS legacy,
                a.repair_to_residual_ratio,
                a.rule_id,
                a.reason,
                a.estimated_overpay,
                a.residual_value,
                i.name AS item_name,
                i.category AS category,
                q.total_amount AS total_amount
            FROM assessments a
            JOIN items i ON a.item_id = i.id
            JOIN quotes q ON a.quote_id = q.id
            ORDER BY a.id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def get_record_raw(
    record_id: int, db_path: Path | None = None
) -> dict[str, Any] | None:
    """Return raw item, quote, line items, and assessment header for recomputation."""
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            """
            SELECT
                a.id AS record_id,
                a.created_at AS created_at,
                a.assessment_snapshot_json,
                a.item_id,
                a.quote_id,
                i.name AS item_name,
                i.category,
                i.purchase_date,
                i.purchase_price,
                i.expected_life_years,
                i.repair_count,
                q.raw_image_path,
                q.total_amount
            FROM assessments a
            JOIN items i ON a.item_id = i.id
            JOIN quotes q ON a.quote_id = q.id
            WHERE a.id = ?
            """,
            (record_id,),
        ).fetchone()
        if row is None:
            return None

        line_items = conn.execute(
            """
            SELECT name, description, quantity, unit_price, amount, confidence
            FROM quote_line_items
            WHERE quote_id = ?
            ORDER BY id ASC
            """,
            (row["quote_id"],),
        ).fetchall()

        return {
            "record_id": row["record_id"],
            "created_at": row["created_at"],
            "assessment_snapshot": row["assessment_snapshot_json"],
            "raw_image_path": row["raw_image_path"],
            "total_amount": row["total_amount"],
            "item": {
                "name": row["item_name"],
                "category": row["category"],
                "purchase_date": row["purchase_date"],
                "purchase_price": row["purchase_price"],
                "expected_life_years": row["expected_life_years"],
                "repair_count": row["repair_count"],
            },
            "quote_items": [dict(li) for li in line_items],
        }
    finally:
        conn.close()


def _serialize_snapshot(
    snapshot: dict[str, Any] | None, record_id: int, created_at: str
) -> str | None:
    if snapshot is None:
        return None
    payload = dict(snapshot)
    payload["record_id"] = record_id
    payload["created_at"] = created_at
    return json.dumps(payload, ensure_ascii=False, allow_nan=False)


def delete_record(record_id: int, db_path: Path | None = None) -> bool:
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT item_id, quote_id FROM assessments WHERE id = ?", (record_id,)
        ).fetchone()
        if row is None:
            return False
        conn.execute("DELETE FROM assessments WHERE id = ?", (record_id,))
        conn.execute("DELETE FROM items WHERE id = ?", (row["item_id"],))
        conn.execute("DELETE FROM quotes WHERE id = ?", (row["quote_id"],))
        conn.commit()
        return True
    finally:
        conn.close()
