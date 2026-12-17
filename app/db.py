# -*- coding: utf-8 -*-
"""قاعدة البيانات SQLite: مخطط، اتصال، معاملات كتابية، وبذرة البيانات التجريبية."""
import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path

from . import constants, security
from .util import add_days, iso, normalize_phone, now_dt, now_iso

SCHEMA_VERSION = "1"

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'general',
  plan TEXT NOT NULL DEFAULT 'basic', status TEXT NOT NULL DEFAULT 'trial',
  currency TEXT NOT NULL DEFAULT 'ر.س',
  code_prefix TEXT NOT NULL DEFAULT '',
  theme_json TEXT NOT NULL, services_json TEXT NOT NULL,
  points_json TEXT NOT NULL, stamps_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER REFERENCES tenants(id),
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff', active INTEGER NOT NULL DEFAULT 1,
  perms_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, phone TEXT NOT NULL, membership TEXT NOT NULL DEFAULT '',
  pass_hash TEXT,
  points REAL NOT NULL DEFAULT 0, stamps INTEGER NOT NULL DEFAULT 0,
  lifetime REAL NOT NULL DEFAULT 0, spent REAL NOT NULL DEFAULT 0,
  visits INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, phone)
);
CREATE TABLE IF NOT EXISTS point_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  tx_id INTEGER, remaining REAL NOT NULL DEFAULT 0,
  expires_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, min_points REAL NOT NULL DEFAULT 0,
  mult REAL NOT NULL DEFAULT 1, benefits TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'points', cost REAL NOT NULL DEFAULT 0,
  benefit_type TEXT NOT NULL DEFAULT 'amount', benefit_value REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '', validity_days INTEGER NOT NULL DEFAULT 30,
  stock INTEGER, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL, bonus_percent REAL NOT NULL DEFAULT 0,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0,
  points REAL NOT NULL DEFAULT 0, stamps INTEGER NOT NULL DEFAULT 0,
  invoice TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved', batch_id INTEGER,
  staff_id INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  reward_id INTEGER NOT NULL REFERENCES rewards(id),
  code TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'available',
  expires_at TEXT, used_at TEXT, used_by TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  title TEXT NOT NULL, body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER, actor TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL, user_id INTEGER, customer_id INTEGER,
  tenant_id INTEGER, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL, code TEXT NOT NULL, expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_tenant ON customers(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tx_tenant_customer ON transactions(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_batches_customer ON point_batches(customer_id);
CREATE INDEX IF NOT EXISTS idx_redemptions_code ON redemptions(code);
"""


def connect(db_path):
    conn = sqlite3.connect(str(db_path), timeout=30, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def write_tx(conn):
    """معاملة كتابة ذرية: BEGIN IMMEDIATE ثم COMMIT أو ROLLBACK عند أي خطأ."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except Exception:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


TYPE_PREFIX = {"cafe": "CF", "restaurant": "RS", "retail": "RT", "salon": "SL", "general": "GN"}
SEED_PREFIX = {1: "NKH", 2: "DAR", 3: "LMS"}


def make_prefix(conn, type_key, tenant_id, exclude_id=None):
    """بادئة عضوية فريدة للنشاط (تظهر في أرقام عضوية عملائه وبطاقاتهم)."""
    used = {
        r["code_prefix"]
        for r in conn.execute(
            "SELECT code_prefix FROM tenants WHERE code_prefix!='' AND id!=?",
            (exclude_id if exclude_id is not None else -1,),
        ).fetchall()
    }
    preferred = SEED_PREFIX.get(tenant_id)
    if preferred and preferred not in used:
        return preferred
    base = TYPE_PREFIX.get(type_key, "GN")
    candidate = "{}{}".format(base, tenant_id)
    suffix = 0
    while candidate in used:
        suffix += 1
        candidate = "{}{}{}".format(base, tenant_id, suffix)
    return candidate


def _migrate_memberships(conn):
    """ترحيل: إضافة code_prefix + جعل كل عضوية فريدة خاصة بنشاطها.

    قبل هذا الترحيل كان الرقم نفسه (LY-100001) يتكرر لنفس الشخص في كل نشاط.
    الآن كل نشاط له بادئة ثابتة (NKH/DAR/LMS...) وتسلسل مستقل يبدأ من 100001،
    فيختلف الرقم الكامل باختلاف النشاط — كما البطاقات الواقعية عند كل تاجر.
    """
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(tenants)").fetchall()]
    if "code_prefix" not in cols:
        conn.execute("ALTER TABLE tenants ADD COLUMN code_prefix TEXT NOT NULL DEFAULT ''")
    cust_cols = [r["name"] for r in conn.execute("PRAGMA table_info(customers)").fetchall()]
    if "pass_hash" not in cust_cols:
        conn.execute("ALTER TABLE customers ADD COLUMN pass_hash TEXT")
    # توحيد صيغ الجوالات المخزنة (05xxxxxxxx) حتى يعمل الدخول بأي صيغة دولية
    for c in conn.execute("SELECT id, tenant_id, phone FROM customers").fetchall():
        canonical = normalize_phone(c["phone"])
        if canonical != c["phone"]:
            dup = conn.execute(
                "SELECT id FROM customers WHERE tenant_id=? AND phone=? AND id!=?",
                (c["tenant_id"], canonical, c["id"]),
            ).fetchone()
            if not dup:
                conn.execute(
                    "UPDATE customers SET phone=? WHERE id=?", (canonical, c["id"])
                )
    tenants = conn.execute("SELECT * FROM tenants ORDER BY id").fetchall()
    # تعبئة مفاتيح الخدمات الناقصة (مثل campaigns) بقيمة مفعّلة للأنشطة القائمة
    for t in tenants:
        try:
            services = json.loads(t["services_json"] or "{}")
        except (ValueError, TypeError):
            services = {}
        if not isinstance(services, dict):
            services = {}
        missing = [k for k in constants.SERVICES if k not in services]
        if missing:
            for k in missing:
                services[k] = True
            conn.execute(
                "UPDATE tenants SET services_json=? WHERE id=?",
                (json.dumps(services, ensure_ascii=False), t["id"]),
            )
    for t in tenants:
        if not (t["code_prefix"] or "").strip():
            prefix = make_prefix(conn, t["type"], t["id"], exclude_id=t["id"])
            conn.execute(
                "UPDATE tenants SET code_prefix=? WHERE id=?", (prefix, t["id"])
            )
    # مواءمة أرقام العضوية مع بادئة النشاط وتسلسله (عملية إدمبوتية آمنة عند كل إقلاع)
    for t in conn.execute("SELECT * FROM tenants ORDER BY id").fetchall():
        prefix = t["code_prefix"]
        customers = conn.execute(
            "SELECT id, membership FROM customers WHERE tenant_id=? ORDER BY id",
            (t["id"],),
        ).fetchall()
        for i, c in enumerate(customers):
            expected = "{}-{}".format(prefix, 100001 + i)
            if c["membership"] != expected:
                conn.execute(
                    "UPDATE customers SET membership=? WHERE id=?", (expected, c["id"])
                )
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_membership "
        "ON customers(membership)"
    )


def init_db(conn):
    conn.executescript(SCHEMA)
    row = conn.execute("SELECT v FROM meta WHERE k='schema_version'").fetchone()
    if row is None:
        conn.execute(
            "INSERT INTO meta(k,v) VALUES('schema_version',?)", (SCHEMA_VERSION,)
        )
    count = conn.execute("SELECT COUNT(*) c FROM tenants").fetchone()["c"]
    # البذرة التجريبية محلياً فقط؛ على خادم إنتاجي HS_NO_SEED=1 تبقي القاعدة فارغة نظيفة
    if count == 0 and os.environ.get("HS_NO_SEED") != "1":
        with write_tx(conn):
            seed(conn)
    _migrate_memberships(conn)


def _insert_tenant(conn, name, type_key, plan, status, percent, off=(), welcome_bonus=0):
    cur = conn.execute(
        "INSERT INTO tenants(name,type,plan,status,currency,code_prefix,theme_json,services_json,"
        "points_json,stamps_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (
            name,
            type_key,
            plan,
            status,
            "ر.س",
            "",
            json.dumps(constants.default_theme(type_key, name), ensure_ascii=False),
            json.dumps(constants.default_services(off), ensure_ascii=False),
            json.dumps(
                constants.default_points(percent, welcome_bonus), ensure_ascii=False
            ),
            json.dumps(constants.default_stamps(), ensure_ascii=False),
            now_iso(),
        ),
    )
    tid = cur.lastrowid
    conn.execute(
        "UPDATE tenants SET code_prefix=? WHERE id=?",
        (make_prefix(conn, type_key, tid, exclude_id=tid), tid),
    )
    return tid


def _insert_user(conn, tenant_id, name, email, password, role, perms):
    cur = conn.execute(
        "INSERT INTO users(tenant_id,name,email,pass_hash,role,active,perms_json,created_at)"
        " VALUES(?,?,?,?,?,?,?,?)",
        (
            tenant_id,
            name,
            email,
            security.hash_password(password),
            role,
            1,
            json.dumps(perms, ensure_ascii=False),
            now_iso(),
        ),
    )
    return cur.lastrowid


def seed(conn):
    """بيانات تجريبية موسومة — نفس حسابات النسخة السابقة (123456)."""
    now = now_dt()
    t1 = _insert_tenant(conn, "مقهى النخبة", "cafe", "pro", "active", 2, welcome_bonus=0)
    t2 = _insert_tenant(conn, "مطعم الدار", "restaurant", "pro", "active", 3, off=("stamps",))
    t3 = _insert_tenant(conn, "صالون لمسة", "salon", "basic", "trial", 5, welcome_bonus=5)

    _insert_user(conn, None, "المهندس", "engineer@loyalty.local", "123456", "engineer", constants.ALL_PERMS)
    _insert_user(conn, t1, "مدير النخبة", "manager@loyalty.local", "123456", "manager", constants.ALL_PERMS)
    _insert_user(conn, t2, "مدير الدار", "dar@loyalty.local", "123456", "manager", constants.ALL_PERMS)
    _insert_user(conn, t3, "مديرة لمسة", "lamsa@loyalty.local", "123456", "manager", constants.ALL_PERMS)
    _insert_user(conn, t1, "كاشير النخبة", "cashier@loyalty.local", "123456", "staff", constants.CASHIER_PERMS)

    for tid in (t1, t2, t3):
        conn.execute(
            "INSERT INTO tiers(tenant_id,name,min_points,mult,benefits) VALUES(?,?,?,?,?)",
            (tid, "فضي", 0, 1, "اكتساب أساسي"),
        )
        conn.execute(
            "INSERT INTO tiers(tenant_id,name,min_points,mult,benefits) VALUES(?,?,?,?,?)",
            (tid, "ذهبي", 500, 1.25, "اكتساب إضافي 25%"),
        )
    conn.execute(
        "INSERT INTO tiers(tenant_id,name,min_points,mult,benefits) VALUES(?,?,?,?,?)",
        (t1, "بلاتيني", 1200, 1.5, "اكتساب إضافي 50% + أولوية"),
    )

    def reward(tenant_id, name, mode, cost, btype, bval, unit, validity, stock=None, desc=""):
        cur = conn.execute(
            "INSERT INTO rewards(tenant_id,name,description,mode,cost,benefit_type,"
            "benefit_value,unit,validity_days,stock,active) VALUES(?,?,?,?,?,?,?,?,?,?,1)",
            (tenant_id, name, desc, mode, cost, btype, bval, unit, validity, stock),
        )
        return cur.lastrowid

    reward(t1, "قهوة مجانية", "stamps", 8, "amount", 1, "منتج مجاني", 30, None, "أي مشروب قهوة من القائمة")
    reward(t1, "خصم 20%", "points", 100, "percent", 20, "", 14, 50, "على إجمالي الفاتورة")
    reward(t1, "خصم 15 ر.س", "points", 15, "amount", 15, "ر.س", 30, None, "خصم ثابت من الفاتورة")
    reward(t2, "خصم 10%", "points", 50, "percent", 10, "", 14, None, "على إجمالي الفاتورة")
    reward(t3, "جلسة مجانية", "stamps", 6, "amount", 1, "منتج مجاني", 30, None, "جلسة قص الشعر الأساسية")

    _cust_seq = {}

    def customer(tenant_id, name, phone, pts, stamps, spent, days_ago):
        _cust_seq[tenant_id] = _cust_seq.get(tenant_id, 100000) + 1
        prefix = conn.execute(
            "SELECT code_prefix FROM tenants WHERE id=?", (tenant_id,)
        ).fetchone()["code_prefix"]
        cur = conn.execute(
            "INSERT INTO customers(tenant_id,name,phone,membership,points,stamps,lifetime,spent,visits,active,created_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,1,?)",
            (
                tenant_id,
                name,
                phone,
                "",  # يُعبأ بعد معرفة id
                pts,
                stamps,
                pts + 400,
                spent,
                stamps + 4,
                iso(now - timedelta(days=days_ago)),
            ),
        )
        cid = cur.lastrowid
        conn.execute(
            "UPDATE customers SET membership=? WHERE id=?",
            ("{}-{}".format(prefix, _cust_seq[tenant_id]), cid),
        )
        return cid

    c1 = customer(t1, "سارة العتيبي", "0555000101", 124, 6, 6200, 120)
    c2 = customer(t1, "محمد الشمري", "0555000102", 42, 3, 2100, 60)
    c3 = customer(t1, "نورة القحطاني", "0555000103", 315, 8, 15750, 200)
    customer(t2, "سارة العتيبي", "0555000101", 86, 0, 2866, 90)
    customer(t2, "خالد المطيري", "0555000104", 25, 0, 833, 30)
    customer(t3, "سارة العتيبي", "0555000101", 60, 2, 1200, 45)
    customer(t3, "ريم الدوسري", "0555000105", 18, 1, 360, 12)

    # دفعات نقاط افتتاحية (توافق أرصدة البذرة) — دفعة سارة الأولى تنتهي بعد 12 يوماً للعرض
    def batch(customer_id, remaining, expires_in_days):
        conn.execute(
            "INSERT INTO point_batches(customer_id,tx_id,remaining,expires_at,created_at)"
            " VALUES(?,?,?, ?,?)",
            (customer_id, None, remaining, iso(now + timedelta(days=expires_in_days)), now_iso()),
        )

    batch(c1, 40, 12)
    batch(c1, 84, 300)
    batch(c2, 42, 300)
    batch(c3, 315, 300)
    for cust_id, pts in ((4, 86), (5, 25), (6, 60), (7, 18)):
        batch(cust_id, pts, 300)

    cafe_customers = [c1, c2, c3]
    amounts = [420, 510, 465, 690, 840, 920, 610, 560, 730, 880, 1040, 960, 1180, 1320]
    for i, amount in enumerate(amounts):
        conn.execute(
            "INSERT INTO transactions(tenant_id,customer_id,kind,amount,points,stamps,invoice,note,status,created_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                t1,
                cafe_customers[i % 3],
                "earn",
                amount,
                int(amount * 0.02),
                1,
                "INV-{}".format(100 + i),
                "شراء",
                "approved",
                iso(now - timedelta(days=13 - i)),
            ),
        )

    conn.execute(
        "INSERT INTO campaigns(tenant_id,name,bonus_percent,starts_at,ends_at,active)"
        " VALUES(?,?,?,?,?,1)",
        (
            t1,
            "أيام الضيافة — نقاط إضافية 50%",
            50,
            iso(now - timedelta(days=1)),
            iso(now + timedelta(days=13)),
        ),
    )
    conn.execute(
        "INSERT INTO notifications(tenant_id,customer_id,title,body,is_read,created_at)"
        " VALUES(?,?,?,?,0,?)",
        (t1, c1, "أهلاً بك", "رصيدك 124 نقطة = 124 ر.س", now_iso()),
    )
    conn.execute(
        "INSERT INTO audit(tenant_id,actor,action,details,created_at) VALUES(NULL,?,?,?,?)",
        ("المهندس", "تهيئة المنصة", "بيانات تجريبية موسومة", now_iso()),
    )


def reset_seed(conn):
    tables = [
        "otps", "sessions", "audit", "notifications", "redemptions", "transactions",
        "campaigns", "rewards", "tiers", "point_batches", "customers", "users", "tenants",
    ]
    for t in tables:
        conn.execute("DELETE FROM {}".format(t))
    conn.execute("DELETE FROM sqlite_sequence")
    seed(conn)
