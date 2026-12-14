# مصفوفة مصدر الحقيقة (Source of Truth Matrix)

لكل معلومة عمل: أين تُخزن رسميًا، ومن يكتبها، وأين تُنسخ أو تُشتق، وهل يوجد خطر اختلاف بين النسخ.

| ID | المعلومة | المصدر الرسمي | الكاتب | النسخ/الاشتقاقات | خطر الاختلاف | المرجع |
|---|---|---|---|---|---|---|
| SOT-01 | بيانات المادة (الاسم، اللون، المجموعة، الوحدة) | `items` | items, bulk-actions, color-names, item-groups (مباشر) | تُقرأ حيًا في كل المستندات والتقارير | المستندات التاريخية تعرض الاسم الجديد بعد التعديل (قرار وليس خللًا تقنيًا) | ISS-014, DEC-010 |
| SOT-02 | المجموعات والألوان | **لا يوجد جدول**؛ نص حر في `items` | تعديلات جماعية مباشرة | قوائم مشتقة بـ distinct في الواجهة | أخطاء إملائية تنشئ مجموعات جديدة | ISS-010, DEC-005 |
| SOT-03 | الرصيد | `stock_moves` (مجموع الكميات مع إشارة سالبة للمرتجعات) | RPCs الإدخال والتسوية والاستيراد | `inventory_balances` (VIEW)، وحسابات JS في الصفحات والتقارير | الـVIEW تخضع لـRLS القارئ، فقد يرى مستخدمان رصيدين مختلفين | ISS-011, ISS-012 |
| SOT-04 | المحجوز للطلبات | **غير مخزن**؛ يُشتق في JS من `customer_order_lines` حسب الحالة | — | `inventory-data.js`، `preorders/service.js` | تعريفان متوازيان؛ لا ضمان للتطابق | ISS-009, DEC-008 |
| SOT-05 | رأس المستند (الجهة، التاريخ، الملاحظة) | `stock_entry_groups` | RPC + تحديث مباشر في المراجعة | `stock_moves.move_date` لكل سطر | عدة مفاهيم للتاريخ: `move_date` و`created_at` و`paper_date` في التسليمات و`approved_at` | ISS-013, DEC-009 |
| SOT-06 | اسم الجهة على المستند | `business_contacts.name` مع نسخة مقيدة بـFK cascade في المستندات | contacts (مباشر) | `stock_entry_groups.party_name`، `customer_orders`، `finance_sales_invoices` | متزامنة عبر cascade، لكن الأرشيف يمنع التحديث | ISS-054, DEC-004 |
| SOT-07 | العميل النقدي | **نص** `'زبون نقدي'` في القاعدة و`'عميل نقدي'` في الواجهة | الطلبات والبيع | `copy_order_party_to_sale` يستنتج الحالة من النص | اختلاف النصين بين القاعدة والواجهة | ISS-001, DEC-006 |
| SOT-08 | عميل الطلب | `customer_orders.party_id` اختياري و`customer_name` نصي | preorders, orders | — | هوية مزدوجة | ISS-053 |
| SOT-09 | حالة الطلب | `customer_orders.status` نصي بلا CHECK | orders (مباشر)، `complete_order_sale` | `customer_order_lines` تعتمد عليها في حساب المحجوز | قيم غير متوقعة ممكنة | ISS-002 |
| SOT-10 | حالة تدقيق الكمية | `app_private.quantity_reviews` | `quantity_review_action`، triggers الإبطال | `finance_quantity_review_state` (RPC) | لا يوجد (مصدر واحد، يقرأه الآخرون عبر RPC) | — |
| SOT-11 | رقم فاتورة المحاسب (`###A`) | `app_private.sale_invoice_numbers` | تدقيق الكميات | `finance_sales_invoices.accountant_number`، و`sale-reference.js` للعرض | قاعدة الصيغة مكررة في SQL وفي `accountant-invoice-number.js`؛ التطابق قائم حاليًا | ISS-048 |
| SOT-12 | السعر والاعتماد المالي | `finance_sales_invoices` (snapshot) | `save_finance_sales_invoice` | `finance_sales_register`، `finance_customer_sales` (VIEWs) | لا يوجد — مقصود كلقطة مجمدة | — |
| SOT-13 | الأرشفة | `app_private.archive_entries` | `archive_apply` | يُقيَّم في `archive_guard` و`archive_*` RPCs | لا يوجد | — |
| SOT-14 | الصلاحيات | `app_members.permissions` (jsonb) و`role` | Edge Function → `admin_save_member` | قوائم المفاتيح في `permissions.js` و`page-catalog.js` و`handler.js` و`valid_section_permissions` | ثلاث قوائم مفاتيح؛ `page_item_import` موجود في SQL والـEdge Function وغائب عن JS | ISS-015, ISS-016, DEC-003 |
| SOT-15 | سجل العمليات | `operation_events` | triggers ودوال | — | لا تدقيق على جداول مثل `stock_entry_groups` و`business_contacts` | ISS-040 |
| SOT-16 | الصورة | Storage `item-images` + `items.image_path` | image-store، image-thumbnails | ذاكرة متصفح (`image-cache.js`) | ملفات يتيمة بعد حذف المادة | ISS-051 |
| SOT-17 | الطلب أثناء تحويله لبيع | `localStorage` في متصفح واحد | orders.js | `customer_orders.status='pending_sale'` | الحالة معلقة إذا فُقد المتصفح أو الجلسة | ISS-003, DEC-007 |
| SOT-18 | المسودات والمحاولات المعلقة | `localStorage` | moves-entry, moves-bulk-import, reconciliation | — | مقصودة كحماية محلية (لا تُعد مصدر حقيقة) | — |
| SOT-19 | مخطط القاعدة | **غير محدد**: migrations في المستودع مع قاعدة إنتاج لم تُفحص | — | `sql/` و`supabase/migrations/` | لا يمكن إثبات التطابق | ISS-019, ISS-020 |
| SOT-20 | "اليوم" | توقيت القاهرة في SQL و`cairoDay` | — | `todayISO` يستخدم توقيت الجهاز | اختلاف حول منتصف الليل | ISS-024 |
| SOT-21 | وحدة القياس | `items.unit_type` (CHECK: `kg`/`m`) | items | تُقرأ حيًا في الإدخال والتقارير (`unit_type='kg'` في `dashboard_daily_movements`) | تغييرها لمادة لها حركات يغير معنى الكميات التاريخية | ISS-059 |
| SOT-22 | كود اللون | `items.color_code` (جزء من `UNIQUE(item_name, color_code)`) | items, color-names | — | التفرد حساس لحالة الأحرف والمسافات؛ وتغيير الكود مقيد بالأرشيف فقط | ISS-045, ISS-059 |
| SOT-23 | الرصيد المتاح (بعد الحجز) | **غير مخزن**: الرصيد − المحجوز، يُحسب في JS | — | `inventory-data.js`، الكتالوج | كما في SOT-04 | ISS-009 |
| SOT-24 | حالة الفاتورة (مسودة، مدققة، مرقمة، معتمدة، مؤرشفة) | موزعة: `quantity_reviews.status`، `sale_invoice_numbers`، `finance_sales_invoices.approved_at`، `archive_entries` | عدة RPCs | `quantity_review_list` و`finance_sales_register` تجمعها للعرض | لا تعارض، لكن لا يوجد حقل حالة واحد؛ الحالة تُستنتج من 4 مصادر | — (تصميم مقصود؛ للمناقشة في S08/S09) |
| SOT-25 | سعر البيع | `finance_sales_invoices` (لقطة السطور والأسعار) | finance-invoices | السعر المقترح = آخر سعر معتمد لنفس الجهة والمادة (يُحسب عند العرض) | لا قائمة أسعار رسمية؛ المقترح مشتق من التاريخ | — |
| SOT-26 | المستحقات المالية | **غير موجودة** (لا مدفوعات ولا أرصدة) | — | `finance_customer_sales` يعرض إجماليات المبيعات المعتمدة فقط | — | ISS-046, DEC-013 |
| SOT-27 | إعدادات النظام | لا جدول إعدادات عام؛ ثوابت في الكود (مثل توقيت القاهرة، صيغة الرقم) + `app_private.quantity_review_settings` غير المستخدم | — | — | تغيير إعداد يتطلب تعديل كود | ISS-023 |

## خلاصة

- **مصادر حقيقة واحدة وقوية:** الحركات، التدقيق، الترقيم، الاعتماد المالي، الأرشفة.
- **غير مخزنة، تُشتق في الواجهة:** المحجوز، المجموعات/الألوان. يلزم قرار تعريفها قبل أي نقل للقاعدة.
- **التكرار المقصود (ليس عيبًا):** لقطة الفاتورة المالية، و`party_name` المحفوظ مع المستند، وفحص الصلاحيات في الواجهة والقاعدة معًا (الواجهة للعرض، والقاعدة للإنفاذ).
- **مزدوجة أو نصية:** هوية العميل النقدي وعميل الطلب، وقوائم الصلاحيات.
