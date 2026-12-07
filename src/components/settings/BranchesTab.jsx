import { useState } from 'react';
import { GitBranch, MapPin, Plus, Users } from 'lucide-react';
import { Badge, Card, CardHead, Modal, useToast } from '../ui.jsx';
import { useKit } from '../uikit/KitContext.jsx';
import { useStore } from '../../lib/store.jsx';
import { currentPlan } from '../../lib/current-plan.mjs';
import { planLabel, planLimits } from '../../lib/plans.mjs';
import {
  ROLE_OWNER, assignmentLimit, staffBranchBadge, visibleBranchIds,
} from '../../lib/branch-config.mjs';
import BranchAssignmentModal from '../BranchAssignmentModal.jsx';
import { PanelList } from '../lists/PanelList.jsx';

/**
 * Settings → Branches (schema 20). One owner, one parent clinic, many child
 * branches. The plan cap, assignment cardinality and active-branch visibility
 * all come from pure modules; this panel only renders and calls the store.
 */
export default function BranchesTab({} = {}) {
  const { Button, Field, Input, Select } = useKit();
  const store = useStore();
  const assignmentColumns = [
    {
      key: 'who', header: 'Staff', priority: 1, card: 'title',
      render: (row) => (
        <>
          <span>{row.full_name}</span>
          <span className="record-sub">{row.role === ROLE_OWNER ? 'All active branches' : staffBranchBadge(row.id, assignments, branches)}</span>
        </>
      ),
    },
    {
      key: 'scope', header: 'Scope', priority: 1, width: 132,
      render: (row) => <Badge tone="neutral">{row.role === ROLE_OWNER ? 'All active branches' : assignmentLimit(row.role) === null ? 'Multiple' : 'One branch'}</Badge>,
    },
  ];
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [member, setMember] = useState(null);

  const plan = currentPlan(store);
  const cap = planLimits(plan).branches;
  const branches = store.branches ?? [];
  const assignments = store.staffBranches ?? [];
  const active = branches.filter((b) => b.active !== false);
  const staff = (store.staff ?? []).filter((s) => s.active);
  const owner = store.role === ROLE_OWNER && Boolean(store.currentStaff) && store.currentStaff.active !== false;
  const canAdd = owner && store.mode === 'demo' && (cap === null || active.length < cap);
  const visible = visibleBranchIds(store.role, store.currentStaff?.id, assignments, branches);
  const activeName = branches.find((b) => b.id === store.activeBranchId)?.name ?? 'None';

  const add = async () => {
    if (!name.trim()) { toast.error('Give the branch a name.'); return; }
    setBusy(true);
    try {
      await store.createBranch({ name });
      toast.success(`${name.trim()} was added.`);
      setName('');
      setAddOpen(false);
    } catch (e) {
      toast.error(e.message ?? 'Could not add the branch.');
    } finally {
      setBusy(false);
    }
  };

  const switchBranch = async (branchId) => {
    if (!branchId || branchId === store.activeBranchId) return;
    try {
      await store.setActiveBranch(branchId);
      toast.success('Active branch changed.');
    } catch (e) {
      toast.error(e.message ?? 'Could not change branch.');
    }
  };

  return (
    <>
      <div className="stack" style={{ gap: 16 }}>
        <Card>
          <CardHead
            title="Branches"
            sub={`One clinic · ${active.length} branch${active.length === 1 ? '' : 'es'} · ${planLabel(plan)} plan`}
            icon={GitBranch}
            action={canAdd ? <Button variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>Add branch</Button> : null}
          />
          <div className="card-body stack" style={{ gap: 12 }}>
            <div className="row wrap" style={{ gap: 10 }}>
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 220 }}>
                <span className="eyebrow">Active branch</span>
                <Select
                  aria-label="Active branch"
                  value={store.activeBranchId ?? ''}
                  onChange={(e) => switchBranch(e.target.value)}
                  disabled={!owner || visible.length === 0}
                >
                  {visible.length ? visible.map((id) => {
                    const branch = branches.find((b) => b.id === id);
                    return branch ? <option key={id} value={id}>{branch.name}</option> : null;
                  }) : <option value="">No branches yet</option>}
                </Select>
              </div>
              <Badge tone={cap === null ? 'info' : 'neutral'}>
                {cap === null ? 'Unlimited branches' : `${active.length} / ${cap} branches`}
              </Badge>
            </div>
            {store.mode === 'live' ? <p className="tiny muted">Live branch creation is temporarily disabled pending server safeguards.</p> : null}
            {!canAdd && owner && store.mode === 'demo' ? (
              <p className="tiny muted">
                The {planLabel(plan)} plan allows {cap} branch{cap === 1 ? '' : 'es'}. Upgrade to add another.
              </p>
            ) : null}
            {!owner ? (
              <p className="tiny muted">Only the clinic owner can create branches or change assignments.</p>
            ) : null}
            {!branches.length ? (
              <p className="tiny muted">
                This workspace has no branches yet. Paste <code>supabase/schema.sql</code> into the Supabase SQL editor
                to apply schema 20; existing clinics get a Main branch automatically.
              </p>
            ) : (
              <div className="grid two" style={{ gap: 10 }}>
                {branches.map((branch) => {
                  const assigned = assignments.filter((a) => a.branch_id === branch.id && a.active).length;
                  return (
                    <div key={branch.id} className="card pad-sm subtle">
                      <div className="row" style={{ gap: 8 }}>
                        <MapPin size={14} className="muted" />
                        <strong className="small">{branch.name}</strong>
                        <span className="spacer" />
                        {branch.active ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Inactive</Badge>}
                      </div>
                      <span className="tiny faint mono">{branch.code}</span>
                      <div className="tiny muted" style={{ marginTop: 6 }}>{assigned} staff assigned</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        <Card>
          {store.mode === 'live' ? <p role="status" className="small">Live staff branch assignment changes are temporarily disabled pending server-side safeguards.</p> : null}
          <CardHead title="Staff assignments" sub="Owners can access all active branches; doctors and front desk hold one" icon={Users} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            {/* Capped like every other panel: forty staff is a page, not a card. */}
            <PanelList
              label="Staff assignments"
              columns={assignmentColumns}
              rows={staff}
              cap={5}
              rowKey={(row) => row.id}
              actions={(row) => (owner && store.currentStaff?.active !== false && store.mode === 'demo' && row.role !== ROLE_OWNER
                ? [<Button key="assign" size="sm" variant="subtle" icon={GitBranch} onClick={() => setMember(row)}>Assign</Button>]
                : [])}
              empty={<p className="tiny muted">No active staff yet.</p>}
            />
          </div>
        </Card>
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add a branch"
        sub="Branches belong to this clinic and share its patients and subscription"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button variant="primary" icon={Plus} loading={busy} onClick={add}>Add branch</Button>
          </>
        )}
      >
        <Field label="Branch name" htmlFor="branch-name">
          <Input id="branch-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Bandra West" />
        </Field>
        <p className="tiny muted">A code is generated from the name. {cap === null ? 'This plan has no branch limit.' : `This plan allows ${cap} branch${cap === 1 ? '' : 'es'}.`}</p>
      </Modal>

      <BranchAssignmentModal
        open={Boolean(member)}
        onClose={() => setMember(null)}
        member={member}
        branches={branches}
        assignments={assignments}
        onSave={store.assignStaffBranches}
      />
    </>
  );
}
