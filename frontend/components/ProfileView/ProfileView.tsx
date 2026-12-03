import type { Profile } from "../../../shared.types";

type ProfileViewProps = {
  profile: Profile;
};

function ProfileView({ profile }: ProfileViewProps) {
  return (
    <article className="profile-card">
      <p className="eyebrow">{profile.accountType}</p>
      <h2>{profile.name}</h2>
      <p>{profile.location || "Location not provided"}</p>
      <p>
        {profile.description ||
          "Profile description not added yet."}
      </p>
      <p>Genre: {profile.genre || "Not specified"}</p>
      <p>
        {profile.reputation.reviewCount > 0
          ? `${profile.reputation.average.toFixed(1)} from ${
            profile.reputation.reviewCount
          } reviews`
          : "Not yet reviewed"}
      </p>
      <a href={`mailto:${profile.contactEmail}`}>
        Contact
      </a>

      {profile.accountType === "band" && (
        <section aria-label="Band details">
          {profile.website && (
            <a href={profile.website}>Website</a>
          )}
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
          <p>Events: {profile.eventHistory.length}</p>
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
    </article>
  );
}

export { ProfileView };
