# خرائط العمليات التجارية (Business Process Maps)

كل عملية من البند ٨ موثقة بالحقول نفسها:

- البداية
- الخطوات
- الدوال
- الجداول
- الأقسام المتأثرة
- التحقق
- معالجة الأخطاء
- التنفيذ الجزئي
- تكرار التنفيذ
- عدم الاتساق
- نقاط الضعف
- التحسينات

المعرفات: `BP-01..BP-17`.

> **منهجية:** تتبع من HTML → JS → RPC/جدول → triggers. لم تُنفذ أي عملية على الإنتاج. السلوك المذكور "مثبت" إما بقراءة الكود أو بتجربة على قاعدة PGlite محلية مبنية من migrations المستودع، وهي **قد لا تطابق الإنتاج** ([ISS-019](15-issue-register.md#iss-019)).

---

## BP-01 إنشاء مادة وتعديلها وإيقافها

```mermaid
flowchart LR
  A[items.html] -->|insert/update مباشر| I[(items)]
  B[bulk-actions: Excel] -->|insert مباشر| I
  C[inventory.html] -->|update is_active مباشر| I
  D[color-names / item-groups] -->|update جماعي مباشر| I
  E[image-store] -->|Storage upload + update image_path| I
  I --> T{{archive_guard: يمنع الحذف إن وُجدت حركات أو تسوية<br/>ويمنع تغيير unit_type/color_code إن وُجد مستند مؤرشف}}
```

| الحقل            | التفاصيل                                                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية          | `items.html` (نموذج/Excel)، `inventory.html` (تفعيل/تعطيل)، `color-names.html`، `item-groups.html`                                                                                                                            |
| الدوال           | `js/items/service.js`, `js/bulk-actions.js`, `js/inventory.js:286`, `js/color-names.js`, `js/item-groups.js`, `js/core/image-store.js`؛ القاعدة: `archive_guard`, `archive_write_gate`, RLS                                   |
| الجداول          | `items`، Storage `item-images`                                                                                                                                                                                                |
| الأقسام المتأثرة | كل الأقسام (الاسم يُقرأ حيًا)                                                                                                                                                                                                 |
| التحقق           | `UNIQUE(item_name, color_code)`، `CHECK unit_type in (kg,m)`، منع حذف مادة ذات تاريخ (`HISTORICAL_ITEM_DELETE_FORBIDDEN`)                                                                                                     |
| الأخطاء          | رسائل مطابقة نصية في الواجهة ([ISS-047](15-issue-register.md#iss-047))                                                                                                                                                        |
| تنفيذ جزئي       | **نعم**: تحديث الألوان يرسل N طلبًا متوازيًا (`Promise.allSettled`) — [ISS-006](15-issue-register.md#iss-006)؛ رفع الصورة ثم تحديث المسار خطوتان                                                                              |
| تكرار التنفيذ    | الاستيراد الجماعي محمي بالتفرد                                                                                                                                                                                                |
| عدم الاتساق      | تغيير الوحدة لمادة لها حركات غير مؤرشفة ([ISS-059](15-issue-register.md#iss-059))؛ إعادة التسمية تغير المستندات التاريخية ([ISS-014](15-issue-register.md#iss-014))؛ تفرد غير مطبّع ([ISS-045](15-issue-register.md#iss-045)) |
| نقاط الضعف       | كتابة مباشرة من 6 ملفات؛ ملفات صور يتيمة ([ISS-051](15-issue-register.md#iss-051))                                                                                                                                            |
| التحسينات        | RPC للتعديلات الجماعية؛ قرار DEC-005 وDEC-010                                                                                                                                                                                 |

## BP-02 تسجيل المشتريات و BP-03 تسجيل المبيعات

```mermaid
sequenceDiagram
  participant U as purchases.html / sales.html
  participant JS as moves-entry.js + stock-entries.js
  participant LS as localStorage
  participant DB as RPC
  U->>JS: إدخال سطور + جهة + تاريخ واحد
  JS->>LS: draftKey (مسودة مستمرة)
  JS->>LS: pendingKey {p_id, payload} قبل الإرسال
  JS->>DB: create_stock_entry_with_party(p_id, type, ..., lines, party, cash)
  DB->>DB: advisory lock + fingerprint → إن وُجد نفس p_id يعيد النتيجة
  DB->>DB: insert groups + moves → triggers (الصلاحيات، الأرشيف، التدقيق، السجل)
  DB-->>JS: group id
  JS->>LS: حذف draftKey وpendingKey
```

| الحقل         | التفاصيل                                                                                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| الدوال        | `saveEntry` → `create_stock_entry` / `create_stock_entry_with_party`؛ triggers: `assign_stock_entry_group`، `explicit_stock_append`، `log_move_operation`، `touch_stock_entry_group`، `quantity_review_on_group_change` |
| الجداول       | `stock_entry_groups`, `stock_moves`, `operation_events`, `app_private.quantity_reviews` (إبطال)                                                                                                                         |
| الأقسام       | المخزون، التقارير، التدقيق (للمبيعات)، المالية                                                                                                                                                                          |
| التحقق        | `stock_write_access(type)`، كميات موجبة ضمن حدود، مادة فعالة، طول الملاحظة                                                                                                                                              |
| تنفيذ جزئي    | **لا** — RPC واحدة بمعاملة                                                                                                                                                                                              |
| تكرار التنفيذ | **محمي**: `p_id` ثابت محفوظ في pendingKey + بصمة + قفل استشاري                                                                                                                                                          |
| عدم الاتساق   | تاريخ واحد لكل السطور؛ `created_at` منفصل عن `move_date` ([ISS-013](15-issue-register.md#iss-013))؛ `todayISO` بتوقيت الجهاز ([ISS-024](15-issue-register.md#iss-024))                                                  |
| نقاط الضعف    | لا يوجد                                                                                                                                                                                                                 |
| التحسينات     | الحفاظ على النمط وتعميمه ([DEC-002](17-decision-register.md#dec-002))                                                                                                                                                   |

البيع من طلب: انظر BP-07.

## BP-04 المرتجعات

| الحقل              | التفاصيل                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية            | `purchases.html?return=1` / `sales.html?return=1` مع اختيار المستند الأصلي (`stock-entry/original-picker.js`)                                                                                              |
| الدوال             | `create_stock_return(p_id, p_type, p_note, p_lines, p_original, p_party_id, p_cash_customer)`؛ triggers: `sign_return_quantity` (يجعل الكمية سالبة)، `check_stock_return_group` + `stock_return_remaining` |
| الجداول            | `stock_entry_groups` (مع `original_group_id`)، `stock_moves`                                                                                                                                               |
| التحقق             | لا يتجاوز المرتجع المتبقي من الأصل. بعد migration `20261214150000`، يُحسب المتبقي على مستوى أعضاء الفاتورة المضمومة                                                                                        |
| تنفيذ جزئي / تكرار | محمي كما في BP-02                                                                                                                                                                                          |
| عدم الاتساق        | المرتجع مخزن كقيمة سالبة من نفس النوع ([ISS-011](15-issue-register.md#iss-011)). هذا تصميم صحيح ما دامت كل القراءات تجمع بالإشارة                                                                          |
| نقاط الضعف         | المرتجع على أصل مؤرشف مسموح عمدًا (تعليق في `archive_guard`)                                                                                                                                               |
| التحسينات          | توثيق القاعدة كعقد                                                                                                                                                                                         |

## BP-05 التسويات (الجرد)

| الحقل      | التفاصيل                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية    | `reconciliation.html` (وجرد سريع من `inventory.html` عبر `reconciliation-service`)                                                                      |
| الخطوات    | قراءة كل المواد ثم كل `stock_moves` بدفعات 200 → حساب الرصيد في JS → إدخال الجرد → مسودة في localStorage → `save_reconciliation(p_id, p_date, p_lines)` |
| الجداول    | `recon_lines`، `stock_moves` (حركات تسوية)، `stock_entry_groups`                                                                                        |
| التحقق     | على الخادم: قفل الجدول وإعادة حساب الفرق                                                                                                                |
| تنفيذ جزئي | لا (RPC واحدة)                                                                                                                                          |
| تكرار      | محمي بـ`p_id`                                                                                                                                           |
| نقاط الضعف | تحميل كل الحركات في المتصفح ([ISS-008](15-issue-register.md#iss-008)). الأثر على الأداء **غير مقاس**                                                    |
| التحسينات  | حساب الرصيد على الخادم (`inventory_balances` موجودة)                                                                                                    |

## BP-06 احتساب المخزون

| الحقل       | التفاصيل                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| المصدر      | `inventory_balances` (VIEW, security_invoker) = مجموع `stock_moves` بالإشارة                                                  |
| المستهلكون  | `inventory.js`, `dashboard.js`, `preorders`, `orders`                                                                         |
| المحجوز     | يُحسب في JS من `customer_order_lines` بحالات draft/confirmed/pending_sale، بتعريفين ([ISS-009](15-issue-register.md#iss-009)) |
| عدم الاتساق | الـVIEW تعتمد على RLS القارئ ([ISS-012](15-issue-register.md#iss-012))                                                        |
| التحسينات   | تعريف المحجوز في القاعدة بعد [DEC-008](17-decision-register.md#dec-008)                                                       |

## BP-07 إنشاء الطلبات وتنفيذها

```mermaid
stateDiagram-v2
  [*] --> draft: create_employee_order / create_customer_draft_order
  draft --> confirmed: update مباشر (orders/service mutate)
  draft --> pending_sale: localStorage أولًا ثم update مباشر
  confirmed --> pending_sale: localStorage أولًا ثم update مباشر
  pending_sale --> executed: complete_order_sale (sales.html)
  draft --> [*]: حذف مباشر
  confirmed --> [*]: حذف مباشر
  executed --> executed: حذف البيع لا يغير الحالة (ISS-004)
```

| الحقل       | التفاصيل                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| البداية     | `preorders.html` (سلة `preorder_cart_v1`) ← `orders.html` ← `sales.html`                                                                                                                                                                                                                                                                                                 |
| الدوال      | `create_employee_order` / `create_customer_draft_order`، `resolve_order_customer_request`، `validate_order_customer_link`، `update_order_lines(p_order_id, p_expected, p_lines)`، `orders/service.js mutate()` (update/delete مباشر)، `complete_order_sale`                                                                                                              |
| الجداول     | `customer_orders`, `customer_order_lines`, `stock_entry_groups`, `stock_moves`                                                                                                                                                                                                                                                                                           |
| التحقق      | `status` نصي **بلا CHECK**، والقيم المعروفة في `orders-model.js` هي draft/confirmed/pending_sale/executed، وقيمة `null` تُعامل كـdraft. لا توجد حالة "ملغى": الإلغاء يتم بالحذف. `transferOrder` يكتب localStorage **قبل** تغيير الحالة عمدًا (تعليق في `orders-model.js`) ([ISS-002](15-issue-register.md#iss-002))؛ `update_order_lines` يقارن بـ`p_expected` (تفاؤلي) |
| تنفيذ جزئي  | **نعم**: الانتقال إلى `pending_sale` والتمرير عبر localStorage خطوتان خارج معاملة ([ISS-003](15-issue-register.md#iss-003))                                                                                                                                                                                                                                              |
| تكرار       | `complete_order_sale` يعيد استخدام بصمة الإدخال                                                                                                                                                                                                                                                                                                                          |
| عدم الاتساق | طلب منفذ بلا بيع بعد حذف البيع؛ هوية العميل مزدوجة ([ISS-053](15-issue-register.md#iss-053))؛ النقدي بالنص ([ISS-001](15-issue-register.md#iss-001))؛ الدور viewer يستطيع إنشاء طلب ([ISS-042](15-issue-register.md#iss-042))                                                                                                                                            |
| التحسينات   | آلة حالات في القاعدة؛ قرارات DEC-006/007/008                                                                                                                                                                                                                                                                                                                             |

## BP-08 التشكيلات

> **خارج النطاق (تأكيد المالك 2026-12-14):** "التشكيلات" كانت فكرة لصفحة جديدة أُلغيت، ولا تمثل عملية قائمة. وردت في قائمة البند ٨ من طلب الدراسة فقط. الجدول أدناه يوثق إدارة المجموعات والألوان فقط، لأنها أقرب ما في الكود، وليست بديلًا عن التشكيلات.

| الحقل      | التفاصيل                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| الإدارة    | `item-groups.html` يعيد تسمية/دمج المجموعات بتحديث نص `main_category/sub_category` مباشرة؛ `color-names.html` يحدث `color_name`             |
| نقاط الضعف | لا جدول مرجعي للمجموعات أو الألوان ([ISS-010](15-issue-register.md#iss-010))؛ تحديث جماعي غير ذري ([ISS-006](15-issue-register.md#iss-006)) |
| التحسينات  | [DEC-005](17-decision-register.md#dec-005)                                                                                                  |

## BP-09 المسودات

| النوع                          | الموقع                                            | السلوك                                            |
| ------------------------------ | ------------------------------------------------- | ------------------------------------------------- |
| مسودة إدخال المشتريات/المبيعات | `localStorage[draftKey]` (`stock-entry/draft.js`) | تُستعاد عند فتح الصفحة؛ تُحذف بعد الحفظ           |
| محاولة معلقة                   | `localStorage[pendingKey]`                        | إعادة إرسال بنفس `p_id` بعد انقطاع؛ محمية بالبصمة |
| مسودة الاستيراد                | `import_batches` (حالة draft في القاعدة)          | مشتركة بين المستخدمين                             |
| مسودة التسوية                  | localStorage (`reconciliation-service.js`)        | محلية                                             |
| سلة الطلب                      | `preorder_cart_v1`                                | محلية                                             |
| طلب بحالة draft                | `customer_orders.status='draft'`                  | في القاعدة                                        |
| `drafts/*.html`                | ليست مسودات بيانات بل نماذج واجهة تجريبية         | [ISS-038](15-issue-register.md#iss-038)           |

الضعف: المسودات المحلية لا تنتقل بين الأجهزة. هذا مقبول كحماية، لكن تحويل الطلب للبيع (BP-07) يعتمد عليها كحالة عمل.

## BP-10 تدقيق الفواتير

```mermaid
flowchart LR
  S[بيع محفوظ] --> L[quantity_review_list]
  L --> D[quantity_review_detail + token]
  D -->|approve/reject/renumber/note| A[quantity_review_action]
  A --> Q[(quantity_reviews)]
  A --> N[(sale_invoice_numbers ###A)]
  M[أي تعديل على البيع] -->|trigger| X[invalidate_quantity_review]
  X --> Q
```

| الحقل              | التفاصيل                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية            | `invoice-audit.html` (`js/invoice-audit.js`)                                                                                                                   |
| التحقق             | token مشتق من حالة المستند؛ صيغة الرقم في SQL وفي `accountant-invoice-number.js` ([ISS-048](15-issue-register.md#iss-048))                                     |
| تنفيذ جزئي / تكرار | لا (RPC بمعاملة + token)                                                                                                                                       |
| نقاط الضعف         | الدوال أعيد تعريفها 6–7 مرات عبر migrations ([ISS-056](15-issue-register.md#iss-056))؛ أسماء `archive_*` لدوال قراءة ([ISS-052](15-issue-register.md#iss-052)) |

## BP-11 التسعير والاعتماد المالي

| الحقل              | التفاصيل                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| البداية            | `finance-invoices.html` (`js/finance.js`)                                                                                                                                                                                                        |
| الخطوات            | قراءة `archive_finance_register` + `finance_sales_register` بالكامل (`readAllRows`) ← السعر المقترح = آخر سعر معتمد لنفس الجهة والمادة ← `save_finance_sales_invoice(p_group, p_revision, p_version, p_number, p_prices, p_discount, p_approve)` |
| التحقق             | التدقيق معتمد (`finance_quantity_review_state`)؛ revision المستند وversion الفاتورة متطابقان                                                                                                                                                     |
| ما بعد الاعتماد    | `protect_approved_sale` يمنع تعديل سطور البيع                                                                                                                                                                                                    |
| تنفيذ جزئي / تكرار | لا                                                                                                                                                                                                                                               |
| نقاط الضعف         | تحميل كامل ([ISS-030](15-issue-register.md#iss-030))؛ لا ذمم ([ISS-046](15-issue-register.md#iss-046))                                                                                                                                           |
| الطباعة            | PDF عبر html2canvas + pdf-lib. فشل اختبار اسم الملف محليًا، والسبب المرجح نسخة Chromium البديلة (غير مؤكد)                                                                                                                                       |

## BP-12 ضم الفواتير وفك الضم

| الحقل      | التفاصيل                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| الدوال     | `attach_delivery(p_group, p_token, p_number, p_confirmation, p_day)`، `detach_delivery(p_invoice, p_delivery, p_token)`                  |
| الجداول    | `invoice_deliveries` (مع `paper_date`)، رفع `revision` الفاتورة الأم عبر `zz_guard_delivery`                                             |
| آخر تغيير  | `20261214150000_allow_delivery_with_linked_returns.sql` يلغي شرط عدم وجود مرتجعات سابقة. فك الضم يتحقق من المتبقي للفاتورة والتسليم معًا |
| التحقق     | token؛ إبطال التدقيق؛ منع الضم بعد الاعتماد المالي                                                                                       |
| نقاط الضعف | قاعدة "التاريخ الورقي" مفهوم تاريخ إضافي ([ISS-013](15-issue-register.md#iss-013))                                                       |

## BP-13 تعديل الفواتير وحذفها

| الحقل                      | التفاصيل                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية                    | `purchases-review.html` / `sales-review.html` (`js/moves-review.js`)                                                                                                       |
| تعديل/حذف سطر، حذف المستند | `change_stock_entry(p_group, p_revision, p_action ∈ {delete_group, delete_line, edit_line, …})` — حذف المستند يحذف الحركات ويضع `deleted_at` ويلغي دفعة الاستيراد المرتبطة |
| تعديل رأس المستند          | **تحديث مباشر** لـ`stock_entry_groups` مع `.eq('revision', old)` و`revision: old+1` من العميل (`moves-review.js:227`)                                                      |
| التحقق                     | revision تفاؤلي في المسارين؛ الأرشيف؛ القفل المالي                                                                                                                         |
| عدم الاتساق                | حذف بيع منفذ من طلب لا يعيد الطلب ([ISS-004](15-issue-register.md#iss-004))؛ مساران للكتابة ([ISS-005](15-issue-register.md#iss-005))                                      |

## BP-14 تغيير أسماء الزبائن والمواد

| الحالة              | السلوك                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| تعديل اسم جهة       | `contacts.js` update مباشر → FK `ON UPDATE CASCADE` يحدث `party_name` في كل المستندات والطلبات والفواتير المالية |
| جهة لها مستند مؤرشف | **يفشل** بـ`ARCHIVED_DOCUMENT_RESTORE_FIRST`، مثبت بتجربة PGlite ([ISS-054](15-issue-register.md#iss-054))       |
| تعديل اسم مادة      | يُعرض الاسم الجديد في كل المستندات القديمة (القراءة حية)                                                         |
| القرار              | [DEC-004](17-decision-register.md#dec-004)، [DEC-010](17-decision-register.md#dec-010)                           |

## BP-15 الأرشفة واستعراض المؤرشف

| الحقل      | التفاصيل                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| البداية    | `archive.html` → `archive_preview` ثم `archive_apply(p_request, p_filters, p_action, p_token, p_label, p_reason)`                                          |
| الجداول    | `app_private.archive_entries` (+ archive_* المساعدة)                                                                                                       |
| الأثر      | `archive_guard` يمنع تعديل المؤرشف؛ `archive_write_gate` يأخذ قفلًا استشاريًا عامًا على كل الكتابات في ~10 جداول ([ISS-018](15-issue-register.md#iss-018)) |
| الاستعراض  | التقارير والمالية والتدقيق عبر `archive_*` RPCs بنطاق active/archived/all                                                                                  |
| تكرار      | token + request id                                                                                                                                         |
| نقاط الضعف | تعارض مع إعادة تسمية الجهات؛ القفل العام غير مقاس الأثر                                                                                                    |

## BP-16 تسجيل الدخول وإدارة الجلسات

```mermaid
sequenceDiagram
  participant P as أي صفحة
  participant SC as supabase-client.js
  participant AG as auth-guard.js
  participant SB as Supabase Auth
  P->>SC: import (top-level await)
  SC->>AG: requireAccess()
  AG->>SB: getSession (التخزين: local / tab / recovery)
  AG->>SB: select app_members (self)
  AG->>AG: canAccessPage(member, page)
  alt لا جلسة أو لا صلاحية
    AG->>P: redirect login.html / الصفحة الأولى المسموحة
  else
    AG-->>SC: access
  end
```

| الحقل      | التفاصيل                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| ملفات      | `login.js`, `auth-core.js` (`APP_PAGES`)، `auth-storage.js`، `check-limiter.js`، `account.js` (تغيير كلمة المرور)                                    |
| نقاط الضعف | supabase-js من CDN بلا SRI ([ISS-026](15-issue-register.md#iss-026))؛ كتلة `auth-pending` مكررة في 33 صفحة ([ISS-025](15-issue-register.md#iss-025)) |
| القوة      | الحماية الفعلية في RLS والـtriggers لا في الواجهة                                                                                                    |

## BP-17 الصلاحيات وسجل العمليات

| الحقل      | التفاصيل                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| الإدارة    | `users.html` → Edge Function `manage-accounts` (list, history, save, invite, reset) → `admin_save_member`                                                                       |
| النماذج    | نموذج الأقسام القديم (role + مفاتيح أقسام) ونموذج الصفحات الصريح (`page_model='manage'`) ([ISS-015](15-issue-register.md#iss-015))                                              |
| الإنفاذ    | SQL: `section_access`, `operation_allowed`, `explicit_page_permissions`, triggers `guard_explicit_*`، RLS. واجهة: `canAccessPage`, `permission-ui.js`                           |
| السجل      | `operation_events` عبر triggers؛ `operation-history.html`                                                                                                                       |
| نقاط الضعف | 3 قوائم مفاتيح ([ISS-016](15-issue-register.md#iss-016))؛ جداول بلا تدقيق ([ISS-040](15-issue-register.md#iss-040))؛ بلا سياسة احتفاظ ([ISS-041](15-issue-register.md#iss-041)) |

---

## ملخص مقارن

| العملية             | معاملة واحدة                 | حماية التكرار    | تنفيذ جزئي ممكن  | كتابة مباشرة |
| ------------------- | ---------------------------- | ---------------- | ---------------- | ------------ |
| BP-01 المواد        | جزئيًا                       | تفرد             | **نعم**          | نعم          |
| BP-02/03 الإدخال    | نعم                          | نعم              | لا               | لا           |
| BP-04 المرتجع       | نعم                          | نعم              | لا               | لا           |
| BP-05 التسوية       | نعم                          | نعم              | لا               | لا           |
| BP-07 الطلبات       | لا                           | جزئيًا           | **نعم**          | نعم          |
| BP-10 التدقيق       | نعم                          | token            | لا               | لا           |
| BP-11 المالية       | نعم                          | revision+version | لا               | لا           |
| BP-12 الضم          | نعم                          | token            | لا               | لا           |
| BP-13 التعديل       | المسار RPC نعم، والرأس مباشر | revision         | لا               | رأس المستند  |
| BP-14 إعادة التسمية | نعم (cascade)                | —                | لا (لكن قد يفشل) | نعم          |
| BP-15 الأرشفة       | نعم                          | token            | لا               | لا           |
| BP-17 الحسابات      | Auth ثم member               | —                | **نعم** (invite) | عبر Edge     |
