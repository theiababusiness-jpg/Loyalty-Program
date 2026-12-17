# -*- coding: utf-8 -*-
"""محرك الولاء: النقاط (دفعات FIFO + انتهاء)، الأختام، الجوائز، الحملات، التقارير.

كل دوال العمليات تفترض أن المستدعي فتح معاملة كتابة (db.write_tx) وتتولى
هي التحقق والتنفيذ والإشعار والتدقيق. الأخطاء تُرفع ApiError برسالة عربية.
"""
import json
import math
import secrets
import string
from datetime import timedelta

from . import constants, serializers
from .util import (
    add_days,
    clean_number,
    is_valid_phone,
    iso,
    normalize_phone,
    now_dt,
    now_iso,
    parse_iso,
)


class ApiError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def err(status, message, code=None):
    raise ApiError(status, message, code)


# ------------------------------------------------------------------ helpers
def get_tenant(conn, tenant_id):
    row = conn.execute("SELECT * FROM tenants WHERE id=?", (tenant_id,)).fetchone()
    if row is None:
        err(404, "النشاط غير موجود")
    return row


def get_customer(conn, customer_id, tenant_id=None):
    q = "SELECT * FROM customers WHERE id=?"
    params = [customer_id]
    if tenant_id is not None:
        q += " AND tenant_id=?"
        params.append(tenant_id)
    row = conn.execute(q, params).fetchone()
    if row is None:
        err(404, "العميل غير موجود")
    return row


def tenant_settings(tenant_row):
    return serializers.tenant_ser(tenant_row)


def audit(conn, tenant_id, actor, action, details):
    conn.execute(
        "INSERT INTO audit(tenant_id,actor,action,details,created_at) VALUES(?,?,?,?,?)",
        (tenant_id, actor or "", action, details or "", now_iso()),
    )


def notify(conn, tenant_id, customer_id, title, body):
    conn.execute(
        "INSERT INTO notifications(tenant_id,customer_id,title,body,is_read,created_at)"
        " VALUES(?,?,?,?,0,?)",
        (tenant_id, customer_id, title, body, now_iso()),
    )


def tier_of(conn, customer_row):
    rows = conn.execute(
        "SELECT * FROM tiers WHERE tenant_id=? AND min_points<=? ORDER BY min_points DESC",
        (customer_row["tenant_id"], customer_row["lifetime"]),
    ).fetchall()
    return rows[0] if rows else None


def next_tier(conn, customer_row):
    row = conn.execute(
        "SELECT * FROM tiers WHERE tenant_id=? AND min_points>? ORDER BY min_points ASC LIMIT 1",
        (customer_row["tenant_id"], customer_row["lifetime"]),
    ).fetchone()
    return row


def customer_ser(conn, customer_row, with_batches=False):
    d = dict(customer_row)
    tier = tier_of(conn, customer_row)
    nxt = next_tier(conn, customer_row)
    out = {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "name": d["name"],
        "phone": d["phone"],
        "membership": d["membership"],
        "points": clean_number(d["points"]),
        "stamps": d["stamps"],
        "lifetime": clean_number(d["lifetime"]),
        "spent": clean_number(d["spent"]),
        "visits": d["visits"],
        "active": bool(d["active"]),
        "createdAt": d["created_at"],
        "tier": serializers.tier_ser(tier) if tier else None,
        "nextTier": serializers.tier_ser(nxt) if nxt else None,
    }
    if with_batches:
        out["expiringSoon"] = expiring_soon(conn, d["id"], days=30)
        out["nextExpiryAt"] = next_expiry_at(conn, d["id"])
        batch_rows = conn.execute(
            "SELECT id, remaining, expires_at, created_at FROM point_batches "
            "WHERE customer_id=? AND remaining>0 ORDER BY COALESCE(expires_at, '9999-12-31'), id",
            (d["id"],),
        ).fetchall()
        out["batches"] = [
            {
                "id": b["id"],
                "remaining": clean_number(b["remaining"]),
                "expiresAt": b["expires_at"],
                "createdAt": b["created_at"],
            }
            for b in batch_rows
        ]
    return out


def active_campaign(conn, tenant_id, at=None):
    try:
        if not tenant_settings(get_tenant(conn, tenant_id))["services"].get("campaigns", True):
            return None
    except ApiError:
        return None
    at = at or now_dt()
    rows = conn.execute(
        "SELECT * FROM campaigns WHERE tenant_id=? AND active=1 ORDER BY bonus_percent DESC",
        (tenant_id,),
    ).fetchall()
    for r in rows:
        starts, ends = parse_iso(r["starts_at"]), parse_iso(r["ends_at"])
        if starts and ends and starts <= at <= ends:
            return r
    return None


def calc_points_detail(conn, tenant_row, customer_row, amount):
    """returns (points, campaign_row|None, mult)"""
    t = tenant_settings(tenant_row)
    p = t["points"]
    if not t["services"].get("points") or amount < p.get("min", 0):
        return 0, None, 1
    tier = tier_of(conn, customer_row) if customer_row is not None else None
    mult = float(tier["mult"]) if tier else 1.0
    campaign = active_campaign(conn, tenant_row["id"])
    bonus = float(campaign["bonus_percent"]) if campaign else 0.0
    value = float(p.get("value") or 1)
    raw = float(amount) * float(p.get("percent") or 0) / 100.0 / value
    raw = raw * mult * (1.0 + bonus / 100.0)
    rounding = p.get("rounding", "floor")
    if rounding == "round":
        points = round(raw)
    elif rounding == "decimal":
        points = round(raw, 2)
    else:
        points = math.floor(raw)
    if p.get("max", 0):
        points = min(points, float(p["max"]))
    return clean_number(points), campaign, mult


# ---------------------------------------------------------------- batches
def _sync_batches(conn, customer_row):
    """ضمن تطابق مجموع الدفعات مع رصيد العميل قبل الخصم/المنح."""
    total = conn.execute(
        "SELECT COALESCE(SUM(remaining),0) s FROM point_batches WHERE customer_id=?",
        (customer_row["id"],),
    ).fetchone()["s"]
    diff = float(customer_row["points"]) - float(total)
    if abs(diff) < 1e-9:
        return
    if diff > 0:
        conn.execute(
            "INSERT INTO point_batches(customer_id,tx_id,remaining,expires_at,created_at)"
            " VALUES(?,?,?,NULL,?)",
            (customer_row["id"], None, diff, now_iso()),
        )
    else:
        # خفّض من أحدث الدفعات
        rows = conn.execute(
            "SELECT * FROM point_batches WHERE customer_id=? AND remaining>0 ORDER BY id DESC",
            (customer_row["id"],),
        ).fetchall()
        left = -diff
        for r in rows:
            if left <= 0:
                break
            take = min(float(r["remaining"]), left)
            conn.execute(
                "UPDATE point_batches SET remaining=remaining-? WHERE id=?", (take, r["id"])
            )
            left -= take


def grant_points(conn, customer_id, amount, tx_id=None, expires_at=None):
    if amount is None or float(amount) <= 0:
        return None
    cur = conn.execute(
        "INSERT INTO point_batches(customer_id,tx_id,remaining,expires_at,created_at)"
        " VALUES(?,?,?,?,?)",
        (customer_id, tx_id, float(amount), iso(expires_at) if expires_at else None, now_iso()),
    )
    conn.execute(
        "UPDATE customers SET points=points+? WHERE id=?", (float(amount), customer_id)
    )
    return cur.lastrowid


def spend_points(conn, customer_row, amount, preferred_batch_id=None):
    """خصم FIFO حسب الأقرب للانتهاء (مع أولوية دفعة محددة عند العكس)."""
    amount = float(amount)
    if amount <= 0:
        return True
    _sync_batches(conn, customer_row)
    fresh = get_customer(conn, customer_row["id"])
    if float(fresh["points"]) < amount - 1e-9:
        return False
    rows = conn.execute(
        "SELECT * FROM point_batches WHERE customer_id=? AND remaining>0", (fresh["id"],)
    ).fetchall()

    def sort_key(r):
        pref = 0 if (preferred_batch_id and r["id"] == preferred_batch_id) else 1
        exp = r["expires_at"] or "9999-12-31"
        return (pref, exp, r["id"])

    left = amount
    for r in sorted(rows, key=sort_key):
        if left <= 1e-9:
            break
        take = min(float(r["remaining"]), left)
        conn.execute(
            "UPDATE point_batches SET remaining=remaining-? WHERE id=?", (take, r["id"])
        )
        left -= take
    conn.execute(
        "UPDATE customers SET points=points-? WHERE id=?", (amount, fresh["id"])
    )
    return True


def expiring_soon(conn, customer_id, days=30):
    horizon = iso(now_dt() + timedelta(days=days))
    row = conn.execute(
        "SELECT COALESCE(SUM(remaining),0) s FROM point_batches "
        "WHERE customer_id=? AND remaining>0 AND expires_at IS NOT NULL AND expires_at<=?",
        (customer_id, horizon),
    ).fetchone()
    return clean_number(row["s"])


def next_expiry_at(conn, customer_id):
    row = conn.execute(
        "SELECT MIN(expires_at) e FROM point_batches "
        "WHERE customer_id=? AND remaining>0 AND expires_at IS NOT NULL",
        (customer_id,),
    ).fetchone()
    return row["e"]


def insert_tx(conn, tenant_id, customer_id, kind, amount, points, stamps, invoice, note, staff_id=None):
    cur = conn.execute(
        "INSERT INTO transactions(tenant_id,customer_id,kind,amount,points,stamps,invoice,note,status,batch_id,staff_id,created_at)"
        " VALUES(?,?,?,?,?,?,?,?, 'approved',NULL,?,?)",
        (tenant_id, customer_id, kind, float(amount or 0), float(points or 0), int(stamps or 0),
         invoice or "", note or "", staff_id, now_iso()),
    )
    return cur.lastrowid


def sweep_customer_expiry(conn, tenant_row, customer_row):
    """منح انتهاء النقاط: دفعات منتهية -> عملية expire + إشعار + تدقيق."""
    now = now_iso()
    rows = conn.execute(
        "SELECT * FROM point_batches WHERE customer_id=? AND remaining>0 "
        "AND expires_at IS NOT NULL AND expires_at<=?",
        (customer_row["id"], now),
    ).fetchall()
    expired = sum(float(r["remaining"]) for r in rows)
    if expired <= 0:
        return 0
    for r in rows:
        conn.execute("UPDATE point_batches SET remaining=0 WHERE id=?", (r["id"],))
    conn.execute(
        "UPDATE customers SET points=points-? WHERE id=?", (expired, customer_row["id"])
    )
    insert_tx(
        conn, tenant_row["id"], customer_row["id"], "expire", 0, -expired, 0, "", "انتهاء نقاط"
    )
    notify(
        conn, tenant_row["id"], customer_row["id"], "انتهت نقاط",
        "انتهت {} نقطة من رصيدك".format(clean_number(expired)),
    )
    audit(
        conn, tenant_row["id"], "النظام", "انتهاء نقاط",
        "{} — {}".format(customer_row["name"], clean_number(expired)),
    )
    return expired


def sweep_redemptions(conn, tenant_id):
    """رموز منتهية دون استخدام: تُسترد التكلفة للعميل وتحرير المخزون."""
    now = now_iso()
    rows = conn.execute(
        "SELECT r.*, rw.mode AS rmode, rw.cost AS rcost, rw.stock AS rstock "
        "FROM redemptions r JOIN rewards rw ON rw.id=r.reward_id "
        "WHERE r.tenant_id=? AND r.status='available' AND r.expires_at IS NOT NULL AND r.expires_at<?",
        (tenant_id, now),
    ).fetchall()
    count = 0
    for r in rows:
        conn.execute(
            "UPDATE redemptions SET status='expired' WHERE id=?", (r["id"],)
        )
        cust = conn.execute(
            "SELECT * FROM customers WHERE id=?", (r["customer_id"],)
        ).fetchone()
        if cust is None:
            continue
        if r["rmode"] == "points":
            tx_id = insert_tx(
                conn, tenant_id, r["customer_id"], "adjust", 0, float(r["rcost"]), 0, "",
                "استرداد جائزة منتهية: {}".format(r["code"]),
            )
            grant_points(conn, r["customer_id"], float(r["rcost"]), tx_id=tx_id)
        else:
            insert_tx(
                conn, tenant_id, r["customer_id"], "adjust", 0, 0, int(r["rcost"]), "",
                "استرداد جائزة منتهية: {}".format(r["code"]),
            )
            conn.execute(
                "UPDATE customers SET stamps=stamps+? WHERE id=?",
                (int(r["rcost"]), r["customer_id"]),
            )
        if r["rstock"] is not None:
            conn.execute(
                "UPDATE rewards SET stock=stock+1 WHERE id=?", (r["reward_id"],)
            )
        notify(
            conn, tenant_id, r["customer_id"], "انتهى رمز جائزة",
            "انتهى الرمز {} واستُردت تكلفته لرصيدك".format(r["code"]),
        )
        audit(
            conn, tenant_id, "النظام", "انتهاء رمز استبدال",
            "{} — {}".format(r["code"], cust["name"]),
        )
        count += 1
    return count


def sweep_all(conn, tenant_id, customer_row=None):
    sweep_redemptions(conn, tenant_id)
    tenant_row = get_tenant(conn, tenant_id)
    if customer_row is not None:
        fresh = get_customer(conn, customer_row["id"], tenant_id)
        sweep_customer_expiry(conn, tenant_row, fresh)
    else:
        customers = conn.execute(
            "SELECT * FROM customers WHERE tenant_id=? AND active=1", (tenant_id,)
        ).fetchall()
        for c in customers:
            sweep_customer_expiry(conn, tenant_row, c)


# ---------------------------------------------------------------- validation
def _number(value, field, minimum=None):
    try:
        v = float(value)
    except (TypeError, ValueError):
        err(400, "{} غير صحيح".format(field))
    if minimum is not None and v < minimum:
        err(400, "{} يجب أن يكون {} أو أكثر".format(field, clean_number(minimum)))
    return v


def _invoice_check(conn, tenant_id, invoice):
    invoice = str(invoice or "").strip()
    if not invoice:
        err(400, "رقم الفاتورة مطلوب")
    row = conn.execute(
        "SELECT id FROM transactions WHERE tenant_id=? AND lower(invoice)=lower(?) AND status='approved'",
        (tenant_id, invoice),
    ).fetchone()
    if row:
        err(400, "هذه الفاتورة مسجلة من قبل في نشاطك")
    return invoice


# ---------------------------------------------------------------- operations
def earn_purchase(conn, tenant_row, customer_row, data, actor="", staff_id=None):
    t = tenant_settings(tenant_row)  # التحقق من خدمة النقاط يتم عند الحاجة حسب الوضع
    sweep_all(conn, tenant_row["id"], customer_row)
    customer_row = get_customer(conn, customer_row["id"], tenant_row["id"])
    amount = _number(data.get("amount"), "المبلغ", 0.0001)
    invoice = _invoice_check(conn, tenant_row["id"], data.get("invoice"))
    mode = str(data.get("mode") or "both")
    if mode not in ("both", "points", "stamps"):
        err(400, "طريقة اكتساب غير صحيحة")

    points, campaign, mult = clean_number(0), None, 1
    stamps_gain = 0
    if mode != "stamps":
        if not t["services"].get("points"):
            err(400, "خدمة النقاط موقوفة من الإدارة العليا")
        points, campaign, mult = calc_points_detail(
            conn, tenant_row, customer_row, amount
        )
    if mode != "points" and t["services"].get("stamps"):
        if amount >= float(t["stamps"].get("min", 0)):
            stamps_gain = int(t["stamps"].get("per", 1))
    if not points and not stamps_gain:
        err(
            400,
            "العملية لا تستوفي شروط الاكتساب (حد أدنى للنقاط {} / للأختام {})".format(
                clean_number(t["points"].get("min", 0)),
                clean_number(t["stamps"].get("min", 0)),
            ),
        )
    expiry_days = int(t["points"].get("expiry") or 0)
    expires_at = now_dt() + timedelta(days=expiry_days) if expiry_days > 0 else None
    tx_id = insert_tx(
        conn, tenant_row["id"], customer_row["id"], "earn", amount, float(points or 0),
        stamps_gain, invoice, "شراء", staff_id,
    )
    batch_id = None
    if points:
        batch_id = grant_points(
            conn, customer_row["id"], float(points), tx_id=tx_id, expires_at=expires_at
        )
        conn.execute("UPDATE transactions SET batch_id=? WHERE id=?", (batch_id, tx_id))
    else:
        batch_id = None
    conn.execute(
        "UPDATE customers SET stamps=stamps+?, lifetime=lifetime+?, spent=spent+?, visits=visits+1 WHERE id=?",
        (stamps_gain, float(points or 0), amount, customer_row["id"]),
    )
    notify(
        conn, tenant_row["id"], customer_row["id"], "اكتسبت مكافآت",
        "+{} نقطة و+{} ختم".format(clean_number(points), stamps_gain),
    )
    audit(
        conn, tenant_row["id"], actor, "احتساب شراء",
        "{} — {} {}".format(customer_row["name"], clean_number(amount), tenant_row["currency"]),
    )
    fresh = get_customer(conn, customer_row["id"])
    tx = conn.execute(
        "SELECT t.*, c.name customer_name FROM transactions t JOIN customers c ON c.id=t.customer_id WHERE t.id=?",
        (tx_id,),
    ).fetchone()
    return {
        "tx": serializers.tx_ser(tx),
        "customer": customer_ser(conn, fresh, with_batches=True),
        "points": clean_number(points),
        "stamps": stamps_gain,
        "campaign": campaign["name"] if campaign else None,
        "tierMult": clean_number(mult),
    }


def pay_with_points(conn, tenant_row, customer_row, data, actor="", staff_id=None):
    t = tenant_settings(tenant_row)
    sweep_all(conn, tenant_row["id"], customer_row)
    customer_row = get_customer(conn, customer_row["id"], tenant_row["id"])
    if not t["services"].get("points"):
        err(400, "خدمة النقاط موقوفة من الإدارة العليا")
    total = _number(data.get("total"), "إجمالي الفاتورة", 0.0001)
    pts = _number(data.get("points"), "النقاط", 0.0001)
    invoice = _invoice_check(conn, tenant_row["id"], data.get("invoice"))
    value = pts * float(t["points"].get("value") or 1)
    if pts > float(customer_row["points"]) + 1e-9:
        err(400, "رصيد النقاط لا يكفي")
    if value > total + 1e-9:
        err(400, "قيمة النقاط أكبر من إجمالي الفاتورة")
    if not spend_points(conn, customer_row, pts):
        err(400, "رصيد النقاط لا يكفي")
    tx_id = insert_tx(
        conn, tenant_row["id"], customer_row["id"], "redeem", total, -pts, 0, invoice,
        "دفع بالنقاط", staff_id,
    )
    notify(
        conn, tenant_row["id"], customer_row["id"], "دفعت بالنقاط",
        "{} نقطة = {} {}".format(clean_number(pts), clean_number(value), tenant_row["currency"]),
    )
    audit(conn, tenant_row["id"], actor, "دفع بالنقاط", customer_row["name"])
    fresh = get_customer(conn, customer_row["id"])
    return {
        "pointsUsed": clean_number(pts),
        "value": clean_number(value),
        "remainingCash": clean_number(max(total - value, 0)),
        "customer": customer_ser(conn, fresh, with_batches=True),
        "txId": tx_id,
    }


def _new_redemption_code(conn):
    alphabet = string.ascii_uppercase + string.digits
    for _ in range(20):
        code = "RWD-" + "".join(secrets.choice(alphabet) for _ in range(6))
        row = conn.execute("SELECT id FROM redemptions WHERE code=?", (code,)).fetchone()
        if row is None:
            return code
    err(500, "تعذر إنشاء رمز استبدال فريد")


def redeem_reward(conn, tenant_row, customer_row, reward_row, actor="", staff_id=None, by_customer=False):
    t = tenant_settings(tenant_row)
    sweep_all(conn, tenant_row["id"], customer_row)
    customer_row = get_customer(conn, customer_row["id"], tenant_row["id"])
    reward_row = conn.execute(
        "SELECT * FROM rewards WHERE id=? AND tenant_id=?",
        (reward_row["id"] if hasattr(reward_row, "keys") else reward_row, tenant_row["id"]),
    ).fetchone()
    if reward_row is None:
        err(404, "الجائزة غير موجودة")
    if not reward_row["active"]:
        err(400, "الجائزة غير مفعّلة")
    if not t["services"].get("rewards") or not t["services"].get(reward_row["mode"]):
        err(400, "خدمة الجوائز أو طريقة الاستبدال موقوفة من الإدارة العليا")
    if reward_row["stock"] is not None and int(reward_row["stock"]) <= 0:
        err(400, "نفدت كمية الجائزة")
    cost = float(reward_row["cost"])
    if reward_row["mode"] == "points":
        if float(customer_row["points"]) < cost - 1e-9:
            err(400, "النقاط لا تكفي")
    else:
        if int(customer_row["stamps"]) < int(cost):
            err(400, "الأختام لا تكفي")

    validity = int(reward_row["validity_days"] or 0)
    expires_at = now_dt() + timedelta(days=validity) if validity > 0 else None
    code = _new_redemption_code(conn)
    if reward_row["mode"] == "points":
        if not spend_points(conn, customer_row, cost):
            err(400, "النقاط لا تكفي")
        insert_tx(
            conn, tenant_row["id"], customer_row["id"], "redeem", 0, -cost, 0, code,
            reward_row["name"], staff_id,
        )
    else:
        conn.execute(
            "UPDATE customers SET stamps=stamps-? WHERE id=?",
            (int(cost), customer_row["id"]),
        )
        insert_tx(
            conn, tenant_row["id"], customer_row["id"], "redeem", 0, 0, -int(cost), code,
            reward_row["name"], staff_id,
        )
    if reward_row["stock"] is not None:
        conn.execute(
            "UPDATE rewards SET stock=stock-1 WHERE id=?", (reward_row["id"],)
        )
    cur = conn.execute(
        "INSERT INTO redemptions(tenant_id,customer_id,reward_id,code,status,expires_at,created_at)"
        " VALUES(?,?,?,?, 'available',?,?)",
        (tenant_row["id"], customer_row["id"], reward_row["id"], code,
         iso(expires_at) if expires_at else None, now_iso()),
    )
    notify(
        conn, tenant_row["id"], customer_row["id"], "استبدلت جائزة",
        "{} — {}".format(reward_row["name"], code),
    )
    audit(
        conn, tenant_row["id"], actor, "استبدال جائزة",
        "{} — {}".format(customer_row["name"], reward_row["name"]),
    )
    row = conn.execute(
        "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
        "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id WHERE r.id=?",
        (cur.lastrowid,),
    ).fetchone()
    return serializers.redemption_ser(row)


def verify_redemption(conn, tenant_row, code, actor=""):
    t = tenant_settings(tenant_row)
    sweep_redemptions(conn, tenant_row["id"])
    code = str(code or "").strip().upper()
    if not code:
        err(400, "أدخل رمز الاستبدال")
    row = conn.execute(
        "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
        "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id "
        "WHERE r.tenant_id=? AND r.code=?",
        (tenant_row["id"], code),
    ).fetchone()
    if row is None:
        err(404, "رمز الاستبدال غير موجود في نشاطك")
    if row["status"] == "used":
        err(400, "هذا الرمز مستخدم من قبل بتاريخ {}".format(row["used_at"] or ""))
    if row["status"] == "expired":
        err(400, "هذا الرمز منتهٍ وتم استرداد تكلفته للعميل")
    if row["status"] != "available":
        err(400, "حالة الرمز: {}".format(row["status"]))
    conn.execute(
        "UPDATE redemptions SET status='used', used_at=?, used_by=? WHERE id=?",
        (now_iso(), actor or "", row["id"]),
    )
    audit(
        conn, tenant_row["id"], actor, "استخدام جائزة",
        "{} — {}".format(row["code"], row["customer_name"]),
    )
    fresh = conn.execute(
        "SELECT r.*, c.name customer_name, rw.name reward_name FROM redemptions r "
        "JOIN customers c ON c.id=r.customer_id JOIN rewards rw ON rw.id=r.reward_id WHERE r.id=?",
        (row["id"],),
    ).fetchone()
    return serializers.redemption_ser(fresh)


def adjust_balance(conn, tenant_row, customer_row, data, actor="", staff_id=None):
    t = tenant_settings(tenant_row)
    if not t["services"].get("manual_adjust"):
        err(400, "خدمة التعديل اليدوي موقوفة من الإدارة العليا")
    sweep_all(conn, tenant_row["id"], customer_row)
    customer_row = get_customer(conn, customer_row["id"], tenant_row["id"])
    reason = str(data.get("reason") or "").strip()
    if not reason:
        err(400, "سبب التعديل مطلوب")
    try:
        p_delta = float(data.get("points") or 0)
        s_delta = int(float(data.get("stamps") or 0))
    except (TypeError, ValueError):
        err(400, "قيم التعديل غير صحيحة")
    if p_delta == 0 and s_delta == 0:
        err(400, "أدخل تعديلاً غير صفري")
    if float(customer_row["points"]) + p_delta < -1e-9:
        err(400, "لا يمكن أن يصبح رصيد النقاط سالباً")
    if int(customer_row["stamps"]) + s_delta < 0:
        err(400, "لا يمكن أن يصبح رصيد الأختام سالباً")
    # إنشاء العملية أولاً لربط الدفعة بها
    tx_id = insert_tx(
        conn, tenant_row["id"], customer_row["id"], "adjust", 0, p_delta, s_delta, "", reason, staff_id
    )
    if p_delta > 0:
        batch_id = grant_points(conn, customer_row["id"], p_delta, tx_id=tx_id)
        conn.execute("UPDATE transactions SET batch_id=? WHERE id=?", (batch_id, tx_id))
    elif p_delta < 0:
        spend_points(conn, customer_row, -p_delta)
    conn.execute(
        "UPDATE customers SET stamps=stamps+?, lifetime=lifetime+? WHERE id=?",
        (s_delta, max(p_delta, 0), customer_row["id"]),
    )
    audit(
        conn, tenant_row["id"], actor, "تعديل رصيد",
        "{}: {}".format(customer_row["name"], reason),
    )
    return customer_ser(conn, get_customer(conn, customer_row["id"]), with_batches=True)


def reverse_transaction(conn, tenant_row, tx_id, actor="", staff_id=None):
    tx = conn.execute(
        "SELECT * FROM transactions WHERE id=? AND tenant_id=?", (tx_id, tenant_row["id"])
    ).fetchone()
    if tx is None:
        err(404, "العملية غير موجودة")
    if tx["kind"] != "earn":
        err(400, "يمكن عكس عمليات الشراء (الاكتساب) فقط")
    if tx["status"] == "reversed":
        err(400, "هذه العملية معكوسة من قبل")
    t = tenant_settings(tenant_row)
    if not t["services"].get("reverse"):
        err(400, "خدمة عكس العمليات موقوفة من الإدارة العليا")
    customer_row = get_customer(conn, tx["customer_id"], tenant_row["id"])
    sweep_all(conn, tenant_row["id"], customer_row)
    customer_row = get_customer(conn, tx["customer_id"], tenant_row["id"])
    if float(customer_row["points"]) < float(tx["points"]) - 1e-9:
        err(400, "رصيد النقاط الحالي لا يكفي للعكس (ربما صُرفت النقاط)")
    if int(customer_row["stamps"]) < int(tx["stamps"]):
        err(400, "رصيد الأختام الحالي لا يكفي للعكس")
    if float(tx["points"]) > 0:
        if not spend_points(conn, customer_row, float(tx["points"]), preferred_batch_id=tx["batch_id"]):
            err(400, "رصيد النقاط الحالي لا يكفي للعكس")
    conn.execute("UPDATE transactions SET status='reversed' WHERE id=?", (tx["id"],))
    rev_invoice = (tx["invoice"] or "") + "-REV"
    suffix = 2
    while conn.execute(
        "SELECT id FROM transactions WHERE tenant_id=? AND invoice=?",
        (tenant_row["id"], rev_invoice),
    ).fetchone():
        rev_invoice = "{}-REV{}".format(tx["invoice"] or "", suffix)
        suffix += 1
    new_tx = insert_tx(
        conn, tenant_row["id"], customer_row["id"], "reverse",
        -float(tx["amount"]), -float(tx["points"]), -int(tx["stamps"]), rev_invoice, "عكس عملية شراء", staff_id,
    )
    conn.execute(
        "UPDATE customers SET stamps=stamps-?, spent=MAX(spent-?,0), visits=MAX(visits-1,0), lifetime=lifetime-? WHERE id=?",
        (int(tx["stamps"]), float(tx["amount"]), float(tx["points"]), customer_row["id"]),
    )
    notify(
        conn, tenant_row["id"], customer_row["id"], "عُكست عملية",
        "أُلغيت مكافآت عملية سابقة ({})".format(tx["invoice"]),
    )
    audit(conn, tenant_row["id"], actor, "عكس عملية", tx["invoice"])
    return {"reversedTxId": tx["id"], "newTxId": new_tx}


# ---------------------------------------------------------------- customers
def next_membership(conn, tenant_row):
    """رقم العضوية التالي لهذا النشاط وحده: بادئته + تسلسله الخاص (100001...).

    بهذا يكون لكل نشاط بطاقات مستقلة تماماً: نفس الشخص عضويته في المقهى
    NKH-100001 وفي المطعم DAR-100001 — رقم مختلف وبادئة مختلفة لكل تاجر.
    """
    prefix = (tenant_row["code_prefix"] or "").strip() or "T{}".format(tenant_row["id"])
    max_seq = 100000
    for r in conn.execute(
        "SELECT membership FROM customers WHERE tenant_id=?", (tenant_row["id"],)
    ).fetchall():
        try:
            seq = int(str(r["membership"]).rsplit("-", 1)[1])
        except (IndexError, ValueError):
            continue
        if seq > max_seq:
            max_seq = seq
    return "{}-{}".format(prefix, max_seq + 1)


def create_customer(conn, tenant_row, data, actor="", welcome=True):
    t = tenant_settings(tenant_row)
    name = str(data.get("name") or "").strip()
    phone = normalize_phone(data.get("phone"))
    if not name:
        err(400, "اسم العميل مطلوب")
    if not is_valid_phone(phone):
        err(400, "رقم الجوال غير صحيح (مثال: 0555000101 أو +9665xxxxxxxx)")
    limit = constants.PLANS[tenant_row["plan"]]["customers"]
    count = conn.execute(
        "SELECT COUNT(*) c FROM customers WHERE tenant_id=?", (tenant_row["id"],)
    ).fetchone()["c"]
    if count >= limit:
        err(400, "بلغت حد عملاء الباقة ({})".format(limit))
    dup = conn.execute(
        "SELECT id FROM customers WHERE tenant_id=? AND phone=?", (tenant_row["id"], phone)
    ).fetchone()
    if dup:
        err(400, "رقم الجوال مسجل في نشاطك من قبل")
    membership = next_membership(conn, tenant_row)
    cur = conn.execute(
        "INSERT INTO customers(tenant_id,name,phone,membership,points,stamps,lifetime,spent,visits,active,created_at)"
        " VALUES(?,?,?, ?,0,0,0,0,0,1,?)",
        (tenant_row["id"], name, phone, membership, now_iso()),
    )
    cid = cur.lastrowid
    welcome_granted = 0
    bonus = float(t["points"].get("welcomeBonus") or 0) if welcome else 0
    if bonus > 0 and t["services"].get("points"):
        tx_id = insert_tx(
            conn, tenant_row["id"], cid, "adjust", 0, bonus, 0, "", "مكافأة ترحيب"
        )
        expiry_days = int(t["points"].get("expiry") or 0)
        expires_at = now_dt() + timedelta(days=expiry_days) if expiry_days > 0 else None
        batch_id = grant_points(conn, cid, bonus, tx_id=tx_id, expires_at=expires_at)
        conn.execute("UPDATE transactions SET batch_id=? WHERE id=?", (batch_id, tx_id))
        conn.execute("UPDATE customers SET lifetime=lifetime+? WHERE id=?", (bonus, cid))
        welcome_granted = clean_number(bonus)
        notify(
            conn, tenant_row["id"], cid, "مكافأة ترحيب",
            "حصلت على {} نقطة ترحيبية".format(clean_number(bonus)),
        )
    audit(conn, tenant_row["id"], actor, "إضافة عميل", name)
    fresh = get_customer(conn, cid, tenant_row["id"])
    return {"customer": customer_ser(conn, fresh, with_batches=True), "welcomeGranted": welcome_granted}


def import_customers(conn, tenant_row, rows, actor=""):
    t = tenant_settings(tenant_row)
    if not t["services"].get("import"):
        err(400, "خدمة استيراد العملاء موقوفة من الإدارة العليا")
    if not isinstance(rows, list):
        err(400, "قائمة الاستيراد غير صحيحة")
    created, errors = 0, []
    seen = set()
    for i, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            errors.append({"row": i, "reason": "صف غير صالح"})
            continue
        name = str(row.get("name") or "").strip()
        phone = normalize_phone(row.get("phone"))
        if not name or not is_valid_phone(phone):
            errors.append({"row": i, "name": name, "phone": phone, "reason": "اسم أو جوال غير صالح"})
            continue
        if phone in seen:
            errors.append({"row": i, "name": name, "phone": phone, "reason": "مكرر داخل الملف"})
            continue
        seen.add(phone)
        try:
            create_customer(conn, tenant_row, {"name": name, "phone": phone}, actor=actor, welcome=False)
            created += 1
        except ApiError as exc:
            errors.append({"row": i, "name": name, "phone": phone, "reason": exc.message})
    audit(
        conn, tenant_row["id"], actor, "استيراد عملاء",
        "أُنشئ {} — أخطاء/تخطي {}".format(created, len(errors)),
    )
    return {"created": created, "skipped": len(errors), "errors": errors[:20]}


def send_notification(conn, tenant_row, data, actor=""):
    t = tenant_settings(tenant_row)
    if not t["services"].get("notifications"):
        err(400, "خدمة الإشعارات موقوفة من الإدارة العليا")
    title = str(data.get("title") or "").strip()
    body = str(data.get("body") or "").strip()
    if not title or not body:
        err(400, "عنوان الإشعار ونصه مطلوبان")
    seg_type = str(data.get("segmentType") or "all")
    tier_id = data.get("tierId")
    customers = conn.execute(
        "SELECT * FROM customers WHERE tenant_id=? AND active=1 ORDER BY id",
        (tenant_row["id"],),
    ).fetchall()
    recipients = []
    now = now_dt()
    for c in customers:
        if seg_type == "tier":
            tr = tier_of(conn, c)
            if not tr or str(tr["id"]) != str(tier_id):
                continue
        elif seg_type == "inactive":
            last = conn.execute(
                "SELECT MAX(created_at) m FROM transactions WHERE customer_id=? AND kind='earn' AND status='approved'",
                (c["id"],),
            ).fetchone()["m"]
            ref = parse_iso(last) or parse_iso(c["created_at"])
            if ref is None or (now - ref).days < 30:
                continue
        recipients.append(c)
    for c in recipients:
        notify(conn, tenant_row["id"], c["id"], title, body)
    audit(
        conn, tenant_row["id"], actor, "إرسال إشعار",
        "{} — للمستلمين {}".format(title, len(recipients)),
    )
    return {"recipients": len(recipients)}


# ---------------------------------------------------------------- reports
def range_cutoff(range_key):
    now = now_dt()
    if range_key in (None, "", "all"):
        return None
    days = {"1": 0, "7": 7, "30": 30, "90": 90}.get(str(range_key), 30)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return start - timedelta(days=days) if days else start


def _period_bounds(range_key):
    """ترجع (cur_start, cur_end, prev_start, prev_end, days_count) للفترة الحالية والسابقة."""
    now = now_dt()
    key = str(range_key or "30")
    if key == "all":
        return None, now, None, None, None
    days = {"1": 1, "7": 7, "30": 30, "90": 90}.get(key, 30)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if days == 1:
        cur_start = today_start
        prev_start = today_start - timedelta(days=1)
        prev_end = today_start
    else:
        cur_start = today_start - timedelta(days=days - 1)
        prev_start = cur_start - timedelta(days=days)
        prev_end = cur_start
    return cur_start, now, prev_start, prev_end, days


def _pct_delta(cur, prev):
    if prev is None:
        return None
    cur_f, prev_f = float(cur or 0), float(prev or 0)
    if prev_f == 0:
        # لا أساس للمقارنة (المهارة 5): لا تعرض +100% مضللة عند غياب الفترة السابقة
        return None
    return round(((cur_f - prev_f) / prev_f) * 100.0, 1)


def _period_summary(conn, tid, point_val, start_dt, end_dt):
    where = "tenant_id=?"
    params = [tid]
    r_where = "tenant_id=?"
    r_params = [tid]
    if start_dt is not None:
        where += " AND created_at>=?"
        params.append(iso(start_dt))
        r_where += " AND created_at>=?"
        r_params.append(iso(start_dt))
    if end_dt is not None:
        where += " AND created_at<?"
        params.append(iso(end_dt))
        r_where += " AND created_at<?"
        r_params.append(iso(end_dt))
    txs = conn.execute("SELECT * FROM transactions WHERE {}".format(where), params).fetchall()
    earn = [x for x in txs if x["kind"] == "earn" and x["status"] == "approved"]
    sales = sum(float(x["amount"]) for x in earn)
    granted = sum(max(float(x["points"]), 0) for x in earn)
    redeemed_value = sum(
        -float(x["points"]) * point_val
        for x in txs if x["kind"] == "redeem" and x["points"] < 0
    )
    reversals = sum(1 for x in txs if x["kind"] == "reverse")
    redemptions_count = conn.execute(
        "SELECT COUNT(*) c FROM redemptions WHERE {}".format(r_where), r_params
    ).fetchone()["c"]
    return {
        "sales": clean_number(sales),
        "earnCount": len(earn),
        "avgBasket": clean_number(sales / len(earn)) if earn else 0,
        "pointsGranted": clean_number(granted),
        "pointsRedeemedValue": clean_number(redeemed_value),
        "reversals": reversals,
        "redemptions": redemptions_count,
    }


def report_data(conn, tenant_row, range_key="30"):
    tid = tenant_row["id"]
    t = tenant_settings(tenant_row)
    point_val = float(t["points"].get("value") or 1)
    now = now_dt()
    cur_start, cur_end, prev_start, prev_end, days_count = _period_bounds(range_key)
    cur = _period_summary(conn, tid, point_val, cur_start, None)
    prev = _period_summary(conn, tid, point_val, prev_start, prev_end) if prev_start is not None else None

    liability_points = conn.execute(
        "SELECT COALESCE(SUM(points),0) s FROM customers WHERE tenant_id=? AND active=1", (tid,)
    ).fetchone()["s"]
    expiring30 = conn.execute(
        "SELECT COALESCE(SUM(b.remaining),0) s FROM point_batches b "
        "JOIN customers c ON c.id=b.customer_id WHERE c.tenant_id=? AND b.remaining>0 "
        "AND b.expires_at IS NOT NULL AND b.expires_at<=?",
        (tid, iso(now + timedelta(days=30))),
    ).fetchone()["s"]
    top = conn.execute(
        "SELECT * FROM customers WHERE tenant_id=? ORDER BY spent DESC LIMIT 5", (tid,)
    ).fetchall()

    # مبيعات يومية (آخر 7 أيام أو 14 يوماً للاتجاه والتوقعات)
    campaigns = conn.execute(
        "SELECT * FROM campaigns WHERE tenant_id=? AND active=1", (tid,)
    ).fetchall()
    daily_14 = []
    for offset in range(13, -1, -1):
        day_start = (now - timedelta(days=offset)).replace(hour=0, minute=0, second=0, microsecond=0)
        day_end = day_start + timedelta(days=1)
        row = conn.execute(
            "SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM transactions "
            "WHERE tenant_id=? AND kind='earn' AND status='approved' AND created_at>=? AND created_at<?",
            (tid, iso(day_start), iso(day_end)),
        ).fetchone()
        day_camp = None
        for c in campaigns:
            cs, ce = parse_iso(c["starts_at"]), parse_iso(c["ends_at"])
            if cs and ce and cs <= (day_start + timedelta(hours=12)) <= ce:
                day_camp = c["name"]
                break
        daily_14.append({
            "date": iso(day_start)[:10],
            "sales": clean_number(row["s"]),
            "txCount": row["c"],
            "isToday": offset == 0,
            "campaign": day_camp,
        })
    daily = daily_14[-7:]

    # تحليل القفزة الأعلى والتوقعات المبنية على البيانات (المهارة الرابعة)
    completed_days = [d for d in daily_14 if not d["isToday"] and d["sales"] > 0]
    spike_note = None
    if len(completed_days) >= 3:
        avg_completed = sum(d["sales"] for d in completed_days) / len(completed_days)
        peak = max(completed_days, key=lambda d: d["sales"])
        if avg_completed > 0 and peak["sales"] >= avg_completed * 1.2:
            pct_above = round(((peak["sales"] - avg_completed) / avg_completed) * 100.0, 1)
            reason = "تزامنت مع حملة «{}»".format(peak["campaign"]) if peak["campaign"] else "أعلى نشاط شراء مسجل"
            spike_note = {
                "date": peak["date"],
                "sales": peak["sales"],
                "avg": clean_number(avg_completed),
                "pctAbove": pct_above,
                "reason": reason,
            }

    active_14 = [d["sales"] for d in daily_14[:-1] if d["sales"] > 0]
    forecast = None
    if active_14:
        avg_d = sum(active_14) / len(active_14)
        min_d = min(active_14)
        max_d = max(active_14)
        # مدى تحفظي +/- بناءً على التباين الفعلي للأيام النشطة
        low_30 = round(max(0.0, (avg_d * 0.85 + min_d * 0.15) * 30), 0)
        high_30 = round((avg_d * 0.85 + max_d * 0.15) * 30, 0)
        conf = "عالية" if len(active_14) >= 10 else ("متوسطة" if len(active_14) >= 5 else "أولية")
        forecast = {
            "basisDays": 14,
            "activeDays": len(active_14),
            "avgDaily": clean_number(avg_d),
            "minSales": clean_number(min_d),
            "maxSales": clean_number(max_d),
            "rangeLow": clean_number(low_30),
            "rangeHigh": clean_number(high_30),
            "confidence": conf,
        }

    deltas = None
    if prev is not None:
        deltas = {
            "sales": _pct_delta(cur["sales"], prev["sales"]),
            "earnCount": _pct_delta(cur["earnCount"], prev["earnCount"]),
            "avgBasket": _pct_delta(cur["avgBasket"], prev["avgBasket"]),
            "pointsGranted": _pct_delta(cur["pointsGranted"], prev["pointsGranted"]),
            "redemptions": _pct_delta(cur["redemptions"], prev["redemptions"]),
            "reversals": _pct_delta(cur["reversals"], prev["reversals"]),
        }

    insights = []
    if prev is not None and (cur["sales"] > 0 or prev["sales"] > 0):
        d_sales = deltas["sales"]
        if d_sales is None:
            insights.append({
                "kind": "neutral",
                "text": "لا توجد مبيعات في الفترة السابقة للمقارنة — مبيعات الفترة الحالية {} خلال {} يوماً".format(
                    clean_number(cur["sales"]), days_count
                ),
            })
        else:
            direction = "ارتفعت" if d_sales >= 0 else "تراجعت"
            insights.append({
                "kind": "ok" if d_sales > 0 else ("bad" if d_sales < 0 else "neutral"),
                "text": "مبيعات الولاء {} بنسبة {}% مقارنة بالفترة السابقة (من {} إلى {})".format(
                    direction, abs(d_sales), clean_number(prev["sales"]), clean_number(cur["sales"])
                ),
            })
    if spike_note:
        insights.append({
            "kind": "info",
            "text": "أعلى يوم في آخر 14 يوماً سجل {} (+{}% عن المتوسط اليومي {}) — {}".format(
                spike_note["sales"], spike_note["pctAbove"], spike_note["avg"], spike_note["reason"]
            ),
            "date": spike_note["date"],
        })
    if expiring30 > 0:
        insights.append({
            "kind": "warn",
            "text": "تنتهي {} نقطة خلال 30 يوماً القادمة لدى العملاء — أرسل إشعار تذكير لزيادة الزيارات".format(
                clean_number(expiring30)
            ),
        })

    return {
        "range": str(range_key or "all"),
        "daysCount": days_count,
        "periodStart": iso(cur_start)[:10] if cur_start else None,
        "periodEnd": iso(cur_end)[:10],
        "prevPeriodStart": iso(prev_start)[:10] if prev_start else None,
        "prevPeriodEnd": iso(prev_end - timedelta(seconds=1))[:10] if prev_end else None,
        "sales": cur["sales"],
        "earnCount": cur["earnCount"],
        "avgBasket": cur["avgBasket"],
        "pointsGranted": cur["pointsGranted"],
        "pointsRedeemedValue": cur["pointsRedeemedValue"],
        "reversals": cur["reversals"],
        "redemptions": cur["redemptions"],
        "prev": prev,
        "deltas": deltas,
        "liabilityPoints": clean_number(liability_points),
        "liabilityValue": clean_number(float(liability_points) * point_val),
        "expiring30Points": clean_number(expiring30),
        "topCustomers": [
            {
                "id": c["id"], "name": c["name"], "membership": c["membership"],
                "spent": clean_number(c["spent"]), "points": clean_number(c["points"]),
            }
            for c in top
        ],
        "dailySales": daily,
        "dailySales14": daily_14,
        "sparkline": [d["sales"] for d in daily],
        "spikeNote": spike_note,
        "forecast": forecast,
        "insights": insights,
    }


def answer_analytics_question(conn, tenant_row, question):
    """إجابة حقيقية مبنية على بيانات SQLite (المهارة الرابعة: لا مدح بلا رقم)."""
    q = str(question or "").strip()
    if not q:
        err(400, "اكتب سؤالاً أو كلمة بحث")
    rep = report_data(conn, tenant_row, "30")
    cur = tenant_row["currency"] or "ر.س"
    ql = q.lower()
    answers = []

    if any(w in ql for w in ("توقع", "مستقبل", "القادم", "جاي", "forecast")):
        fc = rep.get("forecast")
        if fc:
            answers.append({
                "title": "توقع مبيعات الـ 30 يوماً القادمة",
                "summary": "بناءً على أداء آخر {} يوماً ({} أيام نشطة بمتوسط {} {} يومياً)، المبيعات المتوقعة بين {} {} و{} {} (درجة ثقة: {}).".format(
                    fc["basisDays"], fc["activeDays"], clean_number(fc["avgDaily"]), cur,
                    clean_number(fc["rangeLow"]), cur, clean_number(fc["rangeHigh"]), cur, fc["confidence"]
                ),
                "actionView": "reports",
                "actionLabel": "فتح التقارير التفصيلية",
            })
        else:
            answers.append({
                "title": "بيانات غير كافية للتوقع",
                "summary": "لم تُسجَّل عمليات شراء مكتملة في آخر 14 يوماً لبناء مدى توقعات موثوق.",
            })

    if any(w in ql for w in ("قفز", "ارتف", "انخف", "ليش", "لماذا", "سبب", "ذرو", "أعلى")):
        sp = rep.get("spikeNote")
        d_txt = ""
        if rep.get("deltas") and rep["deltas"].get("sales") is not None:
            d = rep["deltas"]["sales"]
            d_txt = "مبيعات آخر 30 يوماً تغيّرت بنسبة {}% (من {} {} إلى {} {}). ".format(
                ("+" + str(d) if d > 0 else str(d)), rep["prev"]["sales"], cur, rep["sales"], cur
            )
        elif rep.get("prev"):
            d_txt = "لا توجد فترة سابقة كافية للمقارنة (مبيعات الفترة السابقة صفر). "
        if sp:
            d_txt += "أبرز قفزة كانت يوم {} بمبلغ {} {} (+{}% فوق المتوسط {}) — {}.".format(
                sp["date"], sp["sales"], cur, sp["pctAbove"], sp["avg"], sp["reason"]
            )
        answers.append({
            "title": "تحليل تغيّر المبيعات والقفزات",
            "summary": d_txt or "المبيعات في الفترة الحالية {} {} عبر {} عملية.".format(rep["sales"], cur, rep["earnCount"]),
            "actionView": "reports",
            "actionLabel": "مراجعة الرسم البياني",
        })

    if any(w in ql for w in ("عميل", "عملاء", "أفضل", "زيار", "انفاق", "إنفاق")):
        top = rep.get("topCustomers") or []
        if top:
            top_s = "، ".join("{} ({} {})".format(c["name"], c["spent"], cur) for c in top[:3])
            answers.append({
                "title": "أعلى العملاء إنفاقاً",
                "summary": "يتصدر القائمة: {}. إجمالي التزام النقاط لدى العملاء {} نقطة ({} {}).".format(
                    top_s, rep["liabilityPoints"], rep["liabilityValue"], cur
                ),
                "actionView": "customers",
                "actionLabel": "إدارة العملاء",
            })

    if any(w in ql for w in ("نقاط", "انته", "صلاحي", "التزام", "رصيد")):
        answers.append({
            "title": "حالة النقاط والالتزامات",
            "summary": "النقاط القائمة لدى العملاء: {} نقطة بقيمة {} {}. تنتهي {} نقطة خلال 30 يوماً القادمة، ومُنحت {} نقطة في آخر 30 يوماً.".format(
                rep["liabilityPoints"], rep["liabilityValue"], cur, rep["expiring30Points"], rep["pointsGranted"]
            ),
            "actionView": "notifs",
            "actionLabel": "إرسال تذكير للعملاء",
        })

    if any(w in ql for w in ("حمل", "عرض", "جائز", "استبدال", "عكس")):
        answers.append({
            "title": "الحملات والاستبدالات",
            "summary": "خلال آخر 30 يوماً: {} استبدال بقيمة نقاط {} {}، و{} عملية معكوسة.".format(
                rep["redemptions"], rep["pointsRedeemedValue"], cur, rep["reversals"]
            ),
            "actionView": "campaigns",
            "actionLabel": "إدارة الحملات",
        })

    if not answers:
        d_s = ""
        if rep.get("deltas") and rep["deltas"].get("sales") is not None:
            d_s = " (تغيّر {:+}% عن الـ 30 يوماً السابقة)".format(rep["deltas"]["sales"])
        answers.append({
            "title": "ملخص النشاط لآخر 30 يوماً",
            "summary": "المبيعات: {} {}{} عبر {} عملية اكتساب بمتوسط سلة {} {}. الالتزام القائم: {} نقطة ({} {}).".format(
                rep["sales"], cur, d_s, rep["earnCount"], rep["avgBasket"], cur,
                rep["liabilityPoints"], rep["liabilityValue"], cur
            ),
            "actionView": "reports",
            "actionLabel": "عرض التقرير الكامل",
        })

    return {"question": q, "answers": answers, "report": rep}
