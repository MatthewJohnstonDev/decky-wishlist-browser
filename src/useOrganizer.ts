import { useCallback, useEffect, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import { useSessionField } from "./browserSession";
import { readOrganizer, storageKey, type Organizer } from "./collections";
import { titleKey, updateFeedback } from "./discovery";
import { detectCurrentSteamId } from "./steamClient";
import type { WishlistGame } from "./types";
import { readDocument, writeDocument } from "./userData";
import { clearSingleFilter } from "./utils";

export function useOrganizer(account: string) {
  const [organizer, setOrganizer] = useState<Organizer>({ groups: [], presets: [] });
  const revision = useRef(0);
  const [, setFilters] = useSessionField("filters");
  useEffect(() => {
    if (!account) return;
    let active = true;
    void readDocument(account, "organizer", () => readOrganizer(storageKey(account), true)).then(doc => {
      if (!active || account !== detectCurrentSteamId()) return;
      revision.current = doc.revision;
      void call<[string, string], unknown>("backups", account, "weekly").catch(() => {});
      setOrganizer(doc.data);
      setFilters(prev => prev.collectionId && !doc.data.groups.some(g => g.id === prev.collectionId)
        ? clearSingleFilter(prev, "collectionId") : prev);
    }).catch(() => {
      if (active) toaster.toast({ title: "Collections unavailable", body: "Reopen the browser to retry." });
    });
    return () => { active = false; };
  }, [account]);
  const saveOrganizer = useCallback(async (next: Organizer) => {
    if (!revision.current || account !== detectCurrentSteamId()) throw new Error("Collections unavailable");
    revision.current = await writeDocument(account, "organizer", revision.current, next);
    if (account !== detectCurrentSteamId()) throw new Error("Steam account changed");
    setOrganizer(next);
    setFilters(prev => prev.collectionId && !next.groups.some(g => g.id === prev.collectionId)
      ? clearSingleFilter(prev, "collectionId") : prev);
  }, [account]);

  const rateMatch = useCallback(async (game: WishlistGame, direction: 1 | -1 | 0) => {
    if (!account || account !== detectCurrentSteamId()) return false;
    try {
      await saveOrganizer({ ...organizer, feedback: updateFeedback(organizer.feedback, game, direction) });
      toaster.toast({ title: direction ? "For You updated" : "Feedback removed", body: game.name });
      return true;
    } catch {
      toaster.toast({ title: "Couldn’t save feedback", body: "Reopen the browser and try again." });
      return false;
    }
  }, [account, organizer, saveOrganizer]);

  const dismissMatch = useCallback(async (game: WishlistGame) => {
    const hidden = new Set(organizer.hiddenRecommendations);
    hidden.add(titleKey(game.name));
    try {
      await saveOrganizer({ ...organizer, hiddenRecommendations: [...hidden] });
      toaster.toast({ title: "Hidden from For You", body: "Restore hidden games in Discover → Presets." });
      return true;
    } catch {
      toaster.toast({ title: "Couldn’t hide recommendation", body: "Reopen the browser and try again." });
      return false;
    }
  }, [organizer, saveOrganizer]);

  return { organizer, revision, saveOrganizer, rateMatch, dismissMatch };
}
