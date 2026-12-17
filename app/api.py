# -*- coding: utf-8 -*-
"""طبقة API: توجيه الطلبات، المصادقة بالجلسات، الصلاحيات، وعزل كل نشاط.

الواجهة (HTML/JS) عميل رفيع: كل منطق النقاط/الأختام/الجوائز هنا وفي engine.py،
وكل استعلامات النشاط مقيدة بـ tenant_id الجلسة (المهندس وحده يعبر الأنشطة).
"""
import json
import os
import re
from datetime import timedelta
from urllib.parse import parse_qs

from . import constants, db, engine, security, serializers
from .engine import ApiError, err
from .util import clean_number, is_valid_phone, normalize_phone, now_dt, now_iso, parse_iso

SESSION_DAYS = 7


# ------------------------------------------------------------------ auth
def create_session(conn, kind, user_id=None, customer_id=None, tenant_id=None, days=None):
    token = security.new_token()
    conn.execute(
        "INSERT INTO sessions(token_hash,kind,user_id,customer_id,tenant_id,expires_at,created_at)"
        " VALUES(?,?,?,?,?,?,?)",
        (
            security.hash_token(token),
            kind,
            user_id,
            customer_id,
            tenant_id,
            (now_dt() + timedelta(days=days or SESSION_DAYS)).isoformat(timespec="seconds"),
            now_iso(),
        ),
    )
    return token


def authenticate(conn, headers):
    auth = headers.get("authorization") or headers.get("Authorization") or ""
    if not auth.startswith("Bearer "):
        return None
    token_hash = security.hash_token(auth[7:].strip())
    row = conn.execute(
        "SELECT * FROM sessions WHERE token_hash=?", (token_hash,)
    ).fetchone()
    if row is None:
        return None
    exp = parse_iso(row["expires_at"])
    if exp is None or exp < now_dt():
        conn.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
        conn.commit()
        return None
    return {
        "kind": row["kind"],  # engineer | manager | customer
        "user_id": row["user_id"],
        "customer_id": row["customer_id"],
        "tenant_id": row["tenant_id"],
        "token_hash": token_hash,
    }


def require(session, *kinds):
    if session is None:
        err(401, "يجب تسجيل الدخول أولاً")
    if kinds and session["kind"] not in kinds:
        err(403, "ليست لديك صلاحية هذا الإجراء")


def current_user(conn, session):
    if session["kind"] == "customer":
        return None
    user = conn.execute("SELECT * FROM users WHERE id=?", (session["user_id"],)).fetchone()
    if user is None or not user["active"]:
        err(401, "الحساب لم يعد متاحاً")
    return user


def can(user_row, perm):
    if user_row is None:
        return False
    if user_row["role"] in ("manager", "engineer"):
        return True
    perms = serializers._loads(user_row["perms_json"], {})
    return bool(perms.get(perm))


def require_perm(user_row, perm):
    if not can(user_row, perm):
        err(403, "ليست لديك صلاحية: {}".format(constants.PERM_LABELS.get(perm, perm)))


def require_manager_role(user_row):
    if user_row["role"] != "manager":
        err(403, "هذا القسم للمدير فقط — الكاشير للعمليات اليومية")


def actor_name(conn, session):
    user = current_user(conn, session)
    return user["name"] if user else "العميل"


def session_tenant(conn, session):
    if session["kind"] == "engineer":
        err(403, "اختر نشاطاً أولاً من لوحة المهندس")
    tenant_row = engine.get_tenant(conn, session["tenant_id"])
    if tenant_row["status"] == "suspended":
        err(403, "اشتراك النشاط موقوف من الإدارة العامة")
    return tenant_row


def memberships_of(conn, phone):
    canonical = normalize_phone(phone)
    digits = "".join(c for c in canonical if c.isdigit())
    rows = conn.execute(
        "SELECT c.*, t.name tenant_name, t.status tenant_status, t.services_json, "
        "t.theme_json, t.code_prefix, t.currency tenant_currency "
        "FROM customers c JOIN tenants t ON t.id=c.tenant_id "
        "WHERE c.phone LIKE ? AND c.active=1 ORDER BY c.id",
        ("%" + digits[-9:],),
    ).fetchall()
    rows = [r for r in rows if normalize_phone(r["phone"]) == canonical]
    out = []
    for r in rows:
        services = serializers._loads(r["services_json"], {})
        theme = serializers._loads(r["theme_json"], {})
        enabled = bool(services.get("customer_app")) and r["tenant_status"] != "suspended"
        out.append(
            {
                "customerId": r["id"],
                "tenantId": r["tenant_id"],
                "tenantName": r["tenant_name"],
                "codePrefix": r["code_prefix"] or "",
                "membership": r["membership"],
                "brand": theme.get("brand") or "#475569",
                "logo": theme.get("logo") or "و",
                "currency": r["tenant_currency"] or "ر.س",
                "points": clean_number(r["points"]),
                "stamps": r["stamps"],
                "available": enabled,
            }
        )
    return out


# ------------------------------------------------------------------ helpers
def q1(query, key, default=None):
    v = query.get(key)
    if isinstance(v, list):
        return v[0] if v else default
    return v if v is not None else default


def body_str(body, key, field, required=True):
    v = str((body or {}).get(key) or "").strip()
    if required and not v:
        err(400, "{} مطلوب".format(field))
    return v


def parse_int(val, field="المعرف"):
    try:
        return int(val)
    except (TypeError, ValueError):
        err(400, "{} غير صحيح".format(field))


def me_payload(conn, session):
    if session["kind"] == "engineer":
        user = current_user(conn, session)
        return {"kind": "engineer", "user": serializers.user_ser(user), "tenant": None}
    if session["kind"] == "manager":
        user = current_user(conn, session)
        tenant_row = engine.get_tenant(conn, session["tenant_id"])
        return {
            "kind": "manager",
            "user": serializers.user_ser(user),
            "tenant": serializers.tenant_ser(tenant_row),
        }
    # customer
    cust = engine.get_customer(conn, session["customer_id"], session["tenant_id"])
    tenant_row = engine.get_tenant(conn, session["tenant_id"])
    engine.sweep_all(conn, tenant_row["id"], cust)
    conn.commit()
    cust = engine.get_customer(conn, session["customer_id"], session["tenant_id"])
    phone = conn.execute(
        "SELECT phone FROM customers WHERE id=?", (session["customer_id"],)
    ).fetchone()["phone"]
    return {
        "kind": "customer",
        "customer": engine.customer_ser(conn, cust, with_batches=True),
        "tenant": serializers.tenant_ser(tenant_row),
        "memberships": memberships_of(conn, phone),
    }


# ------------------------------------------------------------------ routes
def dispatch(conn, method, path, query_string, headers, body):
    query = parse_qs(query_string or "")
    body = body if isinstance(body, dict) else {}
    parts = [p for p in path.split("/") if p]
    session = authenticate(conn, headers)

    # ---- public: health + auth
    if parts == ["api", "health"] and method == "GET":
        return 200, {"ok": True, "service": "loyalty-saas", "version": "2.0"}

    if parts == ["api", "auth", "login"] and method == "POST":
        portal = body_str(body, "portal", "البوابة")
        email = body_str(body, "email", "البريد").lower()
        password = str(body.get("password") or "")
        if not password:
            err(400, "كلمة المرور مطلوبة")
        user = conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        if user is None or not security.verify_password(password, user["pass_hash"]):
            err(401, "بيانات الدخول غير صحيحة")
        # بوابات مباشرة (engineer/manager) تفرض النوع كما قبل؛
        # والدخول الموحّد (portal=auto من الرابط الرئيسي الوحيد) يحدد النوع من الحساب نفسه
        is_engineer_account = user["role"] == "engineer"
        if portal == "engineer" and not is_engineer_account:
            err(403, "هذا الحساب ليس حساب الإدارة العليا")
        if portal == "manager" and is_engineer_account:
            err(403, "حساب المهندس يدخل من بوابة الإدارة العليا")
        if not is_engineer_account:
            if not user["active"]:
                err(403, "حسابك معطّل من الإدارة العليا")
            tenant_row = engine.get_tenant(conn, user["tenant_id"])
            if tenant_row["status"] == "suspended":
                err(403, "اشتراك نشاطك موقوف من الإدارة العامة")
        with db.write_tx(conn):
            token = create_session(
                conn,
                "engineer" if user["role"] == "engineer" else "manager",
                user_id=user["id"],
                tenant_id=user["tenant_id"],
            )
        sess = authenticate(conn, {"Authorization": "Bearer " + token})
        return 200, {"token": token, "me": me_payload(conn, sess)}

    if parts == ["api", "auth", "otp", "request"] and method == "POST":
        phone = normalize_phone(body_str(body, "phone", "رقم الجوال"))
        if not is_valid_phone(phone):
            err(400, "رقم الجوال غير صحيح")
        memberships = memberships_of(conn, phone)
        if not memberships:
            err(404, "رقم الجوال غير مسجل")
        if not any(m["available"] for m in memberships):
            err(403, "تطبيق العميل موقوف من الإدارة لهذه العضويات")
        code = security.new_otp_code()
        with db.write_tx(conn):
            conn.execute(
                "UPDATE otps SET used=1 WHERE phone=? AND used=0", (phone,)
            )
            conn.execute(
                "INSERT INTO otps(phone,code,expires_at,attempts,used,created_at) VALUES(?,?,?,?,0,?)",
                (phone, code, (now_dt() + timedelta(minutes=5)).isoformat(timespec="seconds"), 0, now_iso()),
            )
        # وضع تجريبي محلي فقط: يُعرض الرمز عند HS_SHOW_DEMO_OTP=1 (الافتراضي محلياً).
        # على خادم عام يُضبط =0 في systemd فلا يُعاد الرمز أبداً ويصل SMS فقط.
        show_demo = os.environ.get("HS_SHOW_DEMO_OTP", "1") == "1"
        return 200, {
            "ok": True,
            "demoCode": code if show_demo else None,
            "expiresInSec": 300,
            "memberships": memberships if show_demo else [],
        }

    if parts == ["api", "auth", "otp", "verify"] and method == "POST":
        phone = normalize_phone(body_str(body, "phone", "رقم الجوال"))
        code = str(body.get("code") or "").strip()
        if not code:
            err(400, "رمز التحقق مطلوب")
        row = conn.execute(
            "SELECT * FROM otps WHERE phone=? AND used=0 ORDER BY id DESC LIMIT 1", (phone,)
        ).fetchone()
        if row is None:
            err(400, "لا يوجد رمز تحقق حالي — اطلب رمزاً جديداً")
        if parse_iso(row["expires_at"]) < now_dt():
            err(400, "انتهت صلاحية الرمز — اطلب رمزاً جديداً")
        if row["attempts"] >= 3:
            err(400, "تجاوزت عدد المحاولات — اطلب رمزاً جديداً")
        if not _secrets_compare(code, row["code"]):
            with db.write_tx(conn):
                conn.execute("UPDATE otps SET attempts=attempts+1 WHERE id=?", (row["id"],))
            err(401, "رمز التحقق غير صحيح")
        memberships = memberships_of(conn, phone)
        available = [m for m in memberships if m["available"]]
        if not available:
            err(403, "تطبيق العميل موقوف من الإدارة لهذه العضويات")
        first = available[0]
        with db.write_tx(conn):
            conn.execute("UPDATE otps SET used=1 WHERE id=?", (row["id"],))
            token = create_session(
                conn, "customer", customer_id=first["customerId"], tenant_id=first["tenantId"]
            )
        sess = authenticate(conn, {"Authorization": "Bearer " + token})
        return 200, {"token": token, "me": me_payload(conn, sess)}

    # ---- دخول العميل بكلمة المرور (تسجيل ذاتي + تفعيل أول مرة + تذكّرني)
    if parts == ["api", "customer", "tenants"] and method == "GET":
        items = []
        for t in conn.execute("SELECT * FROM tenants ORDER BY id").fetchall():
            ser = serializers.tenant_ser(t)
            if t["status"] == "suspended" or not ser["services"].get("customer_app"):
                continue
            items.append({
                "id": t["id"], "name": t["name"], "codePrefix": ser["codePrefix"],
                "logo": ser["theme"].get("logo") or "و", "brand": ser["theme"].get("brand") or "#475569",
            })
        return 200, {"items": items}

    if parts == ["api", "customer", "register"] and method == "POST":
        try:
            tenant_id = int(body.get("tenantId") or 0)
        except (TypeError, ValueError):
            tenant_id = 0
        tenant_row = engine.get_tenant(conn, tenant_id)
        tser = serializers.tenant_ser(tenant_row)
        if tenant_row["status"] == "suspended" or not tser["services"].get("customer_app"):
            err(403, "التسجيل الذاتي غير متاح لهذا النشاط حالياً")
        name = body_str(body, "name", "الاسم")
        phone = normalize_phone(body_str(body, "phone", "رقم الجوال"))
        if not is_valid_phone(phone):
            err(400, "رقم الجوال غير صحيح")
        password = str(body.get("password") or "")
        if len(password) < 8:
            err(400, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
        with db.write_tx(conn):
            result = engine.create_customer(
                conn, tenant_row, {"name": name, "phone": phone}, actor="تسجيل ذاتي", welcome=True
            )
            cid = result["customer"]["id"]
            conn.execute(
                "UPDATE customers SET pass_hash=? WHERE id=?",
                (security.hash_password(password), cid),
            )
            token = create_session(
                conn, "customer", customer_id=cid, tenant_id=tenant_id,
                days=30 if body.get("rememberMe") else SESSION_DAYS,
            )
        sess = authenticate(conn, {"Authorization": "Bearer " + token})
        return 201, {"token": token, "me": me_payload(conn, sess)}

    if parts == ["api", "customer", "set-password"] and method == "POST":
        phone = normalize_phone(body_str(body, "phone", "رقم الجوال"))
        membership = body_str(body, "membership", "رقم العضوية").upper()
        password = str(body.get("newPassword") or "")
        if len(password) < 8:
            err(400, "كلمة المرور يجب أن تكون 8 أحرف على الأقل")
        row = conn.execute(
            "SELECT c.*, t.status tenant_status, t.services_json FROM customers c "
            "JOIN tenants t ON t.id=c.tenant_id WHERE lower(c.membership)=lower(?)",
            (membership,),
        ).fetchone()
        if row is None:
            err(404, "رقم العضوية غير موجود")
        if normalize_phone(row["phone"]) != phone:
            err(400, "رقم الجوال لا يطابق رقم العضوية هذا")
        if not row["active"]:
            err(403, "حساب العضوية معطّل من النشاط")
        tser = serializers.tenant_ser(engine.get_tenant(conn, row["tenant_id"]))
        if row["tenant_status"] == "suspended" or not tser["services"].get("customer_app"):
            err(403, "تطبيق العميل موقوف من الإدارة لهذا النشاط")
        if row["pass_hash"]:
            err(400, "هذا الحساب لديه كلمة مرور بالفعل — سجّل دخوله مباشرة")
        with db.write_tx(conn):
            conn.execute(
                "UPDATE customers SET pass_hash=? WHERE id=?",
                (security.hash_password(password), row["id"]),
            )
            engine.audit(conn, row["tenant_id"], row["name"], "تفعيل كلمة مرور عميل", row["membership"])
            token = create_session(
                conn, "customer", customer_id=row["id"], tenant_id=row["tenant_id"],
                days=30 if body.get("rememberMe") else SESSION_DAYS,
            )
        sess = authenticate(conn, {"Authorization": "Bearer " + token})
        return 200, {"token": token, "me": me_payload(conn, sess)}

    if parts == ["api", "auth", "customer-password"] and method == "POST":
        phone = normalize_phone(body_str(body, "phone", "رقم الجوال"))
        password = str(body.get("password") or "")
        if not password:
            err(400, "كلمة المرور مطلوبة")
        digits = "".join(c for c in phone if c.isdigit())
        rows = conn.execute(
            "SELECT c.* FROM customers c WHERE c.active=1 AND c.phone LIKE ?",
            ("%" + digits[-9:],),
        ).fetchall()
        candidates = [r for r in rows if normalize_phone(r["phone"]) == phone]
        if not candidates:
            err(404, "رقم الجوال غير مسجل — أنشئ حساباً جديداً من تبويب إنشاء الحساب")
        matched, has_unset = None, False
        for c in candidates:
            tser = serializers.tenant_ser(engine.get_tenant(conn, c["tenant_id"]))
            if tser["status"] == "suspended" or not tser["services"].get("customer_app"):
                continue
            if not c["pass_hash"]:
                has_unset = True
                continue
            if security.verify_password(password, c["pass_hash"]):
                matched = c
                break
        if matched is None:
            if has_unset:
                err(401, "هذا الحساب لم يُفعّل كلمة مرور بعد — فعّلها أولاً برقم العضوية", code="password_not_set")
            err(401, "بيانات الدخول غير صحيحة")
        with db.write_tx(conn):
            token = create_session(
                conn, "customer", customer_id=matched["id"], tenant_id=matched["tenant_id"],
                days=30 if body.get("rememberMe") else SESSION_DAYS,
            )
        sess = authenticate(conn, {"Authorization": "Bearer " + token})
        return 200, {"token": token, "me": me_payload(conn, sess)}

    if parts == ["api", "auth", "logout"] and method == "POST":
        require(session)
        with db.write_tx(conn):
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (session["token_hash"],))
        return 200, {"ok": True}

    if parts == ["api", "me"] and method == "GET":
        require(session)
        return 200, me_payload(conn, session)

    # كل ما بعد هنا يتطلب جلسة
    require(session)
    kind = session["kind"]

    # ================== ENGINEER ==================
    if kind == "engineer":
        return _engineer_routes(conn, method, parts, query, body, session)

    # ================== MANAGER ==================
    if kind == "manager":
        return _manager_routes(conn, method, parts, query, body, session)

    # ================== CUSTOMER ==================
    return _customer_routes(conn, method, parts, query, body, session)


def _secrets_compare(a, b):
    import hmac

    return hmac.compare_digest(str(a), str(b))


# ---------------------------------------------------------------- engineer
def _engineer_routes(conn, method, parts, query, body, session):
    user = current_user(conn, session)
    actor = user["name"]

    if parts == ["api", "engineer", "overview"] and method == "GET":
        tenants = conn.execute("SELECT * FROM tenants ORDER BY id").fetchall()
        total_customers = conn.execute("SELECT COUNT(*) c FROM customers").fetchone()["c"]
        total_users = conn.execute(
            "SELECT COUNT(*) c FROM users WHERE role!='engineer'"
        ).fetchone()["c"]
        selected_id = q1(query, "tenantId")
        selected = None
        if selected_id:
            try:
                selected = engine.get_tenant(conn, int(selected_id))
            except (ValueError, ApiError):
                selected = None
        per_tenant = []
        for t in tenants:
            per_tenant.append(
                {
                    "tenant": serializers.tenant_ser(t),
                    "customers": conn.execute(
                        "SELECT COUNT(*) c FROM customers WHERE tenant_id=?", (t["id"],)
                    ).fetchone()["c"],
                    "staff": conn.execute(
                        "SELECT COUNT(*) c FROM users WHERE tenant_id=?", (t["id"],)
                    ).fetchone()["c"],
                    "pointsLiability": clean_number(
                        conn.execute(
                            "SELECT COALESCE(SUM(points),0) s FROM customers WHERE tenant_id=?",
                            (t["id"],),
                        ).fetchone()["s"]
                    ),
                }
            )
        recent_audit = conn.execute(
            "SELECT a.*, t.name tenant_name FROM audit a LEFT JOIN tenants t ON t.id=a.tenant_id "
            "ORDER BY a.id DESC LIMIT 8"
        ).fetchall()
        return 200, {
            "tenantsTotal": len(tenants),
            "tenantsActive": sum(1 for t in tenants if t["status"] == "active"),
            "tenantsTrial": sum(1 for t in tenants if t["status"] == "trial"),
            "tenantsSuspended": sum(1 for t in tenants if t["status"] == "suspended"),
            "customersTotal": total_customers,
            "staffTotal": total_users,
            "perTenant": per_tenant,
            "selectedTenant": serializers.tenant_ser(selected) if selected else None,
            "recentAudit": [serializers.audit_ser(r) for r in recent_audit],
        }

    if parts == ["api", "tenants"] and method == "GET":
        rows = conn.execute("SELECT * FROM tenants ORDER BY id").fetchall()
        return 200, {"items": [serializers.tenant_ser(r) for r in rows]}

    if parts == ["api", "tenants"] and method == "POST":
        name = body_str(body, "name", "اسم النشاط")
        type_key = str(body.get("type") or "general")
        if type_key not in constants.PRESETS:
            err(400, "نوع نشاط غير صالح")
        plan = str(body.get("plan") or "basic")
        if plan not in constants.PLANS:
            err(400, "باقة غير صالحة")
        mgr_name = body_str(body, "managerName", "اسم المدير")
        mgr_email = body_str(body, "managerEmail", "بريد المدير").lower()
        mgr_pass = str(body.get("managerPassword") or "123456")
        if len(mgr_pass) < 6:
            err(400, "كلمة مرور المدير يجب أن تكون 6 أحرف على الأقل")
        if conn.execute("SELECT id FROM users WHERE email=?", (mgr_email,)).fetchone():
            err(400, "بريد المدير مستخدم من قبل")
        try:
            percent = float(body.get("percent", 2))
        except (TypeError, ValueError):
            err(400, "نسبة النقاط غير صحيحة")
        if percent < 0 or percent > 100:
            err(400, "نسبة النقاط بين 0 و100")
        currency = str(body.get("currency") or "ر.س").strip() or "ر.س"
        with db.write_tx(conn):
            cur = conn.execute(
                "INSERT INTO tenants(name,type,plan,status,currency,theme_json,services_json,points_json,stamps_json,created_at)"
                " VALUES(?,?,?,'trial',?,?,?,?,?,?)",
                (
                    name, type_key, plan, currency,
                    json.dumps(constants.default_theme(type_key, name), ensure_ascii=False),
                    json.dumps(constants.default_services(), ensure_ascii=False),
                    json.dumps(constants.default_points(percent), ensure_ascii=False),
                    json.dumps(constants.default_stamps(), ensure_ascii=False),
                    now_iso(),
                ),
            )
            tid = cur.lastrowid
            conn.execute(
                "UPDATE tenants SET code_prefix=? WHERE id=?",
                (db.make_prefix(conn, type_key, tid, exclude_id=tid), tid),
            )
            conn.execute(
                "INSERT INTO users(tenant_id,name,email,pass_hash,role,active,perms_json,created_at)"
                " VALUES(?,?,?,?,?,1,?,?)",
                (tid, mgr_name, mgr_email, security.hash_password(mgr_pass), "manager",
                 json.dumps(constants.ALL_PERMS, ensure_ascii=False), now_iso()),
            )
            conn.execute(
                "INSERT INTO tiers(tenant_id,name,min_points,mult,benefits) VALUES(?,?,?,?,?)",
                (tid, "أساسي", 0, 1, "اكتساب أساسي"),
            )
            engine.audit(conn, tid, actor, "إنشاء نشاط", name)
        row = engine.get_tenant(conn, tid)
        return 201, {"tenant": serializers.tenant_ser(row)}

    # /api/tenants/{id}[/services|/identity]
    m = re.match(r"^/api/tenants/(\d+)(?:/(services|identity))?$", "/".join([""] + parts))
    if m:
        tid = int(m.group(1))
        sub = m.group(2)
        tenant_row = engine.get_tenant(conn, tid)
        if method == "PATCH" and sub is None:
            return 200, {"tenant": _patch_tenant(conn, tenant_row, body, actor)}
        if method == "PATCH" and sub == "services":
            services = serializers._loads(tenant_row["services_json"], {})
            incoming = body.get("services")
            if isinstance(incoming, dict):
                for k, v in incoming.items():
                    if k in constants.SERVICES:
                        services[k] = bool(v)
            elif body.get("key") in constants.SERVICES:
                services[body["key"]] = bool(body.get("value"))
            else:
                err(400, "بيانات خدمات غير صحيحة")
            with db.write_tx(conn):
                conn.execute(
                    "UPDATE tenants SET services_json=? WHERE id=?",
                    (json.dumps(services, ensure_ascii=False), tid),
                )
                engine.audit(conn, tid, actor, "تحديث خدمات", tenant_row["name"])
            return 200, {"tenant": serializers.tenant_ser(engine.get_tenant(conn, tid))}
        if method == "PATCH" and sub == "identity":
            theme = body.get("theme") if isinstance(body.get("theme"), dict) else {}
            name = str(body.get("name") or theme.get("brandName") or tenant_row["name"]).strip()
            type_key = str(body.get("type") or tenant_row["type"])
            if type_key not in constants.PRESETS:
                err(400, "نوع نشاط غير صالح")
            currency = str(body.get("currency") or tenant_row["currency"]).strip() or tenant_row["currency"]
            merged_theme = serializers._loads(tenant_row["theme_json"], {})
            for k in ("logo", "brand", "brand2", "template", "sidebar", "bg", "radius", "density", "font"):
                if k in theme:
                    merged_theme[k] = theme[k]
            merged_theme["brandName"] = name
            with db.write_tx(conn):
                conn.execute(
                    "UPDATE tenants SET name=?, type=?, currency=?, theme_json=? WHERE id=?",
                    (name, type_key, currency, json.dumps(merged_theme, ensure_ascii=False), tid),
                )
                engine.audit(conn, tid, actor, "تعديل هوية نشاط", name)
            return 200, {"tenant": serializers.tenant_ser(engine.get_tenant(conn, tid))}

    # ---- staff (engineer administered, tenant-scoped by query/body)
    if parts == ["api", "staff"] and method == "GET":
        tid = q1(query, "tenantId")
        if not tid:
            err(400, "حدد النشاط")
        rows = conn.execute(
            "SELECT * FROM users WHERE tenant_id=? AND role!='engineer' ORDER BY id", (int(tid),)
        ).fetchall()
        return 200, {"items": [serializers.user_ser(r) for r in rows]}

    if parts == ["api", "staff"] and method == "POST":
        tid = int(body.get("tenantId") or err(400, "حدد النشاط"))
        tenant_row = engine.get_tenant(conn, tid)
        return 201, {"user": _create_staff(conn, tenant_row, body, actor)}

    m = re.match(r"^/api/staff/(\d+)(?:/(reset-password))?$", "/".join([""] + parts))
    if m:
        uid = int(m.group(1))
        sub = m.group(2)
        row = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if row is None or row["role"] == "engineer":
            err(404, "الموظف غير موجود")
        if method == "PATCH" and sub is None:
            return 200, {"user": _patch_staff(conn, row, body, actor)}
        if method == "DELETE" and sub is None:
            managers = conn.execute(
                "SELECT COUNT(*) c FROM users WHERE tenant_id=? AND role='manager' AND active=1",
                (row["tenant_id"],),
            ).fetchone()["c"]
            if row["role"] == "manager" and managers <= 1:
                err(400, "لا يمكن حذف آخر مدير مفعّل في النشاط")
            with db.write_tx(conn):
                conn.execute("DELETE FROM users WHERE id=?", (uid,))
                conn.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
                engine.audit(conn, row["tenant_id"], actor, "حذف موظف", row["name"])
            return 200, {"ok": True}
        if method == "POST" and sub == "reset-password":
            password = str(body.get("password") or "")
            if len(password) < 6:
                err(400, "كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل")
            with db.write_tx(conn):
                conn.execute(
                    "UPDATE users SET pass_hash=? WHERE id=?",
                    (security.hash_password(password), uid),
                )
                engine.audit(conn, row["tenant_id"], actor, "إعادة تعيين كلمة مرور", row["name"])
            return 200, {"ok": True}

    if parts == ["api", "audit"] and method == "GET":
        q = str(q1(query, "q", "") or "")
        tid = q1(query, "tenantId", "all")
        limit = min(int(q1(query, "limit", 100) or 100), 500)
        sql = (
            "SELECT a.*, t.name tenant_name FROM audit a LEFT JOIN tenants t ON t.id=a.tenant_id "
            "WHERE 1=1"
        )
        params = []
        if tid not in (None, "all", ""):
            sql += " AND a.tenant_id=?"
            params.append(int(tid))
        if q:
            sql += " AND (a.action LIKE ? OR a.details LIKE ? OR a.actor LIKE ?)"
            params += ["%{}%".format(q)] * 3
        sql += " ORDER BY a.id DESC LIMIT ?"
        params.append(limit)
        rows = conn.execute(sql, params).fetchall()
        tenants = conn.execute("SELECT id,name FROM tenants ORDER BY id").fetchall()
        return 200, {
            "items": [serializers.audit_ser(r) for r in rows],
            "tenants": [{"id": t["id"], "name": t["name"]} for t in tenants],
        }

    if parts == ["api", "backup", "export"] and method == "GET":
        data = {}
        for table in ("tenants", "users", "customers", "point_batches", "tiers", "rewards",
                      "campaigns", "transactions", "redemptions", "notifications", "audit"):
            rows = conn.execute("SELECT * FROM {}".format(table)).fetchall()
            data[table] = [dict(r) for r in rows]
        engine.audit(conn, None, actor, "تصدير نسخة احتياطية", "export JSON")
        conn.commit()
        return 200, {"exportedAt": now_iso(), "schemaVersion": 1, "tables": data}

    if parts == ["api", "backup", "import"] and method == "POST":
        tables = (body.get("tables") or body.get("data") or {}).get("tables") if isinstance(body.get("data"), dict) else None
        if tables is None and isinstance(body.get("tables"), dict):
            tables = body["tables"]
        if not isinstance(tables, dict):
            err(400, "ملف النسخة الاحتياطية غير صالح")
        _import_backup(conn, tables, actor)
        return 200, {"ok": True}

    if parts == ["api", "backup", "reset-seed"] and method == "POST":
        with db.write_tx(conn):
            db.reset_seed(conn)
            engine.audit(conn, None, actor, "تصفير البيانات التجريبية", "reset-seed")
        return 200, {"ok": True}

    err(404, "المسار غير موجود")


def _patch_tenant(conn, tenant_row, body, actor):
    name = str(body.get("name") or tenant_row["name"]).strip()
    type_key = str(body.get("type") or tenant_row["type"])
    if type_key not in constants.PRESETS:
        err(400, "نوع نشاط غير صالح")
    plan = str(body.get("plan") or tenant_row["plan"])
    if plan not in constants.PLANS:
        err(400, "باقة غير صالحة")
    status = str(body.get("status") or tenant_row["status"])
    if status not in ("active", "trial", "suspended"):
        err(400, "حالة اشتراك غير صالحة")
    currency = str(body.get("currency") or tenant_row["currency"]).strip() or tenant_row["currency"]
    with db.write_tx(conn):
        conn.execute(
            "UPDATE tenants SET name=?,type=?,plan=?,status=?,currency=? WHERE id=?",
            (name, type_key, plan, status, currency, tenant_row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "تعديل نشاط", name)
    return serializers.tenant_ser(engine.get_tenant(conn, tenant_row["id"]))


def _clean_perms(body):
    perms = {}
    src = body.get("perms") if isinstance(body.get("perms"), dict) else {}
    for k in constants.PERM_KEYS:
        perms[k] = 1 if src.get(k, False) else 0
    return perms


def _create_staff(conn, tenant_row, body, actor):
    name = body_str(body, "name", "الاسم")
    email = body_str(body, "email", "البريد").lower()
    role = str(body.get("role") or "staff")
    if role not in ("manager", "staff"):
        err(400, "دور غير صالح")
    password = str(body.get("password") or "123456")
    if len(password) < 6:
        err(400, "كلمة المرور يجب أن تكون 6 أحرف على الأقل")
    if conn.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone():
        err(400, "البريد مستخدم من قبل")
    count = conn.execute(
        "SELECT COUNT(*) c FROM users WHERE tenant_id=?", (tenant_row["id"],)
    ).fetchone()["c"]
    limit = constants.PLANS[tenant_row["plan"]]["staff"]
    if count >= limit:
        err(400, "بلغت حد موظفي الباقة ({})".format(limit))
    with db.write_tx(conn):
        cur = conn.execute(
            "INSERT INTO users(tenant_id,name,email,pass_hash,role,active,perms_json,created_at)"
            " VALUES(?,?,?,?,?,1,?,?)",
            (tenant_row["id"], name, email, security.hash_password(password), role,
             json.dumps(_clean_perms(body), ensure_ascii=False), now_iso()),
        )
        engine.audit(conn, tenant_row["id"], actor, "إضافة موظف", name)
    row = conn.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone()
    return serializers.user_ser(row)


def _patch_staff(conn, row, body, actor):
    name = str(body.get("name") or row["name"]).strip()
    email = str(body.get("email") or row["email"]).strip().lower()
    role = str(body.get("role") or row["role"])
    if role not in ("manager", "staff"):
        err(400, "دور غير صالح")
    dup = conn.execute(
        "SELECT id FROM users WHERE email=? AND id!=?", (email, row["id"])
    ).fetchone()
    if dup:
        err(400, "البريد مستخدم من قبل")
    active = row["active"]
    if "active" in body:
        active = 1 if body["active"] else 0
    perms = _clean_perms(body) if isinstance(body.get("perms"), dict) else serializers._loads(row["perms_json"], {})
    with db.write_tx(conn):
        conn.execute(
            "UPDATE users SET name=?,email=?,role=?,active=?,perms_json=? WHERE id=?",
            (name, email, role, active, json.dumps(perms, ensure_ascii=False), row["id"]),
        )
        if not active:
            conn.execute("DELETE FROM sessions WHERE user_id=?", (row["id"],))
        engine.audit(conn, row["tenant_id"], actor, "تعديل موظف", name)
    return serializers.user_ser(
        conn.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()
    )


def _import_backup(conn, tables, actor):
    allowed = {
        "tenants": ["id", "name", "type", "plan", "status", "currency", "code_prefix", "theme_json",
                    "services_json", "points_json", "stamps_json", "created_at"],
        "users": ["id", "tenant_id", "name", "email", "pass_hash", "role", "active",
                  "perms_json", "created_at"],
        "customers": ["id", "tenant_id", "name", "phone", "membership", "points", "stamps",
                      "lifetime", "spent", "visits", "active", "created_at"],
        "point_batches": ["id", "customer_id", "tx_id", "remaining", "expires_at", "created_at"],
        "tiers": ["id", "tenant_id", "name", "min_points", "mult", "benefits"],
        "rewards": ["id", "tenant_id", "name", "description", "mode", "cost", "benefit_type",
                    "benefit_value", "unit", "validity_days", "stock", "active"],
        "campaigns": ["id", "tenant_id", "name", "bonus_percent", "starts_at", "ends_at", "active"],
        "transactions": ["id", "tenant_id", "customer_id", "kind", "amount", "points", "stamps",
                         "invoice", "note", "status", "batch_id", "staff_id", "created_at"],
        "redemptions": ["id", "tenant_id", "customer_id", "reward_id", "code", "status",
                        "expires_at", "used_at", "used_by", "created_at"],
        "notifications": ["id", "tenant_id", "customer_id", "title", "body", "is_read", "created_at"],
        "audit": ["id", "tenant_id", "actor", "action", "details", "created_at"],
    }
    order = ["tenants", "users", "customers", "point_batches", "tiers", "rewards",
             "campaigns", "transactions", "redemptions", "notifications", "audit"]
    with db.write_tx(conn):
        conn.execute("PRAGMA foreign_keys=OFF")
        for t in reversed(order):
            conn.execute("DELETE FROM {}".format(t))
        conn.execute("DELETE FROM sessions")
        conn.execute("DELETE FROM otps")
        for t in order:
            cols = allowed[t]
            for row in tables.get(t, []):
                if not isinstance(row, dict):
                    continue
                vals = [row.get(c) for c in cols]
                conn.execute(
                    "INSERT INTO {}({}) VALUES({})".format(
                        t, ",".join(cols), ",".join("?" * len(cols))
                    ),
                    vals,
                )
        conn.execute("PRAGMA foreign_keys=ON")
        engine.audit(conn, None, actor, "استيراد نسخة احتياطية", "import JSON")


# ---------------------------------------------------------------- manager
def _manager_routes(conn, method, parts, query, body, session):
    user = current_user(conn, session)
    actor = user["name"]
    tenant_row = engine.get_tenant(conn, session["tenant_id"])

    if parts == ["api", "manager", "dashboard"] and method == "GET":
        with db.write_tx(conn):
            engine.sweep_all(conn, tenant_row["id"])
        tenant_row = engine.get_tenant(conn, tenant_row["id"])
        report = engine.report_data(conn, tenant_row, q1(query, "range", "30"))
        recent = conn.execute(
            "SELECT t.*, c.name customer_name FROM transactions t JOIN customers c ON c.id=t.customer_id "
            "WHERE t.tenant_id=? ORDER BY t.id DESC LIMIT 8",
            (tenant_row["id"],),
        ).fetchall()
        campaigns = conn.execute(
            "SELECT * FROM campaigns WHERE tenant_id=? ORDER BY id DESC", (tenant_row["id"],)
        ).fetchall()
        available_red = conn.execute(
            "SELECT COUNT(*) c FROM redemptions WHERE tenant_id=? AND status='available'",
            (tenant_row["id"],),
        ).fetchone()["c"]
        return 200, {
            "tenant": serializers.tenant_ser(tenant_row),
            "report": report,
            "recentTx": [serializers.tx_ser(r) for r in recent],
            "campaignsActive": sum(
                1 for c in campaigns if serializers.campaign_ser(c)["status"] == "current"
            ),
            "redemptionsAvailable": available_red,
            "customersCount": conn.execute(
                "SELECT COUNT(*) c FROM customers WHERE tenant_id=?", (tenant_row["id"],)
            ).fetchone()["c"],
            "customersActive": conn.execute(
                "SELECT COUNT(*) c FROM customers WHERE tenant_id=? AND active=1",
                (tenant_row["id"],),
            ).fetchone()["c"],
            "stampsTotal": conn.execute(
                "SELECT COALESCE(SUM(stamps),0) s FROM customers WHERE tenant_id=? AND active=1",
                (tenant_row["id"],),
            ).fetchone()["s"],
        }

    if parts == ["api", "customers"] and method == "GET":
        q = str(q1(query, "q", "") or "").strip()
        page = max(int(q1(query, "page", 1) or 1), 1)
        page_size = min(max(int(q1(query, "pageSize", 8) or 8), 1), 100)
        rows = conn.execute(
            "SELECT * FROM customers WHERE tenant_id=? ORDER BY id", (tenant_row["id"],)
        ).fetchall()
        if q:
            qn = _normalize_ar(q)
            rows = [
                r for r in rows
                if qn in _normalize_ar(r["name"])
                or q in r["phone"]
                or q.lower() in r["membership"].lower()
            ]
        total = len(rows)
        pages = max((total + page_size - 1) // page_size, 1)
        page = min(page, pages)
        chunk = rows[(page - 1) * page_size: page * page_size]
        return 200, {
            "items": [engine.customer_ser(conn, r) for r in chunk],
            "total": total, "page": page, "pages": pages, "pageSize": page_size,
        }

    if parts == ["api", "customers"] and method == "POST":
        require_perm(user, "earn")
        with db.write_tx(conn):
            result = engine.create_customer(conn, tenant_row, body, actor=actor, welcome=True)
        return 201, result

    if parts == ["api", "customers", "import"] and method == "POST":
        require_manager_role(user)
        with db.write_tx(conn):
            result = engine.import_customers(conn, tenant_row, body.get("rows"), actor=actor)
        return 200, result

    if parts == ["api", "customers", "scan"] and method == "POST":
        code = str(body.get("code") or "").strip()
        if not code:
            err(400, "أدخل رمز البطاقة أو الجائزة")
        engine.sweep_all(conn, tenant_row["id"])
        conn.commit()
        upper_code = code.upper()
        if upper_code.startswith("RWD-"):
            red_row = conn.execute(
                "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
                "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id "
                "WHERE r.tenant_id=? AND r.code=?",
                (tenant_row["id"], upper_code),
            ).fetchone()
            if red_row is None:
                err(404, "رمز الجائزة {} غير موجود في نشاطك".format(upper_code))
            cust_row = engine.get_customer(conn, red_row["customer_id"], tenant_row["id"])
            return 200, {
                "kind": "redemption",
                "redemption": serializers.redemption_ser(red_row),
                "customer": engine.customer_ser(conn, cust_row, with_batches=True),
            }
        norm_phone = normalize_phone(code)
        row = conn.execute(
            "SELECT * FROM customers WHERE tenant_id=? AND (upper(membership)=? OR phone=?)",
            (tenant_row["id"], upper_code, norm_phone),
        ).fetchone()
        if row is None:
            scanned_prefix = upper_code.split("-")[0] if "-" in upper_code else ""
            tenant_prefix = (tenant_row["code_prefix"] or "").upper()
            if scanned_prefix and tenant_prefix and scanned_prefix != tenant_prefix:
                err(
                    404,
                    "هذه البطاقة ({}) تتبع نشاطاً آخر — بطاقات «{}» تبدأ بـ {}-".format(
                        scanned_prefix, tenant_row["name"], tenant_prefix
                    ),
                )
            err(404, "لا يوجد عميل بالرقم {} في نشاطك".format(code))
        return 200, {"kind": "customer", "customer": engine.customer_ser(conn, row, with_batches=True)}

    if parts == ["api", "operations", "earn"] and method == "POST":
        require_perm(user, "earn")
        cust = engine.get_customer(conn, parse_int(body.get("customerId"), "العميل"), tenant_row["id"])
        _require_active_customer(cust)
        with db.write_tx(conn):
            return 201, engine.earn_purchase(
                conn, tenant_row, cust, body, actor=actor, staff_id=user["id"]
            )

    if parts == ["api", "operations", "pay"] and method == "POST":
        require_perm(user, "redeem")
        cust = engine.get_customer(conn, parse_int(body.get("customerId"), "العميل"), tenant_row["id"])
        _require_active_customer(cust)
        with db.write_tx(conn):
            return 201, engine.pay_with_points(
                conn, tenant_row, cust, body, actor=actor, staff_id=user["id"]
            )

    if parts == ["api", "operations", "adjust"] and method == "POST":
        require_perm(user, "adjust")
        cust = engine.get_customer(conn, parse_int(body.get("customerId"), "العميل"), tenant_row["id"])
        with db.write_tx(conn):
            return 200, {"customer": engine.adjust_balance(
                conn, tenant_row, cust, body, actor=actor, staff_id=user["id"]
            )}

    if parts == ["api", "operations", "reverse"] and method == "POST":
        require_perm(user, "reverse")
        with db.write_tx(conn):
            return 200, engine.reverse_transaction(
                conn, tenant_row, parse_int(body.get("txId"), "العملية"), actor=actor, staff_id=user["id"]
            )

    if parts == ["api", "operations", "preview"] and method == "POST":
        # معاينة احتساب للواجهة (الخادم مرجع نهائي عند الحفظ)
        cust = engine.get_customer(conn, parse_int(body.get("customerId"), "العميل"), tenant_row["id"])
        try:
            amount = float(body.get("amount") or 0)
        except (TypeError, ValueError):
            amount = 0.0
        points, campaign, mult = engine.calc_points_detail(conn, tenant_row, cust, amount)
        t = serializers.tenant_ser(tenant_row)
        stamps_gain = int(t["stamps"].get("per", 1)) if amount >= float(t["stamps"].get("min", 0)) and t["services"].get("stamps") else 0
        return 200, {
            "points": points,
            "stamps": stamps_gain,
            "campaign": campaign["name"] if campaign else None,
            "tierMult": clean_number(mult),
            "tierName": (dict(engine.tier_of(conn, cust))["name"] if engine.tier_of(conn, cust) else None),
        }

    # customers/{id}
    m = re.match(r"^/api/customers/(\d+)$", "/".join([""] + parts))
    if m:
        cid = int(m.group(1))
        cust = engine.get_customer(conn, cid, tenant_row["id"])
        if method == "GET":
            engine.sweep_all(conn, tenant_row["id"], cust)
            conn.commit()
            cust = engine.get_customer(conn, cid, tenant_row["id"])
            txs = conn.execute(
                "SELECT t.*, c.name customer_name FROM transactions t JOIN customers c ON c.id=t.customer_id "
                "WHERE t.customer_id=? ORDER BY t.id DESC LIMIT 30",
                (cid,),
            ).fetchall()
            reds = conn.execute(
                "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
                "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id "
                "WHERE r.customer_id=? ORDER BY r.id DESC LIMIT 20",
                (cid,),
            ).fetchall()
            _, campaign, mult = engine.calc_points_detail(conn, tenant_row, cust, 100)
            return 200, {
                "customer": engine.customer_ser(conn, cust, with_batches=True),
                "transactions": [serializers.tx_ser(r) for r in txs],
                "redemptions": [serializers.redemption_ser(r) for r in reds],
                "activeCampaign": serializers.campaign_ser(campaign) if campaign else None,
            }
        if method == "PATCH":
            require_manager_role(user)
            name = str(body.get("name") or cust["name"]).strip()
            phone = normalize_phone(body.get("phone") or cust["phone"])
            if not is_valid_phone(phone):
                err(400, "رقم الجوال غير صحيح")
            dup = conn.execute(
                "SELECT id FROM customers WHERE tenant_id=? AND phone=? AND id!=?",
                (tenant_row["id"], phone, cid),
            ).fetchone()
            if dup:
                err(400, "الجوال مسجل لعميل آخر في نشاطك")
            active = 1 if body.get("active", bool(cust["active"])) else 0
            with db.write_tx(conn):
                conn.execute(
                    "UPDATE customers SET name=?,phone=?,active=? WHERE id=?",
                    (name, phone, active, cid),
                )
                engine.audit(conn, tenant_row["id"], actor, "تعديل عميل", name)
            return 200, {"customer": engine.customer_ser(
                conn, engine.get_customer(conn, cid, tenant_row["id"])
            )}

    if parts == ["api", "rewards"] and method == "GET":
        rows = conn.execute(
            "SELECT r.*, (SELECT COUNT(*) FROM redemptions x WHERE x.reward_id=r.id) used_count "
            "FROM rewards r WHERE r.tenant_id=? ORDER BY r.id",
            (tenant_row["id"],),
        ).fetchall()
        return 200, {"items": [serializers.reward_ser(r) for r in rows]}

    if parts == ["api", "rewards"] and method == "POST":
        require_manager_role(user)
        with db.write_tx(conn):
            return 201, {"reward": _save_reward(conn, tenant_row, None, body, actor)}

    m = re.match(r"^/api/rewards/(\d+)$", "/".join([""] + parts))
    if m:
        rid = int(m.group(1))
        row = conn.execute(
            "SELECT * FROM rewards WHERE id=? AND tenant_id=?", (rid, tenant_row["id"])
        ).fetchone()
        if row is None:
            err(404, "الجائزة غير موجودة")
        if method == "PATCH":
            require_manager_role(user)
            with db.write_tx(conn):
                return 200, {"reward": _save_reward(conn, tenant_row, row, body, actor)}
        if method == "DELETE":
            require_manager_role(user)
            used = conn.execute(
                "SELECT COUNT(*) c FROM redemptions WHERE reward_id=?", (rid,)
            ).fetchone()["c"]
            if used:
                err(400, "لا يمكن حذف جائزة لها استبدالات — عطّلها بدلاً من ذلك")
            with db.write_tx(conn):
                conn.execute("DELETE FROM rewards WHERE id=?", (rid,))
                engine.audit(conn, tenant_row["id"], actor, "حذف جائزة", row["name"])
            return 200, {"ok": True}

    if parts == ["api", "redemptions"] and method == "POST":
        require_perm(user, "redeem")
        cust = engine.get_customer(conn, parse_int(body.get("customerId"), "العميل"), tenant_row["id"])
        _require_active_customer(cust)
        reward = conn.execute(
            "SELECT * FROM rewards WHERE id=? AND tenant_id=?",
            (parse_int(body.get("rewardId"), "الجائزة"), tenant_row["id"]),
        ).fetchone()
        if reward is None:
            err(404, "الجائزة غير موجودة")
        with db.write_tx(conn):
            redemption = engine.redeem_reward(
                conn, tenant_row, cust, reward, actor=actor, staff_id=user["id"]
            )
        return 201, {"redemption": redemption}

    if parts == ["api", "redemptions", "verify"] and method == "POST":
        require_perm(user, "redeem")
        with db.write_tx(conn):
            redemption = engine.verify_redemption(conn, tenant_row, body.get("code"), actor=actor)
        return 200, {"redemption": redemption}

    if parts == ["api", "redemptions"] and method == "GET":
        engine.sweep_redemptions(conn, tenant_row["id"])
        conn.commit()
        rows = conn.execute(
            "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
            "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id "
            "WHERE r.tenant_id=? ORDER BY r.id DESC LIMIT 50",
            (tenant_row["id"],),
        ).fetchall()
        return 200, {"items": [serializers.redemption_ser(r) for r in rows]}

    if parts == ["api", "settings", "points"] and method == "GET":
        return 200, {"points": serializers.tenant_ser(tenant_row)["points"]}

    if parts == ["api", "settings", "points"] and method == "PATCH":
        require_manager_role(user)
        return 200, {"tenant": _patch_points(conn, tenant_row, body, actor)}

    if parts == ["api", "settings", "stamps"] and method == "GET":
        return 200, {"stamps": serializers.tenant_ser(tenant_row)["stamps"]}

    if parts == ["api", "settings", "stamps"] and method == "PATCH":
        require_manager_role(user)
        return 200, {"tenant": _patch_stamps(conn, tenant_row, body, actor)}

    if parts == ["api", "tiers"] and method == "GET":
        rows = conn.execute(
            "SELECT * FROM tiers WHERE tenant_id=? ORDER BY min_points", (tenant_row["id"],)
        ).fetchall()
        return 200, {"items": [serializers.tier_ser(r) for r in rows]}

    if parts == ["api", "tiers"] and method == "POST":
        require_manager_role(user)
        with db.write_tx(conn):
            return 201, {"tier": _save_tier(conn, tenant_row, None, body, actor)}

    m = re.match(r"^/api/tiers/(\d+)$", "/".join([""] + parts))
    if m:
        tid_ = int(m.group(1))
        row = conn.execute(
            "SELECT * FROM tiers WHERE id=? AND tenant_id=?", (tid_, tenant_row["id"])
        ).fetchone()
        if row is None:
            err(404, "المستوى غير موجود")
        if method == "PATCH":
            require_manager_role(user)
            with db.write_tx(conn):
                return 200, {"tier": _save_tier(conn, tenant_row, row, body, actor)}
        if method == "DELETE":
            require_manager_role(user)
            count = conn.execute(
                "SELECT COUNT(*) c FROM tiers WHERE tenant_id=?", (tenant_row["id"],)
            ).fetchone()["c"]
            if count <= 1:
                err(400, "يجب بقاء مستوى واحد على الأقل")
            with db.write_tx(conn):
                conn.execute("DELETE FROM tiers WHERE id=?", (tid_,))
                engine.audit(conn, tenant_row["id"], actor, "حذف مستوى", row["name"])
            return 200, {"ok": True}

    if parts == ["api", "campaigns"] and method == "GET":
        _require_campaigns(tenant_row)
        rows = conn.execute(
            "SELECT * FROM campaigns WHERE tenant_id=? ORDER BY id DESC", (tenant_row["id"],)
        ).fetchall()
        return 200, {"items": [serializers.campaign_ser(r) for r in rows]}

    if parts == ["api", "campaigns"] and method == "POST":
        require_manager_role(user)
        _require_campaigns(tenant_row)
        with db.write_tx(conn):
            return 201, {"campaign": _save_campaign(conn, tenant_row, None, body, actor)}

    m = re.match(r"^/api/campaigns/(\d+)$", "/".join([""] + parts))
    if m:
        _require_campaigns(tenant_row)
        cid = int(m.group(1))
        row = conn.execute(
            "SELECT * FROM campaigns WHERE id=? AND tenant_id=?", (cid, tenant_row["id"])
        ).fetchone()
        if row is None:
            err(404, "الحملة غير موجودة")
        if method == "PATCH":
            require_manager_role(user)
            with db.write_tx(conn):
                return 200, {"campaign": _save_campaign(conn, tenant_row, row, body, actor)}
        if method == "DELETE":
            require_manager_role(user)
            with db.write_tx(conn):
                conn.execute("DELETE FROM campaigns WHERE id=?", (cid,))
                engine.audit(conn, tenant_row["id"], actor, "حذف حملة", row["name"])
            return 200, {"ok": True}

    if parts == ["api", "reports"] and method == "GET":
        require_perm(user, "reports")
        engine.sweep_all(conn, tenant_row["id"])
        conn.commit()
        tenant_row = engine.get_tenant(conn, tenant_row["id"])
        return 200, {"report": engine.report_data(conn, tenant_row, q1(query, "range", "30"))}

    if parts == ["api", "manager", "ask"] and method == "POST":
        require_perm(user, "reports")
        return 200, engine.answer_analytics_question(conn, tenant_row, body.get("question"))

    if parts == ["api", "reports", "transactions"] and method == "GET":
        require_perm(user, "reports")
        cutoff = engine.range_cutoff(q1(query, "range", "30"))
        sql = (
            "SELECT t.*, c.name customer_name FROM transactions t JOIN customers c ON c.id=t.customer_id "
            "WHERE t.tenant_id=?"
        )
        params = [tenant_row["id"]]
        if cutoff:
            sql += " AND t.created_at>=?"
            params.append(cutoff.isoformat(timespec="seconds"))
        sql += " ORDER BY t.id DESC LIMIT 1000"
        rows = conn.execute(sql, params).fetchall()
        return 200, {"items": [serializers.tx_ser(r) for r in rows]}

    if parts == ["api", "notifications"] and method == "POST":
        require_manager_role(user)
        with db.write_tx(conn):
            result = engine.send_notification(conn, tenant_row, body, actor=actor)
        return 201, result

    if parts == ["api", "notifications"] and method == "GET":
        rows = conn.execute(
            "SELECT n.*, c.name customer_name FROM notifications n "
            "JOIN customers c ON c.id=n.customer_id WHERE n.tenant_id=? ORDER BY n.id DESC LIMIT 30",
            (tenant_row["id"],),
        ).fetchall()
        tiers = conn.execute(
            "SELECT * FROM tiers WHERE tenant_id=? ORDER BY min_points", (tenant_row["id"],)
        ).fetchall()
        return 200, {
            "items": [serializers.notification_ser(r) for r in rows],
            "tiers": [serializers.tier_ser(r) for r in tiers],
        }

    if parts == ["api", "staff", "mine"] and method == "GET":
        rows = conn.execute(
            "SELECT * FROM users WHERE tenant_id=? AND role!='engineer' ORDER BY id",
            (tenant_row["id"],),
        ).fetchall()
        return 200, {"items": [serializers.user_ser(r) for r in rows]}

    if parts == ["api", "audit", "mine"] and method == "GET":
        rows = conn.execute(
            "SELECT a.*, t.name tenant_name FROM audit a LEFT JOIN tenants t ON t.id=a.tenant_id "
            "WHERE a.tenant_id=? ORDER BY a.id DESC LIMIT 100",
            (tenant_row["id"],),
        ).fetchall()
        return 200, {"items": [serializers.audit_ser(r) for r in rows]}

    err(404, "المسار غير موجود")


def _require_campaigns(tenant_row):
    if not serializers.tenant_ser(tenant_row)["services"].get("campaigns", True):
        err(403, "خدمة الحملات الترويجية موقوفة من الإدارة العليا")


def _require_active_customer(cust):
    if not cust["active"]:
        err(400, "حساب العميل معطّل")


def _normalize_ar(s):
    s = str(s or "").lower()
    s = re.sub(r"[ً-ٰٟ]", "", s)
    s = s.replace("إ", "ا").replace("أ", "ا").replace("آ", "ا")
    s = s.replace("ة", "ه").replace("ى", "ي").replace("ؤ", "و").replace("ئ", "ي")
    return re.sub(r"\s+", " ", s).strip()


def _save_reward(conn, tenant_row, row, body, actor):
    name = str(body.get("name") or (row["name"] if row else "")).strip()
    if not name:
        err(400, "اسم الجائزة مطلوب")
    mode = str(body.get("mode") or (row["mode"] if row else "points"))
    if mode not in ("points", "stamps"):
        err(400, "طريقة استبدال غير صحيحة")
    try:
        cost = float(body.get("cost") if body.get("cost") is not None else row["cost"])
        bval = float(body.get("benefitValue") if body.get("benefitValue") is not None else row["benefit_value"])
    except (TypeError, ValueError):
        err(400, "قيم الجائزة غير صحيحة")
    if cost <= 0:
        err(400, "تكلفة الجائزة يجب أن تكون أكبر من صفر")
    btype = str(body.get("benefitType") or (row["benefit_type"] if row else "amount"))
    if btype not in ("percent", "amount"):
        err(400, "نوع فائدة غير صحيح")
    if btype == "percent" and not (1 <= bval <= 100):
        err(400, "نسبة الخصم بين 1 و100%")
    if bval <= 0:
        err(400, "قيمة الفائدة يجب أن تكون أكبر من صفر")
    stock_raw = body.get("stock", row["stock"] if row else None)
    stock = None
    if stock_raw not in (None, ""):
        try:
            stock = int(float(stock_raw))
        except (TypeError, ValueError):
            err(400, "المخزون غير صحيح")
        if stock < 0:
            err(400, "المخزون لا يمكن أن يكون سالباً")
    validity = body.get("validity", row["validity_days"] if row else 30)
    try:
        validity = int(float(validity))
    except (TypeError, ValueError):
        err(400, "صلاحية الرمز غير صحيحة")
    if validity < 0:
        err(400, "صلاحية الرمز لا يمكن أن تكون سالبة")
    desc = str(body.get("description") or (row["description"] if row else "")).strip()
    unit = "" if btype == "percent" else str(body.get("unit") or (row["unit"] if row else "")).strip()
    active = 1 if body.get("active", bool(row["active"]) if row else True) else 0
    if row:
        conn.execute(
            "UPDATE rewards SET name=?,description=?,mode=?,cost=?,benefit_type=?,benefit_value=?,unit=?,validity_days=?,stock=?,active=? WHERE id=?",
            (name, desc, mode, cost, btype, bval, unit, validity, stock, active, row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "تعديل جائزة", name)
        rid = row["id"]
    else:
        cur = conn.execute(
            "INSERT INTO rewards(tenant_id,name,description,mode,cost,benefit_type,benefit_value,unit,validity_days,stock,active)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (tenant_row["id"], name, desc, mode, cost, btype, bval, unit, validity, stock, active),
        )
        rid = cur.lastrowid
        engine.audit(conn, tenant_row["id"], actor, "إضافة جائزة", name)
    fresh = conn.execute(
        "SELECT r.*, (SELECT COUNT(*) FROM redemptions x WHERE x.reward_id=r.id) used_count "
        "FROM rewards r WHERE r.id=?",
        (rid,),
    ).fetchone()
    return serializers.reward_ser(fresh)


def _patch_points(conn, tenant_row, body, actor):
    t = serializers.tenant_ser(tenant_row)
    p = dict(t["points"])
    try:
        for key in ("percent", "value", "min", "max", "expiry", "welcomeBonus"):
            if key in body:
                p[key] = float(body[key])
    except (TypeError, ValueError):
        err(400, "قيم إعدادات النقاط غير صحيحة")
    if "rounding" in body:
        if body["rounding"] not in ("floor", "round", "decimal"):
            err(400, "طريقة تقريب غير صحيحة")
        p["rounding"] = body["rounding"]
    if not (0 <= p["percent"] <= 100):
        err(400, "نسبة الاكتساب بين 0 و100")
    if p["value"] <= 0:
        err(400, "قيمة النقطة يجب أن تكون أكبر من صفر")
    if p["min"] < 0 or p["max"] < 0 or p["expiry"] < 0 or p["welcomeBonus"] < 0:
        err(400, "القيم لا يمكن أن تكون سالبة")
    # أعد الأعداد الصحيحة كأعداد صحيحة للحفاظ على شكل الإعدادات
    for key in ("min", "max", "expiry", "welcomeBonus"):
        if float(p[key]).is_integer():
            p[key] = int(p[key])
    with db.write_tx(conn):
        conn.execute(
            "UPDATE tenants SET points_json=? WHERE id=?",
            (json.dumps(p, ensure_ascii=False), tenant_row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "إعدادات النقاط", "{}%".format(p["percent"]))
    return serializers.tenant_ser(engine.get_tenant(conn, tenant_row["id"]))


def _patch_stamps(conn, tenant_row, body, actor):
    t = serializers.tenant_ser(tenant_row)
    s = dict(t["stamps"])
    try:
        for key in ("target", "per", "min"):
            if key in body:
                s[key] = float(body[key])
    except (TypeError, ValueError):
        err(400, "قيم إعدادات الأختام غير صحيحة")
    if s["target"] < 1 or s["per"] < 1 or s["min"] < 0:
        err(400, "هدف البطاقة وأختام العملية يجب أن تكون 1 على الأقل، والحد الأدنى لا يكون سالباً")
    for key in ("target", "per", "min"):
        if float(s[key]).is_integer():
            s[key] = int(s[key])
    with db.write_tx(conn):
        conn.execute(
            "UPDATE tenants SET stamps_json=? WHERE id=?",
            (json.dumps(s, ensure_ascii=False), tenant_row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "قواعد الأختام", "هدف {}".format(s["target"]))
    return serializers.tenant_ser(engine.get_tenant(conn, tenant_row["id"]))


def _save_tier(conn, tenant_row, row, body, actor):
    name = str(body.get("name") or (row["name"] if row else "")).strip()
    if not name:
        err(400, "اسم المستوى مطلوب")
    try:
        min_points = float(body.get("min", row["min_points"] if row else 0))
        mult = float(body.get("mult", row["mult"] if row else 1))
    except (TypeError, ValueError):
        err(400, "قيم المستوى غير صحيحة")
    if min_points < 0 or mult <= 0:
        err(400, "الحد الأدنى والمضاعف يجب أن يكونا موجبين")
    benefits = str(body.get("benefits") or (row["benefits"] if row else "")).strip()
    # لا مستويان بنفس الحد الأدنى في النشاط
    dup = conn.execute(
        "SELECT id FROM tiers WHERE tenant_id=? AND min_points=? AND id!=?",
        (tenant_row["id"], min_points, row["id"] if row else -1),
    ).fetchone()
    if dup:
        err(400, "يوجد مستوى آخر بنفس الحد الأدنى من نقاط العمر")
    if row:
        conn.execute(
            "UPDATE tiers SET name=?,min_points=?,mult=?,benefits=? WHERE id=?",
            (name, min_points, mult, benefits, row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "تعديل مستوى", name)
        tid_ = row["id"]
    else:
        cur = conn.execute(
            "INSERT INTO tiers(tenant_id,name,min_points,mult,benefits) VALUES(?,?,?,?,?)",
            (tenant_row["id"], name, min_points, mult, benefits),
        )
        tid_ = cur.lastrowid
        engine.audit(conn, tenant_row["id"], actor, "إضافة مستوى", name)
    return serializers.tier_ser(
        conn.execute("SELECT * FROM tiers WHERE id=?", (tid_,)).fetchone()
    )


def _save_campaign(conn, tenant_row, row, body, actor):
    name = str(body.get("name") or (row["name"] if row else "")).strip()
    if not name:
        err(400, "اسم الحملة مطلوب")
    try:
        bonus = float(body.get("bonusPercent", row["bonus_percent"] if row else 0))
    except (TypeError, ValueError):
        err(400, "نسبة مكافأة الحملة غير صحيحة")
    if bonus <= 0 or bonus > 1000:
        err(400, "نسبة مكافأة الحملة يجب أن تكون بين 1 و1000")
    starts_s = str(body.get("startsAt") or (row["starts_at"] if row else "")).strip()
    ends_s = str(body.get("endsAt") or (row["ends_at"] if row else "")).strip()
    starts = _parse_client_date(starts_s)
    ends = _parse_client_date(ends_s, end_of_day=True)
    if starts is None or ends is None:
        err(400, "تواريخ الحملة غير صحيحة")
    if ends < starts:
        err(400, "تاريخ انتهاء الحملة قبل بدايتها")
    active = 1 if body.get("active", bool(row["active"]) if row else True) else 0
    if row:
        conn.execute(
            "UPDATE campaigns SET name=?,bonus_percent=?,starts_at=?,ends_at=?,active=? WHERE id=?",
            (name, bonus, starts.isoformat(timespec="seconds"), ends.isoformat(timespec="seconds"), active, row["id"]),
        )
        engine.audit(conn, tenant_row["id"], actor, "تعديل حملة", name)
        cid = row["id"]
    else:
        cur = conn.execute(
            "INSERT INTO campaigns(tenant_id,name,bonus_percent,starts_at,ends_at,active) VALUES(?,?,?,?,?,?)",
            (tenant_row["id"], name, bonus, starts.isoformat(timespec="seconds"), ends.isoformat(timespec="seconds"), active),
        )
        cid = cur.lastrowid
        engine.audit(conn, tenant_row["id"], actor, "إضافة حملة", name)
    return serializers.campaign_ser(
        conn.execute("SELECT * FROM campaigns WHERE id=?", (cid,)).fetchone()
    )


def _parse_client_date(s, end_of_day=False):
    if not s:
        return None
    dt = parse_iso(s)
    if dt is not None:
        if end_of_day and len(str(s)) <= 10:
            dt = dt.replace(hour=23, minute=59, second=59)
        return dt
    # قيم datetime-local أو date
    try:
        from datetime import datetime

        fmt = "%Y-%m-%dT%H:%M" if "T" in str(s) else "%Y-%m-%d"
        dt = datetime.strptime(str(s)[:16] if "T" in str(s) else str(s)[:10], fmt)
        if end_of_day:
            dt = dt.replace(hour=23, minute=59, second=59)
        return dt.astimezone()
    except (ValueError, TypeError):
        return None


# ---------------------------------------------------------------- customer
def _customer_routes(conn, method, parts, query, body, session):
    tenant_row = engine.get_tenant(conn, session["tenant_id"])
    t = serializers.tenant_ser(tenant_row)
    if not t["services"].get("customer_app") or tenant_row["status"] == "suspended":
        err(403, "تطبيق العميل موقوف حالياً لهذا النشاط")
    cust = engine.get_customer(conn, session["customer_id"], session["tenant_id"])
    if not cust["active"]:
        err(403, "حسابك معطّل من النشاط")

    if parts == ["api", "customer", "memberships"] and method == "GET":
        phone = cust["phone"]
        return 200, {"items": memberships_of(conn, phone), "currentId": cust["id"]}

    if parts == ["api", "customer", "switch"] and method == "POST":
        target_id = parse_int(body.get("customerId"), "العضوية")
        target = conn.execute(
            "SELECT * FROM customers WHERE id=? AND phone=? AND active=1",
            (target_id, cust["phone"]),
        ).fetchone()
        if target is None:
            err(404, "العضوية غير موجودة لحسابك")
        target_tenant = engine.get_tenant(conn, target["tenant_id"])
        tt = serializers.tenant_ser(target_tenant)
        if not tt["services"].get("customer_app") or target_tenant["status"] == "suspended":
            err(403, "تطبيق العميل موقوف من الإدارة لهذا النشاط")
        with db.write_tx(conn):
            conn.execute(
                "UPDATE sessions SET customer_id=?, tenant_id=? WHERE token_hash=?",
                (target["id"], target["tenant_id"], session["token_hash"]),
            )
        sess = dict(session, customer_id=target["id"], tenant_id=target["tenant_id"])
        return 200, me_payload(conn, sess)

    if parts == ["api", "customer", "wallet"] and method == "GET":
        engine.sweep_all(conn, tenant_row["id"], cust)
        conn.commit()
        cust = engine.get_customer(conn, cust["id"], tenant_row["id"])
        camp = engine.active_campaign(conn, tenant_row["id"])
        return 200, {
            "customer": engine.customer_ser(conn, cust, with_batches=True),
            "tenant": t,
            "activeCampaign": serializers.campaign_ser(camp) if camp else None,
        }

    if parts == ["api", "customer", "rewards"] and method == "GET":
        engine.sweep_redemptions(conn, tenant_row["id"])
        conn.commit()
        rows = conn.execute(
            "SELECT r.*, (SELECT COUNT(*) FROM redemptions x WHERE x.reward_id=r.id) used_count "
            "FROM rewards r WHERE r.tenant_id=? AND r.active=1 ORDER BY r.id",
            (tenant_row["id"],),
        ).fetchall()
        items = []
        for r in rows:
            ser = serializers.reward_ser(r)
            if r["mode"] == "points":
                ser["afford"] = float(cust["points"]) >= float(r["cost"])
                ser["missing"] = clean_number(max(float(r["cost"]) - float(cust["points"]), 0))
            else:
                ser["afford"] = int(cust["stamps"]) >= int(r["cost"])
                ser["missing"] = max(int(r["cost"]) - int(cust["stamps"]), 0)
            ser["serviceOn"] = bool(t["services"].get(r["mode"])) and bool(t["services"].get("rewards"))
            items.append(ser)
        return 200, {"items": items, "services": t["services"]}

    if parts == ["api", "customer", "rewards", "redeem"] and method == "POST":
        reward = conn.execute(
            "SELECT * FROM rewards WHERE id=? AND tenant_id=?",
            (parse_int(body.get("rewardId"), "الجائزة"), tenant_row["id"]),
        ).fetchone()
        if reward is None:
            err(404, "الجائزة غير موجودة")
        with db.write_tx(conn):
            redemption = engine.redeem_reward(
                conn, tenant_row, cust, reward, actor=cust["name"], by_customer=True
            )
        return 201, {"redemption": redemption}

    if parts == ["api", "customer", "redemptions"] and method == "GET":
        engine.sweep_redemptions(conn, tenant_row["id"])
        conn.commit()
        rows = conn.execute(
            "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
            "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id "
            "WHERE r.customer_id=? ORDER BY r.id DESC",
            (cust["id"],),
        ).fetchall()
        return 200, {"items": [serializers.redemption_ser(r) for r in rows]}

    if parts == ["api", "customer", "card"] and method == "GET":
        return 200, {
            "membership": cust["membership"],
            "name": cust["name"],
            "phone": cust["phone"],
            "tenant": t,
            "customer": engine.customer_ser(conn, cust),
        }

    if parts == ["api", "customer", "notifications"] and method == "GET":
        rows = conn.execute(
            "SELECT n.*, c.name customer_name FROM notifications n "
            "JOIN customers c ON c.id=n.customer_id WHERE n.customer_id=? ORDER BY n.id DESC",
            (cust["id"],),
        ).fetchall()
        return 200, {
            "items": [serializers.notification_ser(r) for r in rows],
            "unread": sum(1 for r in rows if not r["is_read"]),
        }

    if parts == ["api", "customer", "notifications", "read-all"] and method == "POST":
        with db.write_tx(conn):
            conn.execute(
                "UPDATE notifications SET is_read=1 WHERE customer_id=?", (cust["id"],)
            )
        return 200, {"ok": True}

    m = re.match(r"^/api/customer/notifications/(\d+)/read$", "/".join([""] + parts))
    if m and method == "POST":
        with db.write_tx(conn):
            conn.execute(
                "UPDATE notifications SET is_read=1 WHERE id=? AND customer_id=?",
                (int(m.group(1)), cust["id"]),
            )
        return 200, {"ok": True}

    if parts == ["api", "customer", "history"] and method == "GET":
        filt = str(q1(query, "filter", "all") or "all")
        engine.sweep_all(conn, tenant_row["id"], cust)
        conn.commit()
        sql = (
            "SELECT t.*, c.name customer_name FROM transactions t "
            "JOIN customers c ON c.id=t.customer_id WHERE t.customer_id=?"
        )
        params = [cust["id"]]
        if filt in ("earn", "redeem", "adjust", "reverse", "expire"):
            sql += " AND t.kind=?"
            params.append(filt)
        sql += " ORDER BY t.id DESC LIMIT 100"
        rows = conn.execute(sql, params).fetchall()
        return 200, {"items": [serializers.tx_ser(r) for r in rows], "filter": filt}

    if parts == ["api", "customer", "change-password"] and method == "POST":
        new_password = str(body.get("newPassword") or "")
        if len(new_password) < 8:
            err(400, "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل")
        current = str(body.get("currentPassword") or "")
        if cust["pass_hash"] and not security.verify_password(current, cust["pass_hash"]):
            err(401, "كلمة المرور الحالية غير صحيحة")
        with db.write_tx(conn):
            conn.execute(
                "UPDATE customers SET pass_hash=? WHERE id=?",
                (security.hash_password(new_password), cust["id"]),
            )
            engine.audit(conn, tenant_row["id"], cust["name"], "تغيير كلمة مرور عميل", cust["membership"])
        return 200, {"ok": True}

    if parts == ["api", "customer", "profile"] and method == "PATCH":
        name = str(body.get("name") or "").strip()
        if not name:
            err(400, "الاسم مطلوب")
        with db.write_tx(conn):
            conn.execute("UPDATE customers SET name=? WHERE id=?", (name, cust["id"]))
        return 200, {"customer": engine.customer_ser(
            conn, engine.get_customer(conn, cust["id"], tenant_row["id"])
        )}

    err(404, "المسار غير موجود")
