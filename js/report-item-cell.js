// The material cell of report detail tables: thumbnail, name and colour.
// Shared by the sales/purchase reports and the financial invoice quick view.
export function reportThumb(line, { safe, thumbnailUrl }) {
  const url = line.items?.image_path ? thumbnailUrl(line.items.image_path) : '';
  return url
    ? '<img class="item-thumb" alt="" loading="lazy" src="' + safe(url) + '">'
    : '<div class="item-fallback">▦</div>';
}

export function reportItemCell(line, view, extra = '') {
  return (
    '<div class="item-inline">' +
    reportThumb(line, view) +
    '<div class="item-copy"><span class="primary">' +
    view.safe(view.itemName(line)) +
    '</span><span class="muted">' +
    view.safe(line.items?.color_code || '') +
    ' · ' +
    view.safe(line.items?.color_name || '') +
    '</span>' +
    extra +
    '</div></div>'
  );
}
