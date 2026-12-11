import { useState } from 'react';
import {
  Clock, Plus, Pencil, Stethoscope, Users, UserRound, ShieldCheck, Copy, Mail, Phone, Power,
  Trash2, Hourglass, GitBranch,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Card, CardHead, IconButton, Modal, Tabs } from '../components/ui.jsx';
import { PanelList } from '../components/lists/PanelList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { ROLES, formatMoney, paiseToInput } from '../lib/logic.mjs';
import { doctorFees, staffSeatCheck, validateStaffTransition, validatedClinicSessions } from '../lib/team-safety.mjs';
import { PLAN_SEATS, planLabel } from '../lib/plans.mjs';
import { currentPlan } from '../lib/current-plan.mjs';
import { branchForPlan, branchTone, staffBranchLabel } from '../lib/staff-branch.mjs';
import { ROLE_OWNER, branchesForStaff, staffBranchBadge } from '../lib/branch-config.mjs';
import { branchScopeLabel } from '../lib/branch-scope.mjs';
import BranchAssignmentModal from '../components/BranchAssignmentModal.jsx';
import { can, roleMatrixFor } from '../lib/permissions.js';
import { SessionEditor, DayOffEditor } from '../components/HoursEditor.jsx';
import {
  WEEKDAYS, clinicSessions, doctorSessions, normaliseDates, normaliseWeekdays, sessionsSummary,
  validateDoctorSessions,
} from '../lib/hours.mjs';

/** 'Mon Tue' from weekday numbers, for the day-off badge. */
const WEEKDAY_SHORT = Object.fromEntries(WEEKDAYS.map((d) => [d.id, d.short]));
import { rememberError } from '../lib/errors.mjs';
import {
  daysLeft, inviteDefaults, inviteEmailError, inviteLink as buildInviteLink, pendingInvites, inviteState,
} from '../lib/invites.mjs';
import { inviteDeliveryNote, inviteSentSentence } from '../lib/invite-mail.mjs';
import { inviteExpiryNote, inviteMessage, invitationCreatedSentence, whatsAppHref } from '../lib/invite-share.mjs';
import { guardWrite } from '../components/LicenseBanner.jsx';
import { buildStaffPayload, canManageStaff } from '../lib/staff-write.mjs';

export default function Team() {
  const { Button, Field, Input, Select, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const plan = currentPlan(store);
  const [tab, setTab] = useState('doctors');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  // The invitation that was just created, and the link that has to reach the person holding the phone. Until
  // 1.63.0 the modal closed itself and tried to email the invitation on the way out, so a project with no mail
  // function answered with a refusal and the owner was left with a row to hunt for and no link in hand.
  const [justCreated, setJustCreated] = useState(null);
  const activeBranchRows = (store.branches ?? []).filter((b) => b?.id && b.active !== false);
  const blankInvite = () => ({
    email: '', role: 'frontdesk', name: '', specialty: '', qualification: '',
    branchId: store.activeBranchId ?? activeBranchRows[0]?.id ?? '',
  });
  const [invite, setInvite] = useState(blankInvite);
  const [saving, setSaving] = useState(false);
  const [branchMember, setBranchMember] = useState(null);
  // Who may change the roster: the owner, in either workspace. Until 1.58.0 this also required demo mode — a
  // freeze from when live writes were paused — which hid every add/edit button in a live clinic while the screen
  // said the server was saving them. The server is the authority (`save_staff()` refuses anyone but the owner);
  // the screen only decides what to show.
  const canManage = Boolean(store.currentStaff) && can(store.role, 'team:write') && store.currentStaff.active !== false;

  const doctors = store.doctors;
  const staff = store.frontDesk;

  const blank = {
    full_name: '', role: 'doctor', specialty: 'General Physician', qualification: 'MBBS',
    registration_no: '', phone: '', email: '', color: '#0f766e',
    day_start: '09:00', day_end: '13:00', slot_minutes: 15, fee: '500', follow_up_fee: '250', active: true,
    // Schema 12: a doctor sits inside one of the clinic's sessions and can have
    // their own days off. Both start empty and inherit the clinic.
    sessions: [], closed_weekdays: [], closed_dates: [],
  };
  const [draft, setDraft] = useState(blank);
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target?.value ?? e }));

  function openNew() {
    if (!canManage) return;
    setEditing(null);
    setDraft({
      ...blank,
      fee: paiseToInput(store.clinic?.consultation_fee_paise ?? 50000),
      follow_up_fee: paiseToInput(store.clinic?.follow_up_fee_paise ?? 25000),
      // Start from the clinic's first session so a new doctor is bookable at once,
      // and they can be narrowed to it (or to the other one) from here.
      sessions: clinicSessions(store.clinic).slice(0, 1),
      closed_weekdays: [], closed_dates: [],
    });
    setFormOpen(true);
  }
  function openEdit(member) {
    if (!canManage) return;
    setEditing(member);
    setDraft({
      ...blank, ...member,
      fee: paiseToInput(member.fee_paise ?? 0),
      follow_up_fee: paiseToInput(member.follow_up_fee_paise ?? 0),
      sessions: doctorSessions(member, store.clinic),
      closed_weekdays: normaliseWeekdays(member.closed_weekdays),
      closed_dates: normaliseDates(member.closed_dates),
    });
    setFormOpen(true);
  }

  async function save() {
    if (!canManage) { toast.error(canManageStaff(store.role).why); return; }
    let fields;
    try {
      // One builder for both transports: the same fees, the same hours-inside-the-clinic rule, the same
      // refusal sentences — the only difference is who checks them twice.
      fields = buildStaffPayload({ draft, editing, clinic: store.clinic });
    } catch (e) { toast.error(e.message); return; }
    if (editing && !seasonCheck(editing.role, editing, fields.active)) return;
    if (!editing && !seasonCheck(fields.role)) return;
    setSaving(true);
    try {
      if (store.mode === 'live') {
        const { staff } = await store.saveStaff({
          staffId: editing?.id ?? null,
          fields,
          expectedUpdatedAt: editing?.updated_at ?? null,
        });
        toast.success(editing
          ? `${staff.full_name} · saved — confirmed by the server.`
          : `${staff.full_name} joined the clinic — confirmed by the server.`);
      } else if (editing) {
        // A role change is an owner operation and is mirrored by staff_guard() in Postgres.
        await store.update('staff', editing.id, fields);
        toast.success('Staff record updated.');
      } else {
        await store.create('staff', fields);
        toast.success(`${fields.full_name} added to the demo clinic.`);
      }
      setFormOpen(false);
    } catch (e) {
      const explained = rememberError(e, `${draft.full_name.trim() || 'A staff member'} · save`);
      toast.error(explained.message, explained.hint);
    } finally { setSaving(false); }
  }

  /** Licence gate: read-only clinics and full plans cannot take a new seat. */
  function seasonCheck(role, previous = null, active = true) {
    if (!canManage || !guardWrite(store, toast, 'add or change staff')) return false;
    const verdict = staffSeatCheck({ license: store.license, usage: store.licenseUsage, role, previous, active });
    if (!verdict.allowed) { toast.error(verdict.message); return false; }
    return true;
  }

  async function toggleActive(member) {
    if (!canManage || member.role === 'owner') return;
    if (!seasonCheck(member.role, member, member.active === false)) return;
    try {
      if (store.mode === 'live') {
        await store.saveStaff({
          staffId: member.id, fields: { active: !member.active },
          expectedUpdatedAt: member.updated_at ?? null,
        });
      } else {
        await store.update('staff', member.id, { active: !member.active });
      }
      toast.info(`${member.full_name} ${member.active ? 'deactivated' : 'reactivated'}.`);
    } catch (e) { toast.error(e.message ?? 'Could not update.'); }
  }

  async function sendInvite() {
    if (!canManage) return;
    const emailError = inviteEmailError(invite.email);
    if (emailError) { toast.error(emailError); return; }
    if (!seasonCheck(invite.role)) return;
    if (!activeBranchRows.some((b) => b.id === invite.branchId)) { toast.error('Choose an active branch.'); return; }
    if (invite.role === 'doctor') {
      const hours = validatedClinicSessions(store.clinic);
      if (!hours.ok) { toast.error('Set valid clinic sessions before inviting a doctor.'); return; }
    }
    setSaving(true);
    try {
      if (store.mode === 'live') {
        // One call: the database decides the seat limit, the token, the branch and the expiry, and answers with
        // the invitation. The link is copied from what it returned — the screen never invents a token.
        const { invite: created } = await store.inviteStaff({
          email: invite.email, role: invite.role, full_name: invite.name,
          specialty: invite.specialty, qualification: invite.qualification, branch_id: invite.branchId,
        });
        setInvite(blankInvite());
        setInviteOpen(false);
        // The invitation exists now. Email is a separate, optional act: an owner who has not deployed the mail
        // function — or who would rather send a WhatsApp — is not made to fail at one first. The link goes in
        // their hand immediately, which is the whole of what creating an invitation requires.
        setJustCreated(created);
        return;
      }
      // The demo creates a local seat; it never sends an invitation.
      const seat = inviteDefaults({
        role: invite.role, email: invite.email, name: invite.name, specialty: invite.specialty, qualification: invite.qualification,
        clinic: store.clinic ?? {}, staff: store.staff ?? [],
      });
      const seatRow = await store.create('staff', seat);
      if (invite.branchId && seatRow?.id) await store.assignStaffBranches(seatRow.id, [invite.branchId]);
      toast.success(`${seat.full_name} added to the demo. No invitation was sent.`);
      setInvite(blankInvite());
      setInviteOpen(false);
    } catch (e) {
      const message = String(e.message ?? '');
      toast.error(/row-level security|policy/i.test(message)
        ? 'Only the clinic owner can invite staff.'
        : (message || 'Could not create the invite.'));
    } finally { setSaving(false); }
  }

  async function revokeInvite(row) {
    try {
      await store.revokeInvite(row.id);
      toast.info(`Invitation for ${row.email} withdrawn.`);
    } catch (e) { toast.error(e.message ?? 'Could not withdraw the invitation.'); }
  }

  /**
   * Email one invitation, and show the delivery the server recorded (schema 43).
   *
   * Copy-the-link is not replaced by this: it is the fallback that works with no mail server at all, so a refusal
   * says so in the same breath rather than leaving the owner with a dead button.
   */
  async function sendEmail(inviteRow) {
    if (!inviteRow?.id) return;
    try {
      const sent = await store.sendInviteEmail(inviteRow);
      toast.success(inviteSentSentence(sent));
    } catch (e) {
      // One sentence, under the control that was pressed: no banner, and no claim that it went.
      toast.error(e.message ?? 'The invitation was not sent. Copy the link and send it yourself.');
    }
  }

  /** The invitation's message, or null when the row has no usable token (expired, withdrawn, accepted). */
  function inviteText(inviteRow) {
    if (!inviteRow?.token || inviteState(inviteRow) !== 'pending') return null;
    return inviteMessage({
      clinicName: store.clinic?.name,
      role: inviteRow.role,
      link: buildInviteLink(inviteRow.token, {}),
    });
  }

  function copyInvite(inviteRow) {
    const text = inviteText(inviteRow);
    if (!text) { toast.error('This invitation is unavailable or expired.'); return; }
    navigator.clipboard?.writeText(text)
      .then(() => toast.success('Invitation link copied — send it on WhatsApp or by message. Nothing is emailed.'))
      .catch(() => toast.error('Clipboard blocked — open the link and copy it from there.'));
  }

  /**
   * The link in a WhatsApp share, ready to hand over. Sends nothing itself: WhatsApp opens with the message
   * filled in and the owner chooses the chat and presses send there.
   */
  function shareInvite(inviteRow) {
    const text = inviteText(inviteRow);
    if (!text) { toast.error('This invitation is unavailable or expired.'); return; }
    window.open(whatsAppHref(text), '_blank', 'noopener,noreferrer');
  }

  const pending = pendingInvites(store.invites ?? []);
  const inviteColumns = [
    {
      key: 'email', header: 'Invitation', priority: 1, card: 'title',
      render: (row) => (
        <>
          <span>{row.email}</span>
          <span className="record-sub">{[row.full_name, row.specialty || row.qualification, row.branch_id ? branchScopeLabel(branchRows, row.branch_id) : null].filter(Boolean).join(' · ') || 'Not signed in yet'}</span>
        </>
      ),
    },
    {
      key: 'role', header: 'Role', priority: 1, width: 116,
      render: (row) => <Badge tone={row.role === 'doctor' ? 'info' : 'neutral'}>{row.role === 'doctor' ? 'Doctor' : 'Front desk'}</Badge>,
    },
    {
      key: 'expires', header: 'Expires', priority: 1, width: 96, numeric: true,
      render: (row) => (daysLeft(row) === 0 ? 'today' : `${daysLeft(row)}d`),
    },
    {
      // The fact this column exists for: an invitation the clinic thinks it sent and one it only copied are
      // different things, and until schema 43 the screen could not tell them apart.
      key: 'sent', header: 'Email', priority: 2, width: 148,
      render: (row) => <span className={row.last_send_error ? 'small' : 'small muted'}>{inviteDeliveryNote(row)}</span>,
    },
  ];
  const expiredInvites = (store.invites ?? []).filter((row) => inviteState(row) === 'expired');
  const canInvite = Boolean(store.currentStaff) && can(store.role, 'team:write');
  const branchRows = store.branches ?? [];
  const assignments = store.staffBranches ?? [];
  const isOwner = store.role === ROLE_OWNER;
  /** Real assignments win; the label-only badge remains a pre-migration fallback. */
  const memberBranchBadge = (member) => member.role === ROLE_OWNER ? 'All active branches' : (
    branchesForStaff(member.id, assignments, branchRows).length
      ? staffBranchBadge(member.id, assignments, branchRows)
      : branchRows.length ? 'No branch' : staffBranchLabel(plan, member)
  );

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="stack" style={{ gap: 1, flex: 1, minWidth: 200 }}>
          <h2>{store.clinic?.name}</h2>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className="tiny muted">{doctors.length} doctor{doctors.length === 1 ? '' : 's'} · {staff.length} front-desk seat{staff.length === 1 ? '' : 's'} · {planLabel(plan)} plan</span>
            <Badge tone={branchTone(plan)}>{branchForPlan(plan)}</Badge>
          </div>
        </div>
        {canManage ? <Button variant="subtle" icon={Mail} onClick={() => { setInvite(blankInvite()); setInviteOpen(true); }}>Invite staff</Button> : null}
        {canManage ? <Button variant="primary" icon={Plus} onClick={openNew}>Add doctor / staff</Button> : null}
      </div>

      {store.mode === 'live' ? <Card className="pad"><p role="status" className="small">Staff records are saved by the server — adding, editing, deactivating and branch assignment land in one transaction, with the plan’s seat limit refused before anything is written. An invitation is created by the server too: it holds a seat while it waits, it can be withdrawn until it is accepted, and it is claimed when that person opens the link and signs in. Emailing it is optional — the link can be copied or sent on WhatsApp, with no mail server at all.</p></Card> : null}
      <Tabs
        ariaLabel="Team sections"
        value={tab} onChange={setTab}
        tabs={[{ value: 'doctors', label: 'Doctors', count: doctors.length }, { value: 'frontdesk', label: 'Front desk', count: staff.length }, { value: 'roles', label: 'Roles & access' }]}
      />

      {tab !== 'roles' ? (
        <div className="grid two" style={{ gap: 14 }}>
          {(tab === 'doctors' ? doctors : staff).map((member) => (
            <Card key={member.id} className="pad">
              <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                <Avatar name={member.full_name} size="lg" tone={member.color} />
                <div className="stack" style={{ gap: 3, flex: 1, minWidth: 0 }}>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <strong style={{ fontSize: '0.98rem' }}>{member.full_name}</strong>
                    <Badge tone={member.role === 'owner' ? 'brand' : member.role === 'doctor' ? 'info' : 'neutral'}>{ROLES.find((r) => r.id === member.role)?.label ?? member.role}</Badge>
                    <Badge tone={branchTone(plan)}>{memberBranchBadge(member)}</Badge>
                    {member.active === false ? <Badge tone="neutral">Inactive</Badge> : null}
                  </div>
                  <span className="tiny muted">{member.specialty}{member.qualification ? ` · ${member.qualification}` : ''}</span>
                  {member.registration_no ? <span className="tiny faint mono">Reg. {member.registration_no}</span> : null}
                  <div className="row wrap tiny faint" style={{ gap: 10, marginTop: 2 }}>
                    {member.phone ? <span className="row" style={{ gap: 4 }}><Phone size={11} /> {member.phone}</span> : null}
                    {member.email ? <span className="row" style={{ gap: 4 }}><Mail size={11} /> {member.email}</span> : null}
                  </div>
                  {member.role !== 'frontdesk' ? (
                    <div className="row wrap tiny" style={{ gap: 8, marginTop: 6 }}>
                      <span className="badge neutral"><Clock size={10} /> {sessionsSummary(doctorSessions(member, store.clinic)) || 'No hours set'}</span>
                      {normaliseWeekdays(member.closed_weekdays).length || normaliseDates(member.closed_dates).length ? (
                        <span className="badge warn">{normaliseWeekdays(member.closed_weekdays).map((d) => WEEKDAY_SHORT[d]).join(' ')}{normaliseDates(member.closed_dates).length ? ` +${normaliseDates(member.closed_dates).length} day off` : ''} off</span>
                      ) : null}
                      <span className="badge neutral">{member.slot_minutes ?? 15} min slots</span>
                      <span className="badge brand">{formatMoney(member.fee_paise ?? 0)}</span>
                      <span className="badge neutral">F/U {formatMoney(member.follow_up_fee_paise ?? 0)}</span>
                    </div>
                  ) : null}
                </div>
                <div className="row" style={{ gap: 4 }}>
                  {isOwner && canManage && member.role !== 'owner' ? <IconButton icon={GitBranch} label="Assign branches" size={15} onClick={() => setBranchMember(member)} /> : null}
                  {canManage ? <IconButton icon={Pencil} label="Edit" size={15} onClick={() => openEdit(member)} /> : null}
                  {canManage && member.role !== 'owner' ? <IconButton icon={Power} label={member.active === false ? 'Reactivate' : 'Deactivate'} size={15} onClick={() => toggleActive(member)} /> : null}
                </div>
              </div>
            </Card>
          ))}
          {!(tab === 'doctors' ? doctors : staff).length ? (
            <Card className="pad"><p className="small muted">No one in this group yet.</p></Card>
          ) : null}
        </div>
      ) : (
        <div className="grid three" style={{ gap: 14 }}>
          {ROLES.map((role) => (
            <Card key={role.id} className="pad">
              <div className="row" style={{ gap: 8, marginBottom: 8 }}>
                <span className="kpi-icon">{role.id === 'owner' ? <ShieldCheck size={15} /> : role.id === 'doctor' ? <Stethoscope size={15} /> : <UserRound size={15} />}</span>
                <strong className="small">{role.label}</strong>
              </div>
              <p className="tiny muted" style={{ marginBottom: 10 }}>{role.hint}</p>
              <div className="stack" style={{ gap: 6 }}>
                {roleMatrixFor(role.id).map(({ label, capability, allowed }) => (
                  <div key={capability} className="row tiny" style={{ gap: 7, color: allowed ? 'var(--text-2)' : 'var(--faint)' }}>
                    <span style={{ color: allowed ? 'var(--success)' : 'var(--faint)', fontWeight: 800 }}>{allowed ? '✓' : '—'}</span>
                    {label}
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {canInvite ? (
        <Card>
          <CardHead
            title="Pending invitations" icon={Mail}
            sub={store.mode === 'demo'
              ? 'Demo seats are created immediately — nothing waits here'
              : 'Emailed by the server, and granted the first time they sign in with that email'}
            action={<Badge tone={pending.length ? 'info' : 'neutral'}>{pending.length} open</Badge>}
          />
          <div className="card-body stack" style={{ gap: 8 }}>
            {store.mode === 'demo' ? (
              <p className="small muted" style={{ margin: 0 }}>
                Inviting someone in the demo adds them to the clinic at once, so there is nothing to
                wait for. In a live clinic an invitation stays here until it is claimed — or until it
                expires after fourteen days.
              </p>
            ) : (
              <PanelList
                label="Pending invitations"
                columns={inviteColumns}
                rows={pending}
                cap={5}
                rowKey={(row) => row.id}
                actions={(row) => [
                  <Button key="link" size="sm" variant="subtle" icon={Copy} disabled={!canManage} onClick={() => copyInvite(row)}>Link</Button>,
                  <Button key="wa" size="sm" variant="subtle" icon={Phone} disabled={!canManage} onClick={() => shareInvite(row)}>WhatsApp</Button>,
                  <RowMenu
                    key="more"
                    label={`More actions for the invitation to ${row.email}`}
                    items={[
                      { key: 'copy', label: 'Copy invite link', icon: Copy, disabled: !canManage, hint: 'Only an owner or admin can copy it', onSelect: () => copyInvite(row) },
                      // Optional, and labelled as such: it needs the send-invite function deployed with a custom
                      // SMTP server. Nothing above it does.
                      { key: 'email', label: row.sent_at ? 'Send by email again' : 'Send by email', icon: Mail, disabled: !canManage, hint: 'Optional — needs the mail function deployed; the link always works', onSelect: () => sendEmail(row) },
                      { key: 'withdraw', label: 'Withdraw invitation', icon: Trash2, danger: true, disabled: !canManage, hint: 'Only an owner or admin can withdraw it', onSelect: () => revokeInvite(row) },
                    ]}
                  />,
                ]}
                empty={(
                  <p className="small muted" style={{ margin: 0 }}>
                    No one is waiting to join. Press <strong>Invite staff</strong> to offer a seat.
                  </p>
                )}
              />
            )}
          </div>
        </Card>
      ) : null}

      {canInvite && store.mode === 'live' && expiredInvites.length ? <Card className="pad"><p className="small">{expiredInvites.length} expired invitation{expiredInvites.length === 1 ? '' : 's'} — no expired link can be used. Send a fresh invitation; the old one stays in the history, withdrawn and out of the way.</p></Card> : null}
      <Card className="pad">
        <div className="row wrap" style={{ gap: 10 }}>
          <span className="kpi-icon"><Users size={15} /></span>
          <div className="stack" style={{ gap: 1, flex: 1, minWidth: 200 }}>
            <strong className="small">Seats on your plan</strong>
            <span className="tiny muted">{PLAN_SEATS[plan]} · {branchForPlan(plan)}</span>
          </div>
          <Badge tone="brand">{(store.licenseUsage?.doctors ?? 0) + (store.licenseUsage?.frontdesk ?? 0)} in use</Badge>
        </div>
      </Card>

      <Modal
        open={formOpen} onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.full_name}` : 'Add a doctor or staff member'}
        sub="Doctors get bookable slots; front desk can register patients and take payments"
        footer={<><Button variant="ghost" onClick={() => setFormOpen(false)}>Cancel</Button><Button variant="primary" onClick={save} loading={saving}>{editing ? 'Save changes' : 'Add to clinic'}</Button></>}
      >
        <div className="form-grid">
          <Field label="Full name *" className="span-2"><Input value={draft.full_name} onChange={set('full_name')} placeholder="Dr. Imran Sheikh" autoFocus /></Field>
          <Field label="Role">
            <Select value={draft.role} onChange={set('role')} disabled={editing?.role === 'owner'}>
              {ROLES.filter((r) => r.id !== 'owner' || editing?.role === 'owner').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </Select>
          </Field>
          <Field label="Specialty"><Input value={draft.specialty} onChange={set('specialty')} placeholder="Paediatrics" /></Field>
          <Field label="Qualification"><Input value={draft.qualification} onChange={set('qualification')} placeholder="MBBS, DCH" /></Field>
          <Field label="Registration no."><Input value={draft.registration_no} onChange={set('registration_no')} placeholder="MH-2014-71290" /></Field>
          <Field label="Phone"><Input value={draft.phone} onChange={set('phone')} inputMode="tel" placeholder="+91 98200 00000" /></Field>
          <Field label="Email"><Input value={draft.email} onChange={set('email')} type="email" placeholder="name@clinic.in" /></Field>
          {draft.role !== 'frontdesk' ? (
            <>
              <div className="span-2">
                <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                  <Clock size={14} className="muted" />
                  <strong className="small" style={{ whiteSpace: 'nowrap' }}>Day starts and ends</strong>
                  <span className="small muted">Inside one of the clinic's sessions — a doctor is not bookable across the clinic's break.</span>
                </div>
                <SessionEditor
                  label={`${draft.full_name.trim() || 'Doctor'}'s hours`}
                  value={draft.sessions}
                  clinicHours={clinicSessions(store.clinic)}
                  onChange={(sessions) => setDraft((d) => ({ ...d, sessions }))}
                  hint={`Clinic hours: ${sessionsSummary(clinicSessions(store.clinic)) || 'not set yet'}.`}
                />
              </div>
              <Field label="Slot length">
                <Select value={draft.slot_minutes} onChange={set('slot_minutes')}>
                  {[5, 10, 15, 20, 30, 45].map((m) => <option key={m} value={m}>{m} minutes</option>)}
                </Select>
              </Field>
              <Field label="Consultation fee ₹"><Input value={draft.fee} onChange={set('fee')} inputMode="decimal" /></Field>
              <Field label="Follow-up fee ₹"><Input value={draft.follow_up_fee} onChange={set('follow_up_fee')} inputMode="decimal" /></Field>
              <div className="span-2" style={{ marginTop: 6 }}>
                <strong className="small">Days off</strong>
                <DayOffEditor
                  label="This doctor's days off"
                  weekdays={draft.closed_weekdays}
                  dates={draft.closed_dates}
                  onWeekdays={(closed_weekdays) => setDraft((d) => ({ ...d, closed_weekdays }))}
                  onDates={(closed_dates) => setDraft((d) => ({ ...d, closed_dates }))}
                  inheritNote="The clinic's own closed days always apply on top of these."
                />
              </div>
              <Field label="Calendar colour">
                <div className="row" style={{ gap: 6 }}>
                  {['#0f766e', '#7c5cd6', '#c2872b', '#3d7fb8', '#c0455a', '#5d7c5a'].map((c) => (
                    <button key={c} type="button" onClick={() => setDraft((d) => ({ ...d, color: c }))} aria-label={`Colour ${c}`}
                      style={{ width: 26, height: 26, borderRadius: 4, background: c, border: draft.color === c ? '2px solid var(--text)' : '1px solid var(--border)', cursor: 'pointer' }} />
                  ))}
                </div>
              </Field>
            </>
          ) : null}
          <label className="check span-2" style={{ marginTop: 4 }}>
            <input type="checkbox" disabled={editing?.role === 'owner'} checked={draft.active !== false} onChange={(e) => setDraft((d) => ({ ...d, active: e.target.checked }))} />
            <span>Active — appears in booking and rota</span>
          </label>
        </div>
      </Modal>

      <Modal
        open={inviteOpen} onClose={() => setInviteOpen(false)}
        title={store.mode === 'live' ? 'Invite staff' : 'Add demo staff'}
        sub={store.mode === 'live'
          ? 'The invitation is created by the server; copy its link and send it to the person'
          : 'This creates a local demo seat; it does not send an invitation'}
        footer={<>
          <Button variant="ghost" onClick={() => setInviteOpen(false)}>Close</Button>
          <Button variant="primary" icon={Mail} loading={saving} onClick={sendInvite} disabled={!invite.email.trim()}>
            {store.mode === 'live' ? 'Create invitation' : 'Add demo staff'}
          </Button>
        </>}
      >
        <div className="stack">
          <div className="form-grid">
            <Field label="Work email *" error={invite.email ? inviteEmailError(invite.email) : ''}>
              <Input value={invite.email} onChange={(e) => setInvite((i) => ({ ...i, email: e.target.value }))} placeholder="priya@clinic.in" autoFocus inputMode="email" />
            </Field>
            <Field label="Role">
              <Select value={invite.role} onChange={(e) => setInvite((i) => ({ ...i, role: e.target.value }))}>
                {ROLES.filter((r) => r.id !== 'owner').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </Select>
            </Field>
            <Field label="Name" hint="Optional — otherwise we use the part before the @" className="span-2">
              <Input value={invite.name} onChange={(e) => setInvite((i) => ({ ...i, name: e.target.value }))} placeholder={invite.role === 'doctor' ? 'Dr. Priya Kamble' : 'Priya Kamble'} />
            </Field>
            <Field label="Branch" hint="The seat starts here" className="span-2">
              <Select value={invite.branchId} onChange={(e) => setInvite((i) => ({ ...i, branchId: e.target.value }))}>
                {activeBranchRows.map((b) => <option key={b.id} value={b.id}>{branchScopeLabel(activeBranchRows, b.id)}</option>)}
              </Select>
            </Field>
            {invite.role !== 'frontdesk' ? (
              <>
                <Field label="Specialty"><Input value={invite.specialty} onChange={(e) => setInvite((i) => ({ ...i, specialty: e.target.value }))} placeholder="Paediatrics" /></Field>
                <Field label="Qualification"><Input value={invite.qualification} onChange={(e) => setInvite((i) => ({ ...i, qualification: e.target.value }))} placeholder="MBBS, DCH" /></Field>
              </>
            ) : null}
          </div>
          <p className="tiny muted" style={{ marginTop: 2 }}>
            {ROLES.find((r) => r.id === invite.role)?.hint}
          </p>

          <div className="notice tiny">
            {store.mode === 'live'
              ? 'The invitation is good for 14 days and holds a seat on your plan while it waits. Withdraw it any time before it is accepted; an accepted seat is deactivated on the roster instead.'
              : "The demo adds a local seat with the clinic's hours and fees. No invitation is sent."}
          </div>
        </div>
      </Modal>

      {/*
        The invitation has been created; this is the hand-off. The link is shown in full and selectable, because a
        blocked clipboard must not be the end of the road, and WhatsApp is offered next to Copy because that is
        how it will actually be sent. Nothing here claims a delivery — the row keeps saying "not emailed" until a
        server recorded one.
      */}
      <Modal
        open={Boolean(justCreated)} onClose={() => setJustCreated(null)}
        title="Invitation created — send this link"
        sub={justCreated ? `For ${justCreated.email}` : ''}
        footer={<>
          <Button variant="ghost" onClick={() => setJustCreated(null)}>Done</Button>
          <Button variant="subtle" icon={Phone} onClick={() => shareInvite(justCreated)}>WhatsApp</Button>
          <Button variant="primary" icon={Copy} onClick={() => copyInvite(justCreated)}>Copy link</Button>
        </>}
      >
        <div className="stack">
          <p className="small" style={{ margin: 0 }}>
            {justCreated ? invitationCreatedSentence(justCreated, { clinicName: store.clinic?.name }) : ''}
          </p>
          <Field label="The message" hint="Select and copy it if the clipboard is blocked">
            <Textarea rows={3} readOnly value={justCreated ? (inviteText(justCreated) ?? '') : ''} />
          </Field>
          <div className="notice tiny">
            {justCreated ? inviteExpiryNote(justCreated) : ''} They set their own password on the way in — you never
            see it, and no password is sent anywhere.
          </div>
        </div>
      </Modal>

      <BranchAssignmentModal
        open={Boolean(branchMember)}
        onClose={() => setBranchMember(null)}
        member={branchMember}
        branches={branchRows}
        assignments={assignments}
        onSave={store.assignStaffBranches}
      />
    </div>
  );
}
