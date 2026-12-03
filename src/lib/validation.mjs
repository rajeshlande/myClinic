/**
 * Form validation — the guards that stop a bad row before Postgres does.
 *
 * Split out of `logic.mjs` in v1.29.0.
 */

import { today, validISO } from './dates.mjs';

export const PHONE_RE = /^[+]?[\d\s-]{10,16}$/;

export function validatePatient(draft) {
  const errors = {};
  if (!draft.full_name?.trim()) errors.full_name = 'Patient name is required.';
  if (draft.phone && !PHONE_RE.test(draft.phone.trim())) errors.phone = 'Enter a 10-digit mobile number.';
  if (draft.dob && !validISO(draft.dob)) errors.dob = 'Date of birth must be a valid date.';
  if (draft.dob && draft.dob > today()) errors.dob = 'Date of birth cannot be in the future.';
  if (!draft.dob && draft.age_years !== '' && draft.age_years !== null && draft.age_years !== undefined) {
    const age = Number(draft.age_years);
    if (!/^\d+$/.test(String(draft.age_years).trim()) || !Number.isInteger(age) || age < 0 || age > 130) errors.age_years = 'Enter a whole number from 0 to 130.';
  }
  if (draft.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim())) errors.email = 'Enter a valid email address.';
  return errors;
}

export function validateAppointment(draft) {
  const errors = {};
  if (!draft.patient_id) errors.patient_id = 'Choose a patient.';
  if (!draft.doctor_id) errors.doctor_id = 'Choose a doctor.';
  if (!validISO(draft.scheduled_on)) errors.scheduled_on = 'Choose a valid date.';
  if (!/^\d{2}:\d{2}$/.test(draft.scheduled_at || '')) errors.scheduled_at = 'Choose a start time.';
  return errors;
}

export function validateConsultation(draft) {
  const errors = {};
  if (!draft.complaint?.trim()) errors.complaint = 'Record the presenting complaint.';
  // The consultation form nests vitals. Accept legacy flat inputs too, but never
  // let malformed or non-finite values become NaN/null on serialization.
  const vitals = draft.vitals ?? draft;
  const ranges = {
    temperature_c: [90, 110, 'Temperature must be between 90 and 110 °F.'],
    pulse_bpm: [30, 220, 'Pulse must be between 30 and 220 bpm.'],
    spo2: [50, 100, 'SpO₂ must be between 50 and 100%.'],
    bp_systolic: [1, 400, 'Enter a systolic pressure between 1 and 400 mmHg.'],
    bp_diastolic: [1, 400, 'Enter a diastolic pressure between 1 and 400 mmHg.'],
    weight_kg: [0.1, 500, 'Enter a weight between 0.1 and 500 kg.'],
    height_cm: [1, 300, 'Enter a height between 1 and 300 cm.'],
  };
  for (const [key, [min, max, message]] of Object.entries(ranges)) {
    const value = vitals[key];
    if (value == null || String(value).trim() === '') continue;
    const text = String(value).trim();
    const number = Number(text);
    if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(number) || number < min || number > max) errors[key] = message;
  }
  // Investigations are a short list, not a lab report: the database refuses more
  // than 1,000 characters, so the form says so before the save is attempted.
  if (typeof draft.investigations === 'string' && draft.investigations.trim().length > 1000) {
    errors.investigations = 'Keep the investigations to a short list (under 1,000 characters).';
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------
