// Spike only: renders two BoardUI components so the bundle cost of React Aria
// can be measured and the components can be inspected on screen. Not linked
// from navigation; delete with the spike branch.
import { Button } from '../components/base/buttons/button.tsx';
import { Input } from '../components/base/input/input.tsx';

export default function BoardSpike() {
  return (
    <div style={{ padding: 24, maxWidth: 520, display: 'grid', gap: 16 }}>
      <h1>BoardUI spike</h1>
      <Input label="Patient name" placeholder="Fictional patient" hint="Label, hint and error come from React Aria" />
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="primary">Save</Button>
        <Button variant="secondary">Cancel</Button>
      </div>
    </div>
  );
}
