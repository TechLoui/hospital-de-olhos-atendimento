// Labels come from the authenticated account and the conversation's department.
// Remove line breaks/control characters and WhatsApp formatting from names only.
const labelText = (value, fallback) => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim() || fallback;

export function messageSignature(user, department) {
  const name = labelText(user?.name, 'Atendente');
  const departmentName = labelText(department?.name, 'Atendimento');
  return { userId: user?.id ?? '', departmentId: department?.id ?? '', name, departmentName, label: `${name} - ${departmentName}` };
}

export function signedWhatsAppText(message) {
  const label = message.signature?.label;
  return typeof label === 'string' && label ? `*${label}*\n\n${message.text}` : message.text;
}
