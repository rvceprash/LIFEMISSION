import { useDemo } from "../../app/providers/DemoProvider";

export function Toast() {
  const { toastMessage } = useDemo();
  return (
    <div role="status" aria-live="polite">
      {toastMessage && <div className="toast">{toastMessage}</div>}
    </div>
  );
}
