# مصفوفة المكونات المشتركة (Shared Components Matrix)

> **منهجية:** فحص آلي لعلامات HTML والمحددات في الصفحة وإغلاق JS الخاص بها (عدا الوحدات المشتركة العامة)، ثم تصحيح يدوي للترويسة والنوافذ. علامة ✓ تعني وجود المكون، ولا تعني تطابق تنفيذه بين الصفحات. "grid" تعني عرضًا بالبطاقات أو الشبكة بدل `<table>`.

## 1. المصفوفة لكل صفحة

| الصفحة                          | Header/Sidebar | تنقل داخلي          | جدول  | بطاقات | بحث | فلاتر | Modal      | شارات حالة | تحميل | فارغ | ترقيم |
| ------------------------------- | -------------- | ------------------- | ----- | ------ | --- | ----- | ---------- | ---------- | ----- | ---- | ----- |
| `index.html`                    | site-header    | —                   | grid  | —      | —   | ✓     | —          | —          | ✓     | ✓    | ✓     |
| `login.html`                    | —              | —                   | —     | ✓      | —   | —     | —          | —          | ✓     | —    | —     |
| `account.html`                  | site-header    | —                   | —     | ✓      | —   | —     | —          | ✓          | ✓     | —    | —     |
| `users.html`                    | site-header    | —                   | table | —      | —   | ✓     | dialog     | —          | ✓     | ✓    | —     |
| `operation-history.html`        | site-header    | —                   | table | ✓      | —   | ✓     | —          | —          | ✓     | ✓    | —     |
| `archive.html`                  | site-header    | —                   | table | ✓      | ✓   | ✓     | dialog     | —          | ✓     | —    | —     |
| `items.html`                    | site-header    | —                   | table | ✓      | ✓   | ✓     | custom div | ✓          | ✓     | ✓    | ✓     |
| `item-groups.html`              | site-header    | —                   | —     | —      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `color-names.html`              | site-header    | —                   | table | ✓      | —   | ✓     | custom div | —          | ✓     | ✓    | —     |
| `image-preview.html`            | site-header    | —                   | grid  | ✓      | —   | ✓     | dialog     | —          | ✓     | —    | —     |
| `inventory.html`                | site-header    | —                   | table | ✓      | ✓   | ✓     | custom div | ✓          | ✓     | ✓    | ✓     |
| `stock-sticker.html`            | —              | —                   | grid  | —      | —   | —     | —          | —          | ✓     | —    | —     |
| `purchases.html`                | site-header    | stock-tabs          | table | ✓      | ✓   | ✓     | custom div | ✓          | ✓     | ✓    | ✓     |
| `sales.html`                    | site-header    | stock-tabs          | table | ✓      | ✓   | ✓     | custom div | ✓          | ✓     | ✓    | ✓     |
| `purchases-review.html`         | site-header    | stock-tabs          | table | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `sales-review.html`             | site-header    | stock-tabs          | table | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `purchases-report.html`         | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `sales-report.html`             | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `purchases-report-preview.html` | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `purchases-report-test.html`    | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `sales-report-preview.html`     | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `sales-report-test.html`        | site-header    | report-nav          | table | ✓      | ✓   | ✓     | —          | ✓          | ✓     | ✓    | —     |
| `import-batches.html`           | site-header    | —                   | table | ✓      | —   | ✓     | —          | ✓          | ✓     | —    | ✓     |
| `import-batch-details.html`     | site-header    | —                   | table | ✓      | —   | ✓     | —          | ✓          | ✓     | —    | ✓     |
| `purchases-import-review.html`  | site-header    | —                   | table | ✓      | —   | ✓     | —          | ✓          | ✓     | ✓    | ✓     |
| `sales-import-review.html`      | site-header    | —                   | table | ✓      | —   | ✓     | —          | ✓          | ✓     | ✓    | ✓     |
| `preorders.html`                | site-header    | —                   | grid  | ✓      | ✓   | ✓     | dialog     | —          | ✓     | ✓    | ✓     |
| `orders.html`                   | site-header    | —                   | grid  | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `order-preview.html`            | —              | —                   | —     | ✓      | —   | ✓     | —          | ✓          | ✓     | ✓    | ✓     |
| `customers.html`                | site-header    | —                   | table | —      | ✓   | ✓     | dialog     | —          | ✓     | ✓    | ✓     |
| `customer-entry.html`           | site-header    | —                   | grid  | —      | —   | ✓     | dialog     | —          | ✓     | ✓    | ✓     |
| `suppliers.html`                | site-header    | —                   | table | —      | ✓   | ✓     | dialog     | —          | ✓     | ✓    | ✓     |
| `reconciliation.html`           | site-header    | —                   | table | ✓      | ✓   | ✓     | —          | —          | ✓     | ✓    | ✓     |
| `adjustments.html`              | site-header    | —                   | table | ✓      | —   | —     | —          | —          | ✓     | —    | ✓     |
| `invoice-audit.html`            | site-header    | finance-section-nav | table | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | —     |
| `finance-invoices.html`         | site-header    | finance-section-nav | table | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `finance-customers.html`        | site-header    | finance-section-nav | table | ✓      | ✓   | ✓     | dialog     | ✓          | ✓     | ✓    | ✓     |
| `drafts/customer-order.html`    | —              | —                   | grid  | ✓      | —   | —     | dialog     | ✓          | —     | ✓    | —     |
| `drafts/order-share.html`       | —              | —                   | grid  | ✓      | —   | —     | —          | ✓          | —     | ✓    | —     |
| `drafts/whatsapp-order.html`    | —              | —                   | grid  | ✓      | —   | —     | dialog     | —          | —     | —    | —     |

## 2. المصدر الحالي لكل مكون والمصدر الموحد المقترح

| المكون           | المصادر الحالية (CSS / JS)                                                                                                                                                      | تعدد التنفيذ                                              | المصدر الموحد المقترح                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| Header + Sidebar | `js/site-header.js` يبني الترويسة والقائمة من `PAGE_GROUPS`؛ CSS في `layout.css` و`desktop.css` (عرض الشريط الجانبي `--sidebar-width`)، وتجاوزات في `pages/reports-preview.css` | مصدر واحد للبنية؛ تجاوز واحد للتقارير                     | الحفاظ؛ نقل تجاوز التقارير إلى متغير                    |
| عناوين الصفحات   | `<h1>` في HTML لكل صفحة؛ تنسيق في 13 ملف CSS                                                                                                                                    | تنسيقات مختلفة لكل صفحة                                   | نمط `page-heading` واحد في `components.css`             |
| التنقل الداخلي   | ثلاثة أنماط: `stock-tabs` (المشتريات والمبيعات والمراجعة)، `report-nav` (التقارير)، `finance-section-nav` (المالية والتدقيق، مكون مستقل في `css/components/`)                   | **3 تنفيذات** لنفس الفكرة                                 | مكون واحد على نمط `finance-section-nav`                 |
| الأزرار          | `.o-button` (common, controls, desktop, orders)، `.btn`/`.btn-quiet` (reports-preview)، وتنسيق `button` عام في 19 ملفًا                                                         | **3 أنظمة أسماء**                                         | `controls.css` مصدرًا وحيدًا                            |
| البحث            | `input type=search` بتنسيقات صفحية (`.search` في orders وstock-entries)                                                                                                         | متعدد                                                     | مكون حقل بحث في `controls.css`                          |
| الفلاتر          | `.filters` في controls وdesktop وreports-preview وstock-entries                                                                                                                 | متعدد                                                     | `controls.css`                                          |
| الجداول          | `table` منسق في 13 ملفًا؛ `components.css` الأساس                                                                                                                               | متعدد مع تجاوزات صفحية                                    | `components.css` + معدِّلات (modifiers)                 |
| البطاقات         | `.card` في common وcomponents وdesktop وimport-review وitems                                                                                                                    | متعدد                                                     | `components.css`                                        |
| النوافذ (Modals) | `<dialog>` + `showModal` في 12 وحدة؛ و`div.modal-overlay` مخصص في inventory (13) وitems (9) وcolor-names (4) و`moves-bulk-import.js`                                            | **نمطان** — [ISS-032](15-issue-register.md#iss-032)       | `<dialog>` ([DEC-012](17-decision-register.md#dec-012)) |
| شارات الحالة     | `.badge` (accounts, components, items)، `.pill` (stock-entries)، `status-*` (controls, items, orders)، `.test-pill` (تقارير preview)                                            | **3 أسماء**                                               | `.badge` مع متغيرات حالة                                |
| حالات التحميل    | نصوص "جارٍ…" في JS؛ لا محدد CSS موحد ولا `aria-busy`                                                                                                                            | غير موحد                                                  | دالة واجهة مشتركة + `aria-busy`                         |
| الحالات الفارغة  | `.empty` في 5 ملفات صفحات؛ نصوص "لا توجد…" في JS                                                                                                                                | متعدد                                                     | مكون `empty-state`                                      |
| عارض الصور       | `js/image-viewer.js` (مشترك، 34 صفحة)، وفي items نافذة `imageModal` خاصة                                                                                                        | مكرر في items                                             | العارض المشترك                                          |
| قائمة الإجراءات  | `js/ui/action-menu.js` — inventory فقط                                                                                                                                          | مستخدم مرة واحدة                                          | تعميمه أو إبقاؤه محليًا                                 |
| الترقيم          | `js/core/pagination.js` (مستوى البيانات)                                                                                                                                        | مصدر واحد                                                 | الحفاظ                                                  |
| الرسائل/الأخطاء  | ~20 دالة `msg`/`showError` محلية                                                                                                                                                | **متعدد** — [ISS-024](15-issue-register.md#iss-024)       | وحدة `ui/feedback.js`                                   |
| تخطيط الهاتف     | 17 نقطة توقف مختلفة (انظر [12](12-css-audit.md))                                                                                                                                | متعدد                                                     | 3–4 نقاط توقف كمتغيرات                                  |
| تخطيط سطح المكتب | `desktop.css` (`min-width` 900/960/1200/1450/1600)                                                                                                                              | ملف واحد مع تجاوزات صفحية                                 | الحفاظ وتقليل التجاوزات                                 |
| بوابة المصادقة   | `<style>` مضمن متطابق في 32 صفحة + 3 ملفات CSS                                                                                                                                  | **مكرر 35 مرة** — [ISS-025](15-issue-register.md#iss-025) | `auth.css` فقط                                          |

## 3. الاختلافات المقصودة مقابل التراكمية

| الاختلاف                                                   | الحكم                 | السبب                                                             |
| ---------------------------------------------------------- | --------------------- | ----------------------------------------------------------------- |
| غياب الترويسة في `login`، `order-preview`، `stock-sticker` | **مقصود**             | صفحات دخول وطباعة ومشاركة                                         |
| شبكة بطاقات بدل جدول في الطلبات والكتالوج                  | **مقصود**             | عرض بصري للمواد والصور                                            |
| `compact-report` في التقارير المعتمدة دون preview          | **مقصود** (تطور لاحق) | نسخة أحدث                                                         |
| ثلاثة أنماط تنقل داخلي                                     | **تراكمي**            | أضيفت في مراحل مختلفة؛ `finance-section-nav` الأحدث ومستخرج كمكون |
| نمطا النوافذ                                               | **تراكمي**            | الصفحات الأقدم (items, inventory) تستخدم overlay                  |
| ثلاثة أنظمة أسماء للأزرار والشارات                         | **تراكمي**            | —                                                                 |
