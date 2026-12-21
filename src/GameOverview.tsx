import { focusGamepadElement } from "./gamepadFocus";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import type { MediaPlayerClass } from "dashjs";
import { FaCloud, FaTrophy, FaGamepad, FaUsers, FaUser, FaGlobe, FaTools, FaRegClock, FaCheckCircle, FaTv, FaExpand, FaCompress, FaPlay, FaPause, FaVolumeMute, FaVolumeUp, FaSteam, FaThumbsUp, FaThumbsDown, FaChevronLeft, FaChevronRight } from "react-icons/fa";
import { SiProtondb } from "react-icons/si";
import { DeckCompatIcon } from "./DeckCompatIcon";
import { ButtonHint } from "./inputMode";
import type { WishlistGame, HltbData } from "./types";
import { formatHltbHours, getDeckCompatInfo } from "./utils";
import { openWebUrl } from "./steamClient";
import { DetailCache, useDetailData } from "./detailCache";
import { buildSpotlightQuotes, type MetacriticReviewsResponse, type SteamReviewsResponse } from "./GameReviews";

interface Trailer { name: string; poster?: string; sources: string[] }
export interface Profile {
  description?: string;
  trailers?: Trailer[];
  screenshots?: string[];
  thumbnails?: string[];
  genres?: string[];
  tags?: string[];
  features?: string[];
  category?: number;
  checks?: {text: string; passed: boolean}[];
  tier?: string;
  total?: number;
}
export interface MediaControls {
  step: (direction: -1 | 1) => void;
  togglePlayback: () => void;
}

interface Props {
  mediaRef: React.Ref<MediaControls>;
  onPlayAction: (action?: string) => void;
  facts: React.ReactNode;
  release: string;
  game: WishlistGame;
  country: string;
  profiles: DetailCache<Profile>;
  nextId?: number;
  previousId?: number;
  hltb: HltbData | null;
  cinema: boolean;
  toggleCinema: () => void;
  autoplay: boolean;
  sound: boolean;
  toggleSound: () => void;
  steamReviews?: DetailCache<SteamReviewsResponse>;
  mcReviews?: DetailCache<MetacriticReviewsResponse>;
  mcScore?: number | null;
  mcUrl?: string | null;
  onOpenReviews?: (source: "steam" | "metacritic") => void;
}

type Source = "media" | "deck" | "tags" | "proton";

function fetchProfile(id: number, country: string, source: Source) {
  return call<[number, string, string], Profile>("get_game_profile", id, country, source);
}

function useSource({ profiles, game: { appId }, country }: Props, source: Source, enabled = true, delay = 0) {
  const fetch = useCallback(() => fetchProfile(appId, country, source), [appId, country, source]);
  return useDetailData(profiles, enabled ? `${country}:${appId}:${source}` : null, fetch, delay);
}

function useProfile(props: Props, showDeck: boolean) {
  const { profiles, country, nextId, previousId } = props;
  // Coalesce rapid jumps if prior lookups are still occupying the Steam pool.
  // Warm and already in-flight listings always bypass the delay.
  const media = useSource(props, "media", true, profiles.inFlight >= 3 ? 100 : 0);
  const proton = useSource(props, "proton", true, 300);
  const tags = useSource(props, "tags", !props.game.tags?.length, 300);
  const deck = useSource(props, "deck", showDeck);
  const cachedDeck = showDeck ? deck : profiles.peek(country + ":" + props.game.appId + ":deck");

  // Only warm the adjacent Steam listings, never the video streams. Wait
  // until the current listing has arrived and stop on the next navigation.
  useEffect(() => {
    if (!media || (!previousId && !nextId)) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      for (const id of [nextId, previousId]) {
        if (!active || !id) continue;
        await profiles.load(`${country}:${id}:media`, () => fetchProfile(id, country, "media"))
          .catch(() => {});
      }
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [media, profiles, country, nextId, previousId]);
  return { data: { ...media, ...tags, ...proton, ...cachedDeck }, checkingProton: proton === undefined, loading: media === undefined,
    checkingDeck: showDeck && deck === undefined };
}

// Steam lists each trailer as DASH in H.264 and AV1, plus HLS. Its browser can lack one of the DASH
// codecs (Steam's client build in late 2026 reports no H.264 for MediaSource), and dash.js then
// drops the video and plays only the sound.
const DASH_CODECS = { h264: 'video/mp4; codecs="avc1.640029"', av1: 'video/mp4; codecs="av01.0.08M.08"' };

/** Move DASH sources whose video this browser says it can't decode to the end, keeping the order otherwise. */
export function orderTrailerSources(
  sources: string[],
  mediaSource: { isTypeSupported?: (type: string) => boolean } | undefined = window.MediaSource,
): string[] {
  const unsupported = (url: string) => {
    let path: string;
    try { path = new URL(url).pathname; } catch { return false; }
    if (!path.endsWith(".mpd") || typeof mediaSource?.isTypeSupported !== "function") return false;
    return !mediaSource.isTypeSupported(/av1/i.test(path) ? DASH_CODECS.av1 : DASH_CODECS.h264);
  };
  return [...sources.filter(url => !unsupported(url)), ...sources.filter(unsupported)];
}

function TrailerVideo({ movie, muted, playing, onPlaying, onFailure }: {
  movie: Trailer; muted: boolean; playing: boolean;
  onPlaying: (state: boolean) => void; onFailure: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState(0);
  const sources = useMemo(() => orderTrailerSources(movie.sources), [movie.sources]);
  const src = sources[source];
  const [ready, setReady] = useState(false);
  // Keep the user's play/pause choice separate from temporary scroll pauses.
  // The viewport observer also accounts for clipping by the inner Details scroller.
  const [inView, setInView] = useState(() => !window.IntersectionObserver);
  useEffect(() => {
    const video = ref.current;
    if (!video || !window.IntersectionObserver) return;
    const observer = new window.IntersectionObserver(entries => {
      const last = entries[entries.length - 1];
      setInView(last.isIntersecting && last.intersectionRatio >= .5);
    }, { threshold: .5 });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);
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
    // Try a fallback sooner when the first source stalls.
    const timer = window.setTimeout(fail, source + 1 < sources.length ? 6000 : 15000);
    const loaded = () => {
      if (!active) return;
      // Sound without a picture means the browser couldn't decode this format's video. Try the next.
      if (video.videoWidth === 0 && video.videoHeight === 0) { fail(); return; }
      window.clearTimeout(timer);
      setReady(true);
    };
    video.addEventListener("error", fail);
    video.addEventListener("loadeddata", loaded);
    video.addEventListener("canplay", loaded);
    try {
      const path = new URL(src).pathname;
      if (path.endsWith(".mpd")) {
        if (!window.MediaSource) fail();
        else {
          void import("dashjs").then(({ MediaPlayer }) => {
            // The user may have changed games or the fallback timer may have fired.
            if (!active) return;
            player = MediaPlayer().create();
            player.updateSettings({ streaming: {
              abr: { initialBitrate: { video: 650 }, limitBitrateByPortal: true },
              buffer: { bufferTimeDefault: 8, bufferTimeAtTopQuality: 12, bufferToKeep: 6 },
            } });
            player.on(MediaPlayer.events.ERROR, fail);
            player.initialize(video, src, false);
          }).catch(fail);
        }
      } else if (path.endsWith(".m3u8") && !video.canPlayType("application/vnd.apple.mpegurl")) fail();
      else video.src = src;
    } catch { fail(); }
    return () => {
      active = false;
      window.clearTimeout(timer);
      video.removeEventListener("error", fail);
      video.removeEventListener("loadeddata", loaded);
      video.removeEventListener("canplay", loaded);
      video.pause();
      player?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src, source, sources.length]);
  useEffect(() => {
    const video = ref.current;
    if (!video || !ready) return;
    if (!playing || !inView || document.hidden) { video.pause(); return; }
    let active = true;
    video.play().catch(err => {
      if (!active) return;
      if (err.name === "NotSupportedError") { setReady(false); setSource(n => n + 1); }
      else onPlaying(false);
    });
    return () => { active = false; };
  }, [playing, ready, inView, onPlaying]);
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

function Gallery({ data, game, mediaRef, onPlayAction, cinema, toggleCinema, autoplay, sound, toggleSound }: Props & {data: Profile}) {
  const movies = data.trailers ?? [];
  const shots = data.screenshots ?? [];
  const total = movies.length + shots.length;
  const [index, setIndex] = useState(0);
  const [started, setStarted] = useState(autoplay);
  const [playing, setPlaying] = useState(autoplay);
  const muted = !sound;
  const [error, setError] = useState(false);
  const active = movies[index];
  const rail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = rail.current;
    const selected = row?.querySelector<HTMLElement>("[aria-current=true]");
    if (!row || !selected) return;
    row.scrollTo({
      left: selected.offsetLeft + (selected.offsetWidth - row.clientWidth) / 2,
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [index, total, cinema]);
  const image = error && shots.length ? shots[0] : active?.poster || shots[index - movies.length] || shots[0];
  const move = (next: number, explicit = false) => {
    const target = (next + total) % total;
    const start = !!movies[target] && (explicit || autoplay);
    setIndex(target);
    setStarted(start);
    setPlaying(start);
    setError(false);
  };
  const play = () => {
    if (!active) { toggleCinema(); return; }
    if (error) { setError(false); setStarted(true); setPlaying(true); return; }
    setStarted(true);
    setPlaying(!playing);
  };
  useEffect(() => {
    setPlaying(autoplay);
    if (autoplay) setStarted(true);
  }, [autoplay]);
  const action = active ? (playing ? "Pause trailer" : "Play trailer") : undefined;
  useLayoutEffect(() => {
    onPlayAction?.(action);
    return () => onPlayAction?.(undefined);
  }, [action, onPlayAction]);
  React.useImperativeHandle(mediaRef, () => ({
    step(direction) {
      if (total < 2) return;
      const next = (index + direction + total) % total;
      const row = rail.current;
      const focused = row?.parentElement?.querySelector(".gpfocus, .dwb-highlight, :focus");
      move(next);
      // Keep the focus ring on the new thumbnail without pulling focus from the rest of Details.
      if (row && focused && (row.contains(focused) || (!movies[next] && focused.matches(".dwb-trailer-control")))) {
        focusGamepadElement(null, row.children[next] as HTMLElement);
      }
    },
    togglePlayback() { if (active) play(); },
  }));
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
      {total > 1 && <DialogButton onClick={() => move(index - 1)} aria-label="Previous media">
        <ButtonHint button="LT" className="dwb-bumper" label="Previous media" pointer={<FaChevronLeft className="dwb-nav-glyph" aria-hidden="true" />} />
      </DialogButton>}
      {active && <DialogButton className="dwb-trailer-control" onClick={play} aria-label={playing ? "Pause" : "Play trailer"}>
        {playing ? <FaPause /> : <FaPlay />}
      </DialogButton>}
      <div className="dwb-media-strip" ref={rail}>
        {Array.from({ length: total }, (_, i) => {
          const movie = movies[i];
          const shot = i - movies.length;
          const label = movie ? "Trailer " + (i + 1) + " · " + movie.name : "Screenshot " + (shot + 1);
          const preview = movie ? movie.poster || game.headerImage : data.thumbnails?.[shot] || shots[shot];
          const previewOnFocus = () => {
            // Returning to the current thumbnail should preserve paused or manually started playback.
            if (i !== index) move(i);
          };
          return <DialogButton key={i} className="dwb-media-thumb" aria-label={label}
            aria-current={i === index} onOKActionDescription={movie ? "Play trailer" : "View screenshot"}
            onGamepadFocus={previewOnFocus}
            onClick={() => move(i, true)}>
            <img loading="lazy" decoding="async" src={preview} alt="" />
            {movie && <FaPlay aria-hidden="true" />}
          </DialogButton>;
        })}
      </div>
      {active && <DialogButton className="dwb-trailer-control" aria-label={muted ? "Unmute" : "Mute"} onClick={toggleSound}>
        {muted ? <FaVolumeMute /> : <FaVolumeUp />}
      </DialogButton>}
      <DialogButton className="dwb-expand" aria-label={cinema ? "Exit fullscreen" : "Fullscreen"} onClick={toggleCinema}>
        {cinema ? <FaCompress /> : <FaExpand />}
      </DialogButton>
      {total > 1 && <DialogButton onClick={() => move(index + 1)} aria-label="Next media">
        <ButtonHint button="RT" className="dwb-bumper" label="Next media" pointer={<FaChevronRight className="dwb-nav-glyph" aria-hidden="true" />} />
      </DialogButton>}
    </Focusable>
  </div>;
}

// Measure the full text independently of its clipping box. The toggle only
// costs a line once the description actually exceeds the available space.
function useDescriptionFit(description: string | undefined, expanded: boolean) {
  const space = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ limit: number | null; spareLines: number }>({ limit: null, spareLines: 0 });
  useLayoutEffect(() => {
    const area = space.current;
    const text = copy.current;
    if (!area || !text || expanded) return;
    const measure = () => {
      const available = area.getBoundingClientRect().height;
      if (!available) return; // Hidden during fullscreen playback.
      const height = text.getBoundingClientRect().height;
      const line = parseFloat(window.getComputedStyle(text).lineHeight) || 20;
      if (height <= available + 0.5) {
        setFit({ limit: null, spareLines: Math.max(0, (available - height) / line) });
      } else {
        setFit({ limit: line * Math.max(1, Math.floor((available + 0.5) / line) - 1), spareLines: 0 });
      }
    };
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(area);
    observer.observe(text);
    return () => observer.disconnect();
  }, [description, expanded]);
  return { space, copy, limit: fit.limit, spareLines: fit.spareLines };
}

function ReviewSpotlight({
  appId,
  steamReviews,
  mcReviews,
  mcScore,
  mcUrl,
  spareLines,
  onOpenReviews,
}: {
  appId: number;
  steamReviews?: DetailCache<SteamReviewsResponse>;
  mcReviews?: DetailCache<MetacriticReviewsResponse>;
  mcScore?: number | null;
  mcUrl?: string | null;
  spareLines: number;
  onOpenReviews?: (source: "steam" | "metacritic") => void;
}) {
  const [fallbackSteamCache] = useState(() => new DetailCache<SteamReviewsResponse>(2, 180_000, r => r.status === "ok"));
  const [fallbackMcCache] = useState(() => new DetailCache<MetacriticReviewsResponse>(2, 300_000, r => r.status !== "error"));
  const fetchSteam = useCallback(
    () => call<[number, string, string, boolean, string], SteamReviewsResponse>("get_steam_reviews", appId, "helpful", "all", false, ""),
    [appId]
  );
  const fetchMc = useCallback(
    () => call<[number, string, string, string], MetacriticReviewsResponse>("get_metacritic_reviews", appId, mcUrl || "", "critic", "all"),
    [appId, mcUrl]
  );
  const steamResp = useDetailData(
    steamReviews ?? fallbackSteamCache,
    steamReviews ? `${appId}:helpful:all:0:0` : null,
    fetchSteam,
    700
  );
  const mcResp = useDetailData(
    mcReviews ?? fallbackMcCache,
    mcReviews && (mcUrl || mcScore != null) ? `${appId}:${mcUrl || ""}:critic:all:0` : null,
    fetchMc,
    850
  );

  const quotes = useMemo(
    () => (typeof buildSpotlightQuotes === "function" ? buildSpotlightQuotes(steamResp, mcResp) : []),
    [steamResp, mcResp]
  );
  const [quoteIndex, setQuoteIndex] = useState(0);
  useEffect(() => {
    setQuoteIndex(0);
  }, [appId]);

  useEffect(() => {
    if (quotes.length <= 1 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setQuoteIndex(i => (i + 1) % quotes.length);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [quotes.length]);

  if (!quotes.length) return null;
  const activeIndex = quoteIndex % quotes.length;
  const active = quotes[activeIndex];
  const clampLines = spareLines >= 6.2 ? 3 : 2;

  return (
    <div
      className="dwb-review-spotlight"
      style={{ "--spotlight-lines": clampLines } as React.CSSProperties}
      onClick={onOpenReviews ? () => onOpenReviews(active.source) : undefined}
      title={active.source === "metacritic" ? "Open Metacritic reviews" : "Open Steam reviews"}
    >
      <div key={active.id} className="dwb-spotlight-slide">
        <div className="dwb-spotlight-head">
          {active.source === "steam" ? (
            <>
              <FaSteam aria-hidden="true" />
              <span className="dwb-spotlight-verdict" data-positive={active.recommended}>
                {active.recommended ? <FaThumbsUp aria-hidden="true" /> : <FaThumbsDown aria-hidden="true" />}
                <strong>{active.attribution}</strong>
              </span>
              {active.meta && <small>{active.meta}</small>}
            </>
          ) : (
            <>
              {active.score != null && (
                <strong className="dwb-mc-pill dwb-spotlight-mc" style={{ backgroundColor: active.scoreColor }}>
                  {active.score}
                </strong>
              )}
              <strong className="dwb-spotlight-outlet">{active.attribution}</strong>
              <small>Metacritic</small>
            </>
          )}
          {quotes.length > 1 && (
            <span className="dwb-spotlight-dots" aria-hidden="true">
              {quotes.map((q, i) => (
                <i key={q.id} className={i === activeIndex ? "is-active" : undefined} />
              ))}
            </span>
          )}
        </div>
        <p className="dwb-spotlight-quote">&ldquo;{active.text}&rdquo;</p>
      </div>
    </div>
  );
}

function featureIcon(label: string) {
  if (/achievement/i.test(label)) return FaTrophy;
  if (/cloud/i.test(label)) return FaCloud;
  if (/controller|gamepad/i.test(label)) return FaGamepad;
  if (/workshop/i.test(label)) return FaTools;
  if (/remote play/i.test(label)) return FaTv;
  if (/single.player/i.test(label)) return FaUser;
  if (/online/i.test(label)) return FaGlobe;
  if (/multi.player|co.op|pvp/i.test(label)) return FaUsers;
  return FaCheckCircle;
}

const protonColours: Record<string, string> = {
  Native: "#70da9d", Platinum: "#b6e4ff", Gold: "#ffd266", Silver: "#cdd5e1",
  Bronze: "#efa778", Borked: "#ff8585",
};

export const GameOverview = React.memo(function GameOverview(props: Props) {
  const { game, hltb } = props;
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showDeck, setShowDeck] = useState(false);
  const { data, loading, checkingProton, checkingDeck } = useProfile(props, showDeck);
  const box = useRef<HTMLDivElement>(null);
  const hasMedia = !!(data.trailers?.length || data.screenshots?.length);
  const description = data.description || game.shortDescription;
  const { space, copy, limit, spareLines } = useDescriptionFit(description, expanded);
  const showSpotlight = !expanded && !game.isComingSoon && limit === null && spareLines >= 4.5 &&
    Boolean(props.steamReviews || props.mcReviews);
  const clip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = clip.current;
    if (!expanded || !box?.animate || limit === null || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const animation = box.animate([{ maxHeight: limit + "px" }, { maxHeight: box.scrollHeight + "px" }],
      { duration: 200, easing: "ease-out" });
    return () => animation.cancel();
  }, [expanded, limit, description]);
  const tags = [...new Set([...(data.genres ?? []), ...(game.tags ?? []), ...(data.tags ?? [])])];
  const publisher = game.publishers?.join(", ");
  const studio = publisher || game.developers?.join(", ");
  const features = data.features ?? [];
  const moreTags = tags.length > 5 || features.length > 4;
  const category = data.category ?? game.deckCategory;
  const deck = getDeckCompatInfo(category);
  const tier = data.tier || (checkingProton ? "…" : "Unrated");
  const deckAction = showDeck ? "Hide Deck checks" : "Show Deck checks";
  useEffect(() => {
    if (showAll) box.current?.querySelector(".dwb-game-info")?.scrollIntoView({ block: "nearest" });
  }, [showAll]);
  useEffect(() => {
    if (showDeck && !checkingDeck) box.current?.querySelector(".dwb-checks")?.scrollIntoView({ block: "nearest" });
  }, [showDeck, checkingDeck]);
  useEffect(() => {
    if (!props.cinema) return;
    const target = box.current?.querySelector<HTMLElement>(".dwb-expand");
    if (target) focusGamepadElement(null, target);
  }, [props.cinema]);
  return <div className="dwb-overview" ref={box}>
    <div className="dwb-showcase">
      {hasMedia ? <Gallery {...props} data={data} /> :
        <div className="dwb-gallery">
          <div className="dwb-media-loading">
            {game.headerImage && <img src={game.headerImage} alt="" />}
            {loading && <span className="dwb-play">Loading media…</span>}
            {!loading && !game.headerImage && "No media available"}
          </div>
        </div>}
      <div className={expanded ? "dwb-synopsis is-expanded" : "dwb-synopsis"}>
        {description && <>
          <div className="dwb-kicker">About this game</div>
          <div ref={space} className="dwb-description">
            <div ref={clip} className="dwb-copy-clip" style={{ maxHeight: expanded ? undefined : limit ?? undefined }}>
              <span ref={copy}>{description}</span>
            </div>
            {(expanded || limit !== null) && <Focusable className="dwb-about" focusClassName="dwb-highlight"
              onActivate={() => setExpanded(v => !v)} onClick={() => setExpanded(v => !v)}
              onOKActionDescription={expanded ? "Collapse" : "Read more"}>
              {expanded ? "Show less" : "Read more"}
            </Focusable>}
            {showSpotlight && (
              <ReviewSpotlight
                appId={game.appId}
                steamReviews={props.steamReviews}
                mcReviews={props.mcReviews}
                mcScore={props.mcScore}
                mcUrl={props.mcUrl}
                spareLines={spareLines}
                onOpenReviews={props.onOpenReviews}
              />
            )}
          </div>
        </>}
        {props.facts}
        {!game.isComingSoon && <div className="dwb-hltb">
          <div className="dwb-kicker">HowLongToBeat</div>
          {[["Main story", hltb?.mainHours], ["Main + extras", hltb?.mainExtraHours],
            ["Completionist", hltb?.completionistHours]].map(([label, hours]) => (
            <div key={String(label)}>{label}<strong><FaRegClock aria-hidden="true" /> {formatHltbHours(Number(hours)) || "—"}</strong></div>
          ))}
        </div>}
        <Focusable flow-children="row" className="dwb-deck-links">
          <DialogButton aria-expanded={showDeck} aria-label={deck.label + ". " + deckAction}
            onOKActionDescription={deckAction} onClick={() => setShowDeck(v => !v)}
            style={{ "--status": deck.color } as React.CSSProperties}>
            <DeckCompatIcon category={category} size={18} /> {deck.shortLabel}
          </DialogButton>
          <DialogButton aria-label={"ProtonDB " + tier + ". Open Steam Deck reports"} onOKActionDescription="Open ProtonDB reports"
            style={{ "--status": protonColours[tier] ?? "#a4b3c4" } as React.CSSProperties}
            onClick={() => openWebUrl("https://www.protondb.com/app/" + game.appId + "?device=steamDeck")}>
            <SiProtondb aria-hidden="true" /> {tier}
          </DialogButton>
        </Focusable>
      </div>
    </div>
    {(studio || props.release || tags.length > 0 || features.length > 0) &&
      <div className="dwb-game-info">
        {(studio || props.release) && <dl>
          {studio && <><dt>{publisher ? "Publisher" : "Developer"}</dt><dd>{studio}</dd></>}
          {props.release && <><dt>Release date</dt><dd>{props.release}</dd></>}
        </dl>}
        {(tags.length > 0 || features.length > 0) && <dl>
          {tags.length > 0 && <><dt>Genres &amp; tags</dt>
            <dd className="dwb-tags">{tags.slice(0, showAll ? undefined : 5).map(tag => <span key={tag}>{tag}</span>)}</dd></>}
          {features.length > 0 && <><dt>Features</dt>
            <dd className="dwb-features">{features.slice(0, showAll ? undefined : 4).map(feature => {
              const Icon = featureIcon(feature);
              return <span key={feature}><Icon aria-hidden="true" /> {feature}</span>;
            })}</dd></>}
        </dl>}
        {moreTags && <DialogButton aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? "Show less" : "Show all"}
        </DialogButton>}
      </div>}
    {showDeck && <div className="dwb-checks">
      <strong>Valve · {deck.label}</strong>
      {data.checks?.map(c => <div key={c.text}>{c.passed ? "✓ " : "• "}{c.text}</div>)}
      {!data.checks?.length && <div>{checkingDeck ? "Loading Deck checks…" : "No detailed Valve checks available."}</div>}
      <small>{data.total ? data.total + " community reports. " : ""}ProtonDB tiers cover Linux overall. Open reports for Deck performance and settings.</small>
    </div>}
  </div>;
});
