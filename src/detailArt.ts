import { useEffect, useState } from "react";
import type { WishlistGame } from "./types";

function sample(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, 40, 16);
  return ctx.getImageData(0, 0, 40, 16).data;
}

export function useDetailArt({ appId, heroImage, headerImage }: WishlistGame, logos: boolean) {
  const base = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appId + "/";
  const [scenes, setScenes] = useState<string[]>([]);
  const [logo, setLogo] = useState("");
  const logoUrl = base + "logo.png";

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

  useEffect(() => {
    if (!logos || !window.Image) return;
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      // Tall marks and dark-on-transparent lettering disappear at title height.
      if (image.naturalWidth < 2.5 * image.naturalHeight) return;
      const pixels = sample(image);
      if (!pixels) return;
      let clear = 0, bright = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 60) clear++;
        else if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 335) bright++;
      }
      if (clear > 40 && bright > 70) setLogo(logoUrl);
    };
    const timer = window.setTimeout(() => { image.src = logoUrl; }, 100);
    return () => {
      window.clearTimeout(timer);
      image.onload = null;
    };
  }, [logoUrl, logos]);

  return { scenes, logo: logos && logo === logoUrl ? logo : "" };
}
