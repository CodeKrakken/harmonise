import { useState } from "react";
import type { MediaLink } from "../../../shared.types";
import { safeExternalUrl } from "../safeExternalUrl";

type Player = { provider: "YouTube" | "SoundCloud" | "Spotify" | "Vimeo"; src: string };

function playerFor(value: string): Player | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return undefined;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host)) {
    const id = host === "youtu.be" && parts.length === 1 ? parts[0]
      : parts.length === 1 && parts[0] === "watch" ? url.searchParams.get("v")
        : parts.length === 2 && ["embed", "shorts"].includes(parts[0]) ? parts[1] : undefined;
    if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
      return { provider: "YouTube", src: `https://www.youtube-nocookie.com/embed/${id}` };
    }
  }
  if (["soundcloud.com", "www.soundcloud.com"].includes(host) && parts.length >= 2) {
    url.protocol = "https:";
    url.hash = "";
    return { provider: "SoundCloud", src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url.href)}` };
  }
  if (host === "open.spotify.com" && parts.length === 2 &&
    ["track", "album", "artist", "playlist", "show", "episode"].includes(parts[0]) &&
    /^[A-Za-z0-9]{22}$/.test(parts[1])) {
    return { provider: "Spotify", src: `https://open.spotify.com/embed/${parts[0]}/${parts[1]}` };
  }
  if (["vimeo.com", "www.vimeo.com"].includes(host) && parts.length === 1 && /^\d+$/.test(parts[0])) {
    return { provider: "Vimeo", src: `https://player.vimeo.com/video/${parts[0]}` };
  }
  return undefined;
}

function MediaLinkView({ link }: { link: MediaLink }) {
  const [loaded, setLoaded] = useState(false);
  const player = playerFor(link.url);
  if (!safeExternalUrl(link.url)) return <>{link.label}: link unavailable</>;
  return <>
    <a href={link.url}>{link.label}</a>
    {player && <>
      <p>Loading a player contacts {player.provider}, which may receive your data.</p>
      {loaded ? <iframe className="media-player" src={player.src}
        title={`${player.provider} player for ${link.label}`}
        loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
        allow="encrypted-media; picture-in-picture" allowFullScreen /> :
        <button type="button" onClick={() => setLoaded(true)}>
          Load {player.provider} player for {link.label}
        </button>}
    </>}
  </>;
}

export { MediaLinkView };
