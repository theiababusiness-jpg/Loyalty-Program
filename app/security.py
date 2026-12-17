# -*- coding: utf-8 -*-
"""أمان: تجزئة كلمات المرور (PBKDF2)، رموز جلسات، رموز OTP.

ملاحظة إنتاجية: كلمات المرور لا تُحفظ نصية أبداً هنا (بعكس النسخة التجريبية
السابقة)، ورمز الجلسة يُحفظ مجزّأاً SHA-256 في قاعدة البيانات.
"""
import hashlib
import hmac
import secrets

ITERATIONS = 210_000


def hash_password(password):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", str(password).encode("utf-8"), salt, ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(ITERATIONS, salt.hex(), dk.hex())


def verify_password(password, stored):
    try:
        algo, iters, salt_hex, hash_hex = str(stored).split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", str(password).encode("utf-8"), bytes.fromhex(salt_hex), int(iters)
        )
        return hmac.compare_digest(dk.hex(), hash_hex)
    except (ValueError, TypeError):
        return False


def new_token():
    return secrets.token_urlsafe(32)


def hash_token(token):
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def new_otp_code():
    return "{:06d}".format(secrets.randbelow(900000) + 100000)
