# نظرة عامة على النظام (System Overview)

## 1. ما هو النظام

BALANCE تطبيق ويب عربي متعدد الصفحات (MPA) لشركة ADLATEX لإدارة المواد والمخزون والحركات (مشتريات/مبيعات/مرتجعات/تسويات) والطلبات والعملاء والموردين، وتدقيق كميات فواتير البيع، وتسعيرها واعتمادها ماليًا، والأرشفة المنطقية.

| الطبقة             | التقنية                                                                                | ملاحظات                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| الاستضافة          | ملفات ثابتة (GitHub Pages)                                                             | لا خادم تطبيق؛ لا خطوة بناء إلزامية                                                        |
| الواجهة            | HTML + CSS + JavaScript ES Modules                                                     | 40 صفحة HTML (37 تطبيق + 3 مسودات)، 109 وحدة JS (~16.6 ألف سطر)، 25 ملف CSS (~8.2 ألف سطر) |
| المصادقة والبيانات | Supabase (Auth + PostgREST + Storage)                                                  | supabase-js 2.102.1 من CDN                                                                 |
| منطق الخادم        | PostgreSQL: 79 دالة + 28 دالة trigger، 57 trigger، 52 سياسة RLS                        | معظم قواعد العمل الحرجة في القاعدة                                                         |
| الإدارة            | Edge Function `manage-accounts`                                                        | الوحيدة التي تستخدم service_role                                                           |
| المكتبات المحلية   | SheetJS 0.20.3، html2canvas 1.4.1، pdf-lib 1.17.1، خطوط IBM Plex                       | في `vendor/`                                                                               |
| الجودة             | ESLint، Prettier، check-assets، Node test + PGlite، Playwright (وظيفي + بصري + مصادقة) | CI في `.github/workflows/quality.yml`                                                      |

## 2. المخطط العام

```mermaid
flowchart TB
  subgraph Browser["المتصفح (صفحات ثابتة)"]
    direction TB
    G["auth-guard + permissions<br/>(حارس الصفحة)"]
    H["site-header / session-ui<br/>(الإطار المشترك)"]
    P["صفحات الأقسام<br/>(controllers كبيرة)"]
    M["models / views / services<br/>(مفصولة جزئيًا)"]
    LS[("localStorage<br/>مسودات، تحويل طلب→بيع، تفضيلات")]
  end
  subgraph Supabase
    A["Auth (JWT)"]
    R["PostgREST<br/>جداول + Views + RPC"]
    S["Storage: item-images"]
    E["Edge: manage-accounts"]
    subgraph PG["PostgreSQL"]
      PUB["public: 15 جدول، 3 views، RPCs"]
      PRIV["app_private: 7 جداول<br/>(تدقيق، ترقيم، تسليمات، أرشيف)"]
      TRG["Triggers: صلاحيات، أرشيف،<br/>سجل عمليات، لقطات، مرتجعات"]
    end
  end
  G --> A
  P --> M --> R
  P --> LS
  P --> S
  H --> G
  R --> PUB
  PUB <--> PRIV
  PUB --> TRG
  E -->|service_role| PUB
  E --> A
```

## 3. أقسام النظام (معرفات ثابتة)

| المعرف | القسم                                                       | الصفحات                                               | الجداول/الكيانات الرئيسية                                              |
| ------ | ----------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| S01    | البنية التحتية والمكونات المشتركة                           | login، الإطار المشترك لكل الصفحات                     | auth، app_members (قراءة)                                              |
| S02    | البيانات الأساسية: المواد والمجموعات والألوان والصور        | items، item-groups، color-names، image-preview        | items، storage item-images                                             |
| S03    | الأطراف: العملاء والموردون وطلبات إضافة العملاء             | customers، suppliers، customer-entry                  | business_contacts، customer_requests                                   |
| S04    | المحرك المخزني: الأرصدة والتسويات                           | inventory، reconciliation، adjustments، stock-sticker | stock_moves، inventory_balances، recon_sessions/lines                  |
| S05    | الحركات التجارية: المشتريات والمبيعات والمرتجعات والاستيراد | purchases، sales، _-review، import-_                  | stock_entry_groups، stock_moves، import_batches/lines                  |
| S06    | الطلبات                                                     | preorders، orders، order-preview                      | customer_orders، customer_order_lines                                  |
| S07    | التقارير ولوحة المتابعة والأرشيف                            | index، _-report_، archive                             | RPCs archive__، app_private.archive__                                  |
| S08    | تدقيق كميات الفواتير وضم التسليمات                          | invoice-audit                                         | app_private.quantity_reviews، sale_invoice_numbers، invoice_deliveries |
| S09    | النظام المالي: التسعير والاعتماد وحسابات العملاء            | finance-invoices، finance-customers                   | finance_sales_invoices، finance_sales_register، finance_customer_sales |
| S10    | الإدارة: الحسابات والصلاحيات وسجل العمليات                  | users، account، operation-history                     | app_members، account_events، operation_events                          |
| S11    | النظام البصري وCSS                                          | كل الصفحات                                            | css/*                                                                  |
| S12    | المسودات والملفات التجريبية والقديمة                        | drafts/_، sql/_                                       | —                                                                      |

## 4. خريطة العلاقات بين الأقسام (مستوى عالٍ)

```mermaid
flowchart LR
  S10["S10 الصلاحيات"] -.يحكم.-> ALL(("كل الأقسام"))
  S02["S02 المواد"] --> S04["S04 المخزون"]
  S02 --> S05["S05 الحركات"]
  S02 --> S06["S06 الطلبات"]
  S03["S03 الأطراف"] --> S05
  S03 --> S06
  S03 --> S09["S09 المالية"]
  S05 -->|stock_moves| S04
  S06 -->|حجز أتواب| S04
  S06 -->|complete_order_sale| S05
  S05 -->|فواتير البيع| S08["S08 التدقيق"]
  S08 -->|حالة الكميات + رقم المحاسب| S09
  S09 -->|قفل الفاتورة المعتمدة| S05
  S07["S07 الأرشيف"] -->|تجميد المستندات| S05
  S07 -->|تجميد| S08
  S07 -->|تجميد| S09
  S07 -->|يمنع إعادة تسمية الطرف| S03
  S05 --> S07R["S07 التقارير/لوحة المتابعة"]
  S04 --> S07R
```

الخط المتقطع = قيد صلاحيات. السهم من S07 إلى S03 علاقة غير مقصودة مثبتة (ISS-054).

## 5. خصائص معمارية بارزة (مختصر)

1. **القاعدة هي مركز قواعد العمل.** الحركات والطلبات والتدقيق والمالية والأرشيف كلها RPC وtriggers مع أقفال ورموز تزامن وidempotency. هذا جزء قوي يجب الحفاظ عليه.
2. **مساران للكتابة.** إلى جانب RPC تبقى كتابة مباشرة على الجداول من الواجهة (ISS-005).
3. **نموذجان للصلاحيات** يعملان معًا في الواجهة والقاعدة والـ Edge Function (ISS-015).
4. **الحذف منطقي، والأرشفة منطقية.** stock_entry_groups.deleted_at، وapp_private.archive_entries. لا حذف فعلي للتاريخ؛ الأرشيف يجمّد ولا يخفف الحجم.
5. **الأرصدة محسوبة لحظيًا** من stock_moves (view `inventory_balances`)، والمرتجعات كميات سالبة.
6. **الواجهة بلا إطار عمل**؛ نمط model/view/service موجود في items/inventory/orders/preorders فقط، والصفحات الأحدث (finance، invoice-audit، reports) ملفات تحكم كبيرة (ISS-057).

## 6. الإصدار المدروس

انظر [README](README.md#نطاق-الفحص) لرقم الـ commit وتاريخ الفحص وحدود التحقق.
