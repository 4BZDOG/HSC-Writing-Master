import React from 'react';
import { Wifi, AlertTriangle } from 'lucide-react';
import { useApiStatus } from '../hooks/useApiStatus';
import { isProxyConfigured } from '../services/aiCore';
import { ERROR_THRESHOLD } from '../services/geminiService';

const ApiHealthIndicator: React.FC = () => {
  const { state, errorCount } = useApiStatus();

  const config = {
    HEALTHY: {
      Icon: Wifi,
      color: 'text-emerald-400',
      bgColor: 'bg-emerald-500/5',
      borderColor: 'border-emerald-500/20',
      shadow: 'shadow-[0_0_15px_rgba(16,185,129,0.05)]',
      title: 'API Connection: Healthy',
      content: null,
      // Not on a phone. A green "all is well" dot is nothing to act on, and
      // at 390px it sat permanently over the answer being written — the left
      // edge of every card is text there. The degraded state below, which is
      // worth seeing, still shows at every width.
      // Also left out in Focus Mode (index.css): there the card fills the corner it
      // sits in, and over the prompt's footer it read as a fault. Degraded still shows.
      animation: 'hover:scale-105 max-sm:hidden focus-hides-healthy-dot',
    },
    DEGRADED: {
      Icon: AlertTriangle,
      color: 'text-amber-400',
      bgColor: 'bg-amber-500/5',
      borderColor: 'border-amber-500/20',
      shadow: 'shadow-[0_0_15px_rgba(245,158,11,0.05)]',
      title: `API Connection: Unstable. ${errorCount}/${ERROR_THRESHOLD} recent errors.`,
      content: <span className="text-[9px] font-bold text-amber-950">{errorCount}</span>,
      animation: 'animate-pulse',
    },
    // The BLOCKED state is deliberately absent: the guard sets `state: 'BLOCKED'`
    // and `isBlocked: true` together (services/aiCore.ts), so whenever the
    // connection is blocked the full ApiStatusIndicator banner is already on
    // screen — assertive, with the reason and a resume countdown. This corner
    // dot rendering "Blocked. See banner for details." only duplicated it, and
    // that hint lived in a `title` tooltip no touch user could reach. So the
    // banner owns BLOCKED; the dot covers HEALTHY and DEGRADED only.
  }[state];

  if (!config || !isProxyConfigured()) return null;

  return (
    <div
      className={`
        fixed bottom-4 left-4 max-sm:left-0 max-sm:-translate-x-1/2 z-overlay-status
        flex items-center justify-center w-9 h-9 rounded-full
        backdrop-blur-md border
        transition-all duration-300
        ${config.bgColor} ${config.borderColor} ${config.shadow} ${config.animation}
      `}
      title={config.title}
      aria-label={config.title}
      role="status"
    >
      {/* On a phone the dot tucks half off the left edge, into the page's gutter, with
          the glyph in its visible half: whole, it sat over the icon of whichever card
          was beneath it. The count badge, on its right, stays in view. */}
      <config.Icon className={`w-4 h-4 max-sm:translate-x-2 ${config.color}`} />

      {config.content && (
        <div
          className="
            absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full shadow-sm border border-white/10
            bg-amber-500
        "
        >
          {config.content}
        </div>
      )}
    </div>
  );
};

export default ApiHealthIndicator;
