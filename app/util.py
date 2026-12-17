# -*- coding: utf-8 -*-
"""أدوات وقت وأرقام صغيرة مشتركة بين الطبقات."""
import re
from datetime import datetime, timedelta, timezone

PHONE_RE = re.compile(r"^(\+?\d{10,15}|05\d{8})$")


def now_dt():
    return datetime.now(timezone.utc).astimezone()


def iso(dt):
    if dt is None:
        return None
    return dt.isoformat(timespec="seconds")


def now_iso():
    return iso(now_dt())


def parse_iso(s):
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def add_days(dt, days):
    return dt + timedelta(days=days)


def clean_number(v):
    """حوّل 12.0 إلى 12 واترك الكسور كما هي (لعرض النقاط)."""
    if v is None:
        return None
    f = float(v)
    return int(f) if f.is_integer() else round(f, 2)


def is_valid_phone(phone):
    if not phone:
        return False
    cleaned = re.sub(r"[\s\-()]", "", str(phone).strip())
    return bool(PHONE_RE.match(cleaned))


def normalize_phone(phone):
    """تطبيع الجوال السعودي لصيغة وطنية واحدة 05xxxxxxxx.

    يقبل ‎+9665xxxxxxxx و‎9665xxxxxxxx و‎5xxxxxxxx و‎05xxxxxxxx ويدمجها كلها.
    """
    cleaned = re.sub(r"[\s\-()]", "", str(phone or "").strip())
    m = re.match(r"^(?:\+966|966)(5\d{8})$", cleaned)
    if m:
        return "0" + m.group(1)
    if re.match(r"^5\d{8}$", cleaned):
        return "0" + cleaned
    return cleaned
