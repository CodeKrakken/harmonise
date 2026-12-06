import type {
  Profile,
  Review,
} from "../../../shared.types";
import { reviewFields } from "../reviewFields";

import { safeExternalUrl } from "../safeExternalUrl";
import { MediaLinkView } from "./MediaLinkView";

type ProfileViewProps = {
  profile: Profile;
  reviews?: Review[];
  showReputation?: boolean;
  showEventHistory?: boolean;
};

function ProfileView({
  profile,
  reviews = [],
  showReputation = true,
  showEventHistory = true,
}: ProfileViewProps) {
  return (
    <article className="profile-card">
      <p className="eyebrow">{profile.accountType}</p>
      <h2>{profile.name}</h2>
      {profile.profileImage && (safeExternalUrl(profile.profileImage)
        ? <img src={profile.profileImage} alt={`${profile.name} profile image`} />
        : <p>Profile image unavailable.</p>)}
      <p>{profile.location || "Location not provided"}</p>
      <p>
        {profile.description ||
          "Profile description not added yet."}
      </p>
      <p>Genre: {profile.genre || "Not specified"}</p>
      {showReputation && <p>
        {profile.reputation.reviewCount > 0
          ? `${profile.reputation.average.toFixed(1)} from ${
            profile.reputation.reviewCount
          } ${
            profile.reputation.reviewCount === 1
              ? "review"
              : "reviews"
          }`
          : "Not yet reviewed"}
      </p>}
      <a href={`mailto:${profile.contactEmail}`}>
        Contact
      </a>
      {profile.contactPhone && <p>{profile.contactPhone}</p>}
      {profile.additionalInfo && <p>{profile.additionalInfo}</p>}

      {profile.accountType === "band" && (
        <section aria-label="Band details">
          {profile.website && safeExternalUrl(profile.website) && (
            <a href={profile.website}>Website</a>
          )}
          {profile.website && !safeExternalUrl(profile.website) && <p>Website link unavailable.</p>}
          {profile.socialLinks.length > 0 && <section aria-label="Social links">
            <h3>Social links</h3>
            <ul>{profile.socialLinks.map((link, index) => <li key={`${link.url}:${index}`}>
              {safeExternalUrl(link.url)
                ? <a href={link.url}>{link.label}</a>
                : `${link.label}: link unavailable`}
            </li>)}</ul>
          </section>}
          {profile.mediaLinks.length > 0 && <section aria-label="Music and video">
            <h3>Music and video</h3>
            <ul className="media-links">{profile.mediaLinks.map((link, index) => <li key={`${link.url}:${index}`}>
              <MediaLinkView link={link} />
            </li>)}</ul>
          </section>}
          {profile.technicalDetails && (
            <p>{profile.technicalDetails}</p>
          )}
        </section>
      )}

      {profile.accountType === "promoter" && (
        <section aria-label="Promoter details">
          <p>
            Typical event size:{" "}
            {profile.typicalEventSizes || "Not specified"}
          </p>
          {showEventHistory && <p>Events: {profile.eventHistory.length}</p>}
        </section>
      )}

      {profile.accountType === "venue" && (
        <section aria-label="Venue details">
          <p>
            {profile.capacity > 0
              ? `Capacity: ${profile.capacity}`
              : "Capacity not provided"}
          </p>
          <p>{profile.address || "Address not provided"}</p>
          <p>
            {profile.facilities.length > 0
              ? profile.facilities.join(", ")
              : "Facilities not listed"}
          </p>
        </section>
      )}

      {reviews.length > 0 && (
        <section aria-label="Reviews">
          <h3>Reviews</h3>
          <ul>
            {reviews.map((review) => (
              <li key={review.id}>
                <p>
                  {review.eventTitle} · reviewed by{" "}
                  {review.reviewerName}
                </p>
                <dl>
                  {reviewFields.map(({ key, label }) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{review.ratings[key]} out of 5</dd>
                    </div>
                  ))}
                </dl>
                <p>{review.feedback}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

export { ProfileView };
