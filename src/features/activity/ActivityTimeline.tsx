import type { ActivityEvent } from "../../types/mission";

const time = (d: Date) => d.toLocaleTimeString("en-US", { hour12: false });

export function ActivityTimeline({ events, showTime = true }: { events: ActivityEvent[]; showTime?: boolean }) {
  return (
    <ol className="timeline" style={{ listStyle: "none", margin: "0 0 0 8px" }}>
      {events.map((e) => (
        <li key={e.id} className="event">
          <b>
            {showTime && `${time(e.at)} · `}
            {e.actor}
          </b>
          <p>{e.message}</p>
        </li>
      ))}
    </ol>
  );
}
