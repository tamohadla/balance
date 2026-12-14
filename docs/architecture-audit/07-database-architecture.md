# بنية قاعدة البيانات (Database Architecture)

> **مصدر هذه الدراسة:** المخطط أعيد بناؤه محليًا (PGlite 0.5.8) بتطبيق `tests/fixtures/application-baseline.sql` ثم `sql/2026-04-12-import-batches.sql` ثم **35 migration** بترتيبها، ثم استُخرج من فهارس النظام (`pg_class`، `pg_proc`، `pg_trigger`، `pg_policies`…). **لم يُقرأ مخطط الإنتاج** (لا صلاحية شبكة ولا اعتماد قراءة). التطابق مع الإنتاج غير مؤكد (ISS-019). السجل الكامل لكل كائن: [`data/database-objects.csv`](data/database-objects.csv) (406 كائنات).

## 1. الإحصاء

| النوع                                   | العدد                                            |
| --------------------------------------- | ------------------------------------------------ |
| جداول (public / app_private)            | 15 / 7                                           |
| Views (كلها security_invoker)           | 3                                                |
| دوال (غير trigger)                      | 79                                               |
| دوال trigger                            | 28                                               |
| Triggers                                | 57                                               |
| سياسات RLS (منها 4 على storage.objects) | 52                                               |
| فهارس                                   | 56                                               |
| مفاتيح أجنبية / قيود CHECK / UNIQUE     | 36 / 42 / 7                                      |
| Storage buckets المستخدمة               | 1 (`item-images`، تعريفها غير موجود في المستودع) |
| Edge Functions                          | 1 (`manage-accounts`)                            |

## 2. مخطط العلاقات (ER)

```mermaid
erDiagram
  items ||--o{ stock_moves : item_id
  items ||--o{ customer_order_lines : "item_id (restrict)"
  items ||--o{ recon_lines : item_id
  items ||--o{ import_batch_lines : "matched/suggested"
  stock_entry_groups ||--o{ stock_moves : entry_group_id
  stock_entry_groups ||--o| stock_entry_groups : "original_group_id (مرتجع)"
  stock_entry_groups ||--o| finance_sales_invoices : "id = id (1:1)"
  stock_entry_groups }o--o| business_contacts : "(party_id, party_name) CASCADE"
  stock_entry_groups }o--o| import_batches : import_batch_id
  import_batches ||--o{ import_batch_lines : batch_id
  import_batches ||--o{ stock_moves : import_batch_id
  import_batch_lines ||--o| stock_moves : import_batch_line_id
  recon_sessions ||--o{ recon_lines : session_id
  recon_sessions ||--o{ stock_moves : "session_id (بلا FK)"
  customer_orders ||--o{ customer_order_lines : order_id
  customer_orders }o--o| business_contacts : "(customer_id, customer_name) CASCADE"
  customer_orders }o--o| customer_requests : customer_request_id
  customer_orders |o--o| stock_entry_groups : sales_group_id
  customer_requests }o--o| business_contacts : customer_id
  finance_sales_invoices }o--o| business_contacts : "(party_id, party_name) CASCADE"
  app_members ||--o{ account_events : "actor/target (بلا FK)"
  quantity_reviews |o--|| stock_entry_groups : group_id
  sale_invoice_numbers |o--|| stock_entry_groups : group_id
  invoice_deliveries }o--|| stock_entry_groups : "delivery / invoice"
  archive_batches ||--o{ archive_entries : batch_id
  archive_entries }o--|| stock_entry_groups : group_id
```

## 3. سجل الجداول ومسؤولياتها

| الجدول                                               | المخطط      | المسؤولية                                                                                             | الكتابة تتم عبر                                                                                                       | ملاحظات                                                                                                               |
| ---------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| items                                                | public      | بطاقة المادة: الاسم، المجموعة الرئيسية/الفرعية (نص)، كود/اسم اللون (نص)، الوحدة kg/m، الصورة، التفعيل | مباشر من الواجهة (items، bulk-actions، color-names، item-groups، inventory)                                           | unique(item_name,color_code)؛ trigger سجل عمليات؛ archive_guard يمنع حذف مادة لها تاريخ                               |
| stock_moves                                          | public      | سطر الحركة: كمية رئيسية + أتواب، داخل/خارج، النوع purchase/sale/adjustment                            | RPC (create_stock_entry، change_stock_entry، save_reconciliation، post_stock_import، create_stock_return) + منح مباشر | المرتجع سالب (sign_return_quantity)؛ 9 triggers                                                                       |
| stock_entry_groups                                   | public      | «المستند»: فاتورة شراء/بيع/مرتجع، الطرف، المصدر، revision، حذف منطقي                                  | RPC + تحديث مباشر للرأس من moves-review                                                                               | 10 triggers؛ party_name إسقاط حي من business_contacts                                                                 |
| recon_sessions / recon_lines                         | public      | جلسة جرد وسطورها (دفتري/فعلي/فرق)                                                                     | save_reconciliation                                                                                                   | الحركات الناتجة في stock_moves بـ session_id بلا FK                                                                   |
| customer_orders / customer_order_lines               | public      | الطلب وبنوده (أتواب فقط)                                                                              | RPC (create_*_order، update_order_lines، complete_order_sale) + تحديث/حذف مباشر للحالة                                | status بلا CHECK (ISS-002)                                                                                            |
| customer_requests                                    | public      | طلب إضافة عميل من موظف                                                                                | insert مباشر + review_customer_request                                                                                | —                                                                                                                     |
| business_contacts                                    | public      | دليل العملاء والموردين (kind)                                                                         | insert/update مباشر (contacts.js)                                                                                     | unique(id,name) لدعم FK المركب                                                                                        |
| import_batches / import_batch_lines                  | public      | حزم استيراد Excel ومطابقة البنود                                                                      | مباشر من المتصفح + post_stock_import                                                                                  | العدادات مخزنة ومحسوبة في مكانين (ISS-007)                                                                            |
| finance_sales_invoices                               | public      | اللقطة المالية للفاتورة: الأسعار، الخصم، الإجمالي، الاعتماد                                           | save_finance_sales_invoice فقط (لا منح كتابة)                                                                         | lines jsonb لقطة؛ party_name حي (CASCADE)                                                                             |
| operation_events                                     | public      | سجل العمليات العام                                                                                    | triggers + دوال التدقيق والأرشيف                                                                                      | قراءة للأدمن فقط                                                                                                      |
| account_events                                       | public      | سجل تغييرات الحسابات                                                                                  | Edge Function (service_role)                                                                                          | —                                                                                                                     |
| app_members                                          | public      | العضوية والدور والصلاحيات (jsonb)                                                                     | admin_save_member عبر Edge Function                                                                                   | valid_section_permissions CHECK                                                                                       |
| quantity_reviews                                     | app_private | حالة تدقيق الكميات + لقطة الحقائق                                                                     | quantity_review_action، invalidate_*                                                                                  | RLS معطل؛ لا منح للمستخدمين                                                                                           |
| sale_invoice_numbers                                 | app_private | رقم دفتر/محاسب للفاتورة (###A)                                                                        | quantity_review_action، sync_financial_invoice_number                                                                 | 3 فهارس تفرد على صيغ مختلفة                                                                                           |
| invoice_deliveries                                   | app_private | ضم تسليم (بيع) إلى فاتورة أم + تاريخ الورقة                                                           | attach/detach_delivery                                                                                                | قراءة لمن يقرأ المبيعات                                                                                               |
| quantity_review_settings                             | app_private | إعداد singleton (starts_on)                                                                           | —                                                                                                                     | لم يعد مستخدمًا فعليًا (القائمة تعيد '-infinity') — لا تشير إليه أي دالة حالية (يظهر فقط في migration 20261204190000) |
| archive_batches / archive_entries / archive_requests | app_private | الأرشيف المنطقي ودفعاته وidempotency                                                                  | archive_apply                                                                                                         | —                                                                                                                     |

## 4. الدوال حسب المسؤولية

| المجموعة           | الدوال                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| الصلاحيات          | section_access، operation_allowed، explicit_page_permissions، order_create_access، stock_read_access، stock_write_access، stock_section، stock_entry_operation_allowed، valid_section_permissions، inventory_access_enforced                                                                                                                                                 |
| guards (triggers)  | guard_explicit_material، guard_explicit_import، guard_explicit_reconciliation، guard_explicit_stock_append، guard_explicit_stock_review، guard_explicit_order_review، guard_explicit_order_line_insert، guard_order_execution_restrictions، guard_stock_group_restrictions، guard_stock_move_restrictions                                                                    |
| الحركات            | create_stock_entry، create_stock_entry_with_party، create_stock_return، change_stock_entry، post_stock_import، stock_return_remaining، search_return_original، find_original_sale، search_stock_entry_parties                                                                                                                                                                |
| triggers الحركات   | assign_stock_entry_group (ينشئ مجموعة تلقائيًا لحركة بلا مجموعة)، stamp_stock_entry_group، touch_stock_entry_group (revision+1)، sign_return_quantity، check_stock_return_group، stock_entry_party_snapshot                                                                                                                                                                  |
| الطلبات            | create_employee_order، create_customer_draft_order، update_order_lines، complete_order_sale، search_order_customers، validate_order_customer_link، resolve_order_customer_request، copy_order_party_to_sale، review_customer_request                                                                                                                                         |
| التسوية            | save_reconciliation                                                                                                                                                                                                                                                                                                                                                          |
| التدقيق والتسليمات | quantity_review_list/detail/action/archive_list، attach_delivery، detach_delivery، reviewed_accountant_number + app_private: quantity_review_source/facts/token/event/financial_state، effective_quantity_review_state، invalidate_quantity_review، invoice_key، paper_day، format_accountant_number، normalize_review_number، sale_reference، sync_financial_invoice_number |
| المالية            | save_finance_sales_invoice، finance_invoice_lines (+ السعر المقترح من آخر فاتورة معتمدة لنفس العميل والمادة)، finance_contact_directory، archive_finance_register، protect_approved_sale، guard_delivery                                                                                                                                                                     |
| الأرشيف والقراءة   | archive_preview/apply/history، archive_status، archive_stock_list، archive_item_history، archive_report_moves، archive_report_options، dashboard_daily_movements + app_private: archive_admin، archive_lock، archive_write_gate، archive_guard، archive_candidates، is_archived، archive_assert_editable                                                                     |
| الإدارة            | admin_save_member (نسختان: 5 و6 معاملات)، record_operation                                                                                                                                                                                                                                                                                                                   |

**التراكم في تعريف الدوال (ISS-056):** quantity_review_list أعيد تعريفها 7 مرات عبر migrations، quantity_review_detail/action 6، valid_section_permissions 5، save_finance_sales_invoice 4. migration واحدة تعدل دالة بتبديل نصي لمصدرها (`replace(pg_get_functiondef(...))`).

## 5. Triggers لكل جدول (ترتيب التنفيذ أبجدي في PostgreSQL)

| الجدول                 | BEFORE                                                                                                                                                                                       | AFTER                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| stock_moves            | a_archive_gate (statement)، assign_stock_entry_group، explicit_stock_append، explicit_stock_line_review، permission_stock_move، sign_return_quantity، z_archive_guard، zz_protect_sale_lines | log_move_operation، touch_stock_entry_group                                  |
| stock_entry_groups     | a_archive_gate، explicit_stock_group_review، permission_stock_group، protect_sale_deletion، stamp_stock_entry_group، stock_entry_party_snapshot، z_archive_guard                             | check_stock_return_group، quantity_review_on_group_change، zz_guard_delivery |
| items                  | a_archive_gate، explicit_material_permissions، protect_sale_unit، z_archive_guard                                                                                                            | log_item_operation، quantity_review_on_item_change                           |
| customer_orders        | a_archive_gate، explicit_order_review، permission_order_execution، validate_order_customer_link، z_archive_guard                                                                             | copy_order_party_to_sale، log_order_operation                                |
| finance_sales_invoices | a_archive_gate، sync_financial_invoice_number، z_archive_guard                                                                                                                               | log_finance_sales_invoice                                                    |
| import_batches / lines | a_archive_gate، explicit_import_*، z_archive_guard                                                                                                                                           | —                                                                            |
| recon_sessions / lines | explicit_recon_*                                                                                                                                                                             | log_recon_operation (sessions فقط)                                           |

**ملاحظة:** كتابة حركة بيع واحدة تمر بـ 8 triggers قبلية + 2 بعدية، أحدها (touch) يحدث stock_entry_groups فيطلق 10 triggers أخرى عليها، أحدها (quantity_review_on_group_change) يعيد حساب لقطة التدقيق. هذا صحيح وظيفيًا لكنه **سلسلة آثار جانبية ضمنية** يصعب تتبعها دون توثيق (انظر [08-data-flow-maps.md](08-data-flow-maps.md#4-سلسلة-triggers-لحركة-بيع)).

## 6. RLS والمنح

- كل جداول public مفعّل عليها RLS؛ لا منح لـ anon على أي جدول. views كلها `security_invoker=true`.
- **منح الكتابة المباشرة لـ authenticated** على: items، stock_moves، stock_entry_groups، customer_orders، customer_order_lines، import_batches، import_batch_lines، recon_sessions، recon_lines (INSERT/UPDATE/DELETE). القراءة فقط على: business_contacts (+ سياسات insert/update)، customer_requests (+ سياسة insert)، finance_*، operation_events، app_members (صفه فقط).
- السياسات مبنية على `section_access(section, manage)` والـ guards تضيف قيود النموذج الصريح ومفاتيح العمليات الحساسة.
- `app_private` ممنوح USAGE لـ authenticated لكن الجداول مغلقة إلا SELECT على invoice_deliveries؛ الوصول عبر دوال SECURITY DEFINER بـ `search_path=''`.
- دوال trigger قابلة للتنفيذ من PUBLIC (افتراضي)، لكنها لا تُستدعى عبر PostgREST لأنها `returns trigger` — خطر منخفض.

## 7. نتائج فحص القاعدة

| الفحص                     | النتيجة                                                                                                                                           | المرجع           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| البيانات المكررة المقصودة | party_name في 3 جداول إسقاط حي بـ FK CASCADE (مقصود، موثق في migration)؛ finance lines لقطة (مقصود)؛ عدادات import_batches (غير مقصود)            | ISS-007، ISS-054 |
| العلاقات الناقصة          | stock_moves.session_id بلا FK؛ account_events بلا FK؛ لا جدول للمجموعات/الألوان                                                                   | ISS-010          |
| الاعتماد على الأسماء      | العميل النقدي بالنص (ISS-001)؛ فلاتر التقارير بالمجموعة النصية وبـ created_by_name (`employee` filter)                                            | ISS-001، ISS-010 |
| السجلات اليتيمة           | طلب منفذ لبيع محذوف (ISS-004)؛ صور Storage بعد حذف مادة (ISS-051)؛ حزم استيراد جزئية (ISS-007)                                                    | —                |
| سلامة المعاملات           | RPCs ذرية مع advisory locks وidempotency fingerprints (قوي)؛ مسارات مباشرة غير ذرية (ISS-005، ISS-006)                                            | —                |
| القيود                    | status الطلب بلا CHECK (ISS-002)؛ قيود مكررة على sale_invoice_numbers (ISS-048)                                                                   | —                |
| الفهارس                   | لا فهرس على stock_moves(move_date) ولا (type)؛ الفلترة الزمنية في التقارير تمر عبر join مع groups — يحتاج قياس EXPLAIN على بيانات حقيقية          | ISS-030          |
| الأرشفة                   | منطقية، لا تقلل الحجم؛ قفل كتابة عام (ISS-018)؛ تمنع إعادة تسمية الأطراف (ISS-054)                                                                | —                |
| الدوال القديمة            | admin_save_member بخمسة معاملات (wrapper)؛ quantity_review_list بخمسة معاملات (wrapper)؛ quantity_review_settings غير مُشار إليه من أي دالة حالية | ISS-023          |
| قابلية التوسع             | الأرصدة محسوبة لحظيًا من كل الحركات (مقبول لحجم متوسط؛ يحتاج قياس)                                                                                | ISS-030          |
