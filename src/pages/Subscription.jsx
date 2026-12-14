import { useState } from 'react';
import {
  BadgeCheck, CalendarClock, Check, CreditCard, Download, IndianRupee, ReceiptText, RefreshCw, ShieldCheck, Sparkles, TriangleAlert, WifiOff,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useAuth } from '../lib/auth-context.jsx';
import { Badge, Card, CardHead, Modal, useToast } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { PLANS, downloadFile, formatMoney, toCSV, today } from '../lib/logic.mjs';
import { PLAN_BLURB, planForTier, planLabel } from '../lib/plans.mjs';
import { currentInterval, currentPlan, currentPlanLabel, isAuthorityManaged } from '../lib/current-plan.mjs';
import {
  GRACE_DAYS, billingPeriod, canWrite, formatExpiry, licenseHeadline, licenseTone,
  planPrice, upgradeCost,
} from '../lib/license.mjs';
import { APP_VERSION } from '../lib/version.js';

function money(paise) { return formatMoney(paise ?? 0); }

export default function Subscription() {
  const { Button } = useKit();
  const store = useStore();
  const { user } = useAuth();
  const toast = useToast();
  const license = store.license;
  const [open, setOpen] = useState(null);          // plan id being purchased
  // Two different questions, kept apart: `period` is what the clinic actually
  // bought (it decides the renewal term and the price on the status card), while
  // `shopPeriod` is the toggle inside the plan dialog (it only previews prices).
  const period = currentInterval(store);
  const term = billingPeriod({ interval: period });
  const [shopPeriod, setShopPeriod] = useState(period);
  const [billing, setBilling] = useState({ name: store.subscription?.billing_name ?? store.clinic?.name ?? '', email: store.subscription?.billing_email ?? store.clinic?.email ?? user?.email ?? '', phone: store.subscription?.billing_phone ?? store.clinic?.phone ?? '', gstin: store.subscription?.billing_gstin ?? store.clinic?.gstin ?? '' });
  const [busy, setBusy] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);
  const [reference, setReference] = useState('');

  /**
   * Where this licence comes from, and how fresh that answer is — read from the row.
   *
   * `license_state()` publishes an `authority` block (bound, tier, origin, last confirmed) and `sync_requested_at`
   * for a check the owner has queued. That is everything this card shows. It used to hold a verdict the browser
   * had fetched and verified itself, along with the pepper that verified it — a second authority in a downloadable
   * file, which schema 41 removed.
   */
  const authority = license?.authority ?? null;
  const authorityManaged = isAuthorityManaged(store);
  const checkQueuedAt = license?.syncRequestedAt ?? null;

  const isOwner = store.role === 'owner' && store.currentStaff?.active !== false;
  /**
   * Self-service is the same shape in both modes: an active owner, and no licence
   * authority bound. Live, the database decides the rest — `change_plan()` and
   * `renew_subscription()` check the owner again server-side, refuse once a platform
   * subscription is bound, and cap a self-renewal at twelve months. The demo cannot
   * refuse any of that, so it is the one place this screen may disagree with the server.
   */
  const canSelfServe = !authorityManaged && isOwner;
  const live = store.mode === 'live';
  const writable = canWrite(license);
  const plan = currentPlan(store);
  const seats = store.licenseSeats ?? [];

  /**
   * The contract's own window. `license.startsAt` is the date recorded with the plan and `license.endsAt` its
   * expiry — both from the licence row, printed verbatim. A blank card is honest; a guessed date is not.
   */
  const startsAt = license?.startsAt ?? null;
  const endsAt = license?.endsAt ?? null;

  const buy = async () => {
    if (!isOwner) { toast.error('Only the clinic owner can change the subscription.'); return; }
    setBusy(true);
    try {
      await store.changePlan({ plan: open, interval: shopPeriod, billing });
      const name = PLANS.find((p) => p.id === open)?.name ?? 'the plan';
      // The term is deliberately not part of a plan change: saying "renewed" here would
      // be the exact lie a clinic discovers when the month ends and writes are refused.
      toast.success(live
        ? `Plan recorded as ${name}. The term is unchanged — record the payment with Record renewal.`
        : `Demo plan set to ${name}. No payment was processed; the recorded term is unchanged.`);
      setOpen(null);
    } catch (e) {
      toast.error(e.message ?? 'Could not change the plan.');
    } finally { setBusy(false); }
  };

  const renew = async () => {
    if (!isOwner) { toast.error('Only the clinic owner can renew the subscription.'); return; }
    setBusy(true);
    try {
      // The term comes from the subscription, not from the dialog's price toggle:
      // a yearly clinic that had been browsing monthly prices still buys a year.
      const row = await store.renewSubscription({ reference: reference.trim(), months: term.months });
      const until = row?.ends_at ?? row?.current_period_end;
      toast.success(live
        ? `Renewal recorded${until ? ` to ${formatExpiry(until)}` : ''}. Nothing was charged — the reference is your own record of the payment.`
        : 'Demo renewal recorded. No real payment was processed.');
      setRenewOpen(false); setReference('');
    } catch (e) {
      toast.error(e.message ?? 'Could not renew the subscription.');
    } finally { setBusy(false); }
  };

  /**
   * "Check with the platform" — one RPC, no payload.
   *
   * The server queues the check and the scheduled function performs it; the answer arrives as a change to this
   * clinic's own licence row, which the card then reads. So this button cannot show a verdict it was told by the
   * network, and there is nothing for a browser to verify because nothing secret is sent.
   */
  const checkWithPlatform = async () => {
    setBusy(true);
    try {
      await store.requestLicenseRefresh();
      toast.success('A licence check is queued — the answer will appear on this card.');
    } catch (e) {
      toast.error(e.message ?? 'Could not queue a licence check.');
    } finally { setBusy(false); }
  };

  const exportBilling = () => {
    const row = [{
      clinic: store.clinic?.name ?? '',
      plan: plan,
      status: license?.status ?? '',
      interval: period,
      starts: startsAt ? formatExpiry(startsAt) : '',
      ends: endsAt ? formatExpiry(endsAt) : '',
      price_paise: (planPrice(plan, { interval: period }) ?? 0) / 100,
      reference: license?.collectionRef ?? '',
      generated_on: today(),
    }];
    downloadFile(`myclinic-subscription-${today()}.csv`, toCSV(row, [
      { label: 'Clinic', key: 'clinic' }, { label: 'Plan', key: 'plan' }, { label: 'Status', key: 'status' },
      { label: 'Interval', key: 'interval' }, { label: 'Starts', key: 'starts' }, { label: 'Valid until', key: 'ends' },
      { label: 'Catalogue price (INR), not payment', key: 'price_paise' }, { label: 'Reference', key: 'reference' },
      { label: 'Generated', key: 'generated_on' },
    ]));
    toast.success('Subscription summary exported.');
  };

  return (
    <div className="page" style={{ padding: '4px 20px 96px', maxWidth: 1180, margin: '0 auto' }}>
      {/* ---------------------------------------------------------- the one card */}
      <Card style={{ marginBottom: 16 }}>
        <CardHead
          title="Your subscription"
          sub={store.mode === 'demo' ? 'Demo workspace' : 'Live workspace'}
          icon={BadgeCheck}
          action={(
            <Badge tone={licenseTone(license)} dot>
              {licenseHeadline(license)}
            </Badge>
          )}
        />
        <div className="card-body stack" style={{ gap: 14 }}>
          {/* plan · start · end — the three facts a clinic asks for */}
          <div className="grid three" style={{ gap: 14, alignItems: 'start' }}>
            <div className="stack" style={{ gap: 5 }}>
              <span className="eyebrow">Plan</span>
              <strong style={{ fontSize: '1.35rem' }}>{planLabel(plan)}</strong>
              {authorityManaged ? (
                <span className="tiny muted">
                  {authority?.tier ? `Platform tier: ${planLabel(planForTier(authority.tier))}` : 'Issued by the platform'}
                  {' · '}changed in the vendor console, not here
                </span>
              ) : (
                <>
                  <span className="tiny muted">{period === 'yearly' ? 'Yearly' : 'Monthly'} interval · catalogue price, not payment confirmation</span>
                  <div className="kpi-value mono" style={{ fontSize: '1.3rem' }}>
                    {money(planPrice(plan, { interval: period }))}
                    <span className="tiny faint"> /{term.short}</span>
                  </div>
                  {license?.collectionRef ? <span className="tiny faint">Collection ref: {license.collectionRef}</span> : null}
                </>
              )}
            </div>

            <div className="stack" style={{ gap: 5 }}>
              <span className="eyebrow">Start date</span>
              <strong className="mono" style={{ fontSize: '1.05rem' }}>{startsAt ? formatExpiry(startsAt) : '—'}</strong>
              <span className="tiny muted">
                {startsAt ? 'Recorded subscription start' : 'No start date recorded'}
              </span>
            </div>

            <div className="stack" style={{ gap: 5 }}>
              <span className="eyebrow">End date</span>
              <strong className="mono" style={{ fontSize: '1.05rem' }}>{endsAt ? formatExpiry(endsAt) : '—'}</strong>
              <span className="tiny muted">
                {typeof license?.daysLeft === 'number'
                  ? (license.daysLeft > 0 ? `${license.daysLeft} days left` : 'This period has ended')
                  : 'No period end set'}
              </span>

            </div>
          </div>

          {/* seats */}
          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">Seats</span>
            {seats.map((row) => (
              <div key={row.id} className="stack" style={{ gap: 4 }}>
                <div className="row small" style={{ justifyContent: 'space-between' }}>
                  <span className="muted">{row.label}</span>
                  <span className="mono strong">{row.used} / {row.unlimited ? '∞' : row.limit}</span>
                </div>
                <div style={{ height: 6, borderRadius: 99, background: 'var(--surface-3)', overflow: 'hidden' }}>
                  <div style={{ width: `${row.unlimited ? 6 : row.percent}%`, height: '100%', borderRadius: 99, background: row.over ? 'var(--danger)' : row.full ? 'var(--warn)' : 'var(--brand-500)' }} />
                </div>
              </div>
            ))}
            {seats.some((r) => r.full && r.id !== 'branches') ? (
              <span className="tiny" style={{ color: 'var(--warn)' }}>
                <TriangleAlert size={11} /> A seat limit is reached — upgrade to add more staff.
              </span>
            ) : null}
          </div>

          {/* where the plan comes from, and how fresh that answer is — the row's own record */}
          {authorityManaged ? (
            <div className="stack" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
                <span className="tiny muted">
                  {authority?.subscriptionId ? `Platform subscription ${authority.subscriptionId}` : 'Bound to the platform'}
                </span>
                <span className="tiny faint">
                  {authority?.syncedAt
                    ? `Last confirmed ${formatExpiry(authority.syncedAt)} · ${new Date(authority.syncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                    : 'Not confirmed by the platform yet'}
                </span>
              </div>
              <span className="tiny faint">
                Plan, seat limits and both dates are written into this clinic's own subscription row by the server, from
                the platform's answer. A refusal is obeyed at once and only downward; if the platform cannot be reached,
                nothing here changes and this clinic keeps its own record until it is told otherwise.
              </span>
              {checkQueuedAt ? (
                <span className="tiny faint">
                  A check was queued {formatExpiry(checkQueuedAt)} · {new Date(checkQueuedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} — the answer appears here when the server has it.
                </span>
              ) : null}
            </div>
          ) : null}

          {/* actions */}
          <div className="row wrap" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10, alignItems: 'center' }}>
            {authorityManaged ? (
              isOwner ? (
                <>
                  <Button variant="primary" icon={RefreshCw} loading={busy} onClick={checkWithPlatform}>
                    Check with the platform
                  </Button>
                  <span className="tiny muted">
                    This clinic's plan is issued by the platform and written into its own subscription row. The check
                    asks the server to re-read it; nothing about the plan is sent from this browser.
                  </span>
                </>
              ) : (
                <span className="tiny muted">Only the clinic owner can ask for a licence check.</span>
              )
            ) : canSelfServe ? (
              <>
                <Button variant="primary" icon={Sparkles} onClick={() => setOpen(plan)}>Change plan</Button>
                <Button variant="subtle" icon={CalendarClock} onClick={() => setRenewOpen(true)}>
                  {live ? 'Record renewal' : 'Record demo renewal'}
                </Button>
              </>
            ) : (
              <span className="tiny muted">
                {live
                  ? 'Only an active clinic owner can change the subscription.'
                  : 'Only an active clinic owner can change the demo subscription.'}
              </span>
            )}
            <Button variant="ghost" icon={Download} onClick={exportBilling}>Export summary</Button>
            {canSelfServe && !writable && !store.subscription?.trial_ends_at && !store.subscription?.trial_started_at && !store.subscription?.current_period_end ? (
              <Button variant="subtle" icon={BadgeCheck} onClick={() => store.startTrial().then(() => toast.success('14-day trial started.')).catch((e) => toast.error(e.message))}>
                Start 14-day trial
              </Button>
            ) : null}
            <span className="tiny faint mono" style={{ marginLeft: 'auto' }}>build v{APP_VERSION}</span>
          </div>
        </div>
      </Card>
      {/* ---------------------------------------------------------- plan grid */}
      <div className="grid three" style={{ gap: 14 }}>
        {PLANS.map((p) => {
          const current = p.id === plan;
          const cost = upgradeCost(plan, p.id, { interval: shopPeriod });
          return (
            <Card key={p.id} style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
              {p.popular && !current ? (
                <span className="badge brand" style={{ position: 'absolute', top: -11, left: 18 }}>Most chosen</span>
              ) : null}
              {current ? (
                <span className="badge success" style={{ position: 'absolute', top: -11, right: 18 }}>Current</span>
              ) : null}
              <div className="card-body stack" style={{ gap: 10, flex: 1 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.05rem' }}>{p.name}</h3>
                  <p className="tiny muted" style={{ margin: '3px 0 0' }}>{PLAN_BLURB[p.id]}</p>
                </div>
                <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
                  <span className="kpi-value mono" style={{ fontSize: '1.4rem' }}>{money(planPrice(p.id, { interval: shopPeriod }))}</span>
                  <span className="tiny faint">/{shopPeriod === 'yearly' ? 'yr' : 'mo'}</span>
                </div>
                {shopPeriod === 'yearly' ? (
                  <span className="tiny" style={{ color: 'var(--success)' }}>20% off twelve monthly catalogue prices</span>
                ) : null}
                <Badge tone="neutral">{p.limits}</Badge>
                <ul className="tiny muted" style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 5 }}>
                  {p.features.map((f) => (
                    <li key={f} className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                      <Check size={12} strokeWidth={3} style={{ marginTop: 3, color: 'var(--brand-500)' }} /> {f}
                    </li>
                  ))}
                </ul>
                <span className="spacer" style={{ flex: 1 }} />
                {current ? (
                  <Button variant="subtle" block disabled>Current plan</Button>
                ) : (
                  <Button
                    variant={p.popular ? 'primary' : 'subtle'}
                    block
                    disabled={!canSelfServe}
                    onClick={() => setOpen(p.id)}
                  >
                    {authorityManaged
                      ? 'Issued by the platform'
                      : live ? `Switch to ${p.name}` : `Switch demo to ${p.name}`}
                  </Button>
                )}
                {cost && !current ? (
                  <span className="tiny faint" style={{ textAlign: 'center' }}>
                    Catalogue comparison only; payment and proration are not calculated.
                  </span>
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>

      {/* ---------------------------------------------------------- what a plan does not change */}
      <Card style={{ marginTop: 16 }}>
        <CardHead title="What never changes on any plan" sub="Licensing must not hold patient data hostage" icon={ShieldCheck} />
        <div className="card-body grid two" style={{ gap: 10 }}>
          {[
            ['Available records remain readable', 'The patient register provides a CSV export of its current view. It is not a full clinic backup.'],
            ['Nothing is deleted on expiry', 'Lapsing pauses writes. It never removes records, staff or history.'],
            ['Server safeguards require review', `Client grace calculation is ${GRACE_DAYS} days. Live authorization and payment enforcement require independent database verification.`],
            ['Use a reference, not card details', 'The demo accepts a fictional reference only; it does not collect or verify a payment.'],
          ].map(([title, body]) => (
            <div key={title} className="row" style={{ gap: 9, alignItems: 'flex-start' }}>
              <BadgeCheck size={15} style={{ marginTop: 2, color: 'var(--success)' }} />
              <div>
                <strong className="small" style={{ display: 'block' }}>{title}</strong>
                <span className="tiny muted">{body}</span>
              </div>
            </div>
          ))}
        </div>
      </Card>


      {/* ---------------------------------------------------------- change-plan modal */}
      <Modal
        open={Boolean(open)}
        onClose={() => setOpen(null)}
        title={open && open === plan
          ? `Billing for the ${PLANS.find((p) => p.id === open)?.name ?? ''} plan`
          : `Switch to ${PLANS.find((p) => p.id === open)?.name ?? ''}`}
      >
        <div className="stack" style={{ gap: 12 }}>
          <div className="segmented">
            {['monthly', 'yearly'].map((i) => (
              <button key={i} className={shopPeriod === i ? 'active' : ''} onClick={() => setShopPeriod(i)}>
                {i === 'yearly' ? 'Yearly · save 20%' : 'Monthly'}
              </button>
            ))}
          </div>
          <div className="card pad subtle">
            <div className="row small" style={{ justifyContent: 'space-between' }}>
              <span className="muted">{PLANS.find((p) => p.id === open)?.name} · {shopPeriod}</span>
              <strong className="mono">{money(planPrice(open, { interval: shopPeriod }))}</strong>
            </div>
            <span className="tiny faint">Catalogue estimate only. Tax, payment, cancellation and proration must be confirmed separately.</span>
          </div>

          <div className="grid two" style={{ gap: 10 }}>
            {[['name', 'Billing name'], ['email', 'Billing email'], ['phone', 'Billing phone'], ['gstin', 'GSTIN (optional)']].map(([key, label]) => (
              <label key={key} className="field" style={{ margin: 0 }}>
                <span className="tiny muted">{label}</span>
                <input className="input" value={billing[key] ?? ''} onChange={(e) => setBilling((b) => ({ ...b, [key]: e.target.value }))} />
              </label>
            ))}
          </div>

          <div className="row" style={{ gap: 8, background: 'var(--warn-bg)', color: 'var(--warn)', padding: '10px 12px', borderRadius: 5 }}>
            <IndianRupee size={14} />
            <span className="tiny">
              {live
                ? 'Switching moves the plan and the billing interval on this clinic’s own subscription row, preserving its status and term. No payment, tax or proration is calculated, and the database refuses a plan its seat count does not fit.'
                : 'Demo only: switching changes the local plan and interval, preserving the existing status and term. No payment, tax or proration is calculated.'}
            </span>
          </div>

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={buy} icon={CreditCard}>
              {open && open === plan ? 'Update plan' : `Switch to ${PLANS.find((p) => p.id === open)?.name ?? ''}`}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ---------------------------------------------------------- renewal modal */}
      <Modal open={renewOpen} onClose={() => setRenewOpen(false)} title={live ? 'Record a renewal' : 'Record a demo renewal'}>
        <div className="stack" style={{ gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Renews from {license?.endsAt && new Date(license.endsAt) > new Date() ? formatExpiry(license.endsAt) : 'today'} for{' '}
            <strong>{term.label}</strong> at{' '}
            <strong className="mono">{money(planPrice(plan, { interval: period }))}</strong> — the clinic is on{' '}
            <strong>{period}</strong> billing.{' '}
            {live
              ? 'Nothing is charged here: this records the payment you have already taken, and the reference below is your own record of it.'
              : 'This is fictional and does not process or verify a payment.'}
          </p>
          <label className="field" style={{ margin: 0 }}>
            <span className="tiny muted">
              {live ? 'Payment reference — UPI UTR, receipt number or bank reference (at least 4 characters)' : 'New demo reference (at least 4 characters)'}
            </span>
            <input className="input" placeholder="e.g. UPI 4213… / INV-8891" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setRenewOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={renew} icon={ReceiptText} disabled={reference.trim().length < 4}>
              {live ? 'Record renewal' : 'Record demo renewal'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
