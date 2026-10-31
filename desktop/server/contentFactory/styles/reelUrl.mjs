// Fork: "Reel'den çıkar" from a link. Metadata only, never the video: one
// Apify actor run through the app's existing Apify client
// (api/_lib/apifyYouTube.ts runApifyActor, APIFY_TOKEN from the Keychain).
// Apify is paid, so the route first answers with a quote and runs only when
// the request carries the user's approval of that exact amount. The caption
// is shown to the user but never sent to a model or stored in the style.
import { STYLE_LIMITS, snapDuration, sanitizeStyle } from '../../../../src/lib/contentFactory/styles.ts';

/** Per-platform actor, input and the charge cap Apify enforces for one run. */
export const REEL_ACTORS = Object.freeze({
  instagram: { actor: 'apify~instagram-scraper', maxChargeUsd: 0.05, input: url => ({ directUrls: [url], resultsType: 'posts', resultsLimit: 1, addParentData: false }) },
  tiktok: { actor: 'clockworks~tiktok-scraper', maxChargeUsd: 0.05, input: url => ({ postURLs: [url], resultsPerPage: 1, shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false }) },
  youtube: { actor: 'streamers~youtube-scraper', maxChargeUsd: 0.06, input: url => ({ startUrls: [{ url }], maxResults: 1, maxResultsShorts: 1, maxResultStreams: 0 }) },
});

const HOSTS = [
  [/^(www\.)?instagram\.com$/, /^\/(reel|reels|p)\/[A-Za-z0-9_-]{5,40}\/?$/, 'instagram'],
  [/^(www\.|m\.|vm\.)?tiktok\.com$/, /^\/(@[A-Za-z0-9_.-]{1,40}\/video\/\d{5,25}|[A-Za-z0-9]{5,15})\/?$/, 'tiktok'],
  [/^(www\.|m\.)?youtube\.com$/, /^\/shorts\/[A-Za-z0-9_-]{11}\/?$/, 'youtube'],
];

/** A supported public reel link → { platform, url } (query and fragment dropped), else null. */
export function parseReelUrl(value) {
  if (typeof value !== 'string' || value.length > STYLE_LIMITS.sourceUrl) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  for (const [host, pathname, platform] of HOSTS) {
    if (host.test(url.hostname) && pathname.test(url.pathname)) return { platform, url: `https://${url.hostname}${url.pathname}` };
  }
  return null;
}

export const reelQuote = parsed => ({ platform: parsed.platform, url: parsed.url, actor: REEL_ACTORS[parsed.platform].actor, maxCostUsd: REEL_ACTORS[parsed.platform].maxChargeUsd });

const text = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '';
const count = value => Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
const seconds = value => {
  if (Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+(?::\d{1,2}){0,2}$/.test(value.trim())) return value.trim().split(':').map(Number).reduce((t, x) => t * 60 + x, 0) || null;
  return null;
};
const tags = list => Array.isArray(list) ? [...new Set(list.map(tag => text(typeof tag === 'string' ? tag : tag?.name, 60).replace(/^#/, '')).filter(Boolean))].slice(0, 20) : [];

/** One actor dataset item → the metadata the panel shows. */
export function normalizeReelItem(platform, item) {
  if (!item || typeof item !== 'object') return null;
  if (platform === 'instagram') return {
    platform, author: text(item.ownerUsername, 60), caption: text(item.caption, 600), hashtags: tags(item.hashtags),
    durationSec: seconds(item.videoDuration), music: item.musicInfo ? { title: text(item.musicInfo.song_name, 120), artist: text(item.musicInfo.artist_name, 120), original: item.musicInfo.uses_original_audio === true } : null,
    stats: { views: count(item.videoPlayCount ?? item.videoViewCount), likes: count(item.likesCount), comments: count(item.commentsCount), shares: null },
  };
  if (platform === 'tiktok') return {
    platform, author: text(item.authorMeta?.name, 60), caption: text(item.text, 600), hashtags: tags(item.hashtags),
    durationSec: seconds(item.videoMeta?.duration), music: item.musicMeta ? { title: text(item.musicMeta.musicName, 120), artist: text(item.musicMeta.musicAuthor, 120), original: item.musicMeta.musicOriginal === true } : null,
    stats: { views: count(item.playCount), likes: count(item.diggCount), comments: count(item.commentCount), shares: count(item.shareCount) },
  };
  return {
    platform, author: text(item.channelName, 60), caption: text(item.title, 600), hashtags: tags(item.hashtags),
    durationSec: seconds(item.duration), music: null,
    stats: { views: count(item.viewCount), likes: count(item.likes), comments: count(item.commentsCount), shares: null },
  };
}

const DEFAULT_ROWS = {
  tr: {
    tempo: 'Kaynağın ritmi ölçülmedi; kendi dosyanla "Dosyadan çıkar" kesmeleri ölçer.',
    hook: 'İlk 2 saniyede en çarpıcı anı göster; sessiz izlenince de anlaşılsın.',
    camera: 'Konuya göre AI seçer.',
    captions: 'Kalın, konturlu, üst %18–35 bandı; en fazla 2 satır.',
    look: 'Konuya göre AI seçer.',
  },
  en: {
    tempo: 'The source rhythm was not measured; "Extract from file" measures the cuts of your own copy.',
    hook: 'Show the most striking moment in the first 2 seconds; it must read with the sound off.',
    camera: 'Chosen by the AI for the topic.',
    captions: 'Bold, outlined, top 18–35% band; at most 2 lines.',
    look: 'Chosen by the AI for the topic.',
  },
};

/** Metadata → an editable draft style: length and music direction are real, the rest are open defaults. */
export function styleFromReelMetadata(meta, { url, lang = 'tr' }) {
  const rows = DEFAULT_ROWS[lang] ?? DEFAULT_ROWS.tr;
  const duration = meta.durationSec ?? 30;
  const totalSeconds = snapDuration(duration);
  const music = meta.music && (meta.music.title || meta.music.artist)
    ? (lang === 'tr'
      ? `Kaynakta: ${[meta.music.title, meta.music.artist].filter(Boolean).join(' · ')}${meta.music.original ? ' (orijinal ses)' : ''}. Aynı havada telifsiz ya da lisanslı bir parça kullan.`
      : `Source uses: ${[meta.music.title, meta.music.artist].filter(Boolean).join(' · ')}${meta.music.original ? ' (original audio)' : ''}. Use a royalty-free or licensed track with the same feel.`)
    : (lang === 'tr' ? 'Telifsiz ya da lisanslı müzik; vuruşta kesmeler.' : 'Royalty-free or licensed music; cuts on the beat.');
  const platform = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts' }[meta.platform] ?? meta.platform;
  const name = lang === 'tr' ? `${platform} reel stili` : `${platform} reel style`;
  const description = [platform, meta.author ? `@${meta.author}` : null, `${Math.round(duration)} ${lang === 'tr' ? 'sn' : 's'}`].filter(Boolean).join(' · ');
  const checked = sanitizeStyle({
    id: 'draft', name, baseFormatId: null, source: 'reel-url', sourceUrl: url, description,
    totalSeconds, bpm: 120, sceneSec: { min: 1, max: Math.min(4, totalSeconds) }, videoScenes: 3,
    rows: {
      tempo: { text: rows.tempo, locked: false }, hook: { text: rows.hook, locked: false }, camera: { text: rows.camera, locked: false },
      captions: { text: rows.captions, locked: false }, audio: { text: music, locked: true }, look: { text: rows.look, locked: false },
    },
    beats: [], fit: null,
  });
  return checked.ok ? checked.style : null;
}
