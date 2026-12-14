# تدقيق الأمان (Security Audit)

> **حدود الفحص:**
>
> - لا وصول لقاعدة الإنتاج ولا لإعدادات مشروع Supabase: Auth settings، Storage bucket policies الفعلية، default privileges، والـsecrets.
> - الفحص تم على الكود وعلى قاعدة PGlite محلية بُنيت من 35 migration.
> - كل ما يتعلق بالإنتاج مصنف "**خطر محتمل — يحتاج تحقق**" لا "مشكلة مثبتة".
> - لم يُجرَ اختبار اختراق ولم تُرسل أي طلبات للخادم.

## 1. الصورة العامة

```mermaid
flowchart LR
  B[المتصفح<br/>anon key + JWT] -->|PostgREST| R{RLS + triggers + RPC checks}
  B -->|Edge Function| E[manage-accounts<br/>service_role]
  E -->|يتحقق: JWT + admin نشط| DB[(PostgreSQL)]
  R --> DB
  B -.->|إخفاء عناصر فقط| UI[permission-ui / auth-guard]
```

**المبدأ القائم صحيح:** الإنفاذ في القاعدة، والواجهة للعرض فقط. مفتاح `anon` موجود في `js/supabase-raw.js:5`، وهذا متوقع في Supabase ولا يُعد تسريبًا ما دامت RLS مُحكمة. لا يوجد `service_role` في كود المتصفح؛ هو في متغير بيئة الـEdge Function فقط (`index.ts:8`).

## 2. نتائج مثبتة (من الكود أو القاعدة المحلية)

| ID | البند | النتيجة | الدليل | الخطورة |
|---|---|---|---|---|
| SEC-01 | RLS على الجداول | مفعلة على كل جداول `public` الـ15 وعلى جداول `app_private` عدا 3: `quantity_reviews`، `sale_invoice_numbers`، `quantity_review_settings` | فحص `pg_class.relrowsecurity` | — (لا منح لـ`authenticated` على هذه الثلاثة؛ الوصول عبر دوال SECURITY DEFINER فقط) |
| SEC-02 | دوال SECURITY DEFINER | 29 دالة، **كلها** تضبط `search_path` | فحص `proconfig` | ✓ سليم |
| SEC-03 | صلاحية تنفيذ `anon` | لا توجد دالة غير trigger قابلة للتنفيذ من `anon` محليًا؛ 13 دالة trigger قابلة للتنفيذ من PUBLIC (لا تُستدعى كـRPC) | `has_function_privilege` | ✓ محليًا — انظر RSK-SEC-01 |
| SEC-04 | مكتبة من CDN بلا SRI | `supabase-js` تُستورد كـES module من jsDelivr دون integrity؛ اختراق الـCDN = تنفيذ كود بصلاحيات المستخدم | `js/supabase-raw.js:1` | **متوسطة** — [ISS-026](15-issue-register.md#iss-026) |
| SEC-05 | Edge Function | تتحقق من Bearer JWT، وترفض المستخدم المجهول، وتشترط `role='admin'` و`is_active`، وتحد الطلب بـ8KB، ولها CORS بقائمة origins | `handler.js:112-135` | ✓ سليم |
| SEC-06 | ازدواج نماذج الصلاحيات | نموذجان مع 3 قوائم مفاتيح؛ `page_item_import` غائب عن JS | [ISS-015](15-issue-register.md#iss-015), [ISS-016](15-issue-register.md#iss-016) | **عالية** (صيانة؛ خطأ مستقبلي في الإنفاذ) |
| SEC-07 | الدور viewer يستطيع إنشاء طلب | `order_create_access` | [ISS-042](15-issue-register.md#iss-042) | منخفضة — تحتاج قرار عمل |
| SEC-08 | الوصول المباشر للصفحات | كل صفحة محمية تنتظر `requireAccess()` قبل أي كود؛ المحتوى مخفي بـ`data-auth-pending` حتى التحقق | `supabase-client.js`, `auth-guard.js` | ✓ (والبيانات محمية بـRLS على أي حال) |
| SEC-09 | صفحات غير محمية منشورة | `drafts/*.html` بلا حارس، لكنها لا تتصل بالقاعدة وبياناتها وهمية (`order-demo-data.js`) | [ISS-038](15-issue-register.md#iss-038) | منخفضة |
| SEC-10 | XSS | 103 موضعًا لـ`innerHTML`، و`escapeHtml` (`core/text-utils.js`) مستخدمة على نطاق واسع. فحص القوالب ذات الإدراج `${…}` لم يكشف إدراج نص من المستخدم دون تهريب؛ الإدراجات غير المهربة أرقام أو ثوابت أو قيم من `encodeURIComponent` | فحص آلي + عينات يدوية (`finance-customers-view.js`, `moves-review.js`, `import-batches.js`) | **غير مثبتة**؛ الفحص ليس شاملًا لكل مسار |
| SEC-11 | لا CSP | لا يوجد `Content-Security-Policy` (GitHub Pages لا يسمح بترويسات، ولا يوجد `<meta http-equiv>`) | فحص HTML | خطر محتمل؛ يضاعف أثر SEC-04/SEC-10 |
| SEC-12 | تخزين الجلسة | رمز الجلسة في `localStorage` (الوضع الافتراضي) أو `sessionStorage` (وضع tab)؛ أي XSS يستطيع قراءته | `auth-storage.js`, `supabase-raw.js:9` | سلوك Supabase المعتاد؛ خطر محتمل مرتبط بـSEC-10 |
| SEC-13 | سجل العمليات | `operation_events` يُكتب بـtrigger `record_operation` على 6 جداول: `stock_moves`، `customer_orders`، `customer_order_lines`، `items`، `recon_sessions`، `finance_sales_invoices`. وتكتب فيه أيضًا دوال التدقيق والأرشفة. تغييرات الحسابات في `account_events`. لا يغطي `stock_entry_groups` و`business_contacts` و`customer_requests` وجداول الاستيراد | [ISS-040](15-issue-register.md#iss-040) | متوسطة |
| SEC-14 | حماية البيانات المالية | `finance_sales_invoices` محمية بـRLS وبـ`finance` section؛ الاعتماد يقفل السطور (`protect_approved_sale`)؛ الأرشيف يجمّد | migrations | ✓ |
| SEC-15 | التحقق من المدخلات | الدوال تتحقق من الحدود: الكميات، أطوال الملاحظات، صيغة رقم المحاسب، حجم الطلب في الـEdge Function. الكتابة المباشرة على الجداول تعتمد على القيود وRLS فقط (مثلًا `customer_orders.status` بلا CHECK) | `change_stock_entry`, [ISS-002](15-issue-register.md#iss-002) | منخفضة–متوسطة |
| SEC-16 | تحديد المحاولات | `check-limiter.js` يحد فحوص الوصول في المتصفح؛ حماية تسجيل الدخول نفسها من مسؤولية Supabase Auth | `check-limiter.js` | — |

## 3. مخاطر محتملة تحتاج تحقق على الإنتاج

| ID | الخطر | لماذا لا يمكن إثباته | طريقة التحقق المقترحة (قراءة فقط) |
|---|---|---|---|
| RSK-SEC-01 | Supabase يمنح افتراضيًا `EXECUTE` لـ`anon` و`authenticated` على الدوال الجديدة في `public`. الـmigrations تسحب المنح صراحة من بعض الدوال لكن ليس بالضرورة كلها | PGlite لا يحاكي default privileges الخاصة بـSupabase | `select proname from pg_proc … where has_function_privilege('anon', oid, 'execute')` على الإنتاج |
| RSK-SEC-02 | سياسات Storage لـ`item-images`: الكود يبني روابط `/object/public/…` بينما migrations تعرّف سياسة قراءة للأعضاء فقط ([ISS-029](15-issue-register.md#iss-029)) | إعداد الـbucket (public/private) غير موجود في المستودع ([ISS-020](15-issue-register.md#iss-020)) | لوحة Supabase أو `storage.buckets` |
| RSK-SEC-03 | تطابق RLS والدوال في الإنتاج مع المستودع | لا وصول ([ISS-019](15-issue-register.md#iss-019)) | `pg_policies` و`pg_get_functiondef` ومقارنتها |
| RSK-SEC-04 | إعدادات Auth: التسجيل الذاتي، مدة الجلسة، سياسة كلمات المرور، تأكيد البريد | خارج المستودع | لوحة Supabase |
| RSK-SEC-05 | نمو `operation_events` بلا احتفاظ قد يكشف بيانات تاريخية لمن يملك صلاحية السجل ([ISS-041](15-issue-register.md#iss-041)) | — | سياسة عمل |
| RSK-SEC-06 | مستخدم بصلاحية `items` يستطيع رفع ملفات إلى Storage، وتوليد الصور المصغرة يتم في المتصفح ([ISS-028](15-issue-register.md#iss-028)) | حجم ونوع الملفات المسموح يحددهما إعداد الـbucket | سياسات `storage.objects` |

## 4. ما يجب الحفاظ عليه

- الإنفاذ في القاعدة (RLS، triggers `guard_explicit_*`، فحوص داخل RPC).
- `search_path` في كل دوال SECURITY DEFINER.
- الـEdge Function كنقطة وحيدة لاستخدام `service_role`.
- القفل المالي والأرشيفي على مستوى القاعدة.
- مفاتيح idempotency وtokens التي تمنع التكرار وإعادة التشغيل.

## 5. توصيات (للمناقشة)

1. إضافة SRI أو استضافة `supabase-js` محليًا في `vendor/` (النمط مطبق أصلًا مع SheetJS وpdf-lib) — تصنيف CODE.
2. إجراء الفحوص في القسم 3 بقراءة آمنة على الإنتاج قبل أي إعادة هيكلة.
3. توحيد مصدر مفاتيح الصلاحيات ([DEC-003](17-decision-register.md#dec-003)).
4. إكمال تغطية سجل العمليات وتحديد سياسة احتفاظ.
5. دراسة `<meta http-equiv="Content-Security-Policy">`. أثرها محدود على GitHub Pages، لكنها ممكنة إذا أُزيلت السكربتات المضمنة.
