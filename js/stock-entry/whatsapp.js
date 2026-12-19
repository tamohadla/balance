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
