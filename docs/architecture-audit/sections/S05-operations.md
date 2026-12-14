# S05 — المشتريات والمبيعات والمرتجعات والاستيراد

> جزء من [تدقيق البنية](../README.md). الصفحات: purchases، sales، *-review، import-batches، import-batch-details، *-import-review. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

تسجيل مستندات الشراء والبيع ومرتجعاتهما، ومراجعتها وتعديلها، واستيرادها من ملفات Excel على دفعات.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  P[purchases/sales.html] --> ME[moves-entry.js] --> SE[stock-entries.saveEntry]
  SE -->|create_stock_entry_with_party / create_stock_return| DB[(groups + moves)]
  ME -->|?prefill=order| CO[complete_order_sale]
  ME --> BI[moves-bulk-import.js] --> SE
  R[*-review.html] --> MR[moves-review.js]
  MR -->|change_stock_entry| DB
  MR -->|update stock_entry_groups مباشر| DB
  IB[import-batches / review] --> BSC[batch-service-core] -->|insert/update/delete| IMP[(import_batches/lines)]
  BSC -->|post_stock_import| DB
```

- **الإدخال:** محمي بـ`p_id` ومسودة ومحاولة معلقة في localStorage.
- **المراجعة:** RPC للسطور، وتحديث مباشر للرأس.
- **الاستيراد:** تحضير مباشر من المتصفح ثم ترحيل بـRPC.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-13..PG-16, PG-23..PG-26.
- **الوحدات:**
  - `moves-entry.js`, `stock-entries.js`, `stock-entry/{draft,original-picker}.js`, `moves-bulk-import.js`
  - `moves-review.js`, `sale-reference.js`
  - `import-batches.js`, `import-batch-details.js`, `*-import-review.js`
  - `import-review/*`: 8 وحدات
- **CSS:** `pages/stock-entries.css`, `import-review.css`.

## 4. مصادر البيانات

- `stock_entry_groups`, `stock_moves`
- `import_batches`, `import_batch_lines`
- `items`, `business_contacts`
- `customer_orders`: البيع من طلب.

## 5. العلاقات بالأقسام الأخرى

- **يكتب إلى:** S04 (الحركات).
- **يُطلق:** إبطال التدقيق في S08.
- **يُقفل بواسطة:** S09 (الاعتماد) وS07 (الأرشيف).
- **يستقبل الطلب من:** S06.

العلاقات: REL-010, REL-011, REL-014, REL-015, REL-016, REL-017, REL-020, REL-023, REL-033, REL-034.

## 6. قواعد العمل الحالية

- **تاريخ واحد** لكل سطور المستند.
- **المرتجع** مرتبط بمستند أصلي، ولا يتجاوز المتبقي. بعد 20261214150000 يُحسب المتبقي على مستوى أعضاء الفاتورة المضمومة.
- **حذف المستند:**
  - يحذف حركاته.
  - يضع `deleted_at`.
  - يلغي دفعة الاستيراد المرتبطة.
- **البيع المعتمد ماليًا:** لا يُعدل.
- **المستند المؤرشف:** لا يُعدل.

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                                           | الخطورة | النوع | حالة الإثبات |
| ------------------------------------------ | --------------------------------------------------------------------------------- | ------- | ----- | ------------ |
| [ISS-001](../15-issue-register.md#iss-001) | العميل النقدي يُعرَّف بنص اسم ثابت بدل علامة صريحة                                | High    | ARCH  | مثبت بالكود  |
| [ISS-003](../15-issue-register.md#iss-003) | تسليم الطلب إلى صفحة المبيعات يمر عبر localStorage                                | Medium  | ARCH  | مثبت بالكود  |
| [ISS-004](../15-issue-register.md#iss-004) | حذف فاتورة بيع ناتجة عن طلب لا يعيد حالة الطلب                                    | Medium  | RULE  | مثبت بالكود  |
| [ISS-005](../15-issue-register.md#iss-005) | مساران للكتابة: RPC ذرية مقابل كتابة مباشرة على الجداول من المتصفح                | High    | ARCH  | مثبت بالكود  |
| [ISS-007](../15-issue-register.md#iss-007) | سير الاستيراد من Excel منسق في المتصفح عبر طلبات متعددة، والعدادات تحسب في مكانين | Medium  | ARCH  | مثبت بالكود  |
| [ISS-011](../15-issue-register.md#iss-011) | المرتجعات تحفظ كحركات سالبة من نفس النوع (sale/purchase)                          | Low     | ARCH  | مثبت بالكود  |
| [ISS-013](../15-issue-register.md#iss-013) | تعدد مفاهيم التاريخ للمستند الواحد                                                | Medium  | RULE  | مثبت بالكود  |
| [ISS-014](../15-issue-register.md#iss-014) | تعديل اسم المادة/اللون يغيّر عرض كل المستندات التاريخية                           | Medium  | RULE  | مثبت بالكود  |
| [ISS-057](../15-issue-register.md#iss-057) | نسخة الصفحة الواحدة تجمع كل الطبقات (ملفات تحكم كبيرة)                            | Medium  | ARCH  | مثبت         |

## 8. التكرارات والتراكمات

- **العدادات:** عدادات الاستيراد تُحسب في JS وفي الترحيل ([ISS-007](../15-issue-register.md#iss-007)).
- **تعدد مسارات الكتابة:** مسار RPC ومسار مباشر لنفس المستند ([ISS-005](../15-issue-register.md#iss-005)).
- **حجم الملفات:** `moves-entry.js` 543 سطرًا، و`moves-review.js` 490 سطرًا ([ISS-057](../15-issue-register.md#iss-057)).

## 9. المخاطر المستقبلية

- [RSK-005](../16-risk-register.md): طلبات معلقة.
- [RSK-101](../16-risk-register.md): كسر سلسلة triggers عند توحيد مسار التعديل.

## 10. الوظائف التي يجب الحفاظ عليها

- **الإدخال بمعاملة واحدة** مع البصمة والقفل؛ أفضل نمط في النظام.
- **حماية المسودة** والمحاولة المعلقة.
- **قيود المرتجع.**
- **revision التفاؤلي** في المراجعة.
- **طبقات `import-review/*`** المنفصلة.

## 11. التحسينات المقترحة

1. **تعديل رأس المستند عبر `change_stock_entry`** (إجراء `edit_group`) بدل التحديث المباشر ([DEC-002](../17-decision-register.md#dec-002)).
2. **فتح البيع من الطلب بمعرف الطلب** ([DEC-007](../17-decision-register.md#dec-007)).
3. **سلوك حذف بيع مرتبط بطلب** حسب [DEC-008](../17-decision-register.md#dec-008).
4. **تقسيم `moves-entry.js`:** نموذج المسودة موجود؛ استخراج منطق الجهة والسطور.

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                     | التصنيف                | الإجراء المقترح                                           |
| ------- | -------------------------------------------- | ---------------------- | --------------------------------------------------------- |
| REL-010 | purchases/sales → stock_moves                | صحيحة يجب الحفاظ عليها | حفظ                                                       |
| REL-011 | *-review → stock_entry_groups                | تحتاج تحسيناً          | تعديل                                                     |
| REL-014 | import review → stock_moves                  | تحتاج تحسيناً          | تحسين                                                     |
| REL-015 | orders → sales (moves-entry)                 | خاطئة                  | تعديل                                                     |
| REL-016 | sales → customer_orders                      | صحيحة يجب الحفاظ عليها | حفظ                                                       |
| REL-017 | حذف بيع → customer_orders                    | ناقصة                  | إضافة (حسب [DEC-008](../17-decision-register.md#dec-008)) |
| REL-020 | stock_entry_groups (sale) → quantity_reviews | صحيحة يجب الحفاظ عليها | حفظ                                                       |
| REL-023 | finance approval → stock_moves               | صحيحة يجب الحفاظ عليها | حفظ                                                       |

## 13. البدائل الهندسية

- **الاستيراد:**
  - (أ) إبقاء التحضير في المتصفح، مع توحيد العدادات في القاعدة.
  - (ب) نقل التحضير إلى RPC.
  - التوصية: (أ)، لأن المطابقة التفاعلية تحتاج الواجهة.

## 14. القرارات المطلوبة منك

- [DEC-007](../17-decision-register.md#dec-007)
- [DEC-008](../17-decision-register.md#dec-008)
- [DEC-009](../17-decision-register.md#dec-009)
- [DEC-002](../17-decision-register.md#dec-002)

## 15. أثر القرارات المحتملة على بقية النظام

- **[DEC-009](../17-decision-register.md#dec-009) (التاريخ):** يمس التقارير والمالية والتسليمات.
- **[DEC-008](../17-decision-register.md#dec-008):** يمس الطلبات والمحجوز.
