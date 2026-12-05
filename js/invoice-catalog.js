// Project current catalog labels onto immutable transaction facts by item ID.
export function catalogLine(line, item) {
  if (!item || item.id !== line.item_id) return line;
  return {
    ...line,
    material: item.item_name,
    color_code: item.color_code,
    color_name: item.color_name,
    image_path: item.image_path,
  };
}
