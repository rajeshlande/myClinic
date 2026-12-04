import { DocumentHeader } from './Branding.jsx';
import { logoOnDocuments } from '../lib/branding.mjs';
import { safeColor } from '../lib/token-slip.mjs';

/** Shared identity for workspace printouts. Contents and scope remain specific to each document. */
export function WorkspacePrintHeader({ clinic, title, detail, demo = false }) {
  return <div className="workspace-print-header" style={{ '--document-accent': safeColor(clinic?.brand_color) }}>
    <DocumentHeader clinic={clinic} logo={logoOnDocuments(clinic)} accent={safeColor(clinic?.brand_color)} showGstin={false}
      right={<div className="doc-title-block"><div className="doc-kind">{title}</div><div className="doc-date">{detail}</div></div>} />
    {demo ? <div className="document-demo">DEMO · NOT SERVER-CONFIRMED</div> : null}
  </div>;
}

export function DocumentFooter({ clinic, reference, note, secondary, className = 'doc-foot' }) {
  return <footer className={className}>
    <div><strong>{clinic?.name ?? 'Clinic'}</strong>{clinic?.address ? <span>{clinic.address}</span> : null}
      {[clinic?.phone, clinic?.email].filter(Boolean).length ? <span>{[clinic.phone, clinic.email].filter(Boolean).join(' · ')}</span> : null}</div>
    <div className="doc-foot-right">{reference ? <span>{reference}</span> : null}{note ? <span className="doc-foot-fine">{note}</span> : null}{secondary ? <span className="doc-foot-fine">{secondary}</span> : null}</div>
  </footer>;
}

/** Repeated by browsers on physical pages; not a page-number estimate. */
export function PrintIdentity({ clinic, title, detail, demo = false }) {
  return <thead className="workspace-print-identity" aria-hidden="true"><tr><td>
    {demo ? 'DEMO · NOT SERVER-CONFIRMED · ' : ''}<strong>{clinic?.name ?? 'Clinic'}</strong> · {title} · {detail}
  </td></tr></thead>;
}
