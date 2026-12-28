"use client";

import { useState, type ImgHTMLAttributes, type ReactNode } from "react";

/** An image that shows `fallback` instead of a broken-image icon when its URL doesn't load. */
export function SafeImg({ fallback, ...img }: ImgHTMLAttributes<HTMLImageElement> & { fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed || !img.src) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- storage URLs from the backend; alt comes from props
  return <img {...img} onError={() => setFailed(true)} />;
}
