// A display preference only: no patient, clinical or billing data is stored here.
export const PRESCRIPTION_TEMPLATE_KEY = 'myclinic.prescription-template';
export const PRESCRIPTION_TEMPLATES = [
  { id: 'pad', label: 'Clinic pad', description: 'Coloured bar and ruled patient fields' },
  { id: 'clean', label: 'Clean', description: 'Lightweight header and open spacing' },
  { id: 'classic', label: 'Classic', description: 'Traditional letterhead and fine rules' },
];
export const DEFAULT_PRESCRIPTION_TEMPLATE = 'pad';

export function validPrescriptionTemplate(value) {
  return PRESCRIPTION_TEMPLATES.some((template) => template.id === value);
}

export function readPrescriptionTemplate(storage) {
  try {
    const value = (storage ?? globalThis.localStorage)?.getItem(PRESCRIPTION_TEMPLATE_KEY);
    return validPrescriptionTemplate(value) ? value : DEFAULT_PRESCRIPTION_TEMPLATE;
  } catch {
    return DEFAULT_PRESCRIPTION_TEMPLATE;
  }
}

export function savePrescriptionTemplate(value, storage) {
  if (!validPrescriptionTemplate(value)) return false;
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) return false;
    target.setItem(PRESCRIPTION_TEMPLATE_KEY, value);
    return true;
  } catch {
    return false;
  }
}
