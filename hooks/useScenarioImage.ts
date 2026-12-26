import { useEffect, useState } from 'react';
import { ScenarioImageRef } from '../types';
import { loadScenarioImage } from '../utils/scenarioImageStorage';
import { fetchPastFigure } from '../services/pastFigureService';
import { syncScenarioImageDown } from '../services/scenarioImageSyncService';

/** The URL of an image shipped under `public/`, resolved against the app's base URL. */
export const shippedImageUrl = (src: string): string =>
  `${import.meta.env.BASE_URL}${src.replace(/^\/+/, '')}`;

/**
 * The URL to draw a scenario image from, and whether it is still loading.
 *
 * A shipped image (`src`) is a file the app serves, so it needs no lookup. An
 * uploaded one is read from IndexedDB, and fetched from Supabase Storage first
 * when this browser has not cached it yet (a prompt someone else contributed,
 * on a fresh device). Fails soft: `url` is null when there is nothing to show.
 */
export const useScenarioImage = (
  ref: ScenarioImageRef | undefined
): { url: string | null; loading: boolean; onError: () => void } => {
  const shipped = ref?.src ? shippedImageUrl(ref.src) : null;
  const [stored, setStored] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!ref && !shipped);

  // A shipped figure that will not load may be a hidden past-paper one, which an admin
  // is still given.
  const [fallback, setFallback] = useState<{ src: string; url: string | null } | null>(null);
  const onError = () => {
    const src = ref?.src;
    if (!src || fallback?.src === src) return;
    // A null url means this reader is not given it: say so rather than draw a broken image.
    void fetchPastFigure(src).then((url) => setFallback({ src, url }));
  };

  useEffect(() => {
    if (!ref || shipped) {
      setStored(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      let row: Awaited<ReturnType<typeof loadScenarioImage>> = null;
      try {
        row = await loadScenarioImage(ref.id);
        if (!row && ref.storagePath) {
          await syncScenarioImageDown(ref.id, ref);
          row = await loadScenarioImage(ref.id);
        }
      } catch (err) {
        // Fails soft: a failed read or download leaves nothing to show. The rejection is
        // handled here, so it does not escape this unawaited function.
        console.warn('Could not load scenario image:', err);
      } finally {
        // Always runs, so a failure cannot leave the image area in its loading state.
        if (!cancelled) {
          setStored(row?.dataUrl ?? null);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref?.id, ref?.updatedAt, ref?.storagePath, shipped]);

  const tried = fallback && fallback.src === ref?.src ? fallback : null;
  return { url: tried ? tried.url : (shipped ?? stored), loading, onError };
};
