/**
 * The small stat tile the sync and about tabs both show.
 */

export default function MiniStat({ label, value, tone = 'neutral' }) {
  return (
    <div className={`card pad-sm subtle sync-stat ${tone}`}>
      <span className="tiny muted">{label}</span>
      <div className="small strong" style={{ marginTop: 3 }}>{value}</div>
    </div>
  );
}
