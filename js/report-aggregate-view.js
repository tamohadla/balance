// Read-only summary tables for the party and subcategory report views.
export function renderReportAggregates(rows, view) {
  const {
    mode,
    type,
    expanded,
    allDetailsOpen,
    groupIndex,
    isReportDetailOpen,
    fmt,
    safe,
    title,
    dateStamp,
    itemCell,
    itemName,
    quantityDisplay,
    rollDisplay,
    unitText,
  } = view;
  const byParty = mode === 'parties';
  const partyLabel = type === 'sale' ? 'الزبون' : 'المورد';
  const quantity = (units) => safe(unitText({ u: units }));

  function invoiceDetails(lines) {
    const byInvoice = new Map();
    for (const line of lines) {
      if (!byInvoice.has(line.entry_group_id)) byInvoice.set(line.entry_group_id, []);
      byInvoice.get(line.entry_group_id).push(line);
    }
    return (
      '<table class="mini-table"><thead><tr><th>الفاتورة / المرجع</th><th>التاريخ</th><th>النوع</th><th>الكميات</th><th>الأثواب</th></tr></thead><tbody>' +
      [...byInvoice]
        .sort((a, b) =>
          String(groupIndex.get(b[0])?.created_at || '').localeCompare(
            String(groupIndex.get(a[0])?.created_at || ''),
          ),
        )
        .map(([id, invoiceLines]) => {
          const g = groupIndex.get(id);
          const href =
            (type === 'sale' ? 'sales-review.html?group=' : 'purchases-review.html?group=') +
            encodeURIComponent(id);
          return (
            '<tr><td><a href="' +
            safe(href) +
            '">' +
            safe(title(g)) +
            '</a><span class="muted">#' +
            safe(id.slice(0, 8).toUpperCase()) +
            '</span></td><td>' +
            safe(dateStamp(g?.created_at)) +
            '</td><td>' +
            (g?.is_return ? 'مرتجع' : 'عادية') +
            '</td><td>' +
            quantityDisplay(invoiceLines) +
            '</td><td>' +
            rollDisplay(invoiceLines) +
            '</td></tr>'
          );
        })
        .join('') +
      '</tbody></table>'
    );
  }

  function subcategoryDetails(lines) {
    const byItem = new Map();
    for (const line of lines) {
      const key = line.item_id || line.id;
      if (!byItem.has(key)) byItem.set(key, []);
      byItem.get(key).push(line);
    }
    return (
      '<table class="mini-table"><thead><tr><th>الصنف واللون</th><th>الحركات</th><th>صافي الكميات</th><th>صافي الأثواب</th><th>آخر حركة</th></tr></thead><tbody>' +
      [...byItem.values()]
        .sort((a, b) => itemName(a[0]).localeCompare(itemName(b[0]), 'ar'))
        .map((itemLines) => {
          const last = itemLines.reduce(
            (date, line) => (line.move_date > date ? line.move_date : date),
            '',
          );
          return (
            '<tr><td>' +
            itemCell(itemLines[0]) +
            '</td><td>' +
            fmt(itemLines.length) +
            '</td><td>' +
            quantityDisplay(itemLines) +
            '</td><td>' +
            rollDisplay(itemLines) +
            '</td><td>' +
            safe(last || '—') +
            '</td></tr>'
          );
        })
        .join('') +
      '</tbody></table>'
    );
  }

  return (
    '<div class="report-table-wrap"><table class="report-table"><thead><tr><th>' +
    (byParty ? partyLabel : 'المجموعة الفرعية') +
    '</th><th class="num">الفواتير</th><th class="num">الإجمالي قبل المرتجعات</th><th class="num">المرتجعات</th><th class="num">الصافي</th><th class="num">صافي الأثواب</th><th></th></tr></thead><tbody>' +
    rows
      .map((row) => {
        const key = (byParty ? 'p' : 's') + row.key;
        const open = isReportDetailOpen(key, allDetailsOpen, expanded);
        const subtitle = byParty
          ? fmt(row.itemCount) + ' صنف'
          : row.subtitle + ' · ' + fmt(row.itemCount) + ' صنف';
        return (
          '<tr><td><span class="primary">' +
          safe(row.name) +
          '</span><span class="muted">' +
          safe(subtitle) +
          '</span></td><td class="num">' +
          fmt(row.invoiceCount) +
          '</td><td class="num">' +
          quantity(row.normal) +
          '</td><td class="num">' +
          quantity(row.returns) +
          '</td><td class="num">' +
          quantity(row.net) +
          '</td><td class="num">' +
          fmt(row.rolls) +
          '</td><td><button type="button" class="detail-btn" data-expand="' +
          safe(key) +
          '" aria-expanded="' +
          open +
          '">' +
          (open ? 'إخفاء' : 'التفاصيل') +
          '</button></td></tr>' +
          (open
            ? '<tr class="report-detail-row"><td colspan="7">' +
              (byParty ? invoiceDetails(row.lines) : subcategoryDetails(row.lines)) +
              '</td></tr>'
            : '')
        );
      })
      .join('') +
    '</tbody></table></div>'
  );
}
