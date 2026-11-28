export function MetricCard({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="card metric">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

/** Small label marking a block as demo data (guide §10.3 rule 4). */
export function DemoNote({ children = "Demo data" }: { children?: string }) {
  return <div className="demo-note">{children}</div>;
}
