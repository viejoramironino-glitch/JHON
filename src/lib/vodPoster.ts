import type { ChannelItem } from '../types.ts';
import { detectChannelPlatform, PLATFORM_DISPLAY_LABELS } from '../components/ChannelIcon.tsx';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTitleLines(title: string, maxCharsPerLine = 16, maxLines = 3): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        current = '';
      }
      if (lines.length >= maxLines) break;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 2) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(4, maxCharsPerLine - 1))}…`;
  }

  return lines.length > 0 ? lines : [title.slice(0, maxCharsPerLine)];
}

const posterCache = new Map<string, string>();

/**
 * Generates a crisp, self-contained vertical VOD cover poster (carátula) as an inline SVG data URI
 * styled by streaming platform (Netflix, Disney+, Amazon Prime, HBO, Universal, Estrenos).
 */
export function getVodPosterDataUri(channel: ChannelItem): string {
  if (channel.logoUrl && /^https?:\/\//i.test(channel.logoUrl)) {
    return channel.logoUrl;
  }

  const cached = posterCache.get(channel.id);
  if (cached) return cached;

  const platformKey = detectChannelPlatform(channel);
  const platformLabel = platformKey
    ? PLATFORM_DISPLAY_LABELS[platformKey].toUpperCase()
    : channel.genre?.toUpperCase().includes('NOVELA')
      ? 'NOVELA VOD'
      : channel.seasons?.length
        ? 'SERIE VOD'
        : 'CINE ESTRENO';

  const paletteMap: Record<string, { bg1: string; bg2: string; accent: string; badgeText: string }> = {
    netflix: { bg1: '#1A0509', bg2: '#3B0812', accent: '#E50914', badgeText: '#FFFFFF' },
    disney: { bg1: '#050F2B', bg2: '#0B245B', accent: '#1D6EF5', badgeText: '#FFFFFF' },
    prime: { bg1: '#041B29', bg2: '#083750', accent: '#00A8E1', badgeText: '#FFFFFF' },
    universal: { bg1: '#081129', bg2: '#132B66', accent: '#3B82F6', badgeText: '#FFFFFF' },
    hbo: { bg1: '#140B29', bg2: '#2D1461', accent: '#8B5CF6', badgeText: '#FFFFFF' },
    estrenos: { bg1: '#1E1305', bg2: '#472B08', accent: '#F59E0B', badgeText: '#0A0D12' },
    paramount: { bg1: '#07142C', bg2: '#0D295B', accent: '#0EA5E9', badgeText: '#FFFFFF' },
    apple: { bg1: '#11141B', bg2: '#252B37', accent: '#CBD5E1', badgeText: '#0A0D12' },
    telemundo: { bg1: '#0A1C2C', bg2: '#103556', accent: '#0284C7', badgeText: '#FFFFFF' },
    univision: { bg1: '#1E0816', bg2: '#431131', accent: '#EC4899', badgeText: '#FFFFFF' },
    televisa: { bg1: '#231006', bg2: '#4B220B', accent: '#F97316', badgeText: '#FFFFFF' },
    vix: { bg1: '#240E05', bg2: '#4E2009', accent: '#EA580C', badgeText: '#FFFFFF' },
  };

  const theme = (platformKey && paletteMap[platformKey]) || {
    bg1: '#0B101D',
    bg2: '#1A243B',
    accent: channel.accentColor || '#E11D48',
    badgeText: '#FFFFFF',
  };

  const titleLines = wrapTitleLines(channel.name, 14, 3);
  const seasonCount = channel.seasons?.length || 0;
  const subTag = seasonCount > 0 ? `${seasonCount} TEMP · ${channel.quality}` : channel.quality || 'HD';
  const yearOrCategory = escapeXml(
    (channel.currentProgram || channel.genre || 'VOD')
      .replace(/^Película\s*·\s*/i, '')
      .slice(0, 26)
  );

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 340" width="240" height="340">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.bg1}"/>
      <stop offset="65%" stop-color="${theme.bg2}"/>
      <stop offset="100%" stop-color="#070A10"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="30%" r="60%">
      <stop offset="0%" stop-color="${theme.accent}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="240" height="340" rx="16" fill="url(#bg)"/>
  <rect width="240" height="340" rx="16" fill="url(#glow)"/>
  <rect x="6" y="6" width="228" height="328" rx="12" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1.5"/>
  <rect x="18" y="18" width="136" height="24" rx="6" fill="${theme.accent}"/>
  <text x="86" y="34" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="800" fill="${theme.badgeText}" letter-spacing="0.8">${escapeXml(platformLabel.slice(0, 16))}</text>
  <rect x="164" y="18" width="58" height="24" rx="6" fill="rgba(0,0,0,0.55)" stroke="rgba(255,255,255,0.18)"/>
  <text x="193" y="34" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#F8FAFC">${escapeXml(subTag.slice(0, 9))}</text>
  <circle cx="120" cy="118" r="34" fill="rgba(255,255,255,0.08)" stroke="${theme.accent}" stroke-width="2"/>
  <polygon points="112,104 112,132 136,118" fill="#FFFFFF"/>
  <g font-family="system-ui,-apple-system,sans-serif" font-weight="800" font-size="20" fill="#FFFFFF" text-anchor="middle">
    ${titleLines
      .map(
        (line, idx) =>
          `<text x="120" y="${198 + idx * 25}">${escapeXml(line)}</text>`
      )
      .join('')}
  </g>
  <line x1="36" y1="278" x2="204" y2="278" stroke="rgba(255,255,255,0.15)" stroke-width="1"/>
  <text x="120" y="302" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="600" fill="#CBD5E1">${yearOrCategory}</text>
  <text x="120" y="320" text-anchor="middle" font-family="monospace" font-size="9" fill="#94A3B8">REPRODUCCIÓN INMEDIATA · CH ${channel.channelNumber}</text>
</svg>`;

  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  if (posterCache.size < 4000) {
    posterCache.set(channel.id, uri);
  }
  return uri;
}
