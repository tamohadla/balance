# خريطة الاعتمادات (Dependency Map)

المصدر: تحليل ثابت لجمل `import` و`import()` في `js/` عبر `scripts/module-graph.mjs`، مع قراءة يدوية للحالات الحرجة. الأعمدة التفصيلية لكل ملف (`imports`, `imported_by`) موجودة في [`data/file-inventory.csv`](data/file-inventory.csv).

**النتائج الرئيسية:**

- لا توجد دورات استيراد.
- الاعتماد على Supabase يمر بنقطة واحدة هي `supabase-raw.js` ثم `supabase-client.js`.
- كل صفحة محمية تنتظر المصادقة قبل تنفيذ أي كود يستورد `supabase-client.js`.

## 1. الطبقات

```mermaid
flowchart TB
  subgraph Pages["صفحات HTML (40) — import map + سكربت مضمّن"]
    P1[index / inventory / items / ...]
  end
  subgraph Controllers["متحكمات الصفحات (53)"]
    C1[dashboard.js] & C2[inventory.js] & C3[moves-entry.js] & C4[finance.js] & C5[reports-preview.js] & C6[orders.js] & C7[...]
  end
  subgraph Domain["نماذج وخدمات المجال"]
    M1[inventory-model / inventory/model]
    M2[orders-model / preorders-model]
    M3[items/model / item-groups-model]
    M4[sale-reference / accountant-invoice-number]
    S1[stock-entries.js قراءة+كتابة]
    S2[orders/service / preorders/service / items/service]
    S3[import-review/batch-service-core]
    S4[reconciliation-service]
  end
  subgraph Shared["المشترك (34–37 صفحة)"]
    A1[session-ui → site-header, permission-ui, image-viewer]
    A2[auth-guard → auth-core, check-limiter, permissions, page-catalog]
    A3[shared.js → image-thumbnails]
    A4[core/*: text-utils, format, pagination, number-utils]
    A5[ui/*: script-loader, xlsx-loader, image-export, action-menu]
  end
  subgraph Infra["البنية"]
    I1[supabase-client.js<br/>top-level await requireAccess]
    I2[supabase-raw.js → jsDelivr supabase-js 2.102.1]
  end
  Pages --> Controllers --> Domain --> Infra
  Controllers --> Shared --> Infra
  Domain --> Shared
```

## 2. الاعتمادات الداخلية بين الوحدات (بدون المشترك العام)

```mermaid
flowchart LR
  dashboard --> inventory-data --> stock-entries
  dashboard --> inventory-model --> purchase-sort
  inventory --> inv_model[inventory/model] --> inventory-model
  inventory --> inventory-data
  inventory --> reconciliation-service --> rc[core/reconciliation-client]
  inventory --> inv_view[inventory/view] --> sale-reference
  reconciliation --> reconciliation-service
  reconciliation --> stock-entries
  reconciliation --> items_model[items/model]
  moves-entry --> stock-entries
  moves-entry --> moves-bulk-import --> stock-entries
  moves-entry --> draft[stock-entry/draft]
  moves-review --> stock-entries
  moves-review --> sale-reference --> accountant-invoice-number
  moves-review --> inv_model
  finance --> sale-reference
  finance --> accountant-invoice-number
  finance --> inv_model
  finance --> fpdf[finance-invoice-pdf] --> image-export --> script-loader
  invoice-audit --> accountant-invoice-number
  invoice-audit --> inv_model
  reports-preview --> report-cards --> sale-reference
  reports-preview --> report-line-order --> inv_model
  orders --> orders_service[orders/service]
  orders --> orders-model --> sale-reference
  order-preview --> orders_service
  preorders --> preorders_service[preorders/service]
  preorders --> preorders-model --> orders-model
  items --> items_service[items/service]
  items --> item-image-store --> image-store[core/image-store]
  items --> stock-entries
  item-groups --> stock-entries
  bulk-actions --> stock-entries
  adjustments --> stock-entries
  irp[import-review/review-page] --> batch-service --> batch-service-core
  import-batches --> batch-service
  shared --> image-thumbnails
```

## 3. ملاحظات على الاعتمادات

| ID     | الملاحظة                                                                                                                                                                                | الدليل                                                                                                                                        | التصنيف                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| DEP-01 | `stock-entries.js` هو أكثر وحدات المجال استيرادًا. تستورده 9 وحدات منها صفحات للقراءة فقط، لأنه يجمع قراءة المواد مع حفظ المستندات                                                      | `adjustments`, `bulk-actions`, `inventory-data`, `item-groups`, `items`, `moves-bulk-import`, `moves-entry`, `moves-review`, `reconciliation` | تحتاج تحسينًا                        |
| DEP-02 | `sortInventoryRows` (ترتيب المواد الموحد) موجود في `inventory/model.js` لكنه يُستخدم في المالية والتدقيق والمراجعة والتقارير، فقاعدة الترتيب عامة بينما يوحي مكانها بأنها خاصة بالمخزون | `finance.js:25`, `invoice-audit.js:11`, `moves-review.js:3`, `report-line-order.js:1`                                                         | تحتاج تحسينًا (نقل فقط)              |
| DEP-03 | `sale-reference.js` هو المصدر الموحد لعرض مرجع فاتورة البيع ويعتمد على `accountant-invoice-number.js`                                                                                   | 8 مستوردين                                                                                                                                    | صحيحة يجب الحفاظ عليها               |
| DEP-04 | استيراد `shared.js` يحمّل `image-thumbnails.js` كأثر جانبي يركّب MutationObserver ويولد صورًا مصغرة ويرفعها لمن يملك صلاحية الإدارة                                                     | `shared.js:19`, `image-thumbnails.js:9-25` — [ISS-028](15-issue-register.md#iss-028)                                                          | تحتاج تحسينًا                        |
| DEP-05 | `supabase-client.js` ينفذ `await requireAccess()` على المستوى الأعلى، و13 وحدة أخرى تستخدم top-level await. ترتيب التنفيذ يحكمه الانتظار ضمنيًا                                         | [ISS-027](15-issue-register.md#iss-027)                                                                                                       | تحتاج مناقشة (يعمل بشكل صحيح حاليًا) |
| DEP-06 | `preorders-model.js` يعتمد على `orders-model.js`؛ وكلاهما يحسب الحجوزات بمنطق موازٍ لـ`inventory-data.js`                                                                               | [ISS-009](15-issue-register.md#iss-009)                                                                                                       | مكررة                                |
| DEP-07 | `order-preview.js` يعيد استخدام `orders/service.js` و`orders/views.js`                                                                                                                  | —                                                                                                                                             | صحيحة                                |
| DEP-08 | `import-review/*` وحدة شبه مستقلة بطبقات واضحة: محلل، تطبيع، مطابقة، خدمة، عرض                                                                                                          | —                                                                                                                                             | صحيحة يجب الحفاظ عليها (نموذج يحتذى) |
| DEP-09 | لا توجد وحدة مشتركة لاستدعاءات RPC أو تحويل الأخطاء؛ كل متحكم يفسر رسائل الخطأ بنفسه                                                                                                    | [ISS-047](15-issue-register.md#iss-047)                                                                                                       | ناقصة                                |
| DEP-10 | `drafts/*` معزولة تمامًا ولا تستورد كود التطبيق                                                                                                                                         | —                                                                                                                                             | صحيحة (العزل)                        |

## 4. اعتمادات الصفحات على قاعدة البيانات

```mermaid
flowchart LR
  subgraph UI
    inv[inventory / dashboard / reconciliation]
    ent[purchases / sales]
    rev[*-review]
    rep[reports / archive]
    aud[invoice-audit]
    fin[finance-*]
    ord[orders / preorders]
    adm[users / operation-history]
    mst[items / groups / colors / contacts]
  end
  subgraph DB
    IB[[inventory_balances]]
    SM[(stock_moves)]
    G[(stock_entry_groups)]
    QR[quantity_review_* RPC]
    F[(finance_sales_invoices)]
    O[(customer_orders)]
    I[(items)]
    BC[(business_contacts)]
    AM[(app_members)]
    OE[(operation_events)]
    AR[archive_* RPC]
    EF{{Edge: manage-accounts}}
  end
  inv --> IB & SM & O
  ent -->|create_stock_entry*| SM
  rev -->|change_stock_entry + update مباشر| G
  rep --> AR
  aud --> QR
  fin -->|save_finance_sales_invoice + archive_finance_register| F
  ord -->|create_*_order + update/delete مباشر| O
  mst -->|مباشر| I & BC
  adm --> EF --> AM
  adm --> OE
```

## 5. الاعتمادات الخارجية

| الاعتماد                             | النوع                    | أثر انقطاعه           |
| ------------------------------------ | ------------------------ | --------------------- |
| `cdn.jsdelivr.net` (supabase-js)     | static import من كل صفحة | **توقف كامل للتطبيق** |
| `cdn.jsdelivr.net` (html2canvas)     | تحميل عند الطلب          | تعطل تصدير الصور فقط  |
| Supabase (Auth, REST, Storage, Edge) | تشغيلي                   | توقف كامل             |
| GitHub Pages                         | استضافة                  | توقف كامل             |
| `wa.me`                              | رابط في المسودات فقط     | لا أثر                |
