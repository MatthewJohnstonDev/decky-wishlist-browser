import { useEffect, useState } from "react";
import type { WishlistGame } from "./types";

export function useDetailArt({ appId, heroImage, headerImage }: WishlistGame) {
  const base = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appId + "/";
  const [scenes, setScenes] = useState<string[]>([]);

  useEffect(() => {
    if (!window.Image) return;
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    const hero = heroImage || base + "library_hero.jpg";
    // Skip intermediate backdrops when paging faster than the carousel slides.
    const timer = window.setTimeout(() => { image.src = hero; }, 220);
    image.onload = () => {
      const src = image.src;
      setScenes(old => [...old.slice(-1).filter(previous => previous !== src), src]);
    };
    image.onerror = () => {
      if (headerImage && image.src !== headerImage) {
        image.onerror = () => setScenes([]);
        image.src = headerImage;
      } else setScenes([]);
    };
    return () => {
      window.clearTimeout(timer);
      image.onload = image.onerror = null;
    };
  }, [base, heroImage, headerImage]);

  return { scenes };
}
