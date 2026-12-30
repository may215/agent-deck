import {useId} from 'react';

interface BrandIconProps {
  className?: string;
  title?: string;
}

/**
 * Bespoke Liquid Glass emblem for Agent Deck for OpenCode:
 * Three stratified frosted deck planes bridged by a luminous agent orchestration
 * arc, diamond orchestrator core, and emerald verification beacon.
 */
export function BrandIcon({className = 'h-9 w-9', title}: BrandIconProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `ad-bg-${uid}`;
  const rimId = `ad-rim-${uid}`;
  const sheenId = `ad-sheen-${uid}`;
  const slabBackId = `ad-slab-b-${uid}`;
  const slabMidId = `ad-slab-m-${uid}`;
  const slabFrontId = `ad-slab-f-${uid}`;
  const arcId = `ad-arc-${uid}`;
  const coreId = `ad-core-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="48%" stopColor="#3730A3" />
          <stop offset="100%" stopColor="#0F1035" />
        </linearGradient>
        <linearGradient id={rimId} x1="32" y1="2" x2="32" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
          <stop offset="50%" stopColor="#A5B4FC" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.35" />
        </linearGradient>
        <linearGradient id={sheenId} x1="10" y1="6" x2="42" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.36" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={slabBackId} x1="18" y1="12" x2="46" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0E7FF" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#818CF8" stopOpacity="0.14" />
        </linearGradient>
        <linearGradient id={slabMidId} x1="15" y1="20" x2="49" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#A5B4FC" stopOpacity="0.16" />
        </linearGradient>
        <linearGradient id={slabFrontId} x1="12" y1="26" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.62" />
          <stop offset="65%" stopColor="#C7D2FE" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.26" />
        </linearGradient>
        <linearGradient id={arcId} x1="18" y1="45" x2="47" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="55%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
        <radialGradient id={coreId} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#4F46E5" />
        </radialGradient>
      </defs>

      {/* Deep obsidian-indigo squircle prism base */}
      <rect x="3" y="3" width="58" height="58" rx="16" fill={`url(#${bgId})`} />
      {/* Subtle internal specular refraction crest */}
      <path d="M19 4H45C52.5 4 58 9.5 58 17V24C44 17 26 20 6 31V17C6 9.5 11.5 4 19 4Z" fill={`url(#${sheenId})`} />
      {/* Crisp Fresnel outer border */}
      <rect x="3" y="3" width="58" height="58" rx="16" stroke={`url(#${rimId})`} strokeWidth="1.5" />

      {/* Back Deck Slab (Queued Layer) */}
      <rect
        x="18"
        y="12.5"
        width="28"
        height="13"
        rx="4.5"
        fill={`url(#${slabBackId})`}
        stroke="#E0E7FF"
        strokeOpacity="0.45"
        strokeWidth="1"
      />

      {/* Middle Deck Slab (Orchestration Layer) */}
      <rect
        x="14.5"
        y="19.5"
        width="35"
        height="15"
        rx="5.5"
        fill={`url(#${slabMidId})`}
        stroke="#FFFFFF"
        strokeOpacity="0.6"
        strokeWidth="1"
      />

      {/* Front Primary Liquid Glass Deck Card */}
      <rect
        x="11"
        y="27"
        width="42"
        height="24"
        rx="7.5"
        fill={`url(#${slabFrontId})`}
        stroke="#FFFFFF"
        strokeOpacity="0.82"
        strokeWidth="1.25"
      />

      {/* Telemetry Routing Constellation inside the Front Crystal Card */}
      <path
        d="M19 43.5C23.5 34.5 27.5 34 32 38.5C36.5 43 40.5 39.5 45.5 33.5"
        stroke={`url(#${arcId})`}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Subagent Secondary Branch */}
      <path
        d="M32 38.5C35.5 43 39.5 45 45 44.5"
        stroke="#A5F3FC"
        strokeOpacity="0.7"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Queue Input Node */}
      <circle cx="19" cy="43.5" r="2.7" fill="#67E8F9" stroke="#FFFFFF" strokeWidth="1" />
      {/* Central Diamond Orchestrator Core */}
      <path
        d="M32 34.2L36.2 38.5L32 42.8L27.8 38.5Z"
        fill={`url(#${coreId})`}
        stroke="#FFFFFF"
        strokeWidth="1"
      />
      {/* Subagent Node */}
      <circle cx="45" cy="44.5" r="2" fill="#A5B4FC" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="0.9" />
      {/* Verified Emerald Completion Beacon */}
      <circle cx="45.5" cy="33.5" r="3.1" fill="#34D399" stroke="#FFFFFF" strokeWidth="1.1" />
    </svg>
  );
}
