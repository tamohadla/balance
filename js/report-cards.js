import { saleLink } from './sale-reference.js';
import { sortReportInvoiceLines } from './report-line-order.js';
import { invoiceReportRows, lastReportMove, subcategoryReportRows } from './report-detail-rows.js';

function reference(group, view) {
  if (!group) return '—';
  return (
    saleLink(group, view.canOpenSale, view.safe) ||
    '<bdi>#' + view.safe(group.id.slice(0, 8).toUpperCase()) + '</bdi>'
  );
}

function invoiceLink(group, view) {
  const label = view.safe(view.title(group));
  return group && view.canOpenReview
    ? `<a href="${view.reviewPage}?group=${encodeURIComponent(group.id)}">${label}</a>`
    : label;
}

function photo(line, view) {
  const path = line.items?.image_path;
  const url = path && view.getThumbnailImageUrl(path);
  return `<span class="report-card-photo">${
    url
      ? `<img class="thumb" src="${view.safe(url)}" alt="" loading="lazy" decoding="async" width="224" height="224">`
      : '<span class="report-photo-placeholder">بدون صورة</span>'
  }</span>`;
}

function color(line, view) {
  const text = [line.items?.color_name, line.items?.color_code].filter(Boolean).join(' · ');
  return text ? `<span class="report-card-muted">${view.safe(text)}</span>` : '';
}

function measures(amount, view, count) {
  const values = [['توب', amount.rolls]];
  if (count) values.unshift(count);
  for (const [unit, value] of amount.u) values.push([view.unitLabel(unit) || 'وحدة', value]);
  return `<dl class="report-card-measures">${values
    .map(([label, value]) => `<div><dt>${label}</dt><dd><bdi>${view.fmt(value)}</bdi></dd></div>`)
    .join('')}</dl>`;
}

function movementAmount(line, view) {
  return `<span><bdi>${view.fmt(view.getRolls(line))}</bdi> توب · <bdi>${view.fmt(view.getMain(line))}</bdi> ${view.unitLabel(view.unit(line)) || 'وحدة'}</span>`;
}

function card(row, index, view, info) {
  const open = view.isOpen(info.key);
  const id = 'report-card-detail-' + index;
  return `<article class="report-result-card">
    <header class="report-card-header">
      <button type="button" class="report-card-toggle" data-expand="${view.safe(info.key)}"
        data-card-index="${index}" aria-expanded="${open}" aria-controls="${id}" aria-label="${view.safe(info.label)}"></button>
      ${info.heading}
      ${measures(info.amount, view, info.count)}
    </header>
    <div class="report-card-details" id="${id}"${open ? '' : ' hidden'}>${open ? renderReportCardDetail(row, view) : ''}</div>
  </article>`;
}

export function renderReportCards(rows, view) {
  return (
    '<div class="report-result-cards">' +
    rows
      .map((row, index) => {
        if (view.mode === 'groups') {
          const lines = view.filteredGroupMoves.get(row.id) || [];
          const label = row.party_name || view.title(row);
          return card(row, index, view, {
            key: 'g' + row.id,
            label,
            amount: view.totals(lines),
            count: ['بند', lines.length],
            heading: `<div class="report-card-heading">
          <div><h3>${view.safe(label)}</h3><span class="report-card-muted">${view.safe(view.groupSource(row))} · ${view.safe(row.created_by_name || 'غير مسجل')}</span></div>
          <div class="report-card-reference">${reference(row, view)}<span><bdi>${view.safe(view.groupReportDate(row, lines))}</bdi></span></div>
        </div>`,
          });
        }
        if (view.mode === 'items') {
          const line = row.m;
          const label = view.itemName(line);
          const category = [line.items?.main_category, line.items?.sub_category]
            .filter(Boolean)
            .join(' / ');
          return card(row, index, view, {
            key: 'i' + row.key,
            label,
            amount: view.totals(row.lines),
            count: ['حركة', row.lines.length],
            heading: `<div class="report-card-heading report-card-with-photo">
          <div><h3>${view.safe(label)}</h3>${color(line, view)}
            <span class="report-card-muted">${view.safe(category || '—')}</span>
            <span class="report-card-muted">آخر حركة <bdi>${view.safe(row.last || '—')}</bdi></span>
          </div>${photo(line, view)}
        </div>`,
          });
        }
        return card(row, index, view, {
          key: (view.mode === 'parties' ? 'p' : 's') + row.key,
          label: row.name,
          amount: { u: new Map([['kg', 0], ['m', 0], ...row.net]), rolls: row.rolls },
          heading: `<div class="report-card-heading"><div><h3>${view.safe(row.name)}</h3>
        ${row.subtitle ? `<span class="report-card-muted">${view.safe(row.subtitle)}</span>` : ''}
        <span class="report-card-muted">${view.fmt(row.invoiceCount)} مجموعة · ${view.fmt(row.itemCount)} صنف</span>
        <span class="report-card-muted">آخر حركة <bdi>${view.safe(row.last || '—')}</bdi></span>
      </div></div>`,
        });
      })
      .join('') +
    '</div>'
  );
}

function detailRow(content) {
  return `<div class="report-card-detail-line">${content}</div>`;
}

function aggregateDetails(row, view) {
  let ordinaryRolls = 0;
  let returnRolls = 0;
  for (const line of row.lines) {
    const rolls = view.getRolls(line);
    if (view.groupIndex.get(line.entry_group_id)?.is_return) returnRolls += Math.abs(rolls);
    else ordinaryRolls += rolls;
  }
  const breakdown = [
    [view.type === 'sale' ? 'المبيعات' : 'المشتريات', ordinaryRolls, row.normal, ''],
    ['المرتجعات', returnRolls, row.returns, ' class="report-card-returns"'],
    ['الصافي', row.rolls, row.net, ''],
  ]
    .map(([label, rolls, units, style]) => {
      const extra = [...units]
        .filter(([unit]) => !['kg', 'm'].includes(unit))
        .map(([, value]) => `<span><bdi>${view.fmt(value)}</bdi> وحدة</span>`)
        .join('');
      return `<div${style}><strong>${label}</strong>
      <span><bdi>${view.fmt(rolls)}</bdi> توب</span>
      <span><bdi>${view.fmt(units.get('kg'))}</bdi> كغ</span>
      <span><bdi>${view.fmt(units.get('m'))}</bdi> متر</span>${extra}
    </div>`;
    })
    .join('');
  return `<div class="report-card-breakdown">${breakdown}</div>`;
}

export function renderReportCardDetail(row, view) {
  if (view.mode === 'groups') {
    const lines = view.filteredGroupMoves.get(row.id) || [];
    return sortReportInvoiceLines(lines)
      .map((line) =>
        detailRow(
          `${photo(line, view)}<div>
        <strong>${view.safe(view.itemName(line))}</strong>${color(line, view)}
        ${movementAmount(line, view)}
        <span class="report-card-muted"><bdi>${view.safe(line.move_date || '—')}</bdi>${line.note ? ' · ' + view.safe(line.note) : ''}</span>
      </div>`,
        ),
      )
      .join('');
  }
  if (view.mode === 'items') {
    return view
      .itemReportLines(row.lines)
      .map((line) => {
        const group = view.groupIndex.get(line.entry_group_id);
        return detailRow(`<div><strong>${invoiceLink(group, view)}</strong>
        <span class="report-card-muted"><bdi>${view.safe(line.move_date || '—')}</bdi> · الموظف ${view.safe(group?.created_by_name || 'غير مسجل')}</span>
        ${movementAmount(line, view)}
      </div>`);
      })
      .join('');
  }
  const details =
    view.mode === 'parties'
      ? invoiceReportRows(row.lines, view.groupIndex).map(([id, lines]) => {
          const group = view.groupIndex.get(id);
          return detailRow(`<div><strong>${invoiceLink(group, view)}</strong>
          <span class="report-card-muted"><bdi>#${view.safe(id.slice(0, 8).toUpperCase())}</bdi> · ${view.safe(view.dateStamp(group?.created_at))} · ${group?.is_return ? 'مرتجع' : 'عادية'}</span>
          ${measures(view.totals(lines), view)}
        </div>`);
        })
      : subcategoryReportRows(row.lines, view.itemName).map((lines) =>
          detailRow(
            `${photo(lines[0], view)}<div><strong>${view.safe(view.itemName(lines[0]))}</strong>${color(lines[0], view)}
          <span class="report-card-muted">آخر حركة <bdi>${view.safe(lastReportMove(lines) || '—')}</bdi></span>
          ${measures(view.totals(lines), view, ['حركة', lines.length])}
        </div>`,
          ),
        );
  return aggregateDetails(row, view) + details.join('');
}

// Building blocks reused by the financial invoice quick view, so both pages show
// materials, colours, photos and measures the same way.
export {
  photo as reportCardPhoto,
  color as reportCardColor,
  measures as reportCardMeasures,
  detailRow as reportCardLine,
  movementAmount as reportCardAmount,
};
