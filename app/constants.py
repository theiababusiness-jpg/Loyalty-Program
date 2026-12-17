# -*- coding: utf-8 -*-
"""ثوابت مشتركة: باقات، خدمات، قوالب أنشطة، صلاحيات."""

SERVICES = {
    "points": "نظام النقاط",
    "stamps": "نظام الأختام",
    "rewards": "الجوائز",
    "tiers": "مستويات العضوية",
    "campaigns": "الحملات الترويجية",
    "customer_app": "تطبيق العميل",
    "notifications": "الإشعارات",
    "import": "استيراد العملاء",
    "manual_adjust": "التعديل اليدوي",
    "reverse": "عكس العمليات",
}

PLANS = {
    "basic": {"label": "أساسية", "customers": 200, "staff": 3},
    "pro": {"label": "احترافية", "customers": 2000, "staff": 15},
    "enterprise": {"label": "مؤسسات", "customers": 100000, "staff": 200},
}

PRESETS = {
    "cafe": {"label": "مقهى", "brand": "#7c4a21", "brand2": "#c89b6a"},
    "restaurant": {"label": "مطعم", "brand": "#b45309", "brand2": "#f59e0b"},
    "retail": {"label": "متجر تجزئة", "brand": "#0f766e", "brand2": "#2dd4bf"},
    "salon": {"label": "صالون وخدمات", "brand": "#9d4e6e", "brand2": "#e8a2bf"},
    "general": {"label": "نشاط عام", "brand": "#2563eb", "brand2": "#93c5fd"},
}

PERM_KEYS = ["earn", "redeem", "adjust", "reverse", "reports"]
PERM_LABELS = {
    "earn": "احتساب",
    "redeem": "استبدال",
    "adjust": "تعديل",
    "reverse": "عكس",
    "reports": "تقارير",
}

ALL_PERMS = {k: 1 for k in PERM_KEYS}
CASHIER_PERMS = {"earn": 1, "redeem": 1, "adjust": 0, "reverse": 0, "reports": 0}


def default_theme(type_key, name):
    p = PRESETS.get(type_key, PRESETS["general"])
    return {
        "brandName": name,
        "logo": (name.strip()[0] if name and name.strip() else "و"),
        "brand": p["brand"],
        "brand2": p["brand2"],
        "template": "glass",
        "sidebar": "glass",
        "bg": "light",
        "radius": 18,
        "density": "comfortable",
        "font": 15.5,
    }


def default_services(off=()):
    return {k: (k not in off) for k in SERVICES}


def default_points(percent=2, welcome_bonus=0):
    return {
        "percent": percent,
        "value": 1,
        "min": 0,
        "rounding": "floor",
        "max": 0,
        "expiry": 365,
        "welcomeBonus": welcome_bonus,
    }


def default_stamps():
    return {"target": 8, "per": 1, "min": 20}
