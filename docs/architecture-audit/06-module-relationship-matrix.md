# مصفوفة العلاقات بين الوحدات (Module Relationship Matrix)

المصدر الكامل بكل الحقول: [`data/relationship-matrix.csv`](data/relationship-matrix.csv). الحقول (تغطي البند ٥ كاملًا): المعرف، القسم المصدر والهدف، الطرف المصدر والهدف، نوع العلاقة، الآلية (طريقة الربط والدوال والجداول)، البيانات المتبادلة، الاتجاه، مصدر الحقيقة، التزامن (طريقة التحديث)، المعاملة، السلوك عند الفشل، الدليل، التصنيف، المشكلات، القرار، الهدف، التوقيت، مباشرة/غير مباشرة، هل هي ضرورية، هل هي صحيحة، النقص أو التكرار، الاعتماديات غير الضرورية، خطر الاتساق، الربط المقترح، أثر التغيير على الأقسام الأخرى.

## توزيع التصنيفات

| التصنيف | العدد |
|---|---|
| تحتاج تحسيناً | 13 |
| صحيحة يجب الحفاظ عليها | 11 |
| تحتاج مناقشة قاعدة العمل | 4 |
| ناقصة | 3 |
| خاطئة | 2 |
| مكررة | 2 |
| غير ضرورية | 1 |

## المصفوفة القسمية (عدد العلاقات المرصودة)

| من \ إلى | S01 | S02 | S03 | S04 | S05 | S06 | S07 | S08 | S09 | S10 | S11 | S12 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **S01** |  | 1 |  |  |  |  |  |  |  |  |  |  |
| **S02** | 1 | 1 |  | 1 | 1 |  |  |  |  |  |  |  |
| **S03** |  |  | 1 |  | 1 | 1 |  |  | 1 |  |  |  |
| **S04** |  |  |  | 2 | 1 |  |  |  |  |  |  |  |
| **S05** |  |  |  | 2 | 1 | 1 |  | 2 |  |  |  |  |
| **S06** |  |  |  | 1 | 2 | 1 |  |  |  |  |  |  |
| **S07** |  |  |  | 2 | 2 |  | 1 |  | 1 |  |  |  |
| **S08** |  |  |  |  |  |  |  | 1 | 1 |  |  |  |
| **S09** |  |  | 1 |  | 1 |  |  |  |  |  |  |  |
| **S10** |  |  |  |  |  |  |  |  |  | 1 |  |  |
| **S11** |  |  |  |  |  |  |  |  |  |  |  |  |
| **S12** |  |  |  |  |  |  |  |  |  |  |  |  |

العلاقات التي طرفها "الكل" (الصلاحيات، المصادقة، التنسيق، التدقيق) غير محسوبة في المصفوفة أعلاه.

## السجل

| ID | من → إلى | الآلية | مصدر الحقيقة | معاملة واحدة؟ | السلوك عند الفشل | التصنيف | مشكلات / قرار |
|---|---|---|---|---|---|---|---|
| REL-001 | items → stock_moves | FK item_id ON DELETE RESTRICT | items | نعم | حذف مادة لها حركات يُرفض | صحيحة يجب الحفاظ عليها |  |
| REL-002 | items → stock_entry_groups/moves (عرض) | join حي على items عند القراءة | items (الاسم الحالي) | — | إعادة تسمية مادة تغير المستندات التاريخية | تحتاج مناقشة قاعدة العمل | [ISS-014](15-issue-register.md#iss-014), [DEC-010](17-decision-register.md#dec-010) |
| REL-003 | item-groups / color-names → items | update مباشر على items.group/color | items (نص حر) | لا | نجاح جزئي ممكن | تحتاج تحسيناً | [ISS-006](15-issue-register.md#iss-006), [ISS-010](15-issue-register.md#iss-010), [DEC-005](17-decision-register.md#dec-005) |
| REL-004 | items/image-store → Storage item-images | upload + update items.image_path | Storage + items.image_path | لا | ملف يتيم عند الحذف | تحتاج تحسيناً | [ISS-051](15-issue-register.md#iss-051), [ISS-029](15-issue-register.md#iss-029) |
| REL-005 | shared.js → image-thumbnails → Storage item-images | MutationObserver + upload | Storage | لا | صامت | تحتاج تحسيناً | [ISS-028](15-issue-register.md#iss-028) |
| REL-006 | business_contacts → stock_entry_groups | (party_id, party_name) ON UPDATE CASCADE | business_contacts | نعم | يفشل إن وُجد مستند مؤرشف | خاطئة | [ISS-054](15-issue-register.md#iss-054), [DEC-004](17-decision-register.md#dec-004) |
| REL-007 | business_contacts → customer_orders | party_id اختياري + customer_name نصي | مزدوج | — | هوية مزدوجة | تحتاج مناقشة قاعدة العمل | [ISS-053](15-issue-register.md#iss-053), [ISS-001](15-issue-register.md#iss-001), [DEC-006](17-decision-register.md#dec-006) |
| REL-008 | business_contacts → finance_sales_invoices | ON UPDATE CASCADE | business_contacts | نعم | كما في REL-006 | تحتاج مناقشة قاعدة العمل | [ISS-054](15-issue-register.md#iss-054), [DEC-004](17-decision-register.md#dec-004) |
| REL-009 | customer_requests → business_contacts | review_customer_request RPC | business_contacts | نعم | — | صحيحة يجب الحفاظ عليها |  |
| REL-010 | purchases/sales → stock_moves | create_stock_entry(_with_party) / create_stock_return | stock_moves | نعم (RPC واحدة + بصمة + قفل) | idempotent عبر fingerprint | صحيحة يجب الحفاظ عليها |  |
| REL-011 | *-review → stock_entry_groups | change_stock_entry RPC + update مباشر للرأس | stock_entry_groups | لا (مساران) | revision يحسبه العميل | تحتاج تحسيناً | [ISS-005](15-issue-register.md#iss-005), [ISS-043](15-issue-register.md#iss-043), [DEC-002](17-decision-register.md#dec-002) |
| REL-012 | stock_moves → inventory_balances | VIEW security_invoker | stock_moves | — | رصيد يختلف حسب RLS القارئ | تحتاج مناقشة قاعدة العمل | [ISS-012](15-issue-register.md#iss-012) |
| REL-013 | reconciliation → stock_moves | select كل الحركات بدفعات 200 ثم save_reconciliation | stock_moves | الكتابة نعم | بطء مع نمو البيانات (غير مقاس) | تحتاج تحسيناً | [ISS-008](15-issue-register.md#iss-008), [ISS-030](15-issue-register.md#iss-030) |
| REL-014 | import review → stock_moves | batch-service-core (مباشر) ثم post_stock_import | import_batches → stock_moves | الترحيل نعم، التحضير لا | عدادات تحسب مرتين | تحتاج تحسيناً | [ISS-007](15-issue-register.md#iss-007) |
| REL-015 | orders → sales (moves-entry) | localStorage sales_prefill_from_order + ?prefill=order | localStorage (مؤقت) | لا | الحالة الوسيطة في متصفح واحد | خاطئة | [ISS-003](15-issue-register.md#iss-003), [DEC-007](17-decision-register.md#dec-007) |
| REL-016 | sales → customer_orders | complete_order_sale RPC | customer_orders | نعم | — | صحيحة يجب الحفاظ عليها |  |
| REL-017 | حذف بيع → customer_orders | لا شيء | — | — | الطلب يبقى منفذًا | ناقصة | [ISS-004](15-issue-register.md#iss-004), [DEC-008](17-decision-register.md#dec-008) |
| REL-018 | customer_order_lines → inventory (محجوز) | حساب JS في inventory-data و preorders/service | JS (لا مصدر في القاعدة) | — | تعريفان قد يختلفان | مكررة | [ISS-009](15-issue-register.md#iss-009), [DEC-008](17-decision-register.md#dec-008) |
| REL-019 | orders UI → customer_orders | update/delete من orders/service mutate() | customer_orders | لا | status بلا CHECK | تحتاج تحسيناً | [ISS-002](15-issue-register.md#iss-002), [ISS-005](15-issue-register.md#iss-005), [DEC-002](17-decision-register.md#dec-002) |
| REL-020 | stock_entry_groups (sale) → quantity_reviews | trigger quantity_review_on_group_change | quantity_reviews | نعم | — | صحيحة يجب الحفاظ عليها |  |
| REL-021 | invoice_deliveries → stock_entry_groups | attach/detach_delivery RPC + revision | invoice_deliveries | نعم | — | صحيحة يجب الحفاظ عليها |  |
| REL-022 | quantity_reviews + sale_invoice_numbers → finance_sales_invoices | finance_quantity_review_state + رقم المحاسب | app_private | نعم | لا يعتمد ماليًا قبل التدقيق | صحيحة يجب الحفاظ عليها |  |
| REL-023 | finance approval → stock_moves | trigger protect_approved_sale | finance_sales_invoices | نعم | يرفض تعديل بيع معتمد | صحيحة يجب الحفاظ عليها |  |
| REL-024 | finance → العملاء (ذمم) | لا جدول مدفوعات | — | — | لا أرصدة مستحقة | ناقصة | [ISS-046](15-issue-register.md#iss-046), [DEC-013](17-decision-register.md#dec-013) |
| REL-025 | archive → كل المستندات | archive_entries + archive_guard + archive_write_gate | app_private.archive_* | نعم | قفل عام لكل الكتابات | تحتاج تحسيناً | [ISS-018](15-issue-register.md#iss-018), [ISS-054](15-issue-register.md#iss-054) |
| REL-026 | reports → stock_moves/groups | archive_report_moves / archive_* RPC | stock_moves | — | sale_document يُحسب 3 مرات للصف | تحتاج تحسيناً | [ISS-031](15-issue-register.md#iss-031), [ISS-052](15-issue-register.md#iss-052) |
| REL-027 | app_members.permissions → كل الصفحات والجداول | JS canAccessPage + SQL section_access/explicit_page_permissions | app_members | — | نموذجان متوازيان | تحتاج تحسيناً | [ISS-015](15-issue-register.md#iss-015), [ISS-016](15-issue-register.md#iss-016), [DEC-003](17-decision-register.md#dec-003) |
| REL-028 | users.html → app_members | Edge Function manage-accounts → admin_save_member | app_members + auth.users | جزئي (auth ثم member) | قائمة مفاتيح ثالثة في handler.js | تحتاج تحسيناً | [ISS-016](15-issue-register.md#iss-016) |
| REL-029 | triggers → operation_events | log_*_operation triggers | operation_events | نعم | جداول بلا تدقيق | ناقصة | [ISS-040](15-issue-register.md#iss-040), [ISS-041](15-issue-register.md#iss-041) |
| REL-030 | auth-guard / supabase-client → كل الصفحات | top-level await requireAccess | Supabase Auth | — | إعادة توجيه للدخول | صحيحة يجب الحفاظ عليها | [ISS-027](15-issue-register.md#iss-027) |
| REL-031 | permission-ui → DOM كل الصفحات | قوائم محددات ثابتة + MutationObserver | permissions.js | — | عنصر جديد قد لا يُخفى | تحتاج تحسيناً | [ISS-036](15-issue-register.md#iss-036) |
| REL-032 | tokens/base/components/layout → css/pages/* | cascade + متغيرات | tokens.css | — | 57 محددًا معرفًا في أكثر من ملف | تحتاج تحسيناً | [ISS-033](15-issue-register.md#iss-033), [ISS-034](15-issue-register.md#iss-034) |
| REL-033 | sale_reference → كل عرض لمرجع بيع | sale-reference.js + sale_document SQL | sale_invoice_numbers | — | — | صحيحة يجب الحفاظ عليها |  |
| REL-034 | stock_return → stock_moves (الأصل) | check_stock_return_group + stock_return_remaining | stock_moves | نعم | — | صحيحة يجب الحفاظ عليها | [ISS-011](15-issue-register.md#iss-011) |
| REL-035 | drafts/* → — | — | — | — | منشورة على Pages | غير ضرورية | [ISS-038](15-issue-register.md#iss-038), [DEC-011](17-decision-register.md#dec-011) |
| REL-036 | *-report-preview/test → reports-preview.js | نفس JS | — | — | — | مكررة | [ISS-021](15-issue-register.md#iss-021), [DEC-011](17-decision-register.md#dec-011) |

## قراءة النتائج

- **العلاقات الصحيحة الجوهرية** محمية على مستوى القاعدة: سلسلة البيع ← التدقيق ← الاعتماد المالي ← القفل (REL-020..023)، والمرتجعات (REL-034)، وإدخال المستندات عبر RPC بمعاملة واحدة (REL-010). يجب الحفاظ عليها في أي إعادة تنظيم.
- **العلاقات الخاطئة** اثنتان:
  - REL-006: إعادة تسمية جهة لها مستند مؤرشف تفشل. هذا مثبت بتجربة.
  - REL-015: تمرير الطلب إلى البيع عبر localStorage.
- **الناقصة** ثلاث:
  - العلاقة العكسية بين حذف البيع والطلب.
  - الذمم.
  - التدقيق على بعض الجداول.
- **المكررة** اثنتان: حساب المحجوز، وصفحات التقارير المكررة.
- **التي تحتاج قاعدة عمل** تُحال إلى سجل القرارات ولا تُعالج تقنيًا قبل حسمها.

