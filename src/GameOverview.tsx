import { focusGamepadElement } from "./gamepadFocus";
import React, { useEffect, useRef, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import { MediaPlayer, type MediaPlayerClass } from "dashjs";
import { FaChevronLeft, FaChevronRight, FaExpand, FaCompress, FaPlay, FaPause, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { WishlistGame, HltbData } from "./types";
import { formatHltbHours, getDeckCompatInfo } from "./utils";
import { openWebUrl } from "./steamClient";

interface Trailer { name: string; poster?: string; sources: string[] }
interface Profile {
  description?: string;
  trailers?: Trailer[];
  screenshots?: string[];
  genres?: string[];
  tags?: string[];
  features?: string[];
  category?: number;
  checks?: {text: string; passed: boolean}[];
  tier?: string;
  total?: number;
}
interface Props {
  game: WishlistGame;
  country: string;
  hltb: HltbData | null;
  cinema: boolean;
  toggleCinema: () => void;
  autoplay: boolean;
  sound: boolean;
  toggleSound: () => void;
}

function useProfile(game: WishlistGame, country: string) {
  const hasTags = Boolean(game.tags?.length);
  const [data, setData] = useState<Profile>({});
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const sources = ["media", "deck", "proton"];
      if (!hasTags) sources.push("tags");
      for (const source of sources) {
        call<[number, string, string], Profile>("get_game_profile", game.appId, country, source)
          .then(value => { if (active) setData(prev => ({ ...prev, ...value })); })
          .catch(() => {})
          .finally(() => { if (active && source === "media") setLoading(false); });
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [game.appId, country, hasTags]);
  return { data, loading };
}

function TrailerVideo({ movie, muted, playing, onPlaying, onFailure }: {
  movie: Trailer; muted: boolean; playing: boolean;
  onPlaying: (state: boolean) => void; onFailure: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState(0);
  const src = movie.sources[source];
  const [ready, setReady] = useState(false);
  const failed = useRef(onFailure);
  failed.current = onFailure;
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (!src) { failed.current(); return; }
    let active = true;
    let player: MediaPlayerClass | undefined;
    const fail = () => {
      if (!active) return;
      active = false;
      setReady(false);
      setSource(n => n + 1);
    };
    const timer = window.setTimeout(fail, 15000);
    const loaded = () => {
      if (!active) return;
      window.clearTimeout(timer);
      setReady(true);
    };
    video.addEventListener("error", fail);
    video.addEventListener("canplay", loaded);
    try {
      const path = new URL(src).pathname;
      if (path.endsWith(".mpd")) {
        if (!window.MediaSource) fail();
        else {
          player = MediaPlayer().create();
          player.on(MediaPlayer.events.ERROR, fail);
          player.initialize(video, src, false);
        }
      } else if (path.endsWith(".m3u8") && !video.canPlayType("application/vnd.apple.mpegurl")) fail();
      else video.src = src;
    } catch { fail(); }
    return () => {
      active = false;
      window.clearTimeout(timer);
      video.removeEventListener("error", fail);
      video.removeEventListener("canplay", loaded);
      video.pause();
      player?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);
  useEffect(() => {
    const video = ref.current;
    if (!video || !ready) return;
    if (!playing || document.hidden) { video.pause(); return; }
    let active = true;
    video.play().catch(err => {
      if (!active) return;
      if (err.name === "NotSupportedError") { setReady(false); setSource(n => n + 1); }
      else onPlaying(false);
    });
    return () => { active = false; };
  }, [playing, ready, onPlaying]);
  useEffect(() => {
    const hide = () => { if (document.hidden) onPlaying(false); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [onPlaying]);
  return <>
    {!ready && playing && <span className="dwb-play">Loading trailer…</span>}
    <video ref={ref} playsInline muted={muted} poster={movie.poster} preload="auto"
    onEnded={() => onPlaying(false)} aria-label={movie.name} />
  </>;
}

function Gallery({ data, cinema, toggleCinema, autoplay, sound, toggleSound }: Props & {data: Profile}) {
  const movies = data.trailers ?? [];
  const shots = data.screenshots ?? [];
  const total = movies.length + shots.length;
  const [index, setIndex] = useState(0);
  const [started, setStarted] = useState(autoplay);
  const [playing, setPlaying] = useState(autoplay);
  const muted = !sound;
  const [error, setError] = useState(false);
  const active = movies[index];
  const image = error && shots.length ? shots[0] : active?.poster || shots[index - movies.length] || shots[0];
  const move = (next: number) => {
    setIndex((next + total) % total);
    setStarted(false);
    setPlaying(false);
    setError(false);
  };
  const play = () => {
    if (!active) { toggleCinema(); return; }
    if (error) { setError(false); setStarted(true); setPlaying(true); return; }
    setStarted(true);
    setPlaying(!playing);
  };
  useEffect(() => {
    if (!autoplay) setPlaying(false);
    else if (active) { setStarted(true); setPlaying(true); }
  }, [autoplay, active]);
  const caption = active ? active.name : "Screenshot " + (index - movies.length + 1) + " of " + shots.length;
  return <div className="dwb-gallery">
    <div className="dwb-screen" onClick={play}>
      {active && started && !error ?
        <TrailerVideo key={index} movie={active} playing={playing} onPlaying={setPlaying} muted={muted}
          onFailure={() => { setError(true); setPlaying(false); }} /> :
        image && <img src={image} alt={caption} />}
      {active && !playing && <span className="dwb-play">{error ? "Trailer unavailable · Retry" : <FaPlay />}</span>}
    </div>
    <Focusable flow-children="row" className="dwb-media-controls">
      {total > 1 && <DialogButton onClick={() => move(index - 1)} aria-label="Previous media"><FaChevronLeft /></DialogButton>}
      {active && <DialogButton onClick={play} aria-label={playing ? "Pause" : "Play trailer"}>
        {playing ? <FaPause /> : <FaPlay />}
      </DialogButton>}
      <span title={caption}>{caption}</span>
      {active && <DialogButton aria-label={muted ? "Unmute" : "Mute"} onClick={toggleSound}>
        {muted ? <FaVolumeMute /> : <FaVolumeUp />}
      </DialogButton>}
      <DialogButton className="dwb-expand" aria-label={cinema ? "Exit fullscreen" : "Fullscreen"} onClick={toggleCinema}>
        {cinema ? <FaCompress /> : <FaExpand />}
      </DialogButton>
      {total > 1 && <DialogButton onClick={() => move(index + 1)} aria-label="Next media"><FaChevronRight /></DialogButton>}
    </Focusable>
  </div>;
}

export function GameOverview(props: Props) {
  const { game, country, hltb } = props;
  const { data, loading } = useProfile(game, country);
  const [expanded, setExpanded] = useState(false);
  const [showDeck, setShowDeck] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const hasMedia = !!(data.trailers?.length || data.screenshots?.length);
  const description = data.description || game.shortDescription;
  const tags = [...new Set([...(data.genres ?? []), ...(game.tags ?? []), ...(data.tags ?? [])])];
  const tier = data.tier ? "ProtonDB · " + data.tier : "ProtonDB reports";
  useEffect(() => {
    if (showDeck) box.current?.querySelector(".dwb-checks")?.scrollIntoView({ block: "nearest" });
  }, [showDeck]);
  useEffect(() => {
    if (!props.cinema) return;
    const target = box.current?.querySelector<HTMLElement>(".dwb-expand");
    if (target) focusGamepadElement(null, target);
  }, [props.cinema]);
  return <div className="dwb-overview" ref={box}>
    <div className={hasMedia || loading ? "dwb-showcase" : ""}>
      {loading ? <div className="dwb-media-loading">Loading media…</div> :
        hasMedia && <Gallery {...props} data={data} />}
      <div className="dwb-synopsis">
        {description && <Focusable className="dwb-about" focusClassName="dwb-highlight"
          onActivate={() => setExpanded(v => !v)} onClick={() => setExpanded(v => !v)}
          onOKActionDescription={expanded ? "Collapse" : "Read more"}>
          <span className={expanded ? "" : "clamped"}>{description}</span>
          <b>{expanded ? "Less" : "More"}</b>
        </Focusable>}
        {tags.length > 0 && <div className="dwb-tags">{tags.slice(0, expanded ? undefined : 5).join(" · ")}</div>}
        {!!data.features?.length && <div className="dwb-features">{data.features.slice(0, expanded ? undefined : 4).join(" · ")}</div>}
        <Focusable flow-children="row" className="dwb-deck-links">
          <DialogButton onClick={() => setShowDeck(v => !v)}>{showDeck ? "Hide Deck checks" : "Deck checks"}</DialogButton>
          <DialogButton onClick={() => openWebUrl("https://www.protondb.com/app/" + game.appId + "?device=steamDeck")}>
            {tier} ↗
          </DialogButton>
        </Focusable>
      </div>
    </div>
    {!game.isComingSoon && <div className="dwb-hltb">
      <div className="dwb-kicker">HowLongToBeat</div>
      {[["Main story", hltb?.mainHours], ["Main + extras", hltb?.mainExtraHours],
        ["Completionist", hltb?.completionistHours]].map(([label, hours]) => (
        <div key={String(label)}>{label}<strong>{formatHltbHours(Number(hours)) || "—"}</strong></div>
      ))}
    </div>}
    {showDeck && <div className="dwb-checks">
      <strong>Valve · {getDeckCompatInfo(data.category ?? game.deckCategory).label}</strong>
      {data.checks?.map(c => <div key={c.text}>{c.passed ? "✓ " : "• "}{c.text}</div>)}
      {!data.checks?.length && <div>No detailed Valve checks available.</div>}
      <small>{data.total ? data.total + " community reports. " : ""}ProtonDB tiers cover Linux overall. Open reports for Deck performance and settings.</small>
    </div>}
  </div>;
}
