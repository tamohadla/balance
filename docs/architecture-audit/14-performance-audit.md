# تدقيق الأداء (Performance Audit)

> ## ⚠ لم يُجرَ أي قياس أداء
>
> لا توجد بيئة بحجم بيانات الإنتاج، ولا وصول لقاعدة الإنتاج (`EXPLAIN ANALYZE`، أو `pg_stat_statements`، أو أحجام الجداول). لم تُقس أزمنة التحميل في المتصفح على شبكة حقيقية.
>
> لذلك كل ما يلي **مؤشرات ثابتة** من الكود والمخطط، مصنفة "خطر محتمل" لا "مشكلة مثبتة". لا يُدّعى هنا أي بطء أو تحسن.

## 1. حمولة الصفحات (مقاسة من حجم الملفات، دون ضغط ودون اعتبار للتخزين المؤقت)

| الصفحة | وحدات JS | JS (KB) | CSS (KB) | HTML (KB) |
|---|---|---|---|---|
| `finance-invoices.html` / `finance-customers.html` | 32 | 145 | 53–56 | 8 |
| `inventory.html` | 36 | 136 | 48 | 17 |
| صفحات التقارير (6 نسخ) | 30 | 131 | 71 | 14–16 |
| `sales.html` | 28 | 123 | 47 | 11 |

إضافات تُحمّل عند الطلب فقط:

- SheetJS: ~0.9MB، عبر `xlsx-loader`.
- pdf-lib وhtml2canvas: في الطباعة المالية وتصدير الصور.

تحسينات أدخلها التحديث الأخير (95c18b4):

- `modulepreload` لوحدات الصفحة.
- `preload` للخطوط.
- تحميل SheetJS عند الطلب.
- إصدار الأصول بـ`?v=`.

لم يُقس أثرها.

**سلسلة الانتظار عند الإقلاع** (من الكود): HTML ← import map ← `supabase-raw.js` من jsDelivr (طلب لنطاق خارجي) ← `supabase-client.js` ينتظر `requireAccess()` (طلب جلسة + `select app_members`) ← بعدها فقط تبدأ استعلامات الصفحة. كل صفحة تدفع رحلتين على الأقل إلى Supabase قبل أول استعلام بيانات. هذا ملاحظ في الكود، وأثره الزمني غير مقاس.

## 2. أنماط الاستعلام

| ID | النمط | المواضع | الحكم |
|---|---|---|---|
| PERF-01 | تحميل الجدول كاملًا على دفعات (`readAllRows`) | `finance.js` (`archive_finance_register`, `finance_sales_register`, `finance_customer_sales`)، `orders/service.js` (3 مواضع)، `preorders/service.js`، `customer-requests.js`، `users.js` (دفعات 200) | خطر محتمل يكبر خطيًا مع البيانات — [ISS-030](15-issue-register.md#iss-030) |
| PERF-02 | قراءة كل `stock_moves` في المتصفح | `reconciliation.js:78-99` (دفعات 200) | **الأعلى خطرًا نظريًا** لأن الحركات أكبر جدول — [ISS-008](15-issue-register.md#iss-008) |
| PERF-03 | تقارير بلا ترقيم من الخادم | `reports-preview.js` عبر `archive_report_moves` | خطر محتمل |
| PERF-04 | تعبير مكرر في الاستعلام | `sale_document` يُقيَّم حتى 3 مرات لكل صف في `archive_report_moves` | [ISS-031](15-issue-register.md#iss-031) — يحتاج `EXPLAIN` |
| PERF-05 | N طلب متوازٍ | `color-names.js:206` | يؤثر على الاتساق أكثر من الأداء — [ISS-006](15-issue-register.md#iss-006) |
| PERF-06 | VIEW بـ`security_invoker` | `inventory_balances`: تُقيَّم RLS لكل صف في `stock_moves` | خطر محتمل |
| PERF-07 | قفل استشاري عام للكتابة | `archive_write_gate` → `pg_advisory_xact_lock(873021,1)` على ~10 جداول، فتصبح الكتابات المتزامنة متسلسلة | [ISS-018](15-issue-register.md#iss-018) — الأثر يعتمد على عدد المستخدمين المتزامنين (غير معروف) |
| PERF-08 | قفل جدول أثناء التسوية | `save_reconciliation` | مقصود للاتساق |

## 3. الفهارس (من المخطط المحلي)

| الجدول | الفهارس الموجودة | فجوات محتملة |
|---|---|---|
| `stock_moves` | `item_id`, `entry_group_id`, `import_batch_id`, `import_batch_line_id` (unique جزئي) | لا فهرس على `move_date`، والتاريخ مستخدم في 32 موضعًا في الدوال. الحاجة تُحسم بـ`EXPLAIN` |
| `stock_entry_groups` | `(type, created_at desc)`, `party_id`, `original_group_id`, `transaction_key`, `import_batch_id` | — |
| `customer_order_lines` | PK فقط | **لا فهرس على `order_id`** (FK بـ`ON DELETE CASCADE`) ولا على `item_id` (FK RESTRICT). حذف طلب أو مادة يفحص الجدول كاملًا. الأثر يعتمد على الحجم |
| `finance_sales_invoices` | `lower(accountant_number)` unique، `(party_id, issue_date, approved_at)` | — |
| `operation_events` | `(created_at, id)`, `(entity, created_at)`, `(record_id, id)` جزئي | النمو بلا احتفاظ — [ISS-041](15-issue-register.md#iss-041) |

## 4. أثر الأرشفة ونمو البيانات

- **القراءة:** دوال القوائم مثل `archive_stock_list` تقبل نطاق active/archived/all، وتقيّم `public.archive_status(g)` لكل صف. هذه دالة plpgsql تعيد قراءة المجموعة للتحقق من الصلاحية، أي استدعاء دالة واستعلام فرعي لكل صف. أما `archive_report_moves` فلا يطبق فلتر نطاق، فالتقارير تشمل المؤرشف دائمًا. الأرشفة منطقية لا فيزيائية، فلا تقل كلفة القراءة بالأرشفة.
- **الكتابة:** كل كتابة تمر بـ`archive_guard` (بحث في `archive_entries`)، وبالقفل العام.
- **التخزين المؤقت:** على مستوى المتصفح يوجد فقط `image-cache.js` للصور، وذاكرة مواد في `orders/service.js` (`itemCache`). لا تخزين مؤقت للبيانات بين الصفحات؛ كل انتقال يعيد التحميل.

## 5. القياسات المطلوبة قبل أي قرار أداء

| القياس | الأداة | الهدف |
|---|---|---|
| أحجام الجداول | `pg_total_relation_size` (قراءة) | تحديد هل PERF-01/02 مشكلة حالية |
| أبطأ الاستعلامات | `pg_stat_statements` (قراءة، إن كانت مفعلة) | ترتيب الأولويات |
| خطط التنفيذ | `EXPLAIN` (دون `ANALYZE` على الإنتاج، أو مع `ANALYZE` على نسخة) | PERF-04، فهرس `move_date`، فهارس `customer_order_lines` |
| زمن تحميل الصفحات | Lighthouse أو Playwright tracing على النسخة المنشورة | السلسلة في القسم 1 |
| تزامن الكتابة | عدد المستخدمين المتزامنين (من سجل `operation_events`) | تقييم PERF-07 |
