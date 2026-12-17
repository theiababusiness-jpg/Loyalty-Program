# -*- coding: utf-8 -*-
"""اختبارات API سريعة تعمل على الـdispatch مباشرة بقاعدة مؤقتة (بدون شبكة).

التشغيل:  python tests/test_api.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import api, db  # noqa: E402
from app.engine import ApiError  # noqa: E402


def call(conn, method, path, body=None, token=None, query=""):
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    return api.dispatch(conn, method, path, query, headers, body or {})


def expect_error(fn, status):
    try:
        fn()
    except ApiError as exc:
        assert exc.status == status, "expected {} got {}: {}".format(status, exc.status, exc.message)
        return exc.message
    raise AssertionError("expected ApiError({})".format(status))


def main():
    tmp = tempfile.mkdtemp(prefix="loyalty-test-")
    db_path = os.path.join(tmp, "test.db")
    conn = db.connect(db_path)
    db.init_db(conn)

    # الصحة والدخول الخاطئ
    status, health = call(conn, "GET", "/api/health")
    assert status == 200 and health["ok"], health
    expect_error(lambda: call(conn, "POST", "/api/auth/login",
                              {"portal": "manager", "email": "manager@loyalty.local", "password": "wrong"}), 401)

    # دخول المدير
    _, mgr = call(conn, "POST", "/api/auth/login",
                  {"portal": "manager", "email": "manager@loyalty.local", "password": "123456"})
    mtoken = mgr["token"]
    assert mgr["me"]["kind"] == "manager" and mgr["me"]["tenant"]["name"] == "مقهى النخبة"

    # دخول الكاشير — الإعدادات ممنوعة له على الخادم
    _, cash = call(conn, "POST", "/api/auth/login",
                   {"portal": "manager", "email": "cashier@loyalty.local", "password": "123456"})
    ctoken = cash["token"]
    expect_error(lambda: call(conn, "PATCH", "/api/settings/points", {"percent": 9}, token=ctoken), 403)

    # قائمة العملاء والبحث
    _, custs = call(conn, "GET", "/api/customers", token=mtoken, query="q=ساره&page=1")
    assert custs["total"] >= 1, custs

    # احتساب شراء: 5%... إعدادات المقهى 2% وبدون حملة = 2 نقطة لكل 100.
    # الحملة البذرية نشطة (+50%) والمستوى فضي (x1) لسارة (lifetime=524 -> ذهبي x1.25!)
    # Sara lifetime = 124+400=524 => Gold mult 1.25. 100*2%*1.25*1.5 = 3.75 -> floor 3
    _, detail = call(conn, "GET", "/api/customers/1", token=mtoken)
    before_points = detail["customer"]["points"]
    _, earn = call(conn, "POST", "/api/operations/earn",
                   {"customerId": 1, "amount": 100, "invoice": "TEST-INV-1", "mode": "both"}, token=mtoken)
    assert earn["points"] == 3, earn
    assert earn["stamps"] == 1, earn
    assert earn["customer"]["points"] == before_points + 3, earn

    # فاتورة مكررة تُرفض
    expect_error(lambda: call(conn, "POST", "/api/operations/earn",
                              {"customerId": 1, "amount": 100, "invoice": "TEST-INV-1", "mode": "both"}, token=mtoken), 400)

    # دفع بالنقاط بما يتجاوز الفاتورة يُرفض
    expect_error(lambda: call(conn, "POST", "/api/operations/pay",
                              {"customerId": 1, "total": 2, "points": 10, "invoice": "TEST-PAY-1"}, token=mtoken), 400)

    # دفع صحيح: 3 نقاط = 3 ر.س من فاتورة 80
    _, pay = call(conn, "POST", "/api/operations/pay",
                  {"customerId": 1, "total": 80, "points": 3, "invoice": "TEST-PAY-2"}, token=mtoken)
    assert pay["value"] == 3 and pay["remainingCash"] == 77, pay

    # استبدال جائزة نقاط (خصم 15 ر.س بـ15 نقطة) ثم مسح رمز الجائزة + التحقق مرتين
    _, rewards = call(conn, "GET", "/api/rewards", token=mtoken)
    reward15 = next(r for r in rewards["items"] if r["name"] == "خصم 15 ر.س")
    _, redeemed = call(conn, "POST", "/api/redemptions",
                       {"customerId": 1, "rewardId": reward15["id"]}, token=mtoken)
    code = redeemed["redemption"]["code"]
    _, scanned_red = call(conn, "POST", "/api/customers/scan", {"code": code}, token=mtoken)
    assert scanned_red["kind"] == "redemption" and scanned_red["redemption"]["code"] == code, scanned_red
    _, verified = call(conn, "POST", "/api/redemptions/verify", {"code": code}, token=mtoken)
    assert verified["redemption"]["status"] == "used", verified
    expect_error(lambda: call(conn, "POST", "/api/redemptions/verify", {"code": code}, token=mtoken), 400)

    # عكس عملية الشراء يعيد النقاط والأختام
    tx_id = earn["tx"]["id"]
    _, detail2 = call(conn, "GET", "/api/customers/1", token=mtoken)
    mid_points, mid_stamps = detail2["customer"]["points"], detail2["customer"]["stamps"]
    call(conn, "POST", "/api/operations/reverse", {"txId": tx_id}, token=mtoken)
    _, detail3 = call(conn, "GET", "/api/customers/1", token=mtoken)
    assert detail3["customer"]["points"] == mid_points - 3, detail3["customer"]
    assert detail3["customer"]["stamps"] == mid_stamps - 1, detail3["customer"]
    expect_error(lambda: call(conn, "POST", "/api/operations/reverse", {"txId": tx_id}, token=mtoken), 400)

    # عزل الأنشطة: مدير المقهى لا يرى عميل مطعم الدار (id=4)
    expect_error(lambda: call(conn, "GET", "/api/customers/4", token=mtoken), 404)

    # OTP العميل + المحفظة
    _, otp = call(conn, "POST", "/api/auth/otp/request", {"phone": "0555000101"})
    _, verified_otp = call(conn, "POST", "/api/auth/otp/verify",
                           {"phone": "0555000101", "code": otp["demoCode"]})
    authtoken = verified_otp["token"]
    _, wallet = call(conn, "GET", "/api/customer/wallet", token=authtoken)
    assert wallet["customer"]["membership"].startswith("NKH-"), wallet
    # نفس الشخص في 3 أنشطة: 3 أرقام عضوية مختلفة تماماً (بادئة كل نشاط)
    codes = [m["membership"] for m in verified_otp["me"]["memberships"]]
    assert len(codes) == 3 and len(set(codes)) == 3, codes
    assert set(codes) == {"NKH-100001", "DAR-100001", "LMS-100001"}, codes
    # مسح بطاقة نشاط آخر لدى المقهى يُرفض برسالة تتبع النشاط
    msg = expect_error(lambda: call(conn, "POST", "/api/customers/scan",
                                    {"code": "DAR-100001"}, token=mtoken), 404)
    assert "نشاطاً آخر" in msg, msg
    _, cust_rewards = call(conn, "GET", "/api/customer/rewards", token=authtoken)
    assert len(cust_rewards["items"]) >= 1, cust_rewards
    _, notifs = call(conn, "GET", "/api/customer/notifications", token=authtoken)
    assert notifs["unread"] >= 1, notifs

    # المهندس: إنشاء نشاط + موظف بمحدودية الباقة
    _, eng = call(conn, "POST", "/api/auth/login",
                  {"portal": "engineer", "email": "engineer@loyalty.local", "password": "123456"})
    etoken = eng["token"]
    _, created = call(conn, "POST", "/api/tenants",
                      {"name": "متجر الاختبار", "type": "retail", "plan": "basic", "percent": 4,
                       "managerName": "مدير الاختبار", "managerEmail": "testmgr@loyalty.local",
                       "managerPassword": "123456"}, token=etoken)
    new_tenant = created["tenant"]
    assert new_tenant["limits"]["customers"] == 200, new_tenant
    assert new_tenant["codePrefix"], new_tenant
    # أول عميل في النشاط الجديد يحصل فوراً على عضوية ببادئة هذا النشاط
    _, new_mgr = call(conn, "POST", "/api/auth/login",
                      {"portal": "manager", "email": "testmgr@loyalty.local", "password": "123456"})
    _, created_cust = call(conn, "POST", "/api/customers",
                           {"name": "عميل المتجر", "phone": "0555000999"}, token=new_mgr["token"])
    assert created_cust["customer"]["membership"] == "{}-100001".format(new_tenant["codePrefix"]), created_cust
    _, staff_list = call(conn, "GET", "/api/staff", token=etoken,
                         query="tenantId={}".format(new_tenant["id"]))
    assert len(staff_list["items"]) == 1, staff_list

    # إعدادات نقاط المدير تنعكس
    _, patched = call(conn, "PATCH", "/api/settings/points",
                      {"percent": 5, "value": 1, "min": 0, "rounding": "floor", "max": 0, "expiry": 365, "welcomeBonus": 0},
                      token=mtoken)
    assert patched["tenant"]["points"]["percent"] == 5, patched

    # تقرير مع مقارنة الفترات والبيانات اليومية والتوقعات
    _, report = call(conn, "GET", "/api/reports", token=mtoken, query="range=30")
    assert report["report"]["sales"] > 0, report

    # الدخول الموحّد من الرابط الرئيسي الوحيد: الدور من الحساب نفسه
    _, auto_eng = call(conn, "POST", "/api/auth/login",
                       {"portal": "auto", "email": "engineer@loyalty.local", "password": "123456"})
    assert auto_eng["me"]["kind"] == "engineer", auto_eng
    _, auto_mgr = call(conn, "POST", "/api/auth/login",
                       {"portal": "auto", "email": "manager@loyalty.local", "password": "123456"})
    assert auto_mgr["me"]["kind"] == "manager", auto_mgr
    assert "deltas" in report["report"] and report["report"]["deltas"] is not None, report
    assert any(d["isToday"] for d in report["report"]["dailySales"]), report

    # التحقق من إنشاء حملة جديدة (إصلاح نقص tenant_id) + سؤال تحليلي
    _, new_camp = call(conn, "POST", "/api/campaigns",
                       {"name": "حملة اختبار", "bonusPercent": 25,
                        "startsAt": "2026-12-01", "endsAt": "2026-12-31", "active": True},
                       token=mtoken)
    assert new_camp["campaign"]["name"] == "حملة اختبار", new_camp

    _, ask = call(conn, "POST", "/api/manager/ask", {"question": "توقع المبيعات وأفضل العملاء"}, token=mtoken)
    assert len(ask["answers"]) >= 2, ask

    # معرف غير رقمي يرجع 400 لا 500
    expect_error(lambda: call(conn, "POST", "/api/operations/earn",
                              {"customerId": "abc", "amount": 10, "invoice": "BAD-1"}, token=mtoken), 400)

    # محفظة العميل تشمل الدفعات والحملة النشطة
    assert "batches" in wallet["customer"] and len(wallet["customer"]["batches"]) >= 1, wallet

    # دخول العميل بكلمة المرور: تسجيل ذاتي + تفعيل أول مرة + تذكّرني + تغيير
    _, public_tenants = call(conn, "GET", "/api/customer/tenants")
    assert any(t["codePrefix"] == "NKH" for t in public_tenants["items"]), public_tenants
    _, reg = call(conn, "POST", "/api/customer/register",
                  {"tenantId": 1, "name": "عميل جديد", "phone": "+966555000777", "password": "pass1234"})
    assert reg["me"]["customer"]["membership"] == "NKH-100004", reg
    assert reg["me"]["customer"]["phone"] == "0555000777", reg
    expect_error(lambda: call(conn, "POST", "/api/customer/register",
                              {"tenantId": 1, "name": "مكرر", "phone": "0555000777", "password": "pass1234"}), 400)
    expect_error(lambda: call(conn, "POST", "/api/auth/customer-password",
                              {"phone": "0555000777", "password": "wrongpass"}), 401)
    _, pw_login = call(conn, "POST", "/api/auth/customer-password",
                       {"phone": "555000777", "password": "pass1234", "rememberMe": True})
    assert pw_login["me"]["customer"]["id"] == reg["me"]["customer"]["id"], pw_login
    # تفعيل أول مرة لعميل أنشأه المدير بلا كلمة مرور (محمد NKH-100002)
    msg = expect_error(lambda: call(conn, "POST", "/api/auth/customer-password",
                                    {"phone": "0555000102", "password": "whatever1"}), 401)
    assert "لم يُفعّل" in msg, msg
    _, claimed = call(conn, "POST", "/api/customer/set-password",
                      {"phone": "0555000102", "membership": "NKH-100002", "newPassword": "claim123"})
    assert claimed["me"]["customer"]["membership"] == "NKH-100002", claimed
    expect_error(lambda: call(conn, "POST", "/api/customer/set-password",
                              {"phone": "0555000102", "membership": "NKH-100002", "newPassword": "claim456"}), 400)
    _, changed = call(conn, "POST", "/api/customer/change-password",
                      {"currentPassword": "claim123", "newPassword": "newpass99"},
                      token=claimed["token"])
    assert changed["ok"], changed
    _, relogin = call(conn, "POST", "/api/auth/customer-password",
                      {"phone": "0555000102", "password": "newpass99"})
    assert relogin["me"]["customer"]["id"] == claimed["me"]["customer"]["id"], relogin

    # خدمة الحملات قابلة للإيقاف من الإدارة العليا: تُرفض واجهاتها وتختفي مكافأتها من الاحتساب
    assert call(conn, "GET", "/api/campaigns", token=mtoken)[1]["items"], "no campaigns seeded"
    call(conn, "PATCH", "/api/tenants/1/services", {"key": "campaigns", "value": False}, token=etoken)
    expect_error(lambda: call(conn, "GET", "/api/campaigns", token=mtoken), 403)
    _, preview_off = call(conn, "POST", "/api/operations/preview",
                          {"customerId": 1, "amount": 100}, token=mtoken)
    # نسبة الاختبار المعدّلة سابقاً 5% × مستوى ذهبي 1.25 = 6.25 دون حملة
    assert preview_off["points"] == 6 and not preview_off["campaign"], preview_off
    call(conn, "PATCH", "/api/tenants/1/services", {"key": "campaigns", "value": True}, token=etoken)
    _, preview_on = call(conn, "POST", "/api/operations/preview",
                         {"customerId": 1, "amount": 100}, token=mtoken)
    assert preview_on["points"] == 9 and preview_on["campaign"], preview_on

    # تصدير واستيراد نسخة احتياطية يحافظ على code_prefix
    _, exported = call(conn, "GET", "/api/backup/export", token=etoken)
    assert "code_prefix" in exported["tables"]["tenants"][0], exported["tables"]["tenants"][0]
    _, imp = call(conn, "POST", "/api/backup/import", {"tables": exported["tables"]}, token=etoken)
    assert imp["ok"], imp

    conn.close()
    print("OK — كل اختبارات API نجحت (قاعدة مؤقتة: {})".format(db_path))


if __name__ == "__main__":
    main()
