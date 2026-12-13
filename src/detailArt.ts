import { useEffect, useState } from "react";
import type { WishlistGame } from "./types";

const fallback = "131, 205, 250";

// Group similar hues so that shadows and highlights vote for the same colour.
export function artworkAccent(pixels: Uint8ClampedArray): string {
  const votes = new Array<number>(24).fill(0);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
    if (pixels[i + 3] < 128 || max < 45 || delta < 24) continue;
    const hue = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    votes[Math.round((hue + 6) * 4) % 24] += delta;
  }
  const peak = Math.max(...votes);
  if (!peak) return fallback;
  // Keep all accents light enough for text on the dark panel.
  const hue = votes.indexOf(peak) / 4;
  return [0, 4, 2].map(offset => {
    const k = (hue + offset) % 6;
    return Math.round(151 + 101 * Math.max(0, Math.min(1, Math.max(2 - k, k - 4))));
  }).join(", ");
}

function sample(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, 40, 16);
  return ctx.getImageData(0, 0, 40, 16).data;
}

type Scene = { src: string; accent: string };

export function useDetailArt({ appId, heroImage, headerImage }: WishlistGame, logos: boolean) {
  const base = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appId + "/";
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [logo, setLogo] = useState("");
  const logoUrl = base + "logo.png";

  useEffect(() => {
    if (!window.Image) return;
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    const hero = heroImage || base + "library_hero.jpg";
    const timer = window.setTimeout(() => { image.src = hero; }, 100);
    image.onload = () => {
      const pixels = sample(image);
      const scene = { src: image.src, accent: pixels ? artworkAccent(pixels) : fallback };
      setScenes(old => [...old.slice(-1).filter(s => s.src !== scene.src), scene]);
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

  return { scenes, accent: scenes[scenes.length - 1]?.accent ?? fallback,
    logo: logos && logo === logoUrl ? logo : "" };
}
