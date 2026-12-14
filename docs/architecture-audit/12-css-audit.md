# تدقيق CSS والنظام البصري (CSS Audit)

نطاق الفحص:

- 25 ملف CSS، ومجموعها 8,165 سطرًا.
- كتل `<style>` المضمنة في 40 صفحة HTML.
- سمات `style=""`.
- تعديلات `.style` من JS.

حدث الفحص بعد حذف `legacy.css` و`app.css` وبعد إدخال مقاييس الخطوط والخصائص المنطقية (logical properties) في main ‎95c18b4.

> لم يُعدل أي تنسيق. الأرقام من فحص آلي (`grep`، ونص مساعد لاستخراج المحددات). لم يُجرَ اختبار بصري يدوي لكل صفحة، لكن اختبارات Playwright البصرية الموجودة في المستودع تغطي جزءًا من الصفحات.

## 1. البنية الحالية

```mermaid
flowchart TB
  T[tokens.css<br/>69 متغيرًا] --> B[base.css]
  B --> L[layout.css] --> D[desktop.css<br/>الخطوط + الشريط الجانبي + ≥900px]
  B --> C[components.css] & CT[controls.css] & CM[common.css]
  A[auth.css] -.بوابة المصادقة.-> ALL
  C --> P[css/pages/*.css — 14 ملفًا]
  FSN[css/components/finance-section-nav.css]
  IR[import-review.css] & ACC[accounts.css]
  P --> ALL[الصفحات]
```

| الطبقة | الملفات | ملاحظات |
|---|---|---|
| المتغيرات | `tokens.css` | 69 متغيرًا. يحتوي 27 قيمة hex، وهو المكان الصحيح لها |
| الأساس | `base.css`, `common.css` | — |
| التخطيط | `layout.css`, `desktop.css` | `desktop.css` يحمل `@font-face` والشريط الجانبي |
| المكونات | `components.css`, `controls.css`, `components/finance-section-nav.css` | المكون الوحيد المستخرج في ملف مستقل هو `finance-section-nav` |
| الصفحات | 14 ملفًا في `css/pages/` | أكبرها `reports-preview` (228 قاعدة)، `preorders` (214)، `orders` (178)، `stock-entries` (144)، `inventory` (126) |

**ترتيب التحميل:** يختلف بين الصفحات ([ISS-033](15-issue-register.md#iss-033)). مثال: `index.html` تحمّل 9 ملفات، و`login.html` 6 ملفات، والتقارير تضيف `reports-preview.css`. لم يُرصد خلل بصري ناتج عن ذلك؛ الخطر احتمالي عند إضافة قواعد عامة.

## 2. المؤشرات

| المؤشر | القيمة | الحكم |
|---|---|---|
| محددات معرفة في ملفين أو أكثر | 57 من 1,396 (4%) | منخفض نسبيًا |
| قاعدة بوابة المصادقة `html[data-auth-pending] body > :not(#authGate)` | مكررة في 32 كتلة `<style>` + `auth.css` + `finance.css` + `invoice-audit.css` | تكرار مقصود جزئيًا: يجب أن تعمل قبل تحميل CSS الخارجي لتجنب وميض المحتوى. لكن نسخها في ملفين صفحيين **زائد** — [ISS-025](15-issue-register.md#iss-025) |
| `!important` | 56 إجمالًا؛ `stock-entries` 17، `items` 8، `reports-preview` 8، `preorders` 7، `finance` 4 | معظم حالات stock-entries (14 من 17) داخل `@media print` — **مبرر** لطباعة الملصق. البقية تحتاج مراجعة — [ISS-034](15-issue-register.md#iss-034) |
| ألوان hex خارج `tokens.css` | 253 (منها 210 في `css/pages`)؛ الأعلى: `preorders` 54، `reports-preview` 40، `orders` 30، `stock-entries` 22 | **تراكمي**؛ يضعف قابلية تغيير الهوية |
| استخدام `var(--…)` | 1,109 | الانتقال للمتغيرات قائم ومتقدم |
| نقاط التوقف (`@media` بالعرض) | 14 قيمة مختلفة في CSS/HTML: 380, 399, 480, 600, 720, 760, 768, 900, 960, 1100, 1200, 1359, 1450, 1600؛ و767px في JS (`matchMedia`) | **تراكمي**؛ أزواج متقاربة مثل 760/768 و720/760 و399/380 |
| `@media print` | 12 موضعًا (5 في reports-preview) | مقصود |
| سمات `style=""` في HTML | 41؛ `items.html` 22 (منها `display:none` لنوافذ overlay وقيم أبعاد ومسافات متفرقة)، `inventory` 7، `color-names` 6 | مرتبطة بنمط النوافذ القديم ([ISS-032](15-issue-register.md#iss-032)) |
| تعديلات `.style.x =` في JS | 46 | خليط من إظهار/إخفاء (كان يمكن أن يكون `hidden`) وأبعاد ديناميكية مبررة |

## 3. المحددات المكررة الأكثر أهمية

| المحدد | الملفات | النوع |
|---|---|---|
| `input`, `select`, `textarea`, `button`, `label`, `body`, `h1` | `accounts.css`, `common.css`, `components.css`, `desktop.css`, `controls.css` (+ `stock-sticker.html`) | **تعارض محتمل**: تنسيقات عناصر عامة في 4–6 ملفات؛ الفائز يحدده ترتيب التحميل الذي يختلف بين الصفحات |
| `:root` | `base.css`, `desktop.css`, `tokens.css` | متغيرات معرفة في 3 أماكن |
| `.report-shell` | `desktop.css`, `layout.css`, `reports-preview.css` | تجاوز متسلسل |
| `@page` | `finance.css`, `reports-preview.css`, `order-preview.html`, `stock-sticker.html` | مقصود: كل مستند مطبوع بمقاس خاص |
| `.o-button` | `common.css`, `controls.css`, `desktop.css`, `orders.css` | تراكمي |

القائمة الكاملة (57 محددًا) يمكن إعادة توليدها بالنص المساعد المذكور في [README](README.md#المنهجية).

## 4. تصنيف الاختلافات

| الفئة | أمثلة | التوصية |
|---|---|---|
| **مقصودة** | الطباعة، الملصق، معاينة الطلب، الكتالوج بالبطاقات، `compact-report` | الحفاظ وتوثيقها |
| **تراكمية** | 3 أنظمة أزرار، 3 أنماط تنقل داخلي، نمطا نوافذ، 14 نقطة توقف، ألوان hex في الصفحات | توحيد تدريجي بعد اعتماد التصميم |
| **قديمة غير مؤثرة (محتملة)** | قواعد في `reports-preview.css` خاصة بشارة `test-pill` لصفحات preview/test | تُحذف مع قرار [DEC-011](17-decision-register.md#dec-011) |
| **تعارضات محتملة** | تنسيق العناصر العامة في عدة ملفات مع ترتيب تحميل مختلف | ملف أساس واحد للعناصر العامة |

> لم يُثبت وجود قواعد "ميتة" بالكامل لأن ذلك يتطلب تغطية تشغيلية لكل حالة DOM (النوافذ، الحالات الفارغة، الطباعة)، ولم تتوفر. العدد المذكور هنا مرشحون لا نتائج مثبتة.

## 5. المصدر الموحد المقترح (للمناقشة)

1. `tokens.css` يكون المصدر الوحيد للألوان والمسافات ونقاط التوقف، مع متغيرات مخصصة لنقاط التوقف في التعليقات أو عبر `@custom-media` إذا اعتُمدت أداة بناء. **لا توجد أداة بناء حاليًا ولا يُقترح فرضها.**
2. `controls.css` لكل عناصر النماذج والأزرار.
3. `components.css` للجداول والبطاقات والشارات والحالات الفارغة والنوافذ (`dialog`).
4. استخراج `stock-tabs` و`report-nav` إلى `css/components/` على نمط `finance-section-nav`، أو دمجها فيه.
5. ملفات الصفحات تبقى للتخطيط الخاص فقط.

القرارات المرتبطة: [DEC-012](17-decision-register.md#dec-012) (النوافذ)، وقرار تصميم عام للأزرار والشارات (يُسجل عند المناقشة).
