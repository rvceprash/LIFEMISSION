import { useDemo } from "../../app/providers/DemoProvider";
import { ActivityTimeline } from "./ActivityTimeline";

export function ActivityPage() {
  const { activity } = useDemo();
  return (
    <section>
      <div className="card">
        <div className="row">
          <div>
            <h3>Open Agent Activity</h3>
            <p className="small muted">A transparent trace of discovery, verification, authorization and peer execution.</p>
          </div>
          {/* Not "LIVE TRACE": these events come from the in-browser demo, not backend audit records (guide §16). */}
          <span className="badge gold">DEMO TRACE</span>
        </div>
        <div className="section">
          <ActivityTimeline events={activity} />
        </div>
      </div>
    </section>
  );
}
