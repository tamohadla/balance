# جرد الملفات (File Inventory)

المصدر الكامل: [`data/file-inventory.csv`](data/file-inventory.csv) — 233 ملفًا بعشرين عمودًا: النوع، الأسطر، الدور، ما يستورده، من يستورده، عدد الصفحات المستخدمة، الصادرات، الجداول، RPC، Storage، عمليات الكتابة المباشرة، مواضع `innerHTML`، المستمعون، مفاتيح localStorage، top-level await، الروابط الخارجية، الحالة، ملاحظات.

> طريقة الاستخراج: تحليل ثابت (regex + رسم الاستيراد) عبر `scripts/module-graph.mjs` ونصوص مساعدة لم تُضف للمستودع. عمود `write_ops` يُحسب فقط للملفات التي تحتوي `.from(` وبأنماط Supabase (`.insert(…)`, `.update({…})`, `.upsert(`, `.delete()`) لتجنب الخلط مع `Map.delete` و`searchParams.delete`. الأرقام مؤشرات للتوجيه لا بديل للقراءة اليدوية.

## 1. التوزيع

| النوع                      | العدد                          | ملاحظات                                                             |
| -------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| JavaScript (تطبيق)         | 114 تحت `js/` + 8 أدوات/مكتبات | ~17,400 سطر                                                         |
| HTML                       | 40                             | ~9,800 سطر (تشمل import maps وسكربت مضمّن صغير في كل صفحة)          |
| CSS                        | 25                             | ~8,700 سطر (بعد حذف `legacy.css` و`app.css`)                        |
| SQL                        | 38                             | 35 migration + 3 ملفات في `sql/`                                    |
| أدوات (`mjs`, `yml`, `ts`) | 6                              | خادم محلي، فحص الأصول، إصدار الأصول، رسم الوحدات، CI، Edge Function |

| الدور (JS)                                       | العدد |
| ------------------------------------------------ | ----- |
| صفحة/متحكم (page entry/controller)               | 53    |
| عرض/رسم (view/render)                            | 24    |
| مصادقة/جلسة                                      | 8     |
| خدمة بيانات                                      | 8     |
| أدوات/بنية                                       | 8     |
| أداة خالصة (`js/core`)                           | 7     |
| نموذج خالص (`*-model.js`)                        | 7     |
| أداة واجهة (`js/ui`)                             | 4     |
| تفويض (permissions, page-catalog, permission-ui) | 3     |

## 2. الوحدات الأساسية المشتركة

| الملف                                                                                | عدد الصفحات | المسؤولية                                                            |
| ------------------------------------------------------------------------------------ | ----------- | -------------------------------------------------------------------- |
| `js/auth-core.js`, `js/auth-storage.js`, `js/supabase-raw.js`                        | 37          | قائمة الصفحات المسموحة، تخزين الجلسة، إنشاء العميل من CDN            |
| `js/permissions.js`, `js/page-catalog.js`                                            | 37          | نموذجا الصلاحيات، خريطة الصفحة→المفتاح                               |
| `js/auth-guard.js`, `js/check-limiter.js`                                            | 36          | فحص الوصول وإعادة التوجيه                                            |
| `js/supabase-client.js`                                                              | 35          | **top-level await** على `requireAccess()` — كل مستورد ينتظر المصادقة |
| `js/session-ui.js`, `js/site-header.js`, `js/permission-ui.js`, `js/image-viewer.js` | 34          | الترويسة، القائمة، إخفاء العناصر حسب الصلاحية، عارض الصور            |
| `js/core/text-utils.js`                                                              | 32          | `escapeHtml` وتطبيع النصوص                                           |

لا توجد دورات استيراد ثابتة (تم التحقق بـ`scripts/module-graph.mjs`).

## 3. ملفات متعددة المسؤوليات

ملفات تجمع في مكان واحد: الوصول للبيانات (جداول/RPC) + رسم DOM (`innerHTML`) + معالجة الأحداث + قواعد عمل.

| الملف                   | أسطر | جداول | RPC | كتابة مباشرة   | innerHTML | مستمعون | ملاحظة                                                          |
| ----------------------- | ---- | ----- | --- | -------------- | --------- | ------- | --------------------------------------------------------------- |
| `js/reports-preview.js` | 1121 | 1     | 2   | —              | 10        | 25      | تقارير الشراء والبيع، الفلاتر، التجميع، التصدير، الطباعة، الصور |
| `js/finance.js`         | 1011 | 5     | 5   | —              | 8         | 9       | صفحتان (الفواتير والعملاء)، تسعير، اعتماد، تجميع، PDF           |
| `js/invoice-audit.js`   | 695  | 0     | 6   | —              | 7         | 9       | تدقيق الكميات، الترقيم، ضم/فك التسليمات                         |
| `js/preorders.js`       | 647  | 1     | 3   | —              | 10        | 34      | كتالوج، سلة في localStorage، إنشاء الطلب                        |
| `js/moves-entry.js`     | 543  | 2     | 3   | —              | 3         | 15      | إدخال المشتريات والمبيعات، المسودة، استلام الطلب                |
| `js/inventory.js`       | 520  | 1     | 0   | update         | 1         | 25      | جدول المخزون، تفعيل/تعطيل مادة مباشرة                           |
| `js/orders.js`          | 510  | 0     | 0   | —              | 7         | 20      | قائمة الطلبات والتحويل للبيع (الكتابة في `orders/service.js`)   |
| `js/moves-review.js`    | 490  | 2     | 2   | update         | 4         | 23      | مراجعة الحركات وتعديل رأس المستند مباشرة                        |
| `js/users.js`           | 479  | 4     | 0   | —              | 0         | 11      | إدارة الحسابات عبر Edge Function                                |
| `js/dashboard.js`       | 350  | 2     | 3   | —              | 6         | 4       | لوحة المتابعة                                                   |
| `js/reconciliation.js`  | 339  | 2     | 0   | —              | 2         | 8       | يقرأ كل `stock_moves` على دفعات                                 |
| `js/contacts.js`        | 276  | 1     | 0   | insert; update | 0         | 14      | العملاء والموردون                                               |
| `js/color-names.js`     | 245  | 1     | 0   | update         | 5         | 8       | إعادة تسمية الألوان: N طلب تحديث متوازٍ                         |

`js/stock-entries.js` يجمع دوال القراءة (التي تستوردها لوحة المتابعة والمخزون) مع دوال الحفظ (`create_stock_entry*`, `change_stock_entry`)، لذلك تظهر RPCs الكتابة في إغلاق صفحات للقراءة فقط. هذه ملاحظة تصميم لا خلل وظيفي.

راجع [ISS-057](15-issue-register.md#iss-057).

## 4. الكتابة المباشرة إلى الجداول من المتصفح

| الملف                                    | العملية                 | الجدول                                 |
| ---------------------------------------- | ----------------------- | -------------------------------------- |
| `js/items/service.js`                    | insert, update, delete  | `items`                                |
| `js/bulk-actions.js`                     | insert                  | `items`                                |
| `js/color-names.js`                      | update                  | `items` (color)                        |
| `js/item-groups.js`                      | update                  | `items` (group)                        |
| `js/inventory.js`                        | update                  | `items.is_active`                      |
| `js/core/image-store.js`                 | update + Storage upload | `items.image_path`                     |
| `js/contacts.js`                         | insert, update          | `business_contacts`                    |
| `js/customer-requests.js`                | insert                  | `customer_requests`                    |
| `js/orders/service.js`                   | update, delete          | `customer_orders`                      |
| `js/moves-review.js`                     | update                  | `stock_entry_groups` (رأس المستند)     |
| `js/import-review/batch-service-core.js` | insert, update, delete  | `import_batches`, `import_batch_lines` |

كل ما سواها يمر عبر RPC. ازدواج المسارين موثق في [ISS-005](15-issue-register.md#iss-005).

## 5. التخزين المحلي والحالة خارج القاعدة

| المفتاح                                                     | المالك                                                                     | الغرض                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `balance.auth.persistence`                                  | `supabase-raw.js`                                                          | نمط الجلسة (local/tab/recovery)                                 |
| `sales_prefill_from_order`                                  | `orders.js` يكتب، `moves-entry.js` يقرأ، `login.js`/`session-ui.js` يمسحان | تمرير الطلب إلى البيع — [ISS-003](15-issue-register.md#iss-003) |
| `preorder_cart_v1`                                          | `preorders.js`                                                             | السلة                                                           |
| مفاتيح المسودة والمحاولة المعلقة (`draftKey`, `pendingKey`) | `moves-entry.js`، `moves-bulk-import.js`                                   | حماية من فقد الإدخال وإعادة المحاولة بنفس البصمة (idempotency)  |
| مسودة التسوية                                               | `reconciliation-service.js`                                                | حفظ الجرد قبل الاعتماد                                          |
| تخطيط التقرير                                               | `reports-preview.js`                                                       | تفضيل عرض                                                       |
| بدائل الصور (`REPLACEMENTS_KEY`)                            | `image-cache.js`                                                           | كسر ذاكرة الصور بعد الاستبدال                                   |
| وضع الترويسة المضغوطة                                       | `site-header.js` (sessionStorage)                                          | تفضيل عرض                                                       |

## 6. المكتبات الخارجية

| المكتبة             | المصدر                   | SRI            | التحميل                                                                         |
| ------------------- | ------------------------ | -------------- | ------------------------------------------------------------------------------- |
| supabase-js 2.102.1 | jsDelivr (`+esm`)        | **لا**         | static import في `supabase-raw.js` — [ISS-026](15-issue-register.md#iss-026)    |
| SheetJS 0.20.3      | `vendor/`                | نعم            | عند الطلب (`js/ui/xlsx-loader.js`)                                              |
| pdf-lib 1.17.1      | `vendor/`                | نعم            | عند الطلب (`finance-invoice-pdf.js`)                                            |
| html2canvas 1.4.1   | `vendor/` **و** jsDelivr | نعم في الاثنين | مصدران لنفس النسخة: `finance-invoice-pdf.js` (محلي) و`ui/image-export.js` (CDN) |
| خط IBM Plex Arabic  | `vendor/plex/*.woff2`    | —              | preload في كل صفحة                                                              |

## 7. الملفات غير المستخدمة أو المشكوك فيها

تم فحص المراجع المباشرة (import)، والديناميكية (`new URL(..., import.meta.url)`، `import()`)، والروابط في HTML، والمراجع في `auth-core.js`/`page-catalog.js`، والاختبارات.

| الملف                                         | الحكم                                         | الدليل                                                                                                              |
| --------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `js/inventory/preview.js`                     | **غير مستخدم** (مثبت داخل المستودع)           | لا يستورده أي ملف؛ نسخة أقدم من `js/inventory/stock-preview.js` المستخدمة — [ISS-022](15-issue-register.md#iss-022) |
| `vendor/xlsx…`, `vendor/pdf-lib…`             | مستخدمة                                       | تُحمّل ديناميكيًا بالمسار رغم غياب import ثابت                                                                      |
| `*-report-preview.html`, `*-report-test.html` | مكررة، غير مرتبطة من الصفحات المعتمدة         | قد تكون في مفضلات المستخدمين — لا يمكن الجزم                                                                        |
| `image-preview.html` + `js/image-preview.js`  | تجريبية                                       | مسجلة ومحمية، بلا رابط وارد                                                                                         |
| `drafts/*`                                    | مسودات منشورة                                 | [ISS-038](15-issue-register.md#iss-038)                                                                             |
| `sql/archive-foundation-draft.sql`            | مسودة ملغاة                                   | رأس الملف يقول لا تُطبق                                                                                             |
| `sql/archive-disable.sql`                     | سكربت طوارئ يدوي                              | ليس كودًا ميتًا؛ يحتاج توثيق مكانه                                                                                  |
| `sql/2026-04-12-import-batches.sql`           | DDL أساسي لجداول الاستيراد تستخدمه الاختبارات | ليس migration — [ISS-020](15-issue-register.md#iss-020)                                                             |
| `WORKSPACE-IMPROVEMENTS-STATUS.md`            | ملاحظة حالة قديمة (2026-11-07)                | تسبق migrations لاحقة                                                                                               |

صادرات ميتة داخل ملفات مستخدمة: الثوابت القديمة في `permissions.js`، و`APP_VERSION`, `$`, `daysSince` في `shared.js`، و`keysLookUnchanged` (يتحقق من `PUT_YOUR_`) — [ISS-023](15-issue-register.md#iss-023).

## 8. تكرار الأدوات الصغيرة

- 11 ملفًا تعرّف دالة `$` خاصة بها.
- قرابة 20 دالة لعرض الرسائل والأخطاء.
- `todayISO` يستخدم توقيت الجهاز بينما `cairoDay` يستخدم توقيت القاهرة.

راجع [ISS-024](15-issue-register.md#iss-024). التكرار هنا ليس عيبًا بحد ذاته؛ الخطر الفعلي الوحيد هو اختلاف تعريف "اليوم".

## 9. توصيات (للمناقشة، لا للتنفيذ الآن)

1. فصل القراءة عن الكتابة في `stock-entries.js`.
2. تقسيم المتحكمات الكبيرة إلى: خدمة بيانات، نموذج خالص، ورسم. هذا هو النمط القائم أصلًا في `items/`, `orders/`, `preorders/`, `import-review/`، فالمقترح تعميمه لا فرض إطار جديد.
3. حسم مصير الملفات في القسم 7 بقرار [DEC-011](17-decision-register.md#dec-011).
4. توحيد مصدر html2canvas.
