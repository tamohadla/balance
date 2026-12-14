# S07 — التقارير ولوحة المتابعة والأرشيف

> جزء من [تدقيق البنية](../README.md). الصفحات: index.html، purchases-report، sales-report (+4 نسخ preview/test)، archive.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

- **لوحة المتابعة:** ملخص يومي ومهام معلقة.
- **تقارير المشتريات والمبيعات:** فلاتر، تجميع، طباعة، تصدير.
- **الأرشفة المنطقية:** للفترات المنتهية، مع استعراض المؤرشف.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  IDX[index.html] --> DJ[dashboard.js] -->|dashboard_daily_movements، quantity_review_archive_list، archive_finance_register| DB[(RPC)]
  RP[*-report.html] --> RPJ[reports-preview.js 1121 سطرًا] -->|archive_report_moves| DB
  RPJ --> RC[report-cards/aggregates/line-order/print-preview/visible/controls]
  AR[archive.html] --> AJ[archive.js] -->|archive_preview → archive_apply token| AE[(app_private.archive_*)]
  AE -.archive_guard + archive_write_gate.-> ALL[(كل جداول المستندات)]
```

- **التقارير:** تقرأ عبر RPC واحدة، و`date_basis` يحدد تاريخ الإدخال أو التاريخ الورقي/الحركة.
- **الأرشفة:** تمر بخطوتين: معاينة ثم تطبيق بـtoken.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-01, PG-06, PG-17..PG-22.
- **الوحدات:**
  - `dashboard.js`
  - `reports-preview.js`, `report-*.js` (7)
  - `archive.js`
- **CSS:** `pages/dashboard.css`, `pages/reports-preview.css` (228 قاعدة، 14 media)، `pages/archive.css`.

## 4. مصادر البيانات

- **RPCs:**
  - `archive_report_moves`, `archive_stock_list`, `archive_item_history`
  - `archive_finance_register`, `quantity_review_archive_list`
  - `dashboard_daily_movements`
  - `archive_preview`, `archive_apply`
- **الجداول:**
  - `app_private.archive_requests/batches/entries`

## 5. العلاقات بالأقسام الأخرى

- **يقرأ من:** S04 وS05 وS08 وS09.
- **يجمّد:** كل المستندات عبر الأرشيف (REL-025).
- **يتعارض مع:** S03، في إعادة التسمية (REL-006).

العلاقات: REL-025, REL-026, REL-036.

## 6. قواعد العمل الحالية

- **المؤرشف لا يُعدل.** للتعديل يجب الاستعادة أولًا.
- **المرتجع على أصل مؤرشف** مسموح.
- **قفل الأرشفة:** تتطلب READ COMMITTED (`ARCHIVE_REQUIRES_READ_COMMITTED`)، وتقفل كل الكتابات أثناءها.
- **الأرشفة منطقية:** البيانات تبقى في جداولها.
- **`archive_report_moves` لا يطبق فلتر نطاق الأرشفة:** التقارير تشمل المؤرشف دائمًا. القرار [DEC-017](../17-decision-register.md#dec-017): إضافة اختيار النطاق ليتوحد السلوك مع صفحات المراجعة (خاصية مستقبلية، لا تُنفذ الآن).

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                                   | الخطورة | النوع | حالة الإثبات                |
| ------------------------------------------ | ------------------------------------------------------------------------- | ------- | ----- | --------------------------- |
| [ISS-013](../15-issue-register.md#iss-013) | تعدد مفاهيم التاريخ للمستند الواحد                                        | Medium  | RULE  | مثبت بالكود                 |
| [ISS-018](../15-issue-register.md#iss-018) | قفل كتابة عام: كل كتابة على ~10 جداول تأخذ نفس advisory lock              | Medium  | ARCH  | مثبت بالكود؛ الأثر غير مقاس |
| [ISS-021](../15-issue-register.md#iss-021) | صفحات تقارير مكررة/قديمة وصفحة تجريبية ما زالت منشورة ومسجلة في الصلاحيات | Low     | CODE  | مثبت                        |
| [ISS-030](../15-issue-register.md#iss-030) | صفحات تحمّل جداول كاملة إلى المتصفح                                       | Medium  | ARCH  | مثبت بالكود؛ الأثر غير مقاس |
| [ISS-031](../15-issue-register.md#iss-031) | archive_report_moves يحسب sale_document حتى 3 مرات لكل صف                 | Low     | CODE  | مثبت بالكود؛ غير مقاس       |
| [ISS-052](../15-issue-register.md#iss-052) | تسمية RPCs القراءة بـ archive_* رغم أنها القراءة العامة للنظام            | Low     | CODE  | مثبت                        |
| [ISS-054](../15-issue-register.md#iss-054) | إعادة تسمية عميل/مورد تفشل إن كان لديه مستند مؤرشف                        | High    | FUNC  | مثبت بالتجربة المحلية       |
| [ISS-057](../15-issue-register.md#iss-057) | نسخة الصفحة الواحدة تجمع كل الطبقات (ملفات تحكم كبيرة)                    | Medium  | ARCH  | مثبت                        |

## 8. التكرارات والتراكمات

- **صفحات مكررة:** 4 صفحات preview/test متطابقة أو قديمة ([ISS-021](../15-issue-register.md#iss-021)).
- **تسمية مضللة:** دوال قراءة عامة تحمل اسم `archive_*` ([ISS-052](../15-issue-register.md#iss-052))، لأنها أضيفت مع الأرشيف ثم صارت مصدر القراءة لكل شيء.
- **حجم الملفات:** `reports-preview.js` 1121 سطرًا، رغم تقسيم بعض أجزائه.

## 9. المخاطر المستقبلية

- [RSK-007](../16-risk-register.md): بطء التقارير مع النمو (لا ترقيم من الخادم).
- [RSK-008](../16-risk-register.md): القفل العام.
- [RSK-103](../16-risk-register.md): روابط محفوظة للصفحات المكررة.

## 10. الوظائف التي يجب الحفاظ عليها

- **الأرشفة بخطوتين** مع token.
- **حارس الأرشيف** في القاعدة.
- **نطاق active/archived/all** في القوائم.
- **أجزاء التقارير المستخرجة** (`report-*.js`).

## 11. التحسينات المقترحة

1. **إعادة تسمية دوال القراءة** أو تغليفها بأسماء محايدة ([ISS-052](../15-issue-register.md#iss-052)، CODE + ARCH، مع الحفاظ على التوافق).
2. **تقييم `sale_document`** مرة واحدة لكل صف ([ISS-031](../15-issue-register.md#iss-031)) بعد `EXPLAIN`.
3. **مصير الصفحات المكررة:** [DEC-011](../17-decision-register.md#dec-011).
4. **قياس أثر القفل العام** قبل تغييره.

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                   | التصنيف       | الإجراء المقترح                                       |
| ------- | ------------------------------------------ | ------------- | ----------------------------------------------------- |
| REL-025 | archive → كل المستندات                     | تحتاج تحسيناً | تحسين بعد قياس                                        |
| REL-026 | reports → stock_moves/groups               | تحتاج تحسيناً | تحسين                                                 |
| REL-036 | *-report-preview/test → reports-preview.js | مكررة         | إزالة ([DEC-011](../17-decision-register.md#dec-011)) |
| REL-006 | business_contacts → stock_entry_groups     | خاطئة         | تعديل ([DEC-004](../17-decision-register.md#dec-004)) |

## 13. البدائل الهندسية

- **القفل:**
  - (أ) القفل العام (الحالي).
  - (ب) قفل لكل جدول.
  - (ج) قفل لكل فترة.
  - التوصية: إبقاء (أ) حتى يُثبت القياس مشكلة؛ البساطة هنا قيمة.

## 14. القرارات المطلوبة منك

- [DEC-011](../17-decision-register.md#dec-011)
- [DEC-009](../17-decision-register.md#dec-009): تاريخ الفلترة في التقارير والأرشفة.
- ~~هل تشمل التقارير المؤرشف دائمًا؟~~ محسوم: [DEC-017](../17-decision-register.md#dec-017) — إضافة اختيار النطاق (خاصية مستقبلية).

## 15. أثر القرارات المحتملة على بقية النظام

أي تغيير في `archive_guard` يمس كل الأقسام الكاتبة.

إعادة تسمية الدوال تمس:

- S05 و S08 و S09: الواجهات.
- الاختبارات.
