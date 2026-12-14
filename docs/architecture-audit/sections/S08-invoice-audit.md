# S08 — تدقيق كميات الفواتير والترقيم وضم التسليمات

> جزء من [تدقيق البنية](../README.md). الصفحات: invoice-audit.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

مراجعة كميات كل فاتورة بيع بعد التسليم، واعتمادها أو ردها، وإعطاؤها رقم فاتورة محاسب (`###A`).

يشمل أيضًا ضم تسليمات متعددة إلى فاتورة واحدة، أو فكها.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  IA[invoice-audit.html] --> J[invoice-audit.js 695 سطرًا]
  J -->|quantity_review_list / detail| Q[(app_private.quantity_reviews)]
  J -->|quantity_review_action token| Q & N[(sale_invoice_numbers)]
  J -->|attach_delivery / detach_delivery token| D[(invoice_deliveries)]
  G[(stock_entry_groups sale)] -->|trigger invalidate_quantity_review| Q
  D -->|zz_guard_delivery revision+1| G
  Q --> F[finance_quantity_review_state → S09]
```

## 3. الصفحات والملفات التابعة

- **الصفحة:** PG-35.
- **الوحدات:** `invoice-audit.js`, `accountant-invoice-number.js`, `sale-reference.js`.
- **CSS:** `pages/invoice-audit.css`, `components/finance-section-nav.css`.

## 4. مصادر البيانات

- `app_private.quantity_reviews`, `sale_invoice_numbers`, `invoice_deliveries`.
- `stock_entry_groups`, `stock_moves`.
- `operation_events`: تاريخ التدقيق.

## 5. العلاقات بالأقسام الأخرى

- **يُبطَل من:** S05 عند كل تعديل (REL-020).
- **يغذي:** S09 بالحالة والرقم (REL-022).
- **مرجع البيع الموحد:** `sale-reference` (REL-033).

## 6. قواعد العمل الحالية

- **الاعتماد:** لا يُعتمد ماليًا ما لم تُعتمد الكميات.
- **الإبطال:** أي تعديل على البيع يُبطل التدقيق.
- **صيغة الرقم:** `###A`، وهي فريدة.
- **الضم:** يتطلب نفس الجهة وتدقيقًا مناسبًا، ولا يتم بعد الاعتماد المالي.
- **الفك:** يتحقق من المتبقي للمرتجعات على الطرفين (`DETACH_RETURNS`).

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                        | الخطورة | النوع | حالة الإثبات |
| ------------------------------------------ | -------------------------------------------------------------- | ------- | ----- | ------------ |
| [ISS-013](../15-issue-register.md#iss-013) | تعدد مفاهيم التاريخ للمستند الواحد                             | Medium  | RULE  | مثبت بالكود  |
| [ISS-014](../15-issue-register.md#iss-014) | تعديل اسم المادة/اللون يغيّر عرض كل المستندات التاريخية        | Medium  | RULE  | مثبت بالكود  |
| [ISS-048](../15-issue-register.md#iss-048) | قواعد رقم المحاسب منفذة في SQL (دالتان + 3 قيود) وفي JS        | Low     | CODE  | مثبت         |
| [ISS-056](../15-issue-register.md#iss-056) | migrations تعيد تعريف الدوال كاملة وأحيانًا بتعديل نصي لمصدرها | Low     | PROC  | مثبت         |
| [ISS-057](../15-issue-register.md#iss-057) | نسخة الصفحة الواحدة تجمع كل الطبقات (ملفات تحكم كبيرة)         | Medium  | ARCH  | مثبت         |

## 8. التكرارات والتراكمات

- **إعادة تعريف الدوال:** `quantity_review_list` أعيد تعريفها 7 مرات، و`detail`/`action` 6 مرات ([ISS-056](../15-issue-register.md#iss-056)). مع وجود wrapper قديم بخمسة معاملات.
- **إعداد غير مستخدم:** `quantity_review_settings` لم يعد يُقرأ.
- **قاعدة الرقم في مكانين:** SQL و JS.

## 9. المخاطر المستقبلية

- [RSK-107](../16-risk-register.md): تعديل دالة أعيد تعريفها على نسخة غير التي في الإنتاج.
- **مفهوم تاريخ إضافي:** `paper_date`.

## 10. الوظائف التي يجب الحفاظ عليها

- **tokens التفاؤلية.**
- **الإبطال التلقائي** بالـtrigger.
- **الفصل في `app_private`** مع الوصول عبر SECURITY DEFINER فقط.
- **قاعدة المرتجعات** بعد آخر migration.

## 11. التحسينات المقترحة

1. **توحيد تعريف الدوال الحالية** في migration مرجعية واحدة، بعد [DEC-001](../17-decision-register.md#dec-001) ([ISS-056](../15-issue-register.md#iss-056)).
2. **إزالة wrapper والإعداد غير المستخدم** ([ISS-023](../15-issue-register.md#iss-023)).
3. **مصدر واحد لقاعدة الرقم:** RPC تحقق تُستدعى من الواجهة، أو اختبار تطابق ([ISS-048](../15-issue-register.md#iss-048)).

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                                         | التصنيف                | الإجراء المقترح |
| ------- | ---------------------------------------------------------------- | ---------------------- | --------------- |
| REL-020 | stock_entry_groups (sale) → quantity_reviews                     | صحيحة يجب الحفاظ عليها | حفظ             |
| REL-021 | invoice_deliveries → stock_entry_groups                          | صحيحة يجب الحفاظ عليها | حفظ             |
| REL-022 | quantity_reviews + sale_invoice_numbers → finance_sales_invoices | صحيحة يجب الحفاظ عليها | حفظ             |
| REL-033 | sale_reference → كل عرض لمرجع بيع                                | صحيحة يجب الحفاظ عليها | حفظ             |

## 13. البدائل الهندسية

- **قاعدة الرقم:**
  - (أ) اختبار تطابق بين SQL وJS.
  - (ب) التحقق في الخادم فقط مع رسالة.
  - التوصية: (أ). منخفض الكلفة ويحافظ على التحقق الفوري.

## 14. القرارات المطلوبة منك

- [DEC-009](../17-decision-register.md#dec-009): هل `paper_date` هو التاريخ الرسمي للفاتورة؟
- [DEC-010](../17-decision-register.md#dec-010)

## 15. أثر القرارات المحتملة على بقية النظام

أي تغيير في الإبطال أو الرقم يمس:

- S09: الاعتماد.
- S07: التقارير.
- عرض مرجع البيع في كل الصفحات.
