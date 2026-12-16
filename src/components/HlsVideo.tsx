import { forwardRef, useEffect, useImperativeHandle, useRef, type VideoHTMLAttributes } from "react";
import type Hls from "hls.js";

type Props = Omit<VideoHTMLAttributes<HTMLVideoElement>, "src"> & {
  src: string;
  /** Small preview: start on a low quality level so it begins playing quickly. */
  preview?: boolean;
  /** Seconds to skip at the start (trailers often open with a rating card). */
  startAt?: number;
};

/** Plays Steam trailers (HLS streams) as well as plain video files. */
export const HlsVideo = forwardRef<HTMLVideoElement, Props>(function HlsVideo({ src, preview, startAt = 0, ...rest }, outerRef) {
  const ref = useRef<HTMLVideoElement>(null);
  useImperativeHandle(outerRef, () => ref.current as HTMLVideoElement);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let hls: Hls | null = null;
    let cancelled = false;
    if (!/\.m3u8(\?|$)/i.test(src)) {
      if (startAt > 0) {
        video.addEventListener("loadedmetadata", () => video.duration > startAt * 3 && (video.currentTime = startAt), { once: true });
      }
      video.src = src;
      return;
    }
    import("hls.js").then(({ default: HlsLib }) => {
      if (cancelled) return;
      if (HlsLib.isSupported()) {
        hls = new HlsLib({
          capLevelToPlayerSize: true,
          startLevel: preview ? 3 : -1,
          maxBufferLength: preview ? 8 : 30,
          enableWorker: true,
          startPosition: startAt > 0 ? startAt : -1,
        });
        hls.loadSource(src);
        hls.attachMedia(video);
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
      }
    });
    return () => {
      cancelled = true;
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src, preview, startAt]);

  return <video ref={ref} playsInline {...rest} />;
});
