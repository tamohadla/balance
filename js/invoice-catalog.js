// Project current catalog labels onto immutable transaction facts by item ID.
export function catalogLine(line, item) {
  if (!item || item.id !== line.item_id) return line;
  const current = (key, previous) => (item[key] === undefined ? previous : item[key]);
  return {
    ...line,
    material: current('item_name', line.material),
    color_code: current('color_code', line.color_code),
    color_name: current('color_name', line.color_name),
    image_path: current('image_path', line.image_path),
  };
}

// The drawing (design) number written in a material name, e.g. «قطن رسمة 17001».
export function designNumber(name) {
  return String(name ?? '').match(
    /(?:رسمة|رسمه|دسان|design)\s*[:#-]?\s*([\p{L}\p{N}-]*\p{N}[\p{L}\p{N}-]*)/iu,
  )?.[1];
}
