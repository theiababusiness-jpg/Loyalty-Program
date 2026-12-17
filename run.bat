@echo off
chcp 65001 >nul
cd /d %~dp0
title منصة الولاء — خادم Python المحلي

set "PY="
REM أولاً: Python حقيقية مثبّتة عبر uv (موجودة على هذا الجهاز)
for /d %%D in ("%APPDATA%\uv\python\cpython-*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
if not defined PY for /d %%D in ("%LOCALAPPDATA%\uv\python\cpython-*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
REM ثانياً: مشغّل py أو python الحقيقي في PATH (رابط متجر ويندوز الوهمي يُرفض لأنه يفشل في التنفيذ)
if not defined PY py -3 -c "import sys" >nul 2>&1 && set "PY=py -3"
if not defined PY python -c "import sys" >nul 2>&1 && set "PY=python"
REM أخيراً: uv run (ينزّل مفسراً عند الحاجة)
if not defined PY where uv >nul 2>nul && set "PY=uv run --no-project --python 3.12 python"

if not defined PY (
  echo.
  echo  [خطأ] لم يتم العثور على Python 3.10 أو أحدث على هذا الجهاز.
  echo  ثبّت Python من https://www.python.org/downloads/
  echo  مع تفعيل خيار "Add python.exe to PATH" أثناء التثبيت، ثم أعد المحاولة.
  echo.
  pause
  exit /b 1
)

echo.
echo  تشغيل خادم منصة الولاء باستخدام: %PY%
echo  سيختار الخادم منفذاً حراً تلقائياً (8000 إن كان متاحاً) ويفتح المتصفح بنفسه.
echo  أبقِ هذه النافذة مفتوحة أثناء الاستخدام.
echo.
%PY% server.py
echo.
echo توقف الخادم. اضغط أي مفتاح للخروج...
pause >nul
