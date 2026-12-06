import type { ReviewRatings } from "../../shared.types";

const reviewFields: { key: keyof ReviewRatings; label: string }[] = [
  { key: "reliability", label: "Reliability" },
  { key: "communication", label: "Communication" },
  { key: "professionalism", label: "Professionalism" },
  { key: "paymentReliability", label: "Payment reliability" },
  { key: "organisation", label: "Organisation" },
  { key: "fairness", label: "Fairness" },
];

export { reviewFields };
