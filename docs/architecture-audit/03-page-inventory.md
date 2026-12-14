# جرد الصفحات (Page Inventory)

المصدر الكامل: [`data/page-inventory.csv`](data/page-inventory.csv). يحتوي على 18 عمودًا لكل صفحة: المعرف، المسار، القسم، العنوان، الغرض، عدد الأسطر، ملفات JS المدخلة، ملفات CSS، عدد الوحدات في الإغلاق، الجداول/Views، الدوال RPC، Storage، الصلاحية، الكتابات، الحالة، الحساسية، المشكلات، الروابط الخارجة، **الروابط الواردة** (من HTML، ومن قائمة `site-header` المبنية من `PAGE_GROUPS` في `page-catalog.js`، ومن روابط ينشئها JS)، **المكونات المشتركة**.

> **تنبيه منهجي:** عمودا الجداول وRPC في الـCSV محسوبان على *الإغلاق التعدي* للوحدات المستوردة (ما يمكن الوصول إليه)، لا على ما تستدعيه الصفحة فعلًا. مثال: `index.html` تظهر معها `create_stock_entry` لأن `dashboard.js → inventory-data.js → stock-entries.js` وهذه الوحدة تجمع القراءة والكتابة (انظر [04](04-file-inventory.md#3-ملفات-متعددة-المسؤوليات)). عمود "الكتابات" مأخوذ من فحص يدوي لمسار الحفظ الفعلي.

## الإحصاءات

| الحالة | العدد |
|---|---|
| مستخدمة (`active`) | 32 |
| نسخة مكررة/قديمة (`legacy-duplicate`) | 4 |
| مسودة (`draft`) | 3 |
| تجريبية (`experimental`) | 1 |

| الحساسية | العدد |
|---|---|
| high | 13 |
| medium | 10 |
| low | 10 |
| critical | 7 |

## الجدول المختصر

| ID | الصفحة | القسم | الغرض | الصلاحية | الكتابات | الحالة | الحساسية | وحدات | مشكلات |
|---|---|---|---|---|---|---|---|---|---|
| PG-01 | `index.html` | S07 | لوحة المتابعة: ملخص المخزون والحركة اليومية والمهام المعلقة | `page_dashboard` | reads only | active | medium | 20 | [ISS-030](15-issue-register.md#iss-030) |
| PG-02 | `login.html` | S01 | تسجيل الدخول واستعادة/تعيين كلمة المرور | `public` | auth session | active | high | 6 | [ISS-026](15-issue-register.md#iss-026) |
| PG-03 | `account.html` | S10 | حساب المستخدم الحالي وتغيير كلمة المرور | `always` | auth user (password) | active | high | 14 |  |
| PG-04 | `users.html` | S10 | إدارة الحسابات والصلاحيات عبر Edge Function | `admin role` | app_members/account_events via manage-accounts | active | critical | 15 | [ISS-015](15-issue-register.md#iss-015), [ISS-016](15-issue-register.md#iss-016) |
| PG-05 | `operation-history.html` | S10 | سجل العمليات (operation_events) للأدمن | `admin role` | reads only | active | high | 19 | [ISS-040](15-issue-register.md#iss-040), [ISS-041](15-issue-register.md#iss-041) |
| PG-06 | `archive.html` | S07 | إدارة الأرشيف المنطقي للمستندات | `admin role` | archive_apply | active | critical | 19 | [ISS-018](15-issue-register.md#iss-018), [ISS-054](15-issue-register.md#iss-054) |
| PG-07 | `items.html` | S02 | إدارة المواد: إضافة/تعديل/إيقاف/حذف، صور، استيراد جماعي | `page_materials` | items, storage item-images | active | high | 31 | [ISS-005](15-issue-register.md#iss-005), [ISS-010](15-issue-register.md#iss-010), [ISS-014](15-issue-register.md#iss-014) |
| PG-08 | `item-groups.html` | S02 | تفعيل/إيقاف مجموعات المواد (حسب النص) | `page_item_groups` | items.is_active (bulk) | active | medium | 21 | [ISS-010](15-issue-register.md#iss-010) |
| PG-09 | `color-names.html` | S02 | تحديث أسماء الألوان جماعيًا | `page_color_names` | items.color_name (N updates) | active | medium | 19 | [ISS-006](15-issue-register.md#iss-006), [ISS-010](15-issue-register.md#iss-010) |
| PG-10 | `image-preview.html` | S02 | تجربة وضوح صور القماش (أداة تجريبية) | `alias of items` | none | experimental | low | 18 | [ISS-021](15-issue-register.md#iss-021) |
| PG-11 | `inventory.html` | S04 | متابعة المخزون، الرصيد بعد الطلبات، سجل المادة، تسوية سريعة، تصدير | `page_inventory` | items.is_active; save_reconciliation | active | high | 36 | [ISS-009](15-issue-register.md#iss-009), [ISS-012](15-issue-register.md#iss-012), [ISS-030](15-issue-register.md#iss-030) |
| PG-12 | `stock-sticker.html` | S04 | طباعة ستيكر مادة (بيانات من hash الرابط) | `page_stock_sticker + action_export` | none | active | low | 7 | [ISS-025](15-issue-register.md#iss-025), [ISS-033](15-issue-register.md#iss-033) |
| PG-13 | `purchases.html` | S05 | إدخال مشتريات / مرتجع مشتريات (?return=1) واستيراد Excel | `page_purchase_entry / page_purchase_return` | create_stock_entry*, create_stock_return | active | high | 28 | [ISS-013](15-issue-register.md#iss-013) |
| PG-14 | `sales.html` | S05 | إدخال مبيعات / مرتجع / تنفيذ طلب (prefill) | `page_sale_entry / page_sale_return` | create_stock_entry*, create_stock_return, complete_order_sale | active | critical | 28 | [ISS-001](15-issue-register.md#iss-001), [ISS-003](15-issue-register.md#iss-003), [ISS-013](15-issue-register.md#iss-013) |
| PG-15 | `purchases-review.html` | S05 | سجل المشتريات: عرض/تعديل/حذف بنود ومجموعات | `page_purchase_review` | change_stock_entry; direct update stock_entry_groups | active | high | 27 | [ISS-005](15-issue-register.md#iss-005) |
| PG-16 | `sales-review.html` | S05 | سجل المبيعات: عرض/تعديل/حذف بنود ومجموعات | `page_sale_review` | change_stock_entry; direct update stock_entry_groups | active | critical | 27 | [ISS-004](15-issue-register.md#iss-004), [ISS-005](15-issue-register.md#iss-005) |
| PG-17 | `purchases-report.html` | S07 | تقرير المشتريات (الإصدار الحالي compact) | `page_purchase_report` | reads only | active | medium | 30 | [ISS-030](15-issue-register.md#iss-030), [ISS-031](15-issue-register.md#iss-031) |
| PG-18 | `sales-report.html` | S07 | تقرير المبيعات (الإصدار الحالي compact) | `page_sale_report` | reads only | active | medium | 30 | [ISS-030](15-issue-register.md#iss-030), [ISS-031](15-issue-register.md#iss-031) |
| PG-19 | `purchases-report-preview.html` | S07 | نسخة معاينة قديمة لتقرير المشتريات | `alias page_purchase_report` | reads only | legacy-duplicate | low | 30 | [ISS-021](15-issue-register.md#iss-021) |
| PG-20 | `purchases-report-test.html` | S07 | نسخة مطابقة بايتيًا لـ purchases-report-preview.html | `alias page_purchase_report` | reads only | legacy-duplicate | low | 30 | [ISS-021](15-issue-register.md#iss-021) |
| PG-21 | `sales-report-preview.html` | S07 | نسخة معاينة قديمة لتقرير المبيعات | `alias page_sale_report` | reads only | legacy-duplicate | low | 30 | [ISS-021](15-issue-register.md#iss-021) |
| PG-22 | `sales-report-test.html` | S07 | نسخة مطابقة بايتيًا لـ sales-report-preview.html | `alias page_sale_report` | reads only | legacy-duplicate | low | 30 | [ISS-021](15-issue-register.md#iss-021) |
| PG-23 | `import-batches.html` | S05 | سجل حزم الاستيراد | `page_import_batches` | post_stock_import; import tables | active | medium | 27 | [ISS-007](15-issue-register.md#iss-007) |
| PG-24 | `import-batch-details.html` | S05 | تفاصيل حزمة استيراد | `alias page_import_batches` | post_stock_import | active | medium | 27 | [ISS-007](15-issue-register.md#iss-007) |
| PG-25 | `purchases-import-review.html` | S05 | مراجعة ومطابقة ملف مشتريات Excel ثم الترحيل | `page_purchase_import` | import_batches/lines (direct), post_stock_import | active | high | 32 | [ISS-007](15-issue-register.md#iss-007) |
| PG-26 | `sales-import-review.html` | S05 | مراجعة ومطابقة ملف مبيعات Excel ثم الترحيل | `page_sale_import` | import_batches/lines (direct), post_stock_import | active | high | 32 | [ISS-007](15-issue-register.md#iss-007) |
| PG-27 | `preorders.html` | S06 | إنشاء طلب من كتالوج المواد (سلة) | `page_order_entry` | create_employee_order / create_customer_draft_order | active | high | 30 | [ISS-001](15-issue-register.md#iss-001), [ISS-009](15-issue-register.md#iss-009) |
| PG-28 | `orders.html` | S06 | متابعة الطلبات وتغيير حالاتها وتعديل البنود وتحويلها لمبيعات | `page_order_review` | customer_orders (direct), update_order_lines | active | high | 29 | [ISS-002](15-issue-register.md#iss-002), [ISS-003](15-issue-register.md#iss-003), [ISS-004](15-issue-register.md#iss-004) |
| PG-29 | `order-preview.html` | S06 | نسخة قابلة للطباعة/الصورة من الطلب | `alias page_order_review` | none (reads) | active | low | 21 | [ISS-033](15-issue-register.md#iss-033) |
| PG-30 | `customers.html` | S03 | إدارة العملاء واستيرادهم واعتماد طلبات الإضافة | `page_customers` | business_contacts (direct), review_customer_request | active | high | 21 | [ISS-053](15-issue-register.md#iss-053), [ISS-054](15-issue-register.md#iss-054) |
| PG-31 | `customer-entry.html` | S03 | طلب إضافة عميل (للموظفين) | `page_customer_entry` | customer_requests insert | active | medium | 17 |  |
| PG-32 | `suppliers.html` | S03 | إدارة الموردين واستيرادهم | `page_suppliers` | business_contacts (direct) | active | medium | 19 | [ISS-053](15-issue-register.md#iss-053) |
| PG-33 | `reconciliation.html` | S04 | تسوية جرد شهرية | `page_reconciliation` | save_reconciliation | active | critical | 25 | [ISS-008](15-issue-register.md#iss-008) |
| PG-34 | `adjustments.html` | S04 | سجل التسويات | `page_adjustment_review` | reads only | active | medium | 21 |  |
| PG-35 | `invoice-audit.html` | S08 | تدقيق كميات فواتير البيع، ترقيمها، ضم/فك التسليمات | `page_audit` | quantity_review_action, attach/detach_delivery | active | critical | 24 | [ISS-047](15-issue-register.md#iss-047), [ISS-048](15-issue-register.md#iss-048) |
| PG-36 | `finance-invoices.html` | S09 | تسعير الفواتير واعتمادها ماليًا وطباعتها PDF | `page_finance_invoices` | save_finance_sales_invoice | active | critical | 32 | [ISS-030](15-issue-register.md#iss-030), [ISS-046](15-issue-register.md#iss-046) |
| PG-37 | `finance-customers.html` | S09 | حسابات العملاء: إجماليات معتمدة لكل عميل | `page_finance_customers` | reads only | active | high | 32 | [ISS-030](15-issue-register.md#iss-030), [ISS-046](15-issue-register.md#iss-046) |
| PG-38 | `drafts/customer-order.html` | S12 | نموذج تجريبي: صفحة طلب العميل | `none (not guarded)` | none | draft | low | 2 | [ISS-038](15-issue-register.md#iss-038) |
| PG-39 | `drafts/order-share.html` | S12 | نموذج تجريبي: مشاركة رابط الطلب | `none (not guarded)` | none | draft | low | 3 | [ISS-038](15-issue-register.md#iss-038) |
| PG-40 | `drafts/whatsapp-order.html` | S12 | نموذج تجريبي: إرسال طلب عبر واتساب | `none (not guarded)` | none | draft | low | 2 | [ISS-038](15-issue-register.md#iss-038) |

## الصفحات حسب القسم

- **S01 — البنية والمشترك** (1): `login.html`
- **S02 — المواد** (4): `items.html`، `item-groups.html`، `color-names.html`، `image-preview.html`
- **S03 — جهات التعامل** (3): `customers.html`، `customer-entry.html`، `suppliers.html`
- **S04 — محرك المخزون** (4): `inventory.html`، `stock-sticker.html`، `reconciliation.html`، `adjustments.html`
- **S05 — العمليات** (8): `purchases.html`، `sales.html`، `purchases-review.html`، `sales-review.html`، `import-batches.html`، `import-batch-details.html`، `purchases-import-review.html`، `sales-import-review.html`
- **S06 — الطلبات** (3): `preorders.html`، `orders.html`، `order-preview.html`
- **S07 — التقارير والأرشيف** (8): `index.html`، `archive.html`، `purchases-report.html`، `sales-report.html`، `purchases-report-preview.html`، `purchases-report-test.html`، `sales-report-preview.html`، `sales-report-test.html`
- **S08 — التدقيق** (1): `invoice-audit.html`
- **S09 — المالية** (2): `finance-invoices.html`، `finance-customers.html`
- **S10 — الإدارة** (3): `account.html`، `users.html`، `operation-history.html`
- **S12 — مسودات** (3): `drafts/customer-order.html`، `drafts/order-share.html`، `drafts/whatsapp-order.html`

## ملاحظات على حالة الاستخدام

- **الصفحات المكررة (`legacy-duplicate`):** ملفات `*-report-preview.html` و`*-report-test.html` متطابقة بايتًا ببايت (تم التحقق بـ`cmp`)؛ وهي نسخ سابقة من الصفحتين المعتمدتين `purchases-report.html` و`sales-report.html` (نفس `js/reports-preview.js`، مع شارة "تجريبي · قراءة فقط" وبلا الفئة `compact-report`). لا يصل إليها رابط إلا من بعضها البعض، لكنها مسجلة في `APP_PAGES` و`page-catalog.js`. لا يوجد رابط داخلي إلى نسخ `-test`، لكن **لا يمكن الجزم** بعدم استخدامها لأن روابط خارجية (مفضلات المستخدمين) غير قابلة للفحص من المستودع — [ISS-021](15-issue-register.md#iss-021)، قرار [DEC-011](17-decision-register.md#dec-011).
- **التجريبية:** `image-preview.html` لا يشير إليها أي رابط داخلي، لكنها مسجلة في `APP_PAGES` (`js/auth-core.js:6`) ومربوطة بصلاحية `items.html` في `js/page-catalog.js:157` — أي أنها مقصودة كصفحة محمية رغم عدم وجود مدخل إليها.
- **صفحات بلا أي مدخل** بعد فحص HTML وقائمة الترويسة والروابط المولدة في JS: `image-preview.html`، `*-report-test.html`، `drafts/*`. أما `stock-sticker.html` و`order-preview.html` و`import-batch-details.html` و`*-import-review.html` فتُفتح من JS (`inventory.js`، `orders/views.js`، `import-batches.js`، `moves-entry.js`).
- **المسودات:** `drafts/*.html` تُنشر على GitHub Pages لأن المستودع كله يُنشر، وهي غير محمية بحارس — [ISS-038](15-issue-register.md#iss-038).
- **الصفحات المستقلة:** `order-preview.html` و`stock-sticker.html` تُفتح للطباعة/المشاركة بلا ترويسة الموقع.
- عدد الوحدات (`module_count`) يقيس حجم الإغلاق: الصفحات الثقيلة هي صفحات التقارير والمالية والإدخال.

