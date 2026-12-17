# -*- coding: utf-8 -*-
"""تحويل صفوف SQLite إلى قواميس JSON للواجهة."""
import json

from . import constants
from .util import clean_number, parse_iso


def _loads(s, default):
    try:
        v = json.loads(s or "")
        return v if isinstance(v, dict) else default
    except (ValueError, TypeError):
        return default


def tenant_ser(row):
    if row is None:
        return None
    d = dict(row)
    plan = constants.PLANS.get(d["plan"], constants.PLANS["basic"])
    return {
        "id": d["id"],
        "name": d["name"],
        "type": d["type"],
        "plan": d["plan"],
        "status": d["status"],
        "currency": d["currency"] or "ر.س",
        "codePrefix": d.get("code_prefix") or "",
        "limits": plan,
        "theme": _loads(d["theme_json"], constants.default_theme(d["type"], d["name"])),
        "services": _loads(d["services_json"], constants.default_services()),
        "points": _loads(d["points_json"], constants.default_points()),
        "stamps": _loads(d["stamps_json"], constants.default_stamps()),
        "createdAt": d["created_at"],
    }


def user_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "name": d["name"],
        "email": d["email"],
        "role": d["role"],
        "active": bool(d["active"]),
        "perms": _loads(d["perms_json"], {}),
        "createdAt": d["created_at"],
    }


def tier_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "name": d["name"],
        "min": clean_number(d["min_points"]),
        "mult": clean_number(d["mult"]),
        "benefits": d["benefits"],
    }


def reward_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "name": d["name"],
        "description": d.get("description", ""),
        "mode": d["mode"],
        "cost": clean_number(d["cost"]),
        "benefitType": d["benefit_type"],
        "benefitValue": clean_number(d["benefit_value"]),
        "unit": d["unit"],
        "validity": d["validity_days"],
        "stock": d["stock"],  # None = غير محدود
        "active": bool(d["active"]),
        "usedCount": d.get("used_count", 0) or 0,
    }


def campaign_ser(row):
    from .util import now_dt

    d = dict(row)
    now = now_dt()
    starts, ends = parse_iso(d["starts_at"]), parse_iso(d["ends_at"])
    if not d["active"]:
        status = "disabled"
    elif starts and now < starts:
        status = "upcoming"
    elif ends and now > ends:
        status = "ended"
    else:
        status = "current"
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "name": d["name"],
        "bonusPercent": clean_number(d["bonus_percent"]),
        "startsAt": d["starts_at"],
        "endsAt": d["ends_at"],
        "active": bool(d["active"]),
        "status": status,
    }


def tx_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "customerId": d["customer_id"],
        "customerName": d.get("customer_name") or "",
        "kind": d["kind"],
        "amount": clean_number(d["amount"]),
        "points": clean_number(d["points"]),
        "stamps": d["stamps"],
        "invoice": d["invoice"],
        "note": d["note"],
        "status": d["status"],
        "batchId": d.get("batch_id"),
        "at": d["created_at"],
    }


def redemption_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "customerId": d["customer_id"],
        "customerName": d.get("customer_name") or "",
        "rewardId": d["reward_id"],
        "rewardName": d.get("reward_name") or "",
        "code": d["code"],
        "status": d["status"],
        "expiresAt": d.get("expires_at"),
        "usedAt": d.get("used_at"),
        "usedBy": d.get("used_by") or "",
        "at": d["created_at"],
    }


def notification_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "customerId": d["customer_id"],
        "customerName": d.get("customer_name") or "",
        "title": d["title"],
        "body": d["body"],
        "read": bool(d["is_read"]),
        "at": d["created_at"],
    }


def audit_ser(row):
    d = dict(row)
    return {
        "id": d["id"],
        "tenantId": d["tenant_id"],
        "tenantName": d.get("tenant_name") or "",
        "actor": d["actor"],
        "action": d["action"],
        "details": d["details"],
        "at": d["created_at"],
    }
