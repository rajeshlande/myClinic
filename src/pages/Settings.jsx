import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Building2, History, Image as ImageIcon, Info, Palette,
  Receipt, RefreshCw, UserRound, Database, SplitSquareHorizontal,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import SettingsShell from '../components/SettingsShell.jsx';
import { useAuth } from '../lib/auth-context.jsx';
import { useToast, Select } from '../components/ui.jsx';
import { isValidUpiId, normaliseVpa } from '../lib/upi.mjs';
import { ACCENTS, applyDensity, applyTheme, readAccent, readTheme, saveAccent, saveTheme } from '../lib/theme.js';
import { can, ROLE_BLURB, ROLE_LABEL } from '../lib/permissions.js';
import { BOOKING_HORIZON_DAYS, bookingUrl, clinicSlug } from '../lib/public-booking.mjs';
import { clinicSessions, closure, normaliseDates, normaliseWeekdays, validateFollowUpDays, validateSessions } from '../lib/hours.mjs';
import { rememberError } from '../lib/errors.mjs';
import { validQuietHours } from '../lib/settings-safety.mjs';
import { DEFAULT_PREFERENCES, downloadFile, moneyToPaise, paiseToInput, addDays, profilePatch, today, toCSV } from '../lib/logic.mjs';
import BrandingTab from '../components/settings/BrandingTab.jsx';
import ClinicTab from '../components/settings/ClinicTab.jsx';
import BillingTab from '../components/settings/BillingTab.jsx';
import AccountTab from '../components/settings/AccountTab.jsx';


import AppearanceTab from '../components/settings/AppearanceTab.jsx';
import SyncTab from '../components/settings/SyncTab.jsx';
import AboutTab from '../components/settings/AboutTab.jsx';
import PlanDataTab from '../components/settings/PlanDataTab.jsx';
import BranchesTab from '../components/settings/BranchesTab.jsx';
import ActivityTab from '../components/settings/ActivityTab.jsx';

/** Rail placement — which group a section belongs to, and the mark it wears. */
const TAB_META = {
  clinic: { group: 'Clinic', icon: Building2 },
  branding: { group: 'Clinic', icon: ImageIcon },
  billing: { group: 'Clinic', icon: Receipt },
  branches: { group: 'Clinic', icon: SplitSquareHorizontal },
  activity: { group: 'System', icon: History },
  account: { group: 'You', icon: UserRound },
  appearance: { group: 'You', icon: Palette },
  plan: { group: 'System', icon: Database },
  sync: { group: 'System', icon: RefreshCw },
  about: { group: 'System', icon: Info },
};

export default function Settings() {
  const store = useStore();
  const { user, signOut, configured, updatePassword } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  // The tab is in the URL, so a link can point at one (§4.2's "View all" needs somewhere
  // to land) and the ui-list gate can measure the Branches panel instead of the profile.
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => searchParams.get('tab') || 'clinic');
  const setTab = (value) => {
    setTabState(value);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set('tab', value); else next.delete('tab');
      return next;
    }, { replace: true });
  };
  const [accent, setAccent] = useState(readAccent());
  const [syncOpen, setSyncOpen] = useState(false);
  const role = store.role ?? null;
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState(readTheme());
  const [planOpen, setPlanOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [pw, setPw] = useState({ next: '', confirm: '' });
  // Phase 2 pilot flag: read once per mount, before any panel is built.

  const [clinic, setClinic] = useState(() => ({
    ...(store.clinic ?? {}),
    fee: paiseToInput(store.clinic?.consultation_fee_paise ?? 50000),
    follow_up_fee: paiseToInput(store.clinic?.follow_up_fee_paise ?? 25000),
    gst_rate: String(store.clinic?.gst_rate ?? 0),
    // Schema 12: a day is one or two sessions, and a clinic can close on chosen
    // weekdays or one-off dates. A clinic created before schema 12 has neither,
    // so it starts from its single open/close pair — nothing changes underfoot.
    sessions: clinicSessions(store.clinic),
    closed_weekdays: normaliseWeekdays(store.clinic?.closed_weekdays),
    closed_dates: normaliseDates(store.clinic?.closed_dates),
 }));
  const [profile, setProfile] = useState({
    full_name: store.profile?.full_name ?? '',
    phone: store.profile?.phone ?? '',
    designation: store.profile?.designation ?? '',
 });
  const [prefs, setPrefs] = useState({ ...DEFAULT_PREFERENCES, ...pickPrefs(store.profile) });

  useEffect(() => { applyDensity(prefs.density); }, [prefs.density]);

  const canEdit = Boolean(store.currentStaff) && store.currentStaff.active !== false && can(role, 'clinic:settings');
  // A seat only sees the settings it can act on: the clinic's identity, GST setup,
  // booking link and plan are the owner's screens, so a front-desk account gets its
  // own details, the look of the app and the sync status — nothing it would only be
  // able to read and not change.
  const visibleTabs = [
    ...(canEdit ? [
      { value: 'clinic', label: 'Clinic' },
      { value: 'branding', label: 'Logos & branding' },
      { value: 'billing', label: 'Billing & invoices' },
    ] : []),
    { value: 'account', label: 'My account' },
    { value: 'appearance', label: 'Appearance & colours' },
    { value: 'sync', label: 'Offline & sync' },
    { value: 'about', label: 'About & version' },
    ...(canEdit ? [
      { value: 'plan', label: 'Plan & data' },
      { value: 'branches', label: 'Branches' },
      { value: 'activity', label: 'Activity log' },
    ] : []),
  ];
  // Where each section sits in the rail. Kept beside the list rather than inside it:
  // `visibleTabs` is a permission list first, and what a seat sees in it is what the
  // tests pin — grouping is presentation, and it never re-orders anything.
  const railGroups = ['Clinic', 'You', 'System']
    .map((label) => ({
      label,
      items: visibleTabs
        .filter((item) => TAB_META[item.value]?.group === label)
        .map((item) => ({ ...item, icon: TAB_META[item.value]?.icon })),
    }))
    .filter((group) => group.items.length);
  const activeTab = visibleTabs.some((t) => t.value === tab) ? tab : visibleTabs[0].value;
  const clinicState = clinic ?? {};
  // The link Settings hands out has to be the link that works, so it is built from
  // the slug the *database* has — not from the name, and never from the demo
  // clinic's address (which is what a clinic with no slug used to be shown).
  const savedSlug = clinicSlug(store.clinic?.slug ?? '');
  const typedSlug = clinicSlug(clinicState.slug || clinicState.name || '');
  const publicLink = savedSlug ? bookingUrl(savedSlug) : '';
  const slugPending = Boolean(typedSlug) && typedSlug !== savedSlug;

  // Validated while typing, not only on Save: a follow-up window outside 3–45
  // days is a mistake the field can point at before anything is sent.
  const followUpError = validateFollowUpDays(clinic.follow_up_days);
  // The next closure in the coming fortnight, so the owner can see the effect of
  // the day offs without opening the calendar.
  const nextClosedLine = (() => {
    for (let i = 0; i < 14; i += 1) {
      const iso = addDays(today(), i);
      const shut = closure(iso, { closedWeekdays: clinic.closed_weekdays, closedDates: clinic.closed_dates });
      if (shut.closed) {
        const label = new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
        return `Next closed day: ${i === 0 ? 'today' : label} — ${shut.reason}. No slots are offered that day.`;
     }
   }
    return 'Open every day for the next two weeks.';
 })();

  async function saveClinic(section) {
    if (!canEdit) { toast.error('Only an active owner can change clinic settings.'); return; }
    setSaving(true);
    try {
      let patch;
      if (section === 'clinic') {
        if (!String(clinic.name ?? '').trim()) throw new Error('Enter a clinic name.');
        if (!String(clinic.fee ?? '').trim() || !String(clinic.follow_up_fee ?? '').trim()) throw new Error('Enter both fees; use 0 only when intentionally free.');
        const fee = moneyToPaise(clinic.fee), followUp = moneyToPaise(clinic.follow_up_fee);
        if (fee > 99999999 || followUp > 99999999) throw new Error('Fee exceeds the supported limit.');
        const hours = validateSessions(clinic.sessions, { label: 'Clinic hours' });
        if (!hours.ok) throw new Error(hours.error);
        const problem = validateFollowUpDays(clinic.follow_up_days);
        if (problem) throw new Error(problem);
        patch = { name: clinic.name.trim(), clinic_type: clinic.clinic_type, phone: clinic.phone, email: clinic.email,
          address: clinic.address, gstin: clinic.gstin, brand_color: clinic.brand_color,
          consultation_fee_paise: fee, follow_up_fee_paise: followUp, follow_up_days: Number(clinic.follow_up_days),
          slot_minutes: Number(clinic.slot_minutes) || 15, open_time: hours.sessions[0].start,
          close_time: hours.sessions.at(-1).end, sessions: hours.sessions,
          closed_weekdays: normaliseWeekdays(clinic.closed_weekdays), closed_dates: normaliseDates(clinic.closed_dates) };
      } else if (section === 'booking') {
        const slug = clinicSlug(clinic.slug || clinic.name);
        if (!slug) throw new Error('Enter a booking link name.');
        patch = { slug, booking_enabled: clinic.booking_enabled !== false,
          booking_horizon_days: Number(clinic.booking_horizon_days) || BOOKING_HORIZON_DAYS,
          booking_note: String(clinic.booking_note ?? '').slice(0, 120) };
      } else if (section === 'branding') {
        patch = { logo_square_url: clinic.logo_square_url ?? null, logo_wide_url: clinic.logo_wide_url ?? null,
          logo_on_documents: clinic.logo_on_documents !== false };
      } else if (section === 'billing') {
        patch = { gst_enabled: Boolean(clinic.gst_enabled), gst_rate: Number(clinic.gst_rate) || 0 };
      } else if (section === 'upi') {
        const vpa = normaliseVpa(clinic.upi_id);
        if (vpa && !isValidUpiId(vpa)) throw new Error('Enter a valid UPI ID or leave it blank.');
        patch = { upi_id: vpa, upi_payee_name: String(clinic.upi_payee_name ?? '').trim(),
          upi_qr_on_invoices: clinic.upi_qr_on_invoices !== false };
      } else throw new Error('Choose a settings section to save.');
      const result = await store.updateNow('clinic', store.clinic.id, patch);
      toast.success(result?.unchanged ? 'Nothing to change.' : store.mode === 'live' ? 'Settings saved to the server.' : 'Demo settings saved.');
    } catch (e) {
      const explained = rememberError(e, 'Save clinic settings');
      toast.error(explained.message, explained.hint);
    } finally { setSaving(false); }
  }

  /**
   * Save my account.
   *
   * This used to send `{ ...profile, ...prefs, theme }` — every key the screen
   * happened to hold — to `profiles`. Once `prefs` grew `send_review_request`
   * (a preference the database never had a column for) PostgREST refused the
   * whole update with PGRST204 and the person saw only "Could not save.", so a
   * name change failed because of a notification toggle.
   *
   * Now the patch is built from the columns the database actually has. A new
   * preference cannot break saving again, and if a column is genuinely missing
   * the message names it and says to re-run schema.sql.
   */
  async function saveProfile(section) {
    setSaving(true);
    try {
      if (section === 'account' && !profile.full_name.trim()) throw new Error('Add your name — it is printed on the prescriptions you sign.');
      if (section === 'preferences' && !validQuietHours(prefs.quiet_hours)) throw new Error('Quiet hours must use valid times, for example 21:00-08:00.');
      if (!['account', 'preferences'].includes(section)) throw new Error('Choose a profile section to save.');
      const patch = section === 'account' ? profilePatch(profile) : profilePatch({}, prefs, theme);
      delete patch.send_review_request; // not supported by the current profile schema or workflow
      const id = store.profile?.id ?? user?.id;
      if (!id) throw new Error('There is no profile to save.');
      await store.updateNow('profile', id, patch);
      toast.success(store.mode === 'demo' ? 'Profile saved in the demo workspace.' : 'Settings confirmed by the server.');
      setSaving(false);
   } catch (e) {
      const explained = rememberError(e, 'Save my account');
      toast.error(explained.message, explained.hint);
      console.warn('profile save failed', explained.code, explained.detail);
      setSaving(false);
   }
 }

  function changeTheme(next) {
    setTheme(next);
    saveTheme(next);
    applyTheme(next, accent);
 }

  function changeAccent(next) {
    setAccent(next);
    saveAccent(next);
    toast.success(`Accent set to ${ACCENTS.find((a) => a.id === next)?.label}.`);
 }

  function exportAll() {
    const csv = toCSV(store.patients, [
      { label: 'Patient ID', key: 'code' },
      { label: 'Name', key: 'full_name' },
      { label: 'Phone', key: 'phone' },
      { label: 'Gender', key: 'gender' },
      { label: 'DOB', key: 'dob' },
      { label: 'Consultations in selected branch view', value: (p) => store.consultations.filter((c) => c.patient_id === p.id).length },
      { label: 'Invoices in selected branch view', value: (p) => store.invoices.filter((i) => i.patient_id === p.id).length },
      { label: 'Branch view', value: () => store.branchScopeLabel },
    ]);
    downloadFile(`myclinic-patients-${today()}.csv`, csv);
    toast.success(`Patient register exported; counts are for ${store.branchScopeLabel}.`);
 }

  // One panel per tab: the markup lives in src/components/settings/<Tab>Tab.jsx, the
  // state and the save handlers stay here, so a tab is a prop list and nothing else.
  const panels = {
    branding: <BrandingTab clinic={clinic} setClinic={setClinic} saveClinic={saveClinic} saving={saving} profile={profile} />,
    clinic: <ClinicTab clinic={clinic} setClinic={setClinic} saveClinic={saveClinic} saving={saving} followUpError={followUpError} nextClosedLine={nextClosedLine} profile={profile} savedSlug={savedSlug} publicLink={publicLink} slugPending={slugPending} />,
    billing: <BillingTab clinic={clinic} setClinic={setClinic} saveClinic={saveClinic} saving={saving} />,
    account: <AccountTab profile={profile} setProfile={setProfile} pw={pw} setPw={setPw} saveProfile={saveProfile} saving={saving} />,
    appearance: <AppearanceTab theme={theme} setTheme={setTheme} changeTheme={changeTheme} accent={accent} setAccent={setAccent} changeAccent={changeAccent} prefs={prefs} setPrefs={setPrefs} saveProfile={saveProfile} saving={saving} />,
    sync: <SyncTab syncOpen={syncOpen} setSyncOpen={setSyncOpen} clinic={clinic} />,
    about: <AboutTab />,
    plan: <PlanDataTab planOpen={planOpen} setPlanOpen={setPlanOpen} resetOpen={resetOpen} setResetOpen={setResetOpen} exportAll={exportAll} clinic={clinic} />,
    branches: <BranchesTab />,
    activity: <ActivityTab clinicId={store.clinic?.id} />,
 };


  return (
    <SettingsShell
      groups={railGroups}
      activeTab={activeTab}
      onSelect={setTab}
      roleLabel={ROLE_LABEL[role]}
      roleBlurb={ROLE_BLURB[role]}
      notice={store.mode === 'live' && canEdit
        ? <div role="status" className="notice warn">Clinic profile, fees, hours, branding, booking link and tax settings save only with an online, server-confirmed response — and only for the clinic owner. Creating branches and changing staff are still paused until their server-side safeguards are verified.</div>
        : null}
    >
      {panels[activeTab] ?? null}
    </SettingsShell>
  );
}

function pickPrefs(profile) {
  if (!profile) return {};
  const out = {};
  for (const key of Object.keys(DEFAULT_PREFERENCES)) if (profile[key] !== undefined && profile[key] !== null) out[key] = profile[key];
  return out;
}

