import { useEffect, useState } from "react";
import { createEventStore } from "../../backend/components/eventStore/eventStore";
import { createTicketOrderStore } from "../../backend/components/ticketOrderStore/ticketOrderStore";

const eventStore = createEventStore(window.localStorage);
const ticketOrderStore = createTicketOrderStore(window.localStorage);

export function useLocalReservationRetention(enabled: boolean) {
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    function checkRetention() {
      try {
        const { unmatchedOrders, removedOrders } = ticketOrderStore.purgeExpiredAttendeeDetails(eventStore.getAll());
        if (removedOrders > 0) setRevision((value) => value + 1);
        setError(unmatchedOrders > 0
          ? "Some local attendee details could not be checked because their event is missing or invalid."
          : "");
      } catch (cause) {
        setError(`Could not check local attendee details: ${
          cause instanceof Error ? cause.message : "Unknown storage error."
        }`);
      } finally {
        setChecked(true);
      }
    }
    checkRetention();
    const interval = window.setInterval(checkRetention, 60 * 60 * 1000);
    window.addEventListener("focus", checkRetention);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", checkRetention);
    };
  }, [enabled]);

  return { error: enabled ? error : "", checked: !enabled || checked, revision };
}
