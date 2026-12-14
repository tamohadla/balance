# S06 — الطلبات

> جزء من [تدقيق البنية](../README.md). الصفحات: preorders.html، orders.html، order-preview.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

استقبال طلبات العملاء من كتالوج يعرض المتاح، ومتابعة حالتها، ثم تحويلها إلى فاتورة بيع.

يشمل أيضًا معاينة الطلب للمشاركة.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  PO[preorders.html] -->|سلة localStorage| PJ[preorders.js] -->|create_employee_order / create_customer_draft_order| O[(customer_orders + lines)]
  OR[orders.html] --> OS[orders/service.mutate] -->|update/delete مباشر| O
  OR -->|زر تعديل الأصناف: preorders.html?edit=id| PO
  PJ -->|update_order_lines p_expected| O
  OR -->|localStorage ثم pending_sale| SA[sales.html]
  SA -->|complete_order_sale| O
  OP[order-preview.html] --> OS
```

> **تغيير بعد الدراسة (2026-12-14، بطلب المالك):** أُلغي مودال تعديل الأصناف في `orders.html` (`orders/line-editor.js`).
> زر «تعديل الأصناف والكميات» يفتح الآن الطلب في صفحة الطلب الجديد `preorders.html?edit=<id>`، كأنه طلب جديد.
> هناك يضيف المستخدم أصنافًا أو يحذفها أو يغير الكميات، ثم يحفظ فوق الطلب القديم عبر نفس `update_order_lines` (بلا تعديل على القاعدة).
> للتعديل سلة مستقلة في localStorage (`adlatex_order_edit_v1:<user>:<order>`)، فلا تتأثر سلة الطلب الجديد.
> الأتواب المحجوزة للطلب نفسه لا تُحسب ضده في التوفر.
> بقية تفاصيل هذا القسم تصف الحالة وقت الدراسة.

انظر مخطط الحالات في [BP-07](../10-business-process-maps.md#bp-07-إنشاء-الطلبات-وتنفيذها).

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-27..PG-29.
- **الوحدات:**
  - `preorders.js`, `preorders/{service,views}.js`, `preorders-model.js`
  - `orders.js`, `orders/{service,views}.js` (كان `line-editor.js`، أُزيل بعد الدراسة), `orders-model.js`
  - `order-preview.js`
- **CSS:** `pages/preorders.css` (214 قاعدة، 54 hex)، `pages/orders.css`.

## 4. مصادر البيانات

- `customer_orders`, `customer_order_lines`
- `inventory_balances`
- `items`
- `business_contacts`, `customer_requests`

## 5. العلاقات بالأقسام الأخرى

- **العملاء:** هوية من S03.
- **المتاح والمحجوز:** من/إلى S04.
- **البيع:** إلى S05.

العلاقات: REL-007, REL-015, REL-016, REL-017, REL-018, REL-019.

## 6. قواعد العمل الحالية

- **الحالات** (`orders-model.js`): draft ← confirmed ← pending_sale ← executed.
- **`null` = draft.**
- **الإلغاء بالحذف.**
- **التعديل:** الطلب المنفذ لا يُعدل.
- **تعديل السطور تفاؤلي:** `p_expected`.
- **الطلب النقدي:** `customer_name='زبون نقدي'` في القاعدة.
- **الدور viewer:** يستطيع إنشاء طلب ([ISS-042](../15-issue-register.md#iss-042)).

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                               | الخطورة | النوع | حالة الإثبات                |
| ------------------------------------------ | --------------------------------------------------------------------- | ------- | ----- | --------------------------- |
| [ISS-001](../15-issue-register.md#iss-001) | العميل النقدي يُعرَّف بنص اسم ثابت بدل علامة صريحة                    | High    | ARCH  | مثبت بالكود                 |
| [ISS-002](../15-issue-register.md#iss-002) | حالة الطلب customer_orders.status بلا قيد CHECK في القاعدة            | Medium  | CODE  | مثبت بالمخطط                |
| [ISS-003](../15-issue-register.md#iss-003) | تسليم الطلب إلى صفحة المبيعات يمر عبر localStorage                    | Medium  | ARCH  | مثبت بالكود                 |
| [ISS-004](../15-issue-register.md#iss-004) | حذف فاتورة بيع ناتجة عن طلب لا يعيد حالة الطلب                        | Medium  | RULE  | مثبت بالكود                 |
| [ISS-005](../15-issue-register.md#iss-005) | مساران للكتابة: RPC ذرية مقابل كتابة مباشرة على الجداول من المتصفح    | High    | ARCH  | مثبت بالكود                 |
| [ISS-009](../15-issue-register.md#iss-009) | «المتاح بعد الطلبات» يحسب في العميل بتنفيذين منفصلين ولا مصدر خادم له | Medium  | ARCH  | مثبت بالكود                 |
| [ISS-030](../15-issue-register.md#iss-030) | صفحات تحمّل جداول كاملة إلى المتصفح                                   | Medium  | ARCH  | مثبت بالكود؛ الأثر غير مقاس |
| [ISS-042](../15-issue-register.md#iss-042) | دور viewer يعني «عرض وإنشاء طلبات»                                    | Low     | RULE  | مثبت                        |
| [ISS-053](../15-issue-register.md#iss-053) | هوية العميل في الطلب مزدوجة: نص حر + معرف + طلب إضافة                 | Medium  | ARCH  | مثبت                        |
| [ISS-057](../15-issue-register.md#iss-057) | نسخة الصفحة الواحدة تجمع كل الطبقات (ملفات تحكم كبيرة)                | Medium  | ARCH  | مثبت                        |

## 8. التكرارات والتراكمات

- **حساب المحجوز مكرر.**
- **`preorders-model` يعتمد على `orders-model`:** نماذج متداخلة.
- **`preorders.js`:** 647 سطرًا و34 مستمعًا.

## 9. المخاطر المستقبلية

- [RSK-005](../16-risk-register.md): طلبات معلقة.
- [RSK-014](../16-risk-register.md): حالة غير معروفة.
- [RSK-015](../16-risk-register.md): النقدي بالنص.

## 10. الوظائف التي يجب الحفاظ عليها

- **إنشاء الطلب عبر RPC** مع `checkout_fingerprint`.
- **`update_order_lines`** التفاؤلي.
- **`complete_order_sale`** الذري.
- **كتابة localStorage قبل تغيير الحالة:** قرار تصميم واعٍ موثق في الكود.

## 11. التحسينات المقترحة

1. **CHECK على `status`** ([ISS-002](../15-issue-register.md#iss-002)، CODE).
2. **RPC لانتقالات الحالة:** يشمله [DEC-002](../17-decision-register.md#dec-002).
3. **[DEC-007](../17-decision-register.md#dec-007):** فتح البيع بالمعرف.
4. **[DEC-006](../17-decision-register.md#dec-006):** علامة نقدي صريحة.

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                 | التصنيف                  | الإجراء المقترح |
| ------- | ---------------------------------------- | ------------------------ | --------------- |
| REL-007 | business_contacts → customer_orders      | تحتاج مناقشة قاعدة العمل | تعديل           |
| REL-015 | orders → sales (moves-entry)             | خاطئة                    | تعديل           |
| REL-016 | sales → customer_orders                  | صحيحة يجب الحفاظ عليها   | حفظ             |
| REL-017 | حذف بيع → customer_orders                | ناقصة                    | إضافة/قرار      |
| REL-018 | customer_order_lines → inventory (محجوز) | مكررة                    | تعديل           |
| REL-019 | orders UI → customer_orders              | تحتاج تحسيناً            | تعديل           |

## 13. البدائل الهندسية

- **آلة الحالات:**
  - (أ) CHECK فقط.
  - (ب) CHECK + RPC انتقالات + trigger يمنع القفز.
- **التوصية:** (ب) إذا اعتُمد [DEC-002](../17-decision-register.md#dec-002) بصيغته (ب).

## 14. القرارات المطلوبة منك

- [DEC-006](../17-decision-register.md#dec-006)
- [DEC-007](../17-decision-register.md#dec-007)
- [DEC-008](../17-decision-register.md#dec-008)
- [DEC-016](../17-decision-register.md#dec-016)

## 15. أثر القرارات المحتملة على بقية النظام

- **علامة النقدي:** تمس `copy_order_party_to_sale` وS05 وS09.
- **فتح البيع بالمعرف:** يمس `moves-entry.js`.
