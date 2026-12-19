// The paper copy of a sales or purchases group: what the customer receives, so it
// carries the document number, its date, the party and the lines, and nothing
// about who entered it or links back into the system.
import { escapeHtml as esc, materialLabel, unitLabel, getThumbnailImageUrl } from '../shared.js';
import { quantities } from '../stock-entries.js';
import { waitForImages } from '../ui/image-export.js';

const titles = {
  sale: ['فاتورة بيع', 'مرتجع مبيعات'],
  purchase: ['فاتورة شراء', 'مرتجع مشتريات'],
};

/** The document's own date: the invoice day, else the first movement day. */
export function documentDate(group, lines) {
  if (group.sale_document?.day) return group.sale_document.day;
  return (
    lines
      .map((line) => line.move_date)
      .filter(Boolean)
      .sort()[0] || ''
  );
}

export function documentFileName(group, lines) {
  return [group.sale_document?.number, group.party_name, documentDate(group, lines)]
    .filter(Boolean)
    .map((part) =>
      String(part)
        .replace(/[<>:"/\\|?*]/g, '-')
        .trim(),
    )
    .join(' - ');
}

/** Build the printable sheet; images are loaded before it is returned. */
export async function groupSheet(group, lines, type, fmt) {
  const sale = type === 'sale';
  const title = titles[type][group.is_return ? 1 : 0];
  const number = group.sale_document?.number;
  const date = documentDate(group, lines);
  const notes = lines.some((line) => line.note);
  const sum = quantities(lines, type);
  const amount = (line) => (sale ? line.qty_main_out : line.qty_main_in);
  const rolls = (line) => (sale ? line.qty_rolls_out : line.qty_rolls_in);

  const sheet = document.createElement('article');
  sheet.className = 'finance-document stock-print-sheet';
  sheet.innerHTML = `<header class="finance-invoice-heading">
      <div>
        <h2>${esc(title)}${number ? ` <bdi>${esc(number)}</bdi>` : ''}</h2>
        <p class="finance-invoice-meta"><strong>${esc(group.party_name || 'غير محدد')}</strong></p>
      </div>
      ${date ? `<p class="finance-invoice-meta">التاريخ <bdi dir="ltr">${esc(date)}</bdi></p>` : ''}
    </header>
    <div class="finance-table"><table>
      <thead><tr><th scope="col">المادة واللون</th><th scope="col">تاريخ الحركة</th>
        <th scope="col">الكمية</th><th scope="col">الأتواب</th>${notes ? '<th scope="col">ملاحظة</th>' : ''}</tr></thead>
      <tbody>${lines
        .map(
          (line) => `<tr>
        <td><div class="finance-line-item">${
          line.items?.image_path
            ? `<img src="${esc(getThumbnailImageUrl(line.items.image_path))}" width="48" height="48" alt="">`
            : ''
        }<div>${esc(materialLabel(line.items))}<span class="helper">${esc(
          [line.items?.color_code, line.items?.color_name].filter(Boolean).join(' · '),
        )}</span></div></div></td>
        <td dir="ltr">${esc(line.move_date || '—')}</td>
        <td>${fmt(amount(line))} ${esc(unitLabel(line.items?.unit_type))}</td>
        <td>${fmt(rolls(line))}</td>
        ${notes ? `<td>${esc(line.note || '')}</td>` : ''}
      </tr>`,
        )
        .join('')}</tbody>
    </table></div>
    <p class="finance-print-quantities">إجمالي الكمية: ${Object.entries(sum.units)
      .map(([unit, value]) => `${fmt(value)} ${esc(unitLabel(unit))}`)
      .join(' · ')} · ${fmt(sum.rolls)} توب</p>`;
  const images = await waitForImages(sheet, { timeoutMs: 3000 });
  for (const img of images) if (!img.naturalWidth) img.remove();
  return sheet;
}

/** Print through the shared invoice print sheet, under the document's file name. */
export function printSheet(sheet, filename) {
  document.querySelector('.finance-print-sheet')?.remove();
  sheet.classList.add('finance-print-sheet');
  document.body.append(sheet);
  const originalTitle = document.title;
  document.title = filename;
  const cleanup = () => {
    sheet.remove();
    document.title = originalTitle;
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  try {
    window.print();
  } catch (error) {
    window.removeEventListener('afterprint', cleanup);
    cleanup();
    throw error;
  }
}

/** International WhatsApp number; Egyptian local numbers (01…) gain the 20 prefix. */
export function whatsappNumber(phone) {
  const digits = String(phone || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .replace(/^00/, '');
  if (/^01\d{9}$/.test(digits)) return `2${digits}`;
  return digits.length >= 10 ? digits : '';
}
