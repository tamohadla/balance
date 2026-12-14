# S04 — المحرك المخزني والتسويات

> جزء من [تدقيق البنية](../README.md). الصفحات: inventory.html، stock-sticker.html، reconciliation.html، adjustments.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

حساب الأرصدة من الحركات وعرضها، وإجراء الجرد والتسويات.

يشمل أيضًا:

- طباعة ملصقات المخزون.
- عرض الحجوزات الناتجة عن الطلبات.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  SM[(stock_moves)] --> IB[[inventory_balances VIEW security_invoker]]
  IB --> ID[inventory-data.js] --> INV[inventory.js] & DB[dashboard.js]
  OL[(customer_order_lines)] -->|draft/confirmed/pending_sale| ID
  REC[reconciliation.js] -->|select كل الحركات ×200| SM
  REC & INV --> RS[reconciliation-service → core/reconciliation-client] -->|save_reconciliation| RL[(recon_sessions/lines)] & SM
  ADJ[adjustments.js] --> SM
  INV -->|update is_active مباشر| I[(items)]
  INV --> STK[stock-sticker.html]
```

**الرصيد** = مجموع (`qty_main_in − qty_main_out`) لكل مادة. المرتجعات مخزنة سالبة من نفس النوع بواسطة trigger `sign_return_quantity`. **المحجوز** يُحسب في JS.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-11, PG-12, PG-33, PG-34.
- **الوحدات:**
  - `inventory.js`, `inventory/{model,view,view-state,history-dialogs,export,stock-preview}.js`
  - `inventory-data.js`, `inventory-model.js`, `purchase-sort.js`
  - `reconciliation.js`, `reconciliation-service.js`, `core/reconciliation-{client,draft}.js`
  - `adjustments.js`
  - `inventory/preview.js` **غير مستخدم**
- **CSS:** `pages/inventory.css`.

## 4. مصادر البيانات

- `stock_moves`
- `inventory_balances`
- `recon_sessions`, `recon_lines`
- `customer_order_lines`
- `items`

## 5. العلاقات بالأقسام الأخرى

المحرك يستقبل الحركات من:

- S05: الإدخال والاستيراد.
- S06: البيع من طلب.

ويخدم:

- S07: اللوحة والتقارير.
- S06: الكتالوج والمتاح.

العلاقات: REL-012, REL-013, REL-018, REL-034.

## 6. قواعد العمل الحالية

- **لا تخزين للرصيد:** الرصيد مشتق دائمًا.
- **الجرد يولّد حركات تسوية** بفرق الكمية؛ الخادم يقفل ويعيد الحساب.
- **حالات الحجز:** draft وconfirmed وpending_sale (تعريف JS).
- **الرصيد السالب:** القاعدة لا تمنعه. لم يُعثر على CHECK أو trigger يمنع البيع فوق الرصيد. **هذه ملاحظة تحتاج تأكيد قاعدة عمل.**

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                               | الخطورة | النوع | حالة الإثبات                |
| ------------------------------------------ | --------------------------------------------------------------------- | ------- | ----- | --------------------------- |
| [ISS-008](../15-issue-register.md#iss-008) | التسوية تحسب الرصيد الدفتري في المتصفح من كل حركات المادة             | Medium  | CODE  | مثبت بالكود                 |
| [ISS-009](../15-issue-register.md#iss-009) | «المتاح بعد الطلبات» يحسب في العميل بتنفيذين منفصلين ولا مصدر خادم له | Medium  | ARCH  | مثبت بالكود                 |
| [ISS-011](../15-issue-register.md#iss-011) | المرتجعات تحفظ كحركات سالبة من نفس النوع (sale/purchase)              | Low     | ARCH  | مثبت بالكود                 |
| [ISS-012](../15-issue-register.md#iss-012) | رصيد المخزون في inventory_balances يعتمد على صلاحية القارئ            | Medium  | ARCH  | مثبت بالمخطط (أثر محتمل)    |
| [ISS-018](../15-issue-register.md#iss-018) | قفل كتابة عام: كل كتابة على ~10 جداول تأخذ نفس advisory lock          | Medium  | ARCH  | مثبت بالكود؛ الأثر غير مقاس |
| [ISS-022](../15-issue-register.md#iss-022) | وحدة ميتة js/inventory/preview.js                                     | Low     | CODE  | مثبت                        |
| [ISS-030](../15-issue-register.md#iss-030) | صفحات تحمّل جداول كاملة إلى المتصفح                                   | Medium  | ARCH  | مثبت بالكود؛ الأثر غير مقاس |

## 8. التكرارات والتراكمات

- **حساب المحجوز في مكانين:** `inventory-data.js` و`preorders/service.js`.
- **قراءة الحركات:** `stock-entries.js` يجمع قراءة الحركات مع الكتابة (DEP-01).
- **ملف غير مستخدم:** `inventory/preview.js` نسخة قديمة.

## 9. المخاطر المستقبلية

- [RSK-006](../16-risk-register.md): اختلاف "المتاح" بين الصفحات.
- [RSK-007](../16-risk-register.md): بطء التسوية مع النمو (غير مقاس).
- [RSK-008](../16-risk-register.md): القفل العام.

## 10. الوظائف التي يجب الحفاظ عليها

- **الرصيد مشتق** من مصدر واحد.
- **التسوية عبر RPC** بقفل.
- **عدم السماح بحذف مادة لها تاريخ.**
- **الملصقات والتصدير.**

## 11. التحسينات المقترحة

1. **حساب فروقات الجرد على الخادم** بدل قراءة كل الحركات ([ISS-008](../15-issue-register.md#iss-008)).
2. **تعريف المحجوز والمتاح في القاعدة** بعد [DEC-008](../17-decision-register.md#dec-008) ([ISS-009](../15-issue-register.md#iss-009)).
3. **مراجعة أثر `security_invoker`:** هل يجب أن يرى كل مستخدم الرصيد الكامل ([ISS-012](../15-issue-register.md#iss-012))؟
4. **حذف `inventory/preview.js`** ([DEC-011](../17-decision-register.md#dec-011)).

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                 | التصنيف                  | الإجراء المقترح                                          |
| ------- | ---------------------------------------- | ------------------------ | -------------------------------------------------------- |
| REL-012 | stock_moves → inventory_balances         | تحتاج مناقشة قاعدة العمل | حسب القرار في [ISS-012](../15-issue-register.md#iss-012) |
| REL-013 | reconciliation → stock_moves             | تحتاج تحسيناً            | تعديل                                                    |
| REL-018 | customer_order_lines → inventory (محجوز) | مكررة                    | تعديل: مصدر واحد                                         |
| REL-034 | stock_return → stock_moves (الأصل)       | صحيحة يجب الحفاظ عليها   | حفظ                                                      |

## 13. البدائل الهندسية

- **المحجوز:**
  - (أ) VIEW في القاعدة.
  - (ب) دالة JS مشتركة واحدة.
- **الرصيد:**
  - (أ) VIEW كما هي.
  - (ب) جدول أرصدة يُحدّث بـtrigger: أسرع، لكنه مصدر حقيقة ثانٍ.
- **التوصية:** (أ) في الحالتين، وعدم إضافة جدول أرصدة دون قياس.

## 14. القرارات المطلوبة منك

- [DEC-008](../17-decision-register.md#dec-008): تعريف المحجوز.
- هل يُسمح بالرصيد السالب؟
- [ISS-012](../15-issue-register.md#iss-012): هل الرصيد يتبع صلاحية القارئ؟

## 15. أثر القرارات المحتملة على بقية النظام

- **تعريف المحجوز:** يمس S06 (الكتالوج، الطلبات) وS07 (اللوحة).
- **منع الرصيد السالب:** يمس S05 (الإدخال والاستيراد)، ويحتاج فحص البيانات الحالية.
