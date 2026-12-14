# S10 — الإدارة والصلاحيات وسجل العمليات

> جزء من [تدقيق البنية](../README.md). الصفحات: account.html، users.html، operation-history.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

- **إدارة حسابات الأعضاء:** دعوة، تفعيل، دور، صلاحيات صفحات وإجراءات، إعادة تعيين كلمة المرور.
- **الحساب الشخصي.**
- **سجل العمليات.**

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  U[users.html] --> UJ[users.js] -->|POST| EF[Edge manage-accounts<br/>list/history/save/invite/reset]
  EF -->|service_role| AM[(app_members)] & AE[(account_events)] & AU[(auth.users)]
  AM -->|CHECK valid_section_permissions| AM
  AM --> SQL[section_access / operation_allowed / explicit_page_permissions] --> RLS[RLS + guard_explicit_*]
  AM --> JS[permissions.js + page-catalog.js → canAccessPage + permission-ui]
  OH[operation-history.html] --> OE[(operation_events)]
```

**نموذجان:**

- **القديم:** دور (admin, viewer, assistant) + مفاتيح أقسام.
- **الصريح:** `page_model='manage'` + مفاتيح `page_*` و`action_*`.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-03..PG-05.
- **الوحدات:**
  - `users.js`, `account.js`, `operation-history.js`
  - `permissions.js`, `page-catalog.js`, `permission-ui.js`
- **Edge Function:** `supabase/functions/manage-accounts/{index.ts, handler.js}`.

## 4. مصادر البيانات

- `app_members`, `account_events`, `operation_events`
- Supabase Auth

## 5. العلاقات بالأقسام الأخرى

- **يحكم الوصول:** في كل الأقسام (REL-027).
- **السجل:** يستقبل الأحداث من triggers على 6 جداول ودوال التدقيق والأرشفة (REL-029).
- **الإدارة:** REL-028.

## 6. قواعد العمل الحالية

- **حماية آخر مسؤول:** لا يمكن إزالة آخر مسؤول (`LAST_ADMIN`).
- **مفاتيح الصلاحيات:** يُتحقق منها بـCHECK في القاعدة.
- **عمليات الحسابات:** تمر عبر Edge Function بصلاحية admin.
- **الدور viewer:** يستطيع إنشاء طلب ([ISS-042](../15-issue-register.md#iss-042)).

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                                         | الخطورة | النوع  | حالة الإثبات             |
| ------------------------------------------ | ------------------------------------------------------------------------------- | ------- | ------ | ------------------------ |
| [ISS-012](../15-issue-register.md#iss-012) | رصيد المخزون في inventory_balances يعتمد على صلاحية القارئ                      | Medium  | ARCH   | مثبت بالمخطط (أثر محتمل) |
| [ISS-015](../15-issue-register.md#iss-015) | نموذجا صلاحيات متوازيان (أقسام قديم + صفحات صريح) في SQL وJS والـ Edge Function | High    | ARCH   | مثبت بالكود              |
| [ISS-016](../15-issue-register.md#iss-016) | قائمة مفاتيح الصلاحيات مكررة في 3 أماكن وانحرفت فعلًا                           | Medium  | CODE   | مثبت بالكود              |
| [ISS-023](../15-issue-register.md#iss-023) | صادرات ميتة وطبقات توافق متروكة                                                 | Low     | CODE   | مثبت                     |
| [ISS-036](../15-issue-register.md#iss-036) | إخفاء عناصر الصلاحيات عبر قوائم معرّفات ثابتة وMutationObserver على كامل الصفحة | Medium  | ARCH   | مثبت                     |
| [ISS-040](../15-issue-register.md#iss-040) | سجل العمليات لا يغطي جداول مهمة                                                 | Medium  | ARCH   | مثبت                     |
| [ISS-041](../15-issue-register.md#iss-041) | operation_events بلا سياسة احتفاظ ويخزن الصف كاملًا قبل/بعد                     | Low     | FUTURE | مثبت                     |
| [ISS-042](../15-issue-register.md#iss-042) | دور viewer يعني «عرض وإنشاء طلبات»                                              | Low     | RULE   | مثبت                     |

## 8. التكرارات والتراكمات

- **3 قوائم مفاتيح:** JS، Edge، SQL.
- **`valid_section_permissions`:** أعيد تعريفها 5 مرات.
- **ثوابت قديمة** في `permissions.js`.
- **`admin_save_member`:** wrapper قديم بخمسة معاملات.
- **`permission-ui`:** قوائم محددات ثابتة + MutationObserver.

## 9. المخاطر المستقبلية

- [RSK-003](../16-risk-register.md): تباعد نموذجي الصلاحيات.
- [RSK-011](../16-risk-register.md): أثر غير مسجل.
- [RSK-012](../16-risk-register.md): نمو السجل.
- [RSK-102](../16-risk-register.md): إغلاق صفحات على مستخدمين عند الترحيل.

## 10. الوظائف التي يجب الحفاظ عليها

- **الإنفاذ في القاعدة.**
- **Edge Function** كنقطة وحيدة لـservice_role.
- **حماية آخر مسؤول.**
- **`account_events` منفصل** عن سجل العمليات.

## 11. التحسينات المقترحة

1. **مصدر واحد للمفاتيح:** جدول أو دالة SQL تُقرأ من Edge والواجهة، أو ملف JSON مشترك يُولَّد منه SQL ([DEC-003](../17-decision-register.md#dec-003)).
2. **سمات `data-permission`** على العناصر بدل قوائم المحددات.
3. **توسيع `record_operation`** وسياسة احتفاظ ([DEC-015](../17-decision-register.md#dec-015)).

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                      | التصنيف       | الإجراء المقترح |
| ------- | --------------------------------------------- | ------------- | --------------- |
| REL-027 | app_members.permissions → كل الصفحات والجداول | تحتاج تحسيناً | تعديل           |
| REL-028 | users.html → app_members                      | تحتاج تحسيناً | تعديل           |
| REL-029 | triggers → operation_events                   | ناقصة         | إضافة تغطية     |
| REL-031 | permission-ui → DOM كل الصفحات                | تحتاج تحسيناً | تعديل           |

## 13. البدائل الهندسية

- **الترحيل:**
  - (أ) ترحيل فوري للنموذج الصريح.
  - (ب) توحيد المصدر أولًا ثم ترحيل تدريجي.
  - التوصية: (ب).

## 14. القرارات المطلوبة منك

- [DEC-003](../17-decision-register.md#dec-003)
- [DEC-015](../17-decision-register.md#dec-015)
- [DEC-016](../17-decision-register.md#dec-016)

## 15. أثر القرارات المحتملة على بقية النظام

كل الصفحات (الإخفاء والوصول) وكل RLS والـtriggers `guard_explicit_*`.

هذا أعلى قرار أثرًا في النظام.
