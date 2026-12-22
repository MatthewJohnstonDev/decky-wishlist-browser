import React, { useCallback, useEffect, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import { FaExternalLinkAlt, FaSteam, FaThumbsDown, FaThumbsUp } from "react-icons/fa";
import { DetailCache, useDetailData } from "./detailCache";
import { ButtonHint } from "./inputMode";
import { openWebUrl } from "./steamClient";
import { getMetacriticColor, getReviewColor } from "./utils";

export interface SteamReviewSummary {
  label: string | null;
  totalPositive: number;
  totalNegative: number;
  totalReviews: number;
  percentPositive: number | null;
}

export interface SteamReviewItem {
  id: string;
  recommended: boolean;
  text: string;
  createdAt: number;
  playtimeHours: number;
  playtimeAtReviewHours: number | null;
  votesUp: number;
  votesFunny: number;
  earlyAccess: boolean;
  receivedFree: boolean;
  steamDeck: boolean;
}

export interface SteamReviewsResponse {
  status: "ok" | "error";
  summary: SteamReviewSummary | null;
  reviews: SteamReviewItem[];
  cursor: string | null;
  hasMore: boolean;
  message?: string | null;
}

export interface MetacriticReviewSummary {
  score: number | null;
  sentiment: string | null;
  positiveCount: number;
  mixedCount: number;
  negativeCount: number;
  reviewCount: number;
}

export interface MetacriticReviewItem {
  id: string;
  source: string;
  author: string | null;
  score: number | null;
  quote: string;
  date: string | null;
  url: string | null;
  spoiler: boolean;
  platform: string | null;
}

export interface MetacriticReviewsResponse {
  status: "ok" | "unavailable" | "error";
  kind: "critic" | "user";
  pageUrl: string | null;
  summary: MetacriticReviewSummary | null;
  reviews: MetacriticReviewItem[];
  message?: string | null;
}

export interface ReviewSpotlightQuote {
  id: string;
  source: "steam" | "metacritic";
  text: string;
  attribution: string;
  recommended?: boolean;
  score?: number | null;
  scoreColor?: string;
  meta?: string;
}

const SPOTLIGHT_MAX_CHARS = 190;

function clipSpotlightText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= SPOTLIGHT_MAX_CHARS) return clean;
  const slice = clean.slice(0, SPOTLIGHT_MAX_CHARS);
  const boundary = slice.lastIndexOf(" ");
  const cut = boundary > SPOTLIGHT_MAX_CHARS * 0.6 ? slice.slice(0, boundary) : slice;
  return cut.replace(/[,;:\-–—]+$/, "").trimEnd() + "…";
}

function isReadableSpotlightSteamReview(raw: string): boolean {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length < 25) return false;
  if (/(.)\1{5,}/.test(clean)) return false;
  const words = clean.split(" ").filter((w) => /[A-Za-z0-9]/.test(w));
  if (words.length < 5) return false;
  const nonSpace = clean.replace(/\s/g, "");
  const alphaNum = nonSpace.replace(/[^A-Za-z0-9.,!?'":;\-()]/g, "");
  return alphaNum.length / Math.max(1, nonSpace.length) >= 0.72;
}

export function buildSpotlightQuotes(
  steam: SteamReviewsResponse | null | undefined,
  metacritic: MetacriticReviewsResponse | null | undefined,
  maxPerSource = 3
): ReviewSpotlightQuote[] {
  const steamCandidates = (steam?.status === "ok" ? steam.reviews : []).filter((r) =>
    isReadableSpotlightSteamReview(r.text)
  );
  // Prefer concise reviews first so quotes read cleanly without heavy truncation.
  const orderedSteam = [
    ...steamCandidates.filter((r) => r.text.replace(/\s+/g, " ").trim().length <= 260),
    ...steamCandidates.filter((r) => r.text.replace(/\s+/g, " ").trim().length > 260),
  ].slice(0, maxPerSource);

  const steamQuotes: ReviewSpotlightQuote[] = orderedSteam.map((r) => ({
    id: `steam:${r.id}`,
    source: "steam",
    text: clipSpotlightText(r.text),
    attribution: r.recommended ? "Recommended" : "Not Recommended",
    recommended: r.recommended,
    meta: formatHours(r.playtimeHours),
  }));

  const mcQuotes: ReviewSpotlightQuote[] = (metacritic?.status === "ok" ? metacritic.reviews : [])
    .filter((r) => !r.spoiler && r.quote && r.quote.trim().length >= 15)
    .slice(0, maxPerSource)
    .map((r) => ({
      id: `mc:${r.id}`,
      source: "metacritic",
      text: clipSpotlightText(r.quote),
      attribution: r.source,
      score: r.score,
      scoreColor: r.score != null ? getMetacriticColor(r.score) : undefined,
    }));

  const result: ReviewSpotlightQuote[] = [];
  const count = Math.max(steamQuotes.length, mcQuotes.length);
  for (let i = 0; i < count; i += 1) {
    if (steamQuotes[i]) result.push(steamQuotes[i]);
    if (mcQuotes[i]) result.push(mcQuotes[i]);
  }
  return result;
}

type SteamSort = "helpful" | "top" | "recent";
type SteamSentiment = "all" | "positive" | "negative";
type McKind = "critic" | "user";
type McSentiment = "all" | "positive" | "mixed" | "negative";

const STEAM_SORTS: readonly [SteamSort, string][] = [
  ["helpful", "Helpful"],
  ["top", "All-time"],
  ["recent", "Recent"],
];

const STEAM_SENTIMENTS: readonly [SteamSentiment, string][] = [
  ["all", "All"],
  ["positive", "Positive"],
  ["negative", "Negative"],
];

const MC_KINDS: readonly [McKind, string][] = [
  ["critic", "Critics"],
  ["user", "Users"],
];

const MC_SENTIMENTS: readonly [McSentiment, string][] = [
  ["all", "All"],
  ["positive", "Positive"],
  ["mixed", "Mixed"],
  ["negative", "Negative"],
];

const LONG_REVIEW_CHARS = 420;
const LONG_REVIEW_LINES = 6;
const MC_USER_STEP = 15;
const CTRL_BTN = { minWidth: 0, width: "auto", fontSize: "0.95em", padding: ".36em .68em" } as const;

function isLongReview(text: string): boolean {
  if (text.length > LONG_REVIEW_CHARS) return true;
  let breaks = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10 && ++breaks >= LONG_REVIEW_LINES) return true;
  }
  return false;
}

function previewText(text: string): string {
  const lines = text.split("\n");
  const clippedLines = lines.length > LONG_REVIEW_LINES ? lines.slice(0, LONG_REVIEW_LINES).join("\n") : text;
  if (clippedLines.length <= LONG_REVIEW_CHARS) {
    return lines.length > LONG_REVIEW_LINES ? clippedLines.trimEnd() + "…" : clippedLines;
  }
  return clippedLines.slice(0, LONG_REVIEW_CHARS).trimEnd() + "…";
}

function formatEpochDate(sec: number): string {
  if (!sec || sec <= 0) return "";
  return new Date(sec * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatIsoDate(value: string | null): string {
  if (!value) return "";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatHours(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return "";
  return (hours >= 100 ? Math.round(hours).toLocaleString() : hours.toFixed(1)) + " hrs";
}

export function SteamReviewsPanel({
  appId,
  cache,
  reviewPercent,
  reviewCount,
  reviewLabel,
}: {
  appId: number;
  cache: DetailCache<SteamReviewsResponse>;
  reviewPercent?: number | null;
  reviewCount?: number;
  reviewLabel?: string | null;
}) {
  const [sort, setSort] = useState<SteamSort>("helpful");
  const [sentiment, setSentiment] = useState<SteamSentiment>("all");
  const [deckOnly, setDeckOnly] = useState(false);
  const [extraReviews, setExtraReviews] = useState<SteamReviewItem[]>([]);
  const [extraCursor, setExtraCursor] = useState<string | null | undefined>(undefined);
  const [extraHasMore, setExtraHasMore] = useState<boolean | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [retryNonce, setRetryNonce] = useState(0);

  const queryKey = `${appId}:${sort}:${sentiment}:${deckOnly ? 1 : 0}:${retryNonce}`;
  const fetchFirst = useCallback(
    () =>
      call<[number, string, string, boolean, string], SteamReviewsResponse>(
        "get_steam_reviews",
        appId,
        sort,
        sentiment,
        deckOnly,
        ""
      ),
    [appId, sort, sentiment, deckOnly]
  );
  const firstPage = useDetailData(cache, queryKey, fetchFirst, 0);

  useEffect(() => {
    setExtraReviews([]);
    setExtraCursor(undefined);
    setExtraHasMore(undefined);
    setLoadingMore(false);
    setLoadMoreError(null);
    setExpanded(new Set());
  }, [queryKey]);

  const loading = firstPage === undefined;
  const failed = firstPage === null || firstPage?.status === "error";
  const allReviews = firstPage?.reviews ? [...firstPage.reviews, ...extraReviews] : [];
  const nextCursor = extraCursor !== undefined ? extraCursor : (firstPage?.cursor ?? null);
  const hasMore = extraHasMore !== undefined ? extraHasMore : Boolean(firstPage?.hasMore && nextCursor);

  const summary = firstPage?.summary;
  const displayPct = summary?.percentPositive ?? (deckOnly ? null : reviewPercent ?? null);
  const displayLabel = summary?.label ?? (deckOnly ? null : reviewLabel ?? null);
  const displayTotal = summary?.totalReviews ?? (deckOnly ? 0 : reviewCount ?? 0);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleLoadMore = async () => {
    if (loadingMore || !nextCursor) return;
    const expectedKey = queryKey;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await call<[number, string, string, boolean, string], SteamReviewsResponse>(
        "get_steam_reviews",
        appId,
        sort,
        sentiment,
        deckOnly,
        nextCursor
      );
      if (expectedKey !== queryKey) return;
      if (page?.status !== "ok") {
        setLoadMoreError(page?.message || "Could not load more Steam reviews.");
        return;
      }
      setExtraReviews((prev) => {
        const seen = new Set([...(firstPage?.reviews ?? []), ...prev].map((r) => r.id));
        return [...prev, ...page.reviews.filter((r) => !seen.has(r.id))];
      });
      setExtraCursor(page.cursor);
      setExtraHasMore(Boolean(page.hasMore && page.cursor));
    } catch {
      setLoadMoreError("Could not load more Steam reviews.");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Focusable flow-children="column" className="dwb-reviews-panel">
      <div className="dwb-review-summary">
        <FaSteam aria-hidden="true" />
        {displayPct != null ? (
          <strong style={{ color: getReviewColor(displayPct) }}>{displayPct}% positive</strong>
        ) : null}
        {displayLabel && <span>{displayLabel}</span>}
        {summary && summary.totalReviews > 0 ? (
          <small>
            {summary.totalPositive.toLocaleString()} positive · {summary.totalNegative.toLocaleString()} negative
            {deckOnly ? " (Steam Deck)" : ""}
          </small>
        ) : displayTotal > 0 ? (
          <small>{displayTotal.toLocaleString()} reviews</small>
        ) : null}
      </div>

      <Focusable flow-children="row" className="dwb-review-controls">
        {STEAM_SORTS.map(([value, label]) => (
          <DialogButton
            key={value}
            style={CTRL_BTN}
            aria-pressed={sort === value}
            onClick={() => setSort(value)}
          >
            {sort === value && "✓ "}
            {label}
          </DialogButton>
        ))}
        <span style={{ flex: 1 }} />
        {STEAM_SENTIMENTS.map(([value, label]) => (
          <DialogButton
            key={value}
            style={CTRL_BTN}
            aria-pressed={sentiment === value}
            onClick={() => setSentiment(value)}
          >
            {sentiment === value && "✓ "}
            {label}
          </DialogButton>
        ))}
        <DialogButton
          style={CTRL_BTN}
          aria-pressed={deckOnly}
          onClick={() => setDeckOnly((v) => !v)}
        >
          {deckOnly && "✓ "}Steam Deck
        </DialogButton>
      </Focusable>

      {loading ? (
        <p className="dwb-review-status">Loading Steam reviews…</p>
      ) : failed ? (
        <div className="dwb-review-status">
          <p>{firstPage?.message || "Could not load Steam reviews. Try again later."}</p>
          <DialogButton onClick={() => setRetryNonce((n) => n + 1)}>Retry</DialogButton>
        </div>
      ) : allReviews.length === 0 ? (
        <p className="dwb-review-status">
          No matching English Steam reviews found{deckOnly ? " for Steam Deck" : ""}.
        </p>
      ) : (
        <Focusable flow-children="column" className="dwb-review-list">
          {allReviews.map((review) => {
            const expandable = isLongReview(review.text);
            const isOpen = expanded.has(review.id);
            const body = expandable && !isOpen ? previewText(review.text) : review.text;
            const totalHrs = formatHours(review.playtimeHours);
            const atReviewHrs =
              review.playtimeAtReviewHours != null &&
              Math.abs(review.playtimeHours - review.playtimeAtReviewHours) >= 1
                ? formatHours(review.playtimeAtReviewHours)
                : "";
            const date = formatEpochDate(review.createdAt);

            return (
              <Focusable
                key={review.id}
                tabIndex={-1}
                className="dwb-review-card"
                focusClassName="dwb-highlight"
                data-interactive={expandable || undefined}
                onActivate={() => {
                  if (expandable) toggleExpand(review.id);
                }}
                onClick={expandable ? () => toggleExpand(review.id) : undefined}
                onOKActionDescription={expandable ? (isOpen ? "Show less" : "Show full review") : undefined}
              >
                <div className="dwb-review-head">
                  <span
                    className="dwb-review-verdict"
                    data-positive={review.recommended}
                  >
                    {review.recommended ? <FaThumbsUp aria-hidden="true" /> : <FaThumbsDown aria-hidden="true" />}
                    <strong>{review.recommended ? "Recommended" : "Not Recommended"}</strong>
                  </span>
                  {totalHrs && (
                    <span className="dwb-review-hours">
                      {totalHrs} on record{atReviewHrs ? ` (${atReviewHrs} at review)` : ""}
                    </span>
                  )}
                  {review.steamDeck && <span className="dwb-review-tag">Steam Deck</span>}
                  {review.earlyAccess && <span className="dwb-review-tag">Early Access</span>}
                  {review.receivedFree && <span className="dwb-review-tag">Free copy</span>}
                  {date && <small className="dwb-review-date">{date}</small>}
                </div>
                <div className="dwb-review-body">{body}</div>
                {(expandable || review.votesUp > 0 || review.votesFunny > 0) && (
                  <div className="dwb-review-foot">
                    <span>
                      {review.votesUp > 0 && `${review.votesUp.toLocaleString()} found helpful`}
                      {review.votesUp > 0 && review.votesFunny > 0 && " · "}
                      {review.votesFunny > 0 && `${review.votesFunny.toLocaleString()} funny`}
                    </span>
                    {expandable && (
                      <span className="dwb-review-more">{isOpen ? "Show less" : "Show full review"}</span>
                    )}
                  </div>
                )}
              </Focusable>
            );
          })}
        </Focusable>
      )}

      {loadMoreError && <p className="dwb-review-status">{loadMoreError}</p>}

      <Focusable flow-children="row" className="dwb-review-controls">
        {hasMore && (
          <DialogButton disabled={loadingMore} onClick={() => void handleLoadMore()}>
            {loadingMore ? "Loading more…" : "Load more reviews"}
          </DialogButton>
        )}
        <DialogButton onClick={() => openWebUrl(`https://steamcommunity.com/app/${appId}/reviews/`)}>
          Open all on Steam <FaExternalLinkAlt size="0.8em" style={{ marginLeft: 4 }} />
        </DialogButton>
      </Focusable>
    </Focusable>
  );
}

export function MetacriticReviewsPanel({
  appId,
  mcScore,
  mcUrl,
  cache,
}: {
  appId: number;
  mcScore?: number | null;
  mcUrl?: string | null;
  cache: DetailCache<MetacriticReviewsResponse>;
}) {
  const [kind, setKind] = useState<McKind>("critic");
  const [sentiment, setSentiment] = useState<McSentiment>("all");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(() => new Set());
  const [displayLimit, setDisplayLimit] = useState(MC_USER_STEP);
  const [retryNonce, setRetryNonce] = useState(0);

  const queryKey = `${appId}:${mcUrl || ""}:${kind}:${sentiment}:${retryNonce}`;
  const fetchMc = useCallback(
    () =>
      call<[number, string, string, string], MetacriticReviewsResponse>(
        "get_metacritic_reviews",
        appId,
        mcUrl || "",
        kind,
        sentiment
      ),
    [appId, mcUrl, kind, sentiment]
  );
  const response = useDetailData(cache, queryKey, fetchMc, 0);

  useEffect(() => {
    setExpanded(new Set());
    setRevealedSpoilers(new Set());
    setDisplayLimit(MC_USER_STEP);
  }, [queryKey]);

  const loading = response === undefined;
  const failed = response === null || response?.status === "error";
  const unavailable = response?.status === "unavailable";
  const summary = response?.summary;
  const reviews = response?.reviews ?? [];
  const visibleReviews = reviews.slice(0, displayLimit);
  const pageUrl = response?.pageUrl || mcUrl || null;

  const badgeScore = summary?.score ?? (kind === "critic" ? mcScore ?? null : null);
  const badgeColorScore =
    badgeScore == null ? null : kind === "user" ? Math.round(badgeScore * 10) : badgeScore;

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Focusable flow-children="column" className="dwb-reviews-panel">
      <div className="dwb-review-summary">
        {badgeScore != null && (
          <strong
            className="dwb-mc-pill"
            style={{ backgroundColor: getMetacriticColor(badgeColorScore) }}
          >
            {badgeScore}
          </strong>
        )}
        <strong>{kind === "critic" ? "Metascore" : "User Score"}</strong>
        {summary?.sentiment && <span>{summary.sentiment}</span>}
        {summary && summary.reviewCount > 0 && (
          <small>
            {summary.positiveCount.toLocaleString()} positive · {summary.mixedCount.toLocaleString()} mixed ·{" "}
            {summary.negativeCount.toLocaleString()} negative ({summary.reviewCount.toLocaleString()} total)
          </small>
        )}
      </div>

      <Focusable flow-children="row" className="dwb-review-controls">
        {MC_KINDS.map(([value, label]) => (
          <DialogButton
            key={value}
            style={CTRL_BTN}
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {kind === value && "✓ "}
            {label}
          </DialogButton>
        ))}
        <span style={{ flex: 1 }} />
        {MC_SENTIMENTS.map(([value, label]) => (
          <DialogButton
            key={value}
            style={CTRL_BTN}
            aria-pressed={sentiment === value}
            onClick={() => setSentiment(value)}
          >
            {sentiment === value && "✓ "}
            {label}
          </DialogButton>
        ))}
      </Focusable>

      {loading ? (
        <p className="dwb-review-status">Loading Metacritic reviews…</p>
      ) : unavailable ? (
        <p className="dwb-review-status">
          {response.message || "No Metacritic page is listed on Steam for this game."}
        </p>
      ) : failed ? (
        <div className="dwb-review-status">
          <p>{response?.message || "Could not load Metacritic reviews. Try again later."}</p>
          <DialogButton onClick={() => setRetryNonce((n) => n + 1)}>Retry</DialogButton>
        </div>
      ) : reviews.length === 0 ? (
        <p className="dwb-review-status">
          No {sentiment === "all" ? "" : sentiment + " "}
          {kind === "critic" ? "critic" : "user"} reviews available for PC.
        </p>
      ) : (
        <Focusable flow-children="column" className="dwb-review-list">
          {visibleReviews.map((review) => {
            const hiddenSpoiler = review.spoiler && !revealedSpoilers.has(review.id);
            const expandable = !hiddenSpoiler && isLongReview(review.quote);
            const isOpen = expanded.has(review.id);
            const body = hiddenSpoiler
              ? "Spoiler warning — select to reveal this user review."
              : expandable && !isOpen
                ? previewText(review.quote)
                : review.quote;
            const colorScore =
              review.score == null ? null : kind === "user" ? Math.round(review.score * 10) : review.score;
            const date = formatIsoDate(review.date);

            const handleActivate = () => {
              if (hiddenSpoiler) {
                toggleSet(setRevealedSpoilers, review.id);
              } else if (expandable) {
                toggleSet(setExpanded, review.id);
              } else if (review.url) {
                openWebUrl(review.url);
              }
            };
            const article = expandable && review.url ? review.url : null;
            const openArticle = article ? () => openWebUrl(article) : undefined;
            const hasAction = hiddenSpoiler || expandable || Boolean(review.url);
            const okDesc = hiddenSpoiler
              ? "Reveal spoiler"
              : expandable
                ? isOpen
                  ? "Show less"
                  : article ? "Expand excerpt" : "Show full review"
                : review.url
                  ? "Read full review"
                  : undefined;

            return (
              <div key={review.id} className="dwb-critic">
                <Focusable
                  tabIndex={-1}
                  className="dwb-review-card"
                  focusClassName="dwb-highlight"
                  data-interactive={hasAction || undefined}
                  onActivate={() => {
                    if (hasAction) handleActivate();
                  }}
                  onClick={hasAction ? handleActivate : undefined}
                  onOKActionDescription={okDesc}
                  onSecondaryActionDescription={openArticle ? "Open article" : undefined}
                  onSecondaryButton={openArticle}
                >
                  <div className="dwb-review-head">
                    {review.score != null && (
                      <strong
                        className="dwb-mc-pill"
                        style={{ backgroundColor: getMetacriticColor(colorScore) }}
                      >
                        {review.score}
                      </strong>
                    )}
                    <strong className="dwb-review-source">{review.source}</strong>
                    {review.author && <span className="dwb-review-hours">by {review.author}</span>}
                    {review.spoiler && <span className="dwb-review-tag">Spoiler</span>}
                    {date && <small className="dwb-review-date">{date}</small>}
                  </div>
                  <div className={hiddenSpoiler ? "dwb-review-body is-spoiler" : "dwb-review-body"}>
                    {body}
                  </div>
                  {(expandable || review.url) && !hiddenSpoiler && (
                    <div className="dwb-review-foot">
                      <span className="dwb-review-more">{okDesc}
                        {!expandable && <FaExternalLinkAlt size="0.78em" />}
                      </span>
                    </div>
                  )}
                </Focusable>
                {openArticle && <DialogButton className="dwb-open-article"
                  onClick={openArticle} onOKActionDescription="Open article">
                  <ButtonHint button="X" className="dwb-article-hint" /> Open article <FaExternalLinkAlt size="0.78em" />
                </DialogButton>}
              </div>
            );
          })}
        </Focusable>
      )}

      <Focusable flow-children="row" className="dwb-review-controls">
        {reviews.length > visibleReviews.length && (
          <DialogButton onClick={() => setDisplayLimit((n) => n + MC_USER_STEP)}>
            Show more reviews ({visibleReviews.length} of {reviews.length})
          </DialogButton>
        )}
        {pageUrl && (
          <DialogButton onClick={() => openWebUrl(pageUrl)}>
            Open on Metacritic <FaExternalLinkAlt size="0.8em" style={{ marginLeft: 4 }} />
          </DialogButton>
        )}
      </Focusable>
    </Focusable>
  );
}
