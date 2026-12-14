# S01 — البنية التحتية والمكونات المشتركة

> جزء من [تدقيق البنية](../README.md). الصفحات: login.html (+ الوحدات المشتركة في كل الصفحات). الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

تقديم الأساس المشترك لكل الصفحات:

- المصادقة وحراسة الصفحات.
- عميل Supabase.
- الترويسة والقائمة.
- الأدوات المشتركة (تنسيق، ترقيم، تحميل مكتبات).
- إصدار الأصول.
- أدوات الجودة (اختبارات، فحص، تنسيق).

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  HTML[صفحة HTML + import map + modulepreload] --> SC[supabase-client.js]
  SC -->|top-level await| AG[auth-guard.requireAccess]
  AG --> AC[auth-core: APP_PAGES] & AS[auth-storage: local/tab/recovery] & CL[check-limiter]
  AG --> PM[permissions + page-catalog: canAccessPage]
  SC --> SR[supabase-raw → jsDelivr supabase-js]
  HTML --> SU[session-ui → site-header, permission-ui, image-viewer]
  HTML --> SH[shared.js → image-thumbnails]
```

**الإقلاع:**

1. كل صفحة تحمل import map بأرقام `?v=`.
2. سكربت مضمن يضع `data-auth-pending`.
3. الوحدة الرئيسية تستورد `supabase-client.js`، الذي ينتظر `requireAccess()`. هذا ينشئ الجلسة من التخزين المختار، ويقرأ `app_members` للمستخدم، ثم يقرر الوصول أو إعادة التوجيه.
4. بعدها تبني `session-ui` الترويسة والقائمة من `PAGE_GROUPS`، ويخفي `permission-ui` العناصر غير المسموحة.

**الأدوات:**

- `npm test`: Node test runner مع PGlite.
- `npm run check`: ESLint وPrettier و`check-assets`.
- Playwright بثلاث تهيئات.
- `scripts/asset-version.mjs` لإصدار الأصول.
- CI في `.github/workflows`.

## 3. الصفحات والملفات التابعة

- **الصفحة:** `login.html` (PG-02).
- **الوحدات:**
  - `js/supabase-raw.js`, `supabase-client.js`
  - `auth-core.js`, `auth-guard.js`, `auth-storage.js`, `check-limiter.js`, `login.js`
  - `session-ui.js`, `site-header.js`, `permission-ui.js`
  - `shared.js`, `image-cache.js`, `image-viewer.js`, `image-variants.js`, `image-thumbnails.js`
  - `js/core/*`, `js/ui/*`
- **الأدوات:** `scripts/*.mjs`, `eslint.config.js`, `playwright*.config.js`, `tests/`.
- **المكتبات:** `vendor/`.

## 4. مصادر البيانات

- Supabase Auth: الجلسة.
- `app_members`: الدور، الصلاحيات، النشاط.
- `localStorage`/`sessionStorage`: نمط الجلسة، الترويسة المضغوطة.
- Storage: الصور المصغرة.

## 5. العلاقات بالأقسام الأخرى

يخدم كل الأقسام.

العلاقات الجوهرية:

- REL-030: بوابة المصادقة.
- REL-031: `permission-ui`.
- REL-005: الأثر الجانبي للصور المصغرة.
- REL-027: التفويض، مع S10.

## 6. قواعد العمل الحالية

- الصفحة لا تعرض محتواها قبل التحقق.
- صفحة غير مسموحة تُحوّل إلى أول صفحة مسموحة.
- ثلاثة أنماط جلسة:
  - local: تذكرني.
  - tab: جلسة التبويب.
  - recovery: استعادة كلمة المرور.
- الإنفاذ الحقيقي في القاعدة، والواجهة تخفي فقط.

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                                         | الخطورة | النوع | حالة الإثبات         |
| ------------------------------------------ | ------------------------------------------------------------------------------- | ------- | ----- | -------------------- |
| [ISS-005](../15-issue-register.md#iss-005) | مساران للكتابة: RPC ذرية مقابل كتابة مباشرة على الجداول من المتصفح              | High    | ARCH  | مثبت بالكود          |
| [ISS-019](../15-issue-register.md#iss-019) | تطابق قاعدة الإنتاج مع المستودع غير قابل للتحقق                                 | High    | PROC  | مثبت (وثائق متعارضة) |
| [ISS-020](../15-issue-register.md#iss-020) | لا baseline للمخطط الأساسي ولا تعريف لـ Storage في المستودع                     | Medium  | PROC  | مثبت                 |
| [ISS-026](../15-issue-register.md#iss-026) | supabase-js يُحمَّل وقت التشغيل من jsDelivr دون تثبيت سلامة (SRI)               | Medium  | CODE  | مثبت                 |
| [ISS-027](../15-issue-register.md#iss-027) | استيراد supabase-client.js له أثر جانبي (top-level await للتحقق من الصفحة)      | Low     | ARCH  | مثبت                 |
| [ISS-036](../15-issue-register.md#iss-036) | إخفاء عناصر الصلاحيات عبر قوائم معرّفات ثابتة وMutationObserver على كامل الصفحة | Medium  | ARCH  | مثبت                 |
| [ISS-043](../15-issue-register.md#iss-043) | أساليب متعددة لكشف التعديل المتزامن                                             | Low     | ARCH  | مثبت                 |
| [ISS-047](../15-issue-register.md#iss-047) | ترجمة أخطاء الخادم بمطابقة نصوص الرسائل                                         | Low     | CODE  | مثبت                 |
| [ISS-055](../15-issue-register.md#iss-055) | فحوص الجودة تفشل على main الحالي (Prettier وإصدارات الأصول)                     | Medium  | CODE  | مثبت بالتشغيل        |
| [ISS-056](../15-issue-register.md#iss-056) | migrations تعيد تعريف الدوال كاملة وأحيانًا بتعديل نصي لمصدرها                  | Low     | PROC  | مثبت                 |
| [ISS-058](../15-issue-register.md#iss-058) | اختبارات المتصفح لا تعمل محليًا دون متغير بيئة (نسخة Chromium مثبتة)            | Low     | CODE  | مثبت بالتشغيل        |

## 8. التكرارات والتراكمات

- **أدوات صغيرة مكررة:**
  - 11 تعريفًا لـ`$`.
  - ~20 دالة رسائل.
  - `todayISO` مقابل `cairoDay`.
  - المرجع: [ISS-024](../15-issue-register.md#iss-024).
- **صادرات ميتة:** في `shared.js` و`permissions.js` ([ISS-023](../15-issue-register.md#iss-023)).
- **كتلة `auth-pending`:** مكررة في 32 صفحة ([ISS-025](../15-issue-register.md#iss-025)).
- **migrations:** تعيد تعريف الدوال كاملة عدة مرات ([ISS-056](../15-issue-register.md#iss-056)).
- **مزدوج المصدر:** html2canvas من vendor ومن CDN.

## 9. المخاطر المستقبلية

- [RSK-001](../16-risk-register.md): اختلاف الإنتاج عن المستودع.
- [RSK-002](../16-risk-register.md): الاعتماد على CDN.
- [RSK-016](../16-risk-register.md): اعتياد فشل CI.
- [RSK-101](../16-risk-register.md): كسر سلاسل triggers عند التعديل.

## 10. الوظائف التي يجب الحفاظ عليها

- **الإنفاذ في القاعدة**، والواجهة للعرض.
- **idempotency** عبر `p_id` وpendingKey والبصمة.
- **عدم وجود أداة بناء:** بساطة النشر على GitHub Pages.
- **import maps** مع إصدار الأصول و`check-assets`.
- **اختبارات PGlite:** تبني المخطط من migrations؛ أهم أصل للتحقق.
- **تحميل المكتبات الثقيلة عند الطلب مع SRI:** `script-loader`.

## 11. التحسينات المقترحة

1. **CODE:**
   - إصلاح `npm run check` ([ISS-055](../15-issue-register.md#iss-055)).
   - SRI أو vendoring لـsupabase-js ([ISS-026](../15-issue-register.md#iss-026)).
   - توحيد `$` والرسائل في `ui/feedback.js` ([ISS-024](../15-issue-register.md#iss-024)).
   - حذف الصادرات الميتة ([ISS-023](../15-issue-register.md#iss-023)).
2. **CODE:** وحدة RPC مشتركة تحوّل رموز الأخطاء إلى رسائل ([ISS-047](../15-issue-register.md#iss-047)).
3. **ARCH:** baseline للمخطط وتعريف Storage في المستودع ([ISS-020](../15-issue-register.md#iss-020))، بعد [DEC-001](../17-decision-register.md#dec-001).
4. **ARCH:** سياسة migrations: دالة واحدة لكل ملف تعريف، أو `CREATE OR REPLACE` مع اختبار تطابق ([ISS-056](../15-issue-register.md#iss-056)).

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                           | التصنيف                | الإجراء المقترح                                |
| ------- | -------------------------------------------------- | ---------------------- | ---------------------------------------------- |
| REL-030 | auth-guard / supabase-client → كل الصفحات          | صحيحة يجب الحفاظ عليها | حفظ                                            |
| REL-031 | permission-ui → DOM كل الصفحات                     | تحتاج تحسيناً          | تعديل: سمات data-permission بدل قوائم المحددات |
| REL-005 | shared.js → image-thumbnails → Storage item-images | تحتاج تحسيناً          | تعديل: استدعاء صريح                            |

## 13. البدائل الهندسية

- **مصادقة الواجهة:**
  - (أ) الإبقاء على top-level await، وهو يعمل وبسيط.
  - (ب) دالة `boot()` صريحة لكل صفحة: أوضح في الترتيب، لكنها تغيير في 35 صفحة.
  - التوصية: (أ) مع توثيق.
- **إطار عمل:** لا يُقترح. النمط الحالي (وحدات ES + خدمة/نموذج/عرض) كافٍ إذا عُمم.
- **أداة بناء:** غير ضرورية الآن. ما تحتاجه المرحلة (SRI، إصدار الأصول) متوفر بالسكربتات.

## 14. القرارات المطلوبة منك

- [DEC-001](../17-decision-register.md#dec-001): طريقة التحقق من الإنتاج.
- [DEC-002](../17-decision-register.md#dec-002): قاعدة مسار الكتابة.

## 15. أثر القرارات المحتملة على بقية النظام

- **[DEC-002](../17-decision-register.md#dec-002):** يحدد حجم العمل في:
  - S02: التحديث الجماعي.
  - S03: الجهات.
  - S05: رأس المستند والاستيراد.
  - S06: حالات الطلب.
- **[DEC-001](../17-decision-register.md#dec-001):** شرط مسبق لكل تعديل على القاعدة.
