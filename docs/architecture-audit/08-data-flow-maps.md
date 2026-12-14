# خرائط تدفق البيانات (Data Flow Maps)

## 1. التدفق الرئيسي: من المادة إلى الاعتماد المالي

```mermaid
flowchart LR
  I[items] -->|item_id| SM[(stock_moves)]
  BC[business_contacts] -->|party_id| G[(stock_entry_groups)]
  G -->|entry_group_id| SM
  O[customer_orders] -->|complete_order_sale| G
  OL[customer_order_lines] -.حجز أتواب.-> AV{{المتاح بعد الطلبات<br/>JS فقط}}
  SM --> IB[[inventory_balances]]
  IB --> AV
  G -->|type=sale| QR[(app_private.quantity_reviews)]
  QR -->|approved + رقم| N[(sale_invoice_numbers)]
  G -->|delivery| D[(invoice_deliveries)]
  QR -->|finance_quantity_review_state| F[(finance_sales_invoices)]
  N -->|accountant_number| F
  F -->|approved_at| LOCK{{protect_approved_sale<br/>يقفل الحركات}}
  LOCK -.-> SM
  F --> REG[[finance_sales_register]] --> CS[[finance_customer_sales]]
  AR[(archive_entries)] -.تجميد.-> G & SM & F & QR & O
```

## 2. تدفقات القراءة والكتابة لكل كيان

| الكيان                                                     | يُكتب من (الصفحة → المسار)                                                                                                                                                                 | يُقرأ من                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| items                                                      | items (مباشر)، bulk-actions (مباشر)، color-names (مباشر N طلب)، item-groups (مباشر)، inventory (is_active مباشر)، image-store (image_path)، image-thumbnails (Storage)                     | تقريبًا كل الصفحات                                                               |
| stock_moves                                                | purchases/sales (create_stock_entry*، create_stock_return، complete_order_sale)، *-review (change_stock_entry)، import (post_stock_import)، reconciliation/inventory (save_reconciliation) | inventory_balances، reconciliation (مباشر كامل)، RPCs التقارير والتدقيق والمالية |
| stock_entry_groups                                         | RPCs أعلاه + moves-review (تحديث رأس مباشر) + attach/detach_delivery (revision) + triggers                                                                                                 | review، reports، audit، finance، archive                                         |
| customer_orders/lines                                      | preorders (create_*_order)، orders (تحديث/حذف مباشر للحالة، update_order_lines)، sales (complete_order_sale)                                                                               | orders، order-preview، inventory، preorders، dashboard                           |
| business_contacts                                          | customers/suppliers (مباشر)، review_customer_request                                                                                                                                       | RPCs البحث، finance_contact_directory                                            |
| quantity_reviews، sale_invoice_numbers، invoice_deliveries | invoice-audit (RPC) + triggers الإبطال                                                                                                                                                     | finance (عبر view/RPC)، audit، sale_reference                                    |
| finance_sales_invoices                                     | finance-invoices (save_finance_sales_invoice)؛ quantity_review_action(renumber) يحدّث الرقم                                                                                                | finance pages، dashboard                                                         |
| archive_*                                                  | archive (archive_apply)                                                                                                                                                                    | كل RPCs `archive_*` ذات النطاق active/archived/all                               |
| operation_events                                           | triggers + دوال                                                                                                                                                                            | operation-history، quantity_review_detail (تاريخ)                                |
| localStorage                                               | مسودات الإدخال، محاولة الحفظ المعلقة، تحويل الطلب، سلة الطلب، تخطيط الفواتير، مسودات التسوية                                                                                               | نفس الصفحات                                                                      |

## 3. تدفقات بين الأقسام (عبر المتصفح أو القاعدة)

```mermaid
sequenceDiagram
  autonumber
  participant OR as orders.html
  participant LS as localStorage
  participant SA as sales.html
  participant DB as PostgreSQL
  OR->>DB: update customer_orders set status='pending_sale' (مباشر)
  OR->>LS: sales_prefill_from_order {order_id, lines, customer}
  OR->>SA: navigate ?prefill=order
  SA->>LS: read prefill
  SA->>DB: rpc complete_order_sale(order_id, p_id, lines)
  DB->>DB: create_stock_entry → groups + moves (+triggers)
  DB->>DB: update customer_orders status='executed', sales_group_id
  DB->>DB: trigger copy_order_party_to_sale (cash ⇐ customer_name='زبون نقدي')
  SA->>LS: remove prefill / pending
```

نقاط الضعف: الخطوتان 1–2 خارج أي معاملة؛ الحالة الوسيطة محفوظة في متصفح واحد (ISS-003)؛ استنتاج النقدي من النص (ISS-001).

## 4. سلسلة triggers لحركة بيع

```mermaid
flowchart TB
  A["INSERT stock_moves (sale)"] --> B[a_archive_gate: advisory lock عام]
  B --> C[assign_stock_entry_group: ينشئ/يقفل المجموعة]
  C --> D[explicit_stock_append / permission_stock_move: الصلاحيات]
  D --> E[sign_return_quantity: سالب إن كانت مرتجعًا]
  E --> F[z_archive_guard: رفض إن كانت مؤرشفة]
  F --> G[zz_protect_sale_lines: رفض إن كانت معتمدة ماليًا]
  G --> H[(صف الحركة)]
  H --> I[log_move_operation → operation_events]
  H --> J[touch_stock_entry_group → UPDATE groups revision+1]
  J --> K[stamp / permission / guard / archive_guard على groups]
  K --> L[check_stock_return_group: حدود المرتجع]
  K --> M[quantity_review_on_group_change → invalidate_quantity_review]
  K --> N[zz_guard_delivery: رفع revision الفاتورة الأم]
```

السلسلة صحيحة ومحمية لكنها ضمنية: أي تعديل على جدول واحد يتطلب معرفة كل الحلقات. يوصى بتوثيقها كعقد (contract) في كل migration مستقبلية.

## 5. تدفق الصلاحيات

```mermaid
flowchart LR
  U[users.html] -->|POST manage-accounts| E[Edge Function]
  E -->|validPermissions JS| E
  E -->|rpc admin_save_member| DB[(app_members.permissions jsonb)]
  DB -->|CHECK valid_section_permissions SQL| DB
  DB -->|select self| AG[auth-guard.js → canAccessPage JS]
  AG --> PU[permission-ui.js: إخفاء عناصر بالمعرفات]
  DB --> SA[section_access / operation_allowed SQL] --> RLS[RLS + guards]
```

ثلاث نسخ من قواعد التحقق (JS في الواجهة، JS في الـ Edge Function، SQL) — ISS-015، ISS-016.
