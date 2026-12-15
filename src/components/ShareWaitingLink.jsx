import { useState } from 'react';
import { Copy, Mail, MessageSquare, Ticket } from 'lucide-react';
import { Button, Input, Modal, useToast } from './ui.jsx';
import { mailtoWaitingLink, waitingLink, whatsappWaitingLink } from '../lib/public-booking.mjs';
import { tokenLabel } from '../lib/queue.mjs';

/**
 * The link that puts a patient's own place in front of them.
 *
 * The clinic asked for a way to *share a code* by WhatsApp or email rather than for a notification,
 * and this is it: the waiting room for one booking, opened by the reference the patient already has
 * (`?code=<booking_ref>`). Nothing new is issued — the code is the reference printed on the slip —
 * and nothing is sent from the clinic's systems. Three buttons and a text field: the desk copies it
 * into whatever channel it is already using, and the clinic's own WhatsApp number is untouched.
 *
 * Deliberately not the message composer (`MessageSheet`): that one records a send against a
 * patient's consent and counts against the day's messages, because it *is* a send. This is the desk
 * putting a link on the clipboard, and recording it as a message would make the log lie.
 */
export default function ShareWaitingLink({ open, onClose, slug, appointment, patient, clinic }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const reference = appointment?.booking_ref ?? '';
  const link = slug ? waitingLink({ slug, code: reference }) : '';

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success('Waiting-room link copied.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('This browser would not copy — select the link and copy it by hand.');
    }
  }

  const footer = (
    <>
      <Button variant="ghost" onClick={onClose}>Close</Button>
      <Button variant="primary" icon={Copy} onClick={copy} disabled={!link}>
        {copied ? 'Copied' : 'Copy link'}
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send the waiting-room link"
      sub="The patient sees their own token, how many are ahead and the next two numbers. No account, no app."
      footer={footer}
    >
      <div className="stack" style={{ gap: 14 }}>
        {!slug ? (
          <p className="small muted" style={{ margin: 0 }}>
            This clinic has no public address yet, so there is no link to send. Add one in Settings → Clinic.
          </p>
        ) : null}

        {slug && !reference ? (
          <p className="small muted" style={{ margin: 0 }}>
            This booking has no reference, so the link cannot be tied to it. Send the reference first.
          </p>
        ) : null}

        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="kpi-icon"><Ticket size={15} /></span>
          <div className="stack" style={{ gap: 1 }}>
            <strong className="small">
              {patient?.full_name ?? 'This patient'}
              {appointment?.token_no ? ` · ${tokenLabel(appointment.token_no)}` : ''}
            </strong>
            <span className="tiny muted">{reference || 'no reference on this booking'}</span>
          </div>
        </div>

        <Input readOnly value={link} aria-label="Waiting-room link" onFocus={(e) => e.target.select()} />

        <div className="row wrap" style={{ gap: 8 }}>
          <a
            className="btn subtle"
            href={link ? whatsappWaitingLink({ link, clinic }) : undefined}
            target="_blank" rel="noopener noreferrer"
            aria-disabled={!link}
            onClick={(e) => { if (!link) e.preventDefault(); }}
          >
            <MessageSquare size={15} /> WhatsApp
          </a>
          <a
            className="btn subtle"
            href={link ? mailtoWaitingLink({ link, clinic }) : undefined}
            aria-disabled={!link}
            onClick={(e) => { if (!link) e.preventDefault(); }}
          >
            <Mail size={15} /> Email
          </a>
        </div>

        <p className="tiny faint" style={{ margin: 0 }}>
          The code in the link is the booking reference the patient already has — nothing new is issued and
          nothing is sent from the clinic’s own number. This link shows numbers only: no name, no phone, no
          reason.
        </p>
      </div>
    </Modal>
  );
}
