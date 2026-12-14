// One digit system for every entry: Arabic-Indic (٠-٩) and Persian (۰-۹) digits
// and the Arabic decimal separator become 0-9 and "." as they are typed or
// pasted, before any page handler reads the value.
const pattern = /[٠-٩۰-۹٫]/g;
const skipped = new Set(['password', 'email', 'url', 'file', 'checkbox', 'radio', 'hidden']);

export function latinDigits(value) {
  return String(value).replace(pattern, (character) =>
    character === '٫' ? '.' : String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(character) % 10),
  );
}

function normalize(event) {
  const field = event.target;
  if (
    event.isComposing ||
    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
  )
    return;
  if (skipped.has(field.type) || field.hasAttribute('data-keep-digits')) return;
  const { value } = field;
  pattern.lastIndex = 0;
  if (!pattern.test(value)) return;
  // Every replacement keeps the length, so the caret stays where it was.
  const start = field.selectionStart;
  const end = field.selectionEnd;
  field.value = latinDigits(value);
  if (start != null && document.activeElement === field) field.setSelectionRange(start, end);
}

document.addEventListener('input', normalize, true);
document.addEventListener('compositionend', normalize, true);
