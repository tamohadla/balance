# S09 — المالية: التسعير والاعتماد وحسابات العملاء

> جزء من [تدقيق البنية](../README.md). الصفحات: finance-invoices.html، finance-customers.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

- **تسعير فواتير البيع المدققة.**
- **اعتمادها ماليًا:** لقطة مجمدة.
- **طباعتها PDF.**
- **عرض إجماليات المبيعات المعتمدة لكل عميل.**

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  FI[finance-invoices.html] & FC[finance-customers.html] --> F[finance.js 1011 سطرًا]
  F -->|readAllRows| R1[archive_finance_register] & R2[finance_sales_register] & R3[finance_customer_sales]
  F -->|save_finance_sales_invoice revision+version| FS[(finance_sales_invoices)]
  FS -->|approved_at| P{{protect_approved_sale}} -.يقفل.-> SM[(stock_moves)]
  F --> PDF[finance-invoice-pdf: html2canvas + pdf-lib]
  F --> FCV[finance-customers-view] & FIL[finance-invoice-list]
```

**السعر المقترح:** آخر سعر معتمد لنفس الجهة والمادة.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-36, PG-37.
- **الوحدات:**
  - `finance.js`, `finance-invoice-list.js`, `finance-customers-view.js`, `finance-invoice-pdf.js`
  - `invoice-catalog.js`, `accountant-invoice-number.js`, `sale-reference.js`
- **CSS:** `pages/finance.css`, `pages/finance-invoice-list.css`.

## 4. مصادر البيانات

- `finance_sales_invoices`
- `finance_sales_register` (VIEW), `finance_customer_sales` (VIEW)
- `archive_finance_register`
- `finance_contact_directory`

## 5. العلاقات بالأقسام الأخرى

- **يعتمد على:** S08 (بوابة التدقيق).
- **يقفل:** S05.
- **يتأثر بـ:** S03 (الاسم بالـcascade) وS07 (الأرشيف).

العلاقات: REL-008, REL-022, REL-023, REL-024.

## 6. قواعد العمل الحالية

- **الاعتماد مشروط** بتدقيق الكميات.
- **اللقطة المالية:** تحفظ الأسعار والخصم والرقم، وهي تكرار مقصود.
- **إعادة التسعير:** تعديل البيع بعد التسعير يتطلبها (`needs_reprice`).
- **لا ذمم ولا مدفوعات.**

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                                  | الخطورة | النوع  | حالة الإثبات                |
| ------------------------------------------ | ------------------------------------------------------------------------ | ------- | ------ | --------------------------- |
| [ISS-013](../15-issue-register.md#iss-013) | تعدد مفاهيم التاريخ للمستند الواحد                                       | Medium  | RULE   | مثبت بالكود                 |
| [ISS-030](../15-issue-register.md#iss-030) | صفحات تحمّل جداول كاملة إلى المتصفح                                      | Medium  | ARCH   | مثبت بالكود؛ الأثر غير مقاس |
| [ISS-046](../15-issue-register.md#iss-046) | لا نموذج للمستحقات والمدفوعات؛ «حسابات العملاء» مجاميع مبيعات معتمدة فقط | Medium  | FUTURE | مثبت (غياب)                 |
| [ISS-048](../15-issue-register.md#iss-048) | قواعد رقم المحاسب منفذة في SQL (دالتان + 3 قيود) وفي JS                  | Low     | CODE   | مثبت                        |
| [ISS-057](../15-issue-register.md#iss-057) | نسخة الصفحة الواحدة تجمع كل الطبقات (ملفات تحكم كبيرة)                   | Medium  | ARCH   | مثبت                        |

## 8. التكرارات والتراكمات

- **`finance.js` يخدم صفحتين** بمسؤوليات متعددة (1011 سطرًا).
- **مصدران لـhtml2canvas.**

## 9. المخاطر المستقبلية

- [RSK-007](../16-risk-register.md): تحميل كامل.
- **الطلب على الذمم:** قد يدفع لإضافتها داخل `finance.js` بدل وحدة مستقلة.
- **اختبار PDF:** فشل محليًا، والسبب المرجح بيئة Chromium (غير مؤكد).

## 10. الوظائف التي يجب الحفاظ عليها

- **اللقطة المالية المجمدة.**
- **القفل بعد الاعتماد.**
- **التحقق المزدوج** revision + version.
- **فصل صفحة العملاء** للعرض فقط.

## 11. التحسينات المقترحة

1. **تقسيم `finance.js`:** خدمة بيانات، تسعير (نموذج خالص)، عرض لكل صفحة.
2. **ترقيم أو تجميع من الخادم** بعد قياس الأحجام ([ISS-030](../15-issue-register.md#iss-030)).
3. **توحيد html2canvas.**

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                                         | التصنيف                  | الإجراء المقترح                                                |
| ------- | ---------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------- |
| REL-008 | business_contacts → finance_sales_invoices                       | تحتاج مناقشة قاعدة العمل | حسب [DEC-004](../17-decision-register.md#dec-004)              |
| REL-022 | quantity_reviews + sale_invoice_numbers → finance_sales_invoices | صحيحة يجب الحفاظ عليها   | حفظ                                                            |
| REL-023 | finance approval → stock_moves                                   | صحيحة يجب الحفاظ عليها   | حفظ                                                            |
| REL-024 | finance → العملاء (ذمم)                                          | ناقصة                    | إضافة مستقبلًا ([DEC-013](../17-decision-register.md#dec-013)) |

## 13. البدائل الهندسية

- **الذمم:**
  - (أ) جدول مدفوعات + VIEW أرصدة، مستقبلًا.
  - (ب) خارج النظام.
- **التوصية:** تأجيلها حتى بعد إعادة الهيكلة.

## 14. القرارات المطلوبة منك

- [DEC-013](../17-decision-register.md#dec-013)
- [DEC-009](../17-decision-register.md#dec-009): `issue_date` مقابل التواريخ الأخرى.
- [DEC-004](../17-decision-register.md#dec-004)/010: الاسم على اللقطة المالية بعد إعادة التسمية.

## 15. أثر القرارات المحتملة على بقية النظام

- **فك cascade عن اللقطة المالية:** تغيير في معنى "اللقطة".
- **الذمم:** تمس S03 (رصيد العميل).
