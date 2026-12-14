# S02 — المواد والمجموعات والألوان والصور

> جزء من [تدقيق البنية](../README.md). الصفحات: items.html، item-groups.html، color-names.html، image-preview.html. الأرقام والمراجع من main ‎95c18b4.

## 1. الهدف الوظيفي

إدارة كتالوج المواد، وتمثل كل مادة اسمًا مع كود لون:

- الوحدة (كغ/متر).
- المجموعة الرئيسية والفرعية.
- الوصف.
- الصورة.
- حالة التفعيل.

يشمل أيضًا الاستيراد الجماعي من Excel، وإدارة المجموعات وأسماء الألوان.

## 2. طريقة العمل الحالية

```mermaid
flowchart LR
  IT[items.html] --> SV[items/service.js] -->|insert/update/delete| I[(items)]
  IT --> BA[bulk-actions.js + xlsx] -->|insert| I
  IG[item-groups.html] -->|update main/sub_category| I
  CN[color-names.html] -->|N × update color_name| I
  IT --> IS[item-image-store → core/image-store] -->|upload| ST[(Storage item-images)]
  IS -->|update image_path| I
  TH[image-thumbnails أثر جانبي] --> ST
  I --> G{{archive_guard}}
```

**الكتابة كلها مباشرة على `items`.** الحماية في القاعدة من:

- RLS.
- `guard_explicit_material`.
- `archive_guard`: منع حذف مادة لها تاريخ، ومنع تغيير الوحدة أو كود اللون إن كان لها مستند مؤرشف.
- قيد `UNIQUE(item_name, color_code)`.

## 3. الصفحات والملفات التابعة

- **الصفحات:** PG-07..PG-10.
- **الوحدات:**
  - `js/items.js`, `items/{service,model,view,editor}.js`
  - `bulk-actions.js`, `item-groups.js`, `item-groups-model.js`, `color-names.js`
  - `item-image-store.js`, `core/image-store.js`, `image-thumbnails.js`, `image-variants.js`
  - `image-preview.js`
  - `import-review/bulk-items.js`
- **CSS:** `pages/items.css`, `pages/item-groups.css`.

## 4. مصادر البيانات

- `items`.
- Storage `item-images`.
- `inventory_balances`: لعرض الرصيد في الكتالوج.

## 5. العلاقات بالأقسام الأخرى

المادة مرجع لكل الأقسام عبر FK `item_id` (REL-001)، والاسم يُقرأ حيًا (REL-002).

علاقات أخرى:

- REL-003: التحديث الجماعي.
- REL-004: الصور.

## 6. قواعد العمل الحالية

- **التفرد:** مادة واحدة لكل (اسم، كود لون). التفرد حساس لحالة الأحرف والمسافات ([ISS-045](../15-issue-register.md#iss-045)).
- **الوحدة:** `kg` أو `m` فقط.
- **الحذف:** لا تُحذف مادة لها حركات أو تسوية؛ الإيقاف بديل الحذف.
- **المادة الموقوفة:**
  - لا تُختار في الإدخال الجديد (`change_stock_entry` يتحقق من `is_active`).
  - تبقى في المستندات القديمة.

## 7. المشاكل المثبتة

| ID                                         | العنوان                                                        | الخطورة | النوع | حالة الإثبات                               |
| ------------------------------------------ | -------------------------------------------------------------- | ------- | ----- | ------------------------------------------ |
| [ISS-006](../15-issue-register.md#iss-006) | تحديث أسماء الألوان: N طلب مستقل متوازٍ دون ذرية               | Medium  | CODE  | مثبت بالكود                                |
| [ISS-010](../15-issue-register.md#iss-010) | المجموعات والألوان نصوص حرة داخل items، لا جداول مرجعية        | Medium  | RULE  | مثبت بالمخطط                               |
| [ISS-014](../15-issue-register.md#iss-014) | تعديل اسم المادة/اللون يغيّر عرض كل المستندات التاريخية        | Medium  | RULE  | مثبت بالكود                                |
| [ISS-045](../15-issue-register.md#iss-045) | تفرد المادة (item_name, color_code) دون تطبيع ودون المجموعة    | Low     | RULE  | مثبت                                       |
| [ISS-051](../15-issue-register.md#iss-051) | حذف مادة قد يترك ملف صورتها في Storage                         | Low     | CODE  | محتمل                                      |
| [ISS-059](../15-issue-register.md#iss-059) | يمكن تغيير وحدة القياس أو كود اللون لمادة لها حركات غير مؤرشفة | Medium  | RULE  | مثبت بقراءة الكود                          |
| [ISS-028](../15-issue-register.md#iss-028) | عرض الصور قد يكتب إلى Storage كأثر جانبي من أي صفحة            | Low     | CODE  | مثبت                                       |
| [ISS-029](../15-issue-register.md#iss-029) | صور المواد تُقدَّم بروابط عامة رغم سياسة قراءة مقيدة بالأعضاء  | Low     | RULE  | محتمل (إعداد bucket غير موجود في المستودع) |

## 8. التكرارات والتراكمات

- **مساران للكتابة الجماعية:** `item-groups` يحدث مجموعة بطلب واحد، بينما `color-names` يحدث كل مادة بطلب.
- **عارض صور مزدوج:** عارض خاص في `items.html` (`imageModal`) بجانب `image-viewer.js` المشترك.
- **22 سمة `style` في `items.html`:** نوافذ overlay.

## 9. المخاطر المستقبلية

- [RSK-009](../16-risk-register.md): تغيير وحدة مادة لها تاريخ.
- [RSK-010](../16-risk-register.md): نجاح جزئي في التحديث الجماعي.
- [RSK-013](../16-risk-register.md): الصور العامة أو الخاصة.
- **تضخم Storage:** بالملفات اليتيمة.

## 10. الوظائف التي يجب الحفاظ عليها

- منع حذف المواد التاريخية.
- الإيقاف بدل الحذف.
- قيد التفرد.
- الاستيراد الجماعي مع معاينة.
- الصور المصغرة (الفكرة، لا الآلية).

## 11. التحسينات المقترحة

1. **RPC واحدة لإعادة تسمية مجموعة أو لون** (ذرية): [DEC-005](../17-decision-register.md#dec-005)، [ISS-006](../15-issue-register.md#iss-006).
2. **تطبيع التفرد:** `lower(btrim)` في فهرس فريد بعد فحص التكرار الحالي في الإنتاج ([ISS-045](../15-issue-register.md#iss-045)).
3. **منع تغيير الوحدة لمادة لها حركات** إذا اعتُمد [DEC-010](../17-decision-register.md#dec-010).
4. **تنظيف Storage عند الحذف** ([ISS-051](../15-issue-register.md#iss-051)) وتحويل الصور المصغرة لاستدعاء صريح ([ISS-028](../15-issue-register.md#iss-028)).

## 12. العلاقات: حفظ / تعديل / إضافة / إزالة

| REL     | من → إلى                                           | التصنيف                  | الإجراء المقترح                                   |
| ------- | -------------------------------------------------- | ------------------------ | ------------------------------------------------- |
| REL-001 | items → stock_moves                                | صحيحة يجب الحفاظ عليها   | حفظ                                               |
| REL-002 | items → stock_entry_groups/moves (عرض)             | تحتاج مناقشة قاعدة العمل | حسب [DEC-010](../17-decision-register.md#dec-010) |
| REL-003 | item-groups / color-names → items                  | تحتاج تحسيناً            | تعديل: RPC ذرية                                   |
| REL-004 | items/image-store → Storage item-images            | تحتاج تحسيناً            | تعديل: تنظيف عند الحذف                            |
| REL-005 | shared.js → image-thumbnails → Storage item-images | تحتاج تحسيناً            | تعديل                                             |

## 13. البدائل الهندسية

- **المجموعات:**
  - (أ) جداول مرجعية.
  - (ب) نص + RPC + تطبيع.
- **الأسماء التاريخية:**
  - (أ) عرض حي (الحالي).
  - (ب) لقطة على السطر.
  - (ج) جدول تاريخ أسماء.

## 14. القرارات المطلوبة منك

- [DEC-005](../17-decision-register.md#dec-005)
- [DEC-010](../17-decision-register.md#dec-010)
- [DEC-014](../17-decision-register.md#dec-014)
- معنى "التشكيلات" (BP-08)

## 15. أثر القرارات المحتملة على بقية النظام

- **[DEC-010](../17-decision-register.md#dec-010) (لقطة):** يمس:
  - `stock_moves` (عمود جديد).
  - كل RPCs التقارير والمالية والتدقيق.
  - الأرشيف.
- **[DEC-005](../17-decision-register.md#dec-005) (جداول مرجعية):** يمس الكتالوج والتقارير (فلتر main/sub) والاستيراد (المطابقة).
