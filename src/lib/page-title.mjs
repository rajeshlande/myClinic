/**
 * What the browser tab says, and what the page is called.
 *
 * One map, used by two things that should never disagree: the workspace topbar's title (which it already
 * had, in `AppLayout.jsx`) and `document.title`. Until 1.74.0 the second did not exist, so every route in
 * the product — the queue, a patient's chart, an invoice, the booking link a patient was sent — was called
 * "myClinic — OPD Clinic Management Software" in the tab. A desk with six tabs open had six identical
 * labels, and a screen reader announces that label on navigation, so arriving at Billing sounded exactly
 * like arriving at Patients.
 *
 * The tab title leads with the page and ends with the clinic, which is the order a tab strip needs: the
 * page is what differs, and the clinic is what tells two tabs apart when they don't.
 */

/** The workspace's own pages: the path prefix, the name, and the sentence under it. */
export const WORKSPACE_PAGES = [
  ['/app/dashboard', 'Dashboard', 'How the clinic is running today'],
  ['/app/queue', 'Token queue', 'Issue tokens and call the next patient'],
  ['/app/appointments', 'Appointments', 'Book, check in and manage the OPD queue'],
  ['/app/patients', 'Patients', 'Registration and clinical records'],
  ['/app/consultations', 'Consultations', 'Notes, vitals and prescriptions'],
  ['/app/billing', 'Billing', 'Invoices, payments and outstanding dues'],
  ['/app/day-close', 'Day close', 'Count the drawer, catch missed charges, close the day'],
  ['/app/follow-ups', 'Follow-ups', 'Recalls and reminders due'],
  ['/app/reports', 'Reports', 'Revenue, footfall and doctor performance'],
  ['/app/team', 'Doctors & staff', 'Who can access this clinic'],
  ['/app/subscription', 'Subscription', 'Plan, seats, billing and renewal'],
  ['/app/settings', 'Settings', 'Clinic profile, billing and preferences'],
];

/**
 * The pages outside the workspace — the ones a stranger can reach, plus the stand-alone documents. These
 * are the tabs a patient sees, so they say what the page is for rather than what it is.
 */
export const OTHER_PAGES = [
  ['/book', 'Book an appointment'],
  ['/sample', 'Sample booking page'],
  ['/booking', 'Your booking'],
  ['/board', 'Waiting board'],
  ['/invoice', 'Invoice'],
  ['/prescription', 'Prescription'],
  ['/day-close', 'Day close'],
  ['/privacy', 'Privacy'],
  ['/pricing', 'Pricing'],
  ['/boardui-spike', 'Board preview'],
  ['/login', 'Sign in'],
  ['/signup', 'Create a clinic'],
  ['/forgot-password', 'Reset your password'],
  ['/reset-password', 'Reset your password'],
  ['/join', 'Join a clinic'],
  ['/onboarding', 'Set up your clinic'],
  ['/setup', 'Connect your clinic'],
];

const PRODUCT = 'myClinic';

/** The page's own name, and the sentence under it. Unchanged from what the topbar has always shown. */
export function pageTitleFor(pathname = '/') {
  const hits = WORKSPACE_PAGES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return hits ? { title: hits[1], subtitle: hits[2] } : { title: PRODUCT, subtitle: 'OPD management' };
}

/**
 * The tab: `Patients · Sunrise OPD`, or `Patients · myClinic` before the clinic has loaded. The marketing
 * page keeps its own descriptive title, because that title is the product's name on a search result.
 */
export function tabTitleFor(pathname = '/', clinicName = '') {
  const clinic = String(clinicName ?? '').trim();

  if (pathname === '/' || pathname === '') {
    return `${PRODUCT} — OPD clinic management`;
  }

  const other = OTHER_PAGES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (other) return `${other[1]} · ${clinic || PRODUCT}`;

  // `/app/patients/abc/history` is still "Patients": the first segment under `/app` names the section.
  const workspace = WORKSPACE_PAGES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (workspace) return `${workspace[1]} · ${clinic || PRODUCT}`;

  // A workspace path that is not in the map (`/app/lists-preview`, a new screen nobody added): the section
  // is still better than the product name alone, and a missing entry is a defect this makes visible rather
  // than silently swallowing.
  if (pathname.startsWith('/app/')) {
    const section = pathname.split('/')[2] ?? '';
    const words = section.replace(/-/g, ' ').trim();
    if (words) return `${words.charAt(0).toUpperCase()}${words.slice(1)} · ${clinic || PRODUCT}`;
  }

  return `${PRODUCT} — OPD clinic management`;
}
