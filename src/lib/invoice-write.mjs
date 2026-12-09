/**
 * Writing a bill by hand (schema 36) — the last billing shape.
 *
 * Until now a bill could only come into existence as a side effect of a visit. This module is the client
 * half of `save_invoice()`: the screen sends the patient, the doctor, the day, the lines and the discount,
 * and the database prices them. The screen's arithmetic stays on screen as a preview — `computeInvoice()`
 * and the SQL compute the same numbers, deliberately, and the row is the one that counts.
 *
 * Three things the payload never carries, because the database refuses them by name:
 *
 *   number · the totals · the status
 *
 * A bill starts life two ways. **As a draft** — no number, counted nowhere, correctable by the owner, and
 * refused by `record_payment()` until it is issued. **Or issued** — which allocates the next number in the
 * same series a visit's bill uses, under the counter row, so a patient never meets two numbering stories.
 */

/**
 * The payload `save_invoice` accepts.
 *
 * `lines` are sent exactly as the form has them (rupees as typed → paise), and `issue` says whether the
 * desk is handing the bill over now or saving it to finish later. An edit is the same call carrying
 * `invoice_id`; it does not carry `issue`, because a draft is issued by its own act.
 */
export function invoicePayload({
  clinicId, invoiceId = null, patientId, doctorId = null, appointmentId = null,
  issuedOn, lines = [], discountPaise = 0, notes = '', issue = false,
} = {}) {
  const payload = {
    clinic_id: clinicId ?? null,
    ...(invoiceId ? { invoice_id: invoiceId } : {}),
    patient_id: patientId ?? null,
    ...(doctorId ? { doctor_id: doctorId } : {}),
    ...(appointmentId ? { appointment_id: appointmentId } : {}),
    issued_on: issuedOn,
    lines: (lines ?? []).map((line) => ({
      service_id: String(line.service_id ?? '').slice(0, 64),
      name: String(line.name ?? '').trim().slice(0, 120),
      category: String(line.category ?? 'Service').slice(0, 40),
      qty: Math.trunc(Number(line.qty) || 1),
      rate_paise: Math.trunc(Number(line.rate_paise) || 0),
      discount: Math.trunc(Number(line.discount) || 0),
      tax_rate: Number(line.tax_rate) || 0,
    })),
    discount_paise: Math.max(0, Math.trunc(Number(discountPaise) || 0)),
    notes: String(notes ?? '').trim().slice(0, 500),
  };
  // `issue` is only meaningful when creating: a draft is issued by `issue_invoice`, and sending the flag on
  // an edit would quietly mean "issue it" to a reader.
  if (!invoiceId) payload.issue = Boolean(issue);
  return payload;
}

/** The payload `issue_invoice` accepts: the bill, and nothing else. */
export function issuePayload({ clinicId, invoiceId } = {}) {
  return { clinic_id: clinicId ?? null, invoice_id: invoiceId ?? null };
}

/**
 * What to tell the desk when the database refuses a bill.
 *
 * Every message here ends by saying what was *not* done, because a refusal that leaves the operator unsure
 * whether the bill exists is worse than the refusal itself.
 */
export function describeInvoiceWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 36 yet, so no bill can be written. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was saved.';
  }
  if (/unknown bill field/i.test(message)) {
    return `${message.replace(/^.*unknown bill field\(s\)/i, 'This screen sent a field the database does not accept')}. The number, the totals and the status are the database’s — nothing was saved.`;
  }
  if (/would come to (\d+) paise but (\d+) paise has already been taken/i.test(message)) {
    const [, total, taken] = message.match(/would come to (\d+) paise but (\d+) paise has already been taken/i);
    return `This bill would come to ${rupees(total)} but ${rupees(taken)} has already been taken against it. Reverse a payment first, or raise the total — nothing was changed.`;
  }
  if (/already been issued/i.test(message)) {
    return 'This bill has already been issued. Nothing was changed.';
  }
  if (/only the clinic owner can change a bill/i.test(message)) {
    return 'Only the clinic owner can change a saved bill. Ask the owner to correct it — nothing was changed.';
  }
  if (/only the clinic owner or the front desk can (write|issue)/i.test(message)) {
    return 'Only the clinic owner or the front desk can write a bill. Nothing was saved.';
  }
  if (/needs at least one line|nothing on it cannot be issued/i.test(message)) {
    return 'A bill needs at least one charge on it. Nothing was saved.';
  }
  if (/whole number/i.test(message) || /tax rate must be/i.test(message)) {
    return `${message.replace(/^a /, 'A ')}. Nothing was saved.`;
  }
  if (/cannot be dated in the future/i.test(message)) {
    return 'A bill cannot be dated in the future. Nothing was saved.';
  }
  if (/that patient is not in this clinic/i.test(message)) {
    return 'That patient is not in this clinic any more. Reload and pick the patient again — nothing was saved.';
  }
  if (/already has a bill/i.test(message)) {
    return 'That appointment already has a bill. Open it from the billing list instead — nothing was saved.';
  }
  if (/is still a draft/i.test(message)) {
    return 'This bill is still a draft, so no money can be taken against it yet. Issue it first — nothing was changed.';
  }
  if (/is void/i.test(message)) {
    return 'This bill is void. Raise a new one — nothing was changed.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so no bill can be written. Renew the subscription first — nothing was saved.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was saved. A bill is never queued for later — try again when the connection is back.';
  }
  return message ? `${message} — nothing was saved.` : 'Could not save the bill. Nothing was saved.';
}

function rupees(paise) {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
      .format(Number(paise) / 100);
  } catch {
    return `${Number(paise) / 100}`;
  }
}

/** Read the RPC's answer: the bill the database wrote. A response without an id is not a bill. */
export function readInvoiceResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.invoice ?? null;
  if (!row?.id) {
    throw new Error('The server answered without a bill. Reload the billing list before trusting this screen.');
  }
  const draft = row.status === 'draft';
  return { row, draft, number: draft ? null : (row.number ?? null) };
}

/**
 * Whether this screen may change the bill.
 *
 * A draft is the owner's working copy. An **issued** bill can be corrected too (schema 37), but only by the
 * owner, and never below what has been taken — the database refuses that and names both numbers, so this
 * only decides whether the door opens, not what happens inside.
 */
export function canEditInvoice(invoice, role) {
  if (!invoice) return { ok: false, why: '' };
  if (invoice.status === 'void') return { ok: false, why: 'This bill is void — raise a new one instead.' };
  if (role !== 'owner') {
    return {
      ok: false,
      why: invoice.status === 'draft'
        ? 'Only the clinic owner can change a saved bill.'
        : 'Only the clinic owner can correct a bill that has been issued.',
    };
  }
  if (invoice.status !== 'draft') {
    return {
      ok: true,
      why: '',
      issued: true,
      // What a correction must not fall below, in the words the person editing needs.
      floorPaise: Math.max(0, Number(invoice.paid_paise || 0)),
    };
  }
  return { ok: true, why: '' };
}

/** Whether a draft can be issued now: it needs lines, and a total above zero. */
export function canIssueInvoice(invoice, role) {
  if (!invoice) return { ok: false, why: '' };
  if (invoice.status !== 'draft') return { ok: false, why: 'This bill has already been issued.' };
  if (!(Number(invoice.total_paise || 0) > 0)) return { ok: false, why: 'A bill with nothing on it cannot be issued.' };
  if (role !== 'owner' && role !== 'frontdesk') return { ok: false, why: 'Only the owner or the front desk can issue a bill.' };
  return { ok: true, why: '' };
}
