/* constants.js — ثوابت عرض (الخادم يبقى مرجع التحقق النهائي). */
(function () {
  'use strict';
  var H = window.H;
  H.SERVICES = {
    points: 'نظام النقاط', stamps: 'نظام الأختام', rewards: 'الجوائز',
    tiers: 'مستويات العضوية', campaigns: 'الحملات الترويجية', customer_app: 'تطبيق العميل', notifications: 'الإشعارات',
    import: 'استيراد العملاء', manual_adjust: 'التعديل اليدوي', reverse: 'عكس العمليات',
  };
  H.PLANS = {
    basic: { label: 'أساسية', customers: 200, staff: 3 },
    pro: { label: 'احترافية', customers: 2000, staff: 15 },
    enterprise: { label: 'مؤسسات', customers: 100000, staff: 200 },
  };
  H.PRESETS = {
    cafe: { label: 'مقهى', brand: '#7c4a21', brand2: '#c89b6a' },
    restaurant: { label: 'مطعم', brand: '#b45309', brand2: '#f59e0b' },
    retail: { label: 'متجر تجزئة', brand: '#0f766e', brand2: '#2dd4bf' },
    salon: { label: 'صالون وخدمات', brand: '#9d4e6e', brand2: '#e8a2bf' },
    general: { label: 'نشاط عام', brand: '#2563eb', brand2: '#93c5fd' },
  };
  H.SERVICE_INFO = {
    points: 'منح النقاط بنسبة من الشراء واستبدال قيمتها وفق إعدادات النشاط',
    stamps: 'بطاقات أختام الشراء المتكرر وجوائزها المرتبطة بها',
    rewards: 'كتالوج الجوائز وإصدار رموز الاستبدال والتحقق منها',
    tiers: 'تصنيف العملاء حسب نقاط العمر ومضاعفات الاكتساب المترتبة عليها',
    campaigns: 'عروض نقاط إضافية مؤقتة تُحتسب تلقائياً على عمليات الشراء ضمن نوافذ زمنية',
    customer_app: 'تطبيق العميل: المحفظة وبطاقة QR والجوال والإشعارات',
    notifications: 'إرسال إشعارات من لوحة النشاط إلى شرائح العملاء',
    import: 'استيراد جماعي للعملاء عبر ملفات CSV مع التحقق والحدود',
    manual_adjust: 'تعديل أرصدة العملاء يدوياً لأسباب موثّقة في سجل التدقيق',
    reverse: 'عكس عمليات الشراء وتصحيح الأخطاء التشغيلية',
  };
  H.PERM_LABELS = { earn: 'احتساب', redeem: 'استبدال', adjust: 'تعديل', reverse: 'عكس', reports: 'تقارير' };
  H.NAV = {
    engineer: [
      ['overview', 'نظرة عامة'], ['tenants', 'الأنشطة التجارية'], ['services', 'الخدمات'],
      ['identity', 'هوية وتخصيص الواجهات'], ['staff', 'موظفو المنشآت'],
      ['audit', 'سجل التدقيق'], ['connection', 'طريقة الوصل والنسخ'],
    ],
    manager: [
      ['overview', 'نظرة عامة'], ['customers', 'العملاء'], ['ops', 'العمليات والمسح'],
      ['rewards', 'الجوائز'], ['points', 'إعدادات النقاط'], ['stamps', 'الأختام والمستويات'],
      ['campaigns', 'الحملات'], ['reports', 'التقارير'], ['notifs', 'الإشعارات'], ['staffro', 'الموظفون'],
    ],
    customer: [
      ['memberships', 'عضوياتي'], ['wallet', 'محفظتي'], ['rewards', 'جوائز'],
      ['card', 'بطاقتي'], ['notifs', 'إشعارات'], ['history', 'سجل'], ['profile', 'حسابي'],
    ],
  };
  H.TX_KINDS = { earn: 'اكتساب', redeem: 'استبدال/دفع', reverse: 'عكس', adjust: 'تعديل/استرداد', expire: 'انتهاء نقاط' };
})();
