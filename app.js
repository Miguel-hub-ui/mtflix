"use strict";

(function initIntroSplash() {
  const splash = document.getElementById("intro-splash");
  if (!splash) return;
  const returnMarkerKey = "mtflix_returning_at";
  const returnMarkerAge = Number(localStorage.getItem(returnMarkerKey) || 0);
  // Session storage covers ordinary Back navigation. Keep a short-lived
  // local copy too: mobile browsers can evict a long-idle PWA from memory,
  // which may lose its session state before it reloads index.html.
  // Opening the app fresh (tapping its icon) is a plain navigation with no
  // watch page behind it. That must always show the intro and the "Who's
  // watching?" picker, even if the app was closed in the middle of a movie
  // and the markers below are still around.
  const navType = performance.getEntriesByType?.("navigation")[0]?.type;
  const cameFromWatch = /\/watch\.html/.test(document.referrer);
  // Back from the details tab (opened in a new tab) is also a return into
  // the app, not a fresh launch: skip the intro and the profile gate.
  const cameFromDetail = /\/detail\.html/.test(document.referrer);
  const freshLaunch = navType === "navigate" && !cameFromWatch && !cameFromDetail;
  const returningFromWatch =
    !freshLaunch &&
    (sessionStorage.getItem("mtflix_returning") === "1" ||
      (returnMarkerAge > 0 && Date.now() - returnMarkerAge < 6 * 60 * 60 * 1000));
  // Coming back from the player must not replay the intro: browsers often
  // fully reload the home page on Back (service-worker-controlled pages are
  // frequently ineligible for bfcache), and the splash replay is what made
  // returning from a movie feel like the whole app restarted.
  if (returningFromWatch) {
    // Also tells initProfiles() to go straight back to Home instead of the
    // "Who's watching?" gate -- see the note there.
    window.mtflixResumeHome = true;
    sessionStorage.removeItem("mtflix_returning");
    localStorage.removeItem(returnMarkerKey);
    splash.remove();
    return;
  }
  if (returnMarkerAge) localStorage.removeItem(returnMarkerKey);
  sessionStorage.removeItem("mtflix_returning");
  document.body.classList.add("intro-active");
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    splash.classList.add("intro-hiding");
    document.body.classList.remove("intro-active");
    setTimeout(() => splash.remove(), 500);
  };
  splash.addEventListener("click", finish);
  setTimeout(finish, 2300);
  // If the home page is restored from bfcache instead, the flag was never
  // consumed (no fresh boot ran) -- clear it so a later cold start still
  // gets its intro.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      sessionStorage.removeItem("mtflix_returning");
      localStorage.removeItem(returnMarkerKey);
    }
  });
})();

const firebaseConfig = {
  apiKey: "AIzaSyDCBacYdDwQ8-9kNgmvMuQ0Q95CXLdBZHQ",
  authDomain: "mtflix-79292.firebaseapp.com",
  projectId: "mtflix-79292",
  storageBucket: "mtflix-79292.firebasestorage.app",
  messagingSenderId: "788293924878",
  appId: "1:788293924878:web:eb367a8bd1814bd9ade45f",
};
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// Real email delivery for verification codes via EmailJS (emailjs.com — free, no backend).
// Leave these blank to keep the on-screen demo inbox fallback used for local testing.
const EMAILJS_PUBLIC_KEY = "vbh9XopeuuHGcqM_W";
const EMAILJS_SERVICE_ID = "service_hdvg4lk";
const EMAILJS_TEMPLATE_ID = "template_hzsk6sq";

// Add your own account email(s) here to unlock the Admin Dashboard for that account.
const ADMIN_EMAILS = ["miguelturkk12@gmail.com"];

function isAdmin(email) {
  return !!email && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes(email.toLowerCase());
}

const TMDB_API_KEY = "d3f97b423b8ea5b94ed9e7a5804c0e96";

const API_BASE = "https://api.themoviedb.org/3";
const IMG_BASE = "https://image.tmdb.org/t/p/";
const LS_KEY = "cineverse_api_key";
const LS_LIST = "cineverse_watchlist";
const LS_PROGRESS = "cineverse_progress";

const PLAYER_SOURCES = {
  // CineSrc is the primary source, so it comes first in the switcher list.
  // It streams up to 4K and rotates its own multi-server fallbacks inside the
  // player. It posts `cinesrc:*` postMessage progress events (parsed in the
  // window message listener below), so real resume points and auto-advance
  // work on it. `t=` jumps straight to the resume spot (continueprompt=false
  // skips its Continue/Restart dialog) and `color` matches the MTFlix accent.
  cinesrc: {
    label: "CineSrc 4K",
    movie: "https://cinesrc.st/embed/movie/{id}",
    tv: "https://cinesrc.st/embed/tv/{id}?s={season}&e={episode}",
    supportsEvents: true,
    // CineSrc auto-advances to the next episode inside its own player
    // (autonext), so MTFlix must not run its own silent auto-advance on top
    // of it -- the two would race. The manual "Next Episode" button still
    // appears for it.
    hasInternalAutoNext: true,
    buildParams(type, resumeSeconds) {
      // Left on CineSrc's own first server (Nebula). Forcing its "Wave" server
      // (lastserver=wave&prioritize=true) was tried in October 2026 and
      // dropped: only Wave's 2160p file loads reliably, and switching it to
      // 1080p/720p stalls and falls back to 2160p. Nebula is one adaptive
      // stream, so its quality menu works.
      const params = new URLSearchParams({ color: "#e50914", continueprompt: "false", autoplay: "true" });
      if (type === "tv" && activeProfile()?.autoplay === false) params.set("autonext", "false");
      if (resumeSeconds > 30) params.set("t", String(Math.floor(resumeSeconds)));
      return params;
    },
  },
  // VidSrc is the fallback source, so it comes second in the switcher list.
  vidsrc: {
    label: "VidSrc (1600p)",
    // VidSrc's own player hides its server picker inside the iframe where we
    // can't reach it, so the Cinesrc mirror is recreated here as a nested
    // SERVER picker. `id` stays "cinesrc" so an old saved pick still matches.
    servers: [
      {
        id: "cinesrc",
        label: "Cinesrc (1600p)",
        movie: "https://vidsrc.su/embed/movie/{id}",
        tv: "https://vidsrc.su/embed/tv/{id}/{season}/{episode}",
      },
    ],
    supportsEvents: false,
    buildParams() {
      return new URLSearchParams();
    },
  },
  // Turkish SERIES in the original Turkish with Arabic subtitles, from the
  // Qissat Ishq site. Nothing is indexed: the episode is looked up live
  // through that site's public posts API (see prepareQissa below) and its
  // own watch page is framed. It lists episodes by absolute number, covers
  // far more of each series than the id-based servers, and posts no
  // progress events.
  qissa: {
    label: "Turkish (Arabic subs)",
    supportsEvents: false,
    // Only a Turkish title (original language "tr") is offered this server
    // in the source menu; every other film or series sees the plain ones.
    turkishOnly: true,
    buildUrl(type, id, season, episode) {
      const q = currentPlayer?.qissa;
      return q && q.subUrl && q.season === season && q.episode === episode ? q.subUrl : null;
    },
    buildParams() {
      return new URLSearchParams();
    },
  },
  // The Arabic-DUBBED release from the same site. Dubbed episodes are cut and
  // numbered differently from the Turkish broadcast, so they are never picked
  // from the normal episode list: the "Arabic dubbed" row under the player
  // (see setupDubRow) chooses the episode, and this entry just plays it.
  qissadub: {
    label: "Arabic dubbed",
    supportsEvents: false,
    menuHidden: true,
    buildUrl() {
      return currentPlayer?.qissa?.dubUrl || null;
    },
    buildParams() {
      return new URLSearchParams();
    },
  },
};

const DEFAULT_PLAYER_SOURCE = "cinesrc";
// CineSrc 4K is the default (the owner made it the main source in December
// 2026). A manual server switch only applies to the movie or episode you're
// currently watching -- kept in memory (not localStorage) and reset to the
// default whenever the player modal closes, so reopening a title (or a new
// one) always starts back on CineSrc 4K instead of remembering an old pick.
let playerSourceIdMem = null;
let playerSubServerMem = {};

function resetPlayerSourceToDefault() {
  playerSourceIdMem = null;
  playerSubServerMem = {};
  currentPlayerLang = null;
  currentPlayerType = null;
}

// The currently-playing title's original language ("tr", "ar", ...) and
// kind, set wherever currentPlayer is created.
let currentPlayerLang = null;
let currentPlayerType = null;

function getPlayerSourceId() {
  if (playerSourceIdMem && PLAYER_SOURCES[playerSourceIdMem]) {
    const picked = PLAYER_SOURCES[playerSourceIdMem];
    if (!picked.turkishOnly || currentPlayerLang === "tr") return playerSourceIdMem;
  }
  // A Turkish episode starts on the Arabic-subtitled server when that has
  // it; everything else stays on the default. A manual pick
  // (playerSourceIdMem) always wins.
  if (currentPlayerLang === "tr" && currentPlayer) {
    if (PLAYER_SOURCES.qissa.buildUrl(currentPlayer.type, currentPlayer.id, currentPlayer.season, currentPlayer.episode)) return "qissa";
  }
  return DEFAULT_PLAYER_SOURCE;
}

function setPlayerSourceId(id) {
  if (PLAYER_SOURCES[id]) playerSourceIdMem = id;
}

// Nested "SERVER" picker for sources that bundle multiple backends
// (e.g. VidSrc's Pro Multi / Cinesrc / 4K).
function getPlayerSubServer(sourceId = getPlayerSourceId()) {
  const source = PLAYER_SOURCES[sourceId];
  if (!source?.servers?.length) return null;
  const wanted = playerSubServerMem[sourceId];
  return source.servers.find((s) => s.id === wanted) || source.servers[0];
}

function setPlayerSubServer(sourceId, subId) {
  const source = PLAYER_SOURCES[sourceId];
  if (source?.servers?.some((s) => s.id === subId)) playerSubServerMem[sourceId] = subId;
}

function resolvePlayerSource(sourceId = getPlayerSourceId()) {
  const source = PLAYER_SOURCES[sourceId];
  const sub = getPlayerSubServer(sourceId);
  return sub ? { ...source, label: `${source.label} — ${sub.label}`, movie: sub.movie, tv: sub.tv } : source;
}

let currentPlayer = null;

// "Uzak Şehir" -> "uzak-sehir", the slug qissa-series.json is keyed by.
function turkishSlug(name) {
  return String(name || "")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Turkish sources number episodes straight through the whole series, so a
// season/episode pair is turned into that absolute number. Null when an
// earlier season's length is unknown.
function absoluteEpisode(player, season, episode) {
  const counts = player?.seasonEpisodeCounts || {};
  let absolute = Number(episode) || 1;
  for (let sn = 1; sn < (Number(season) || 1); sn++) {
    if (!counts[sn]) return null;
    absolute += counts[sn];
  }
  return absolute;
}

// Qissat Ishq titles every episode "مسلسل <Arabic name> الحلقة <n> مترجمة"
// (subtitled) or "... مدبلجة" (dubbed), and its WordPress posts API can be
// searched from the browser.
const QISSA_SITE = "https://new.eishq.net/";
const QISSA_API = `${QISSA_SITE}wp-json/wp/v2/posts`;

// The site's whole watch page is what gets framed, but only its video player
// should be seen. So the frame is laid out at a fixed width, where the
// player's place on the page is known (measured on the live page), then
// scaled and shifted until that player alone fills the stage. Everything
// else on the page is clipped away and the frame can't be scrolled.
// Lodynet's page is opened at its player's anchor (#IframeWetch), so its
// numbers are measured from there instead of from the top of the page.
const LODYNET_SITE = "https://lodynet.watch/";
const FRAMED_SITES = [
  { site: QISSA_SITE, width: 1000, playerLeft: 12, playerTop: 176, playerWidth: 976, playerHeight: 539 },
  { site: LODYNET_SITE, width: 1000, playerLeft: 214, playerTop: 10, playerWidth: 572, playerHeight: 322 },
];

function cropSiteFrame(stage, { width, playerLeft, playerTop, playerWidth, playerHeight }) {
  const holder = stage.querySelector(".modal-trailer");
  const frame = holder?.querySelector("iframe");
  if (!frame) return;
  holder.style.overflow = "hidden";
  Object.assign(frame.style, {
    position: "absolute",
    left: "0",
    top: "0",
    width: `${width}px`,
    height: `${playerTop + playerHeight}px`,
    transformOrigin: "0 0",
  });
  const fit = () => {
    const k = Math.min(holder.clientWidth / playerWidth, holder.clientHeight / playerHeight);
    const x = (holder.clientWidth - k * playerWidth) / 2 - k * playerLeft;
    const y = (holder.clientHeight - k * playerHeight) / 2 - k * playerTop;
    frame.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  };
  fit();
  new ResizeObserver(fit).observe(holder);
  // Chromium sometimes leaves a scaled cross-origin frame black until its
  // transform next changes, so the transform is re-applied from scratch once
  // the page has loaded and a few more times while its player comes up.
  const repaint = () => {
    if (!frame.isConnected) return;
    frame.style.transform = "none";
    void frame.offsetHeight;
    fit();
  };
  frame.addEventListener("load", repaint);
  [3000, 7000, 12000, 20000].forEach((ms) => setTimeout(repaint, ms));
  showSlowPlayerNote(holder);
}

// The Arabic sites are slow: the stage stays black for half a minute or more
// before their player shows, which reads as broken without a word.
function showSlowPlayerNote(holder) {
  const note = document.createElement("div");
  note.textContent = "Loading the Arabic player — this can take up to 40 seconds";
  note.style.cssText = "position:absolute;left:0;right:0;bottom:14px;text-align:center;color:#fff;font-size:13px;opacity:.75;pointer-events:none;text-shadow:0 1px 3px #000";
  holder.appendChild(note);
  setTimeout(() => note.remove(), 40000);
}

// Spelling variants that differ between TMDB and the site (أ/ا, ة/ه, ى/ي,
// diacritics) are folded away before comparing names.
function foldArabic(text) {
  return String(text || "")
    .replace(/[\u064b-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

// qissa-series.json (built by tools/build_qissa_index.py) lists, per TMDB id,
// the Arabic names the site files a series under and every subtitled and
// dubbed episode it has, season by season, as post ids.
let qissaIndexPromise = null;

function loadQissaIndex() {
  qissaIndexPromise ||= fetch("qissa-series.json")
    .then((res) => (res.ok ? res.json() : {}))
    .catch(() => ({}));
  return qissaIndexPromise;
}

// "<series, maybe with its season> الحلقة <n> ..." -- with the site's typos.
const QISSA_EPISODE_TITLE = /^(.+?)\s+(?:الحلق[ةه]|الخلقة|الحلفة)\s+(\d+)/;

// Episodes posted since the index was built, so an airing series is never a
// build behind: { "<sub|dub>:<title before الحلقة>": { <number>: <post link> } }.
let newQissaEpisodesPromise = null;

function loadNewQissaEpisodes(built) {
  newQissaEpisodesPromise ||= (async () => {
    const found = {};
    for (let page = 1; built && page <= 5; page++) {
      const res = await fetch(`${QISSA_API}?after=${built}&per_page=100&page=${page}&_fields=title,link`);
      if (!res.ok) break;
      const posts = await res.json();
      for (const post of posts) {
        const title = String(post.title?.rendered || "").trim();
        const m = title.match(QISSA_EPISODE_TITLE);
        if (m) (found[`${title.includes("مدبلج") ? "dub" : "sub"}:${m[1]}`] ||= {})[Number(m[2])] = post.link;
      }
      if (posts.length < 100) break;
    }
    return found;
  })().catch(() => ({}));
  return newQissaEpisodesPromise;
}

// One release ("sub" or "dub") of an indexed series as the player uses it:
// one part per season the site lists separately, each
// { season, label, eps: { <number>: <post id or link> } }.
function qissaParts(entry, kind, fresh) {
  const parts = entry?.[kind] || [];
  return parts.map((part) => {
    const eps = {};
    part.eps.forEach((id, i) => {
      if (id) eps[i + 1] = id;
    });
    for (const title of part.titles) Object.assign(eps, fresh[`${kind}:${title}`]);
    const label = part.season || parts.length > 1 ? `Season ${part.season || 1}` : "";
    return { season: part.season, label, eps };
  });
}

// Watch-page URL behind an index entry: a post id, or the link of a post
// newer than the index.
async function qissaPostUrl(ref) {
  if (!ref) return null;
  if (typeof ref === "string") return `${ref}?do=watch`;
  const res = await fetch(`${QISSA_API}/${ref}?_fields=link`);
  return res.ok ? `${(await res.json()).link}?do=watch` : null;
}

// The subtitled episode in one site's index. A site lists a later season
// either on its own -- numbered from 1 or straight on after the earlier
// ones -- or inside the first listing.
function indexedEpisode(parts, player, season, episode) {
  const absolute = absoluteEpisode(player, season, episode);
  const own = Number(season) > 1 ? parts.find((part) => part.season === Number(season)) : null;
  const first = parts.find((part) => part.season <= 1);
  return own?.eps[episode] || own?.eps[absolute] || first?.eps[absolute] || null;
}

// The subtitled episode from the indexes. 3sk comes first: its bare embed
// page fills the stage by itself, where the other two sites' pages have to
// be cropped to their player. Then Qissat Ishq, then Lodynet.
async function indexedSubUrl(player, season, episode) {
  const sk = indexedEpisode(player.skSub || [], player, season, episode);
  if (sk) return `${SK_SITE}?emb=true&id=${sk}&serv=0`;
  const url = await qissaPostUrl(indexedEpisode(player.qissaSub || [], player, season, episode)).catch(() => null);
  if (url) return url;
  const id = indexedEpisode(player.lodynetSub || [], player, season, episode);
  return id ? `${LODYNET_SITE}?p=${id}#IframeWetch` : null;
}

// lodynet-series.json (built by tools/build_lodynet_index.py): the episodes
// of the second source, Lodynet, which carries the older dubs and many
// subtitled series Qissat Ishq doesn't --
// { "<tmdb id>": { sub: [<part>], dub: [<part>] } }, part = { season, eps: [<post id>, ...] }.
let lodynetIndexPromise = null;

function loadLodynetIndex() {
  lodynetIndexPromise ||= fetch("lodynet-series.json")
    .then((res) => (res.ok ? res.json() : {}))
    .catch(() => ({}));
  return lodynetIndexPromise;
}

// 3sk-series.json (built by tools/build_3sk_index.py): the subtitled episodes
// of the third source -- { "<tmdb id>": [ { season, eps: [<post id>, ...] } ] }.
// An episode plays from the site's bare embed page, /?emb=true&id=<post id>.
const SK_SITE = "https://3sk.quest/";
let skIndexPromise = null;

function loadSkIndex() {
  skIndexPromise ||= fetch("3sk-series.json")
    .then((res) => (res.ok ? res.json() : {}))
    .catch(() => ({}));
  return skIndexPromise;
}

function lodynetParts(parts = []) {
  return parts.map((part) => {
    const eps = {};
    part.eps.forEach((id, i) => {
      if (id) eps[i + 1] = id;
    });
    const label = part.season || parts.length > 1 ? `Season ${part.season || 1}` : "";
    return { season: part.season, label, eps, lodynet: true };
  });
}

// A part found by live search instead (a series newer than the index) has no
// episode list, just a name and a count.
function dubNumbers(part) {
  return part.count ? Array.from({ length: part.count }, (_, i) => i + 1) : Object.keys(part.eps).map(Number);
}

async function dubEpisodeUrl(part, number) {
  if (part.lodynet) return part.eps[number] ? `${LODYNET_SITE}?p=${part.eps[number]}#IframeWetch` : null;
  return part.count ? qissaEpisodeUrl(part.name, number, true) : qissaPostUrl(part.eps[number]);
}

async function qissaPosts(search, perPage) {
  const url = `${QISSA_API}?search=${encodeURIComponent(search)}&per_page=${perPage}&_fields=link,title`;
  const res = await fetch(url);
  if (!res.ok) return { posts: [], total: 0 };
  return { posts: await res.json(), total: Number(res.headers.get("X-WP-Total")) || 0 };
}

// Watch-page URL of one episode, or null. `dubbed` picks the Arabic-dubbed
// release (its own numbering) over the subtitled original.
async function qissaEpisodeUrl(name, number, dubbed) {
  const kind = dubbed ? "مدبلج" : "مترجم";
  // The quoted phrase matches the usual title exactly; the loose search
  // catches the odd ones ("الحلقة 11 والاخيرة مترجمة").
  let { posts } = await qissaPosts(`"${name} الحلقة ${number} ${kind}ة"`, 5);
  if (!posts.length) ({ posts } = await qissaPosts(`${name} الحلقة ${number}`, 100));
  const wanted = new RegExp(`^مسلسل ${foldArabic(name)} الحلقه 0*${number}(?!\\d)`);
  const hit = posts.find((post) => {
    const title = foldArabic(post.title?.rendered);
    return wanted.test(title) && title.includes(kind);
  });
  return hit ? `${hit.link}?do=watch` : null;
}

// Finds the playing Turkish series on Qissat Ishq and remembers, on the
// player: the subtitled URL of the current episode and the dubbed episodes
// that exist.
async function prepareQissa(player, data) {
  const index = await loadQissaIndex();
  const entry = index.series?.[data.id];
  const fresh = entry ? await loadNewQissaEpisodes(index.built) : {};
  // The dub comes from whichever of the two sources has more of it.
  const episodes = (parts) => parts.reduce((sum, part) => sum + Object.keys(part.eps).length, 0);
  const lodynet = (await loadLodynetIndex())[data.id];
  const sources = [qissaParts(entry, "dub", fresh), lodynetParts(lodynet?.dub)];
  const dub = episodes(sources[1]) > episodes(sources[0]) ? sources[1] : sources[0];
  player.qissaSub = qissaParts(entry, "sub", fresh);
  player.lodynetSub = lodynetParts(lodynet?.sub);
  player.skSub = lodynetParts((await loadSkIndex())[data.id]);
  const indexed = await indexedSubUrl(player, player.season, player.episode);
  const found = (name, subUrl, parts) => {
    player.qissa = { name, subUrl, dub: parts, dubUrl: null, season: player.season, episode: player.episode };
  };
  try {
    const ar = await tmdb(`/tv/${data.id}`, { language: "ar", append_to_response: "alternative_titles" }).catch(() => ({}));
    const isArabic = (t) => /[\u0600-\u06ff]/.test(t || "");
    const names = [ar.name, ...(ar.alternative_titles?.results || []).map((t) => t.title)].filter(isArabic);
    const number = absoluteEpisode(player, player.season, player.episode);
    // The site often uses another Arabic name than TMDB does. Its own name
    // for the series comes first: from the index, or, for a series the index
    // doesn't list, from a live search for the Turkish title, which some of
    // the site's posts mention in their text.
    if (entry) {
      names.unshift(...entry.names);
    } else {
      for (const turkish of new Set([data.original_name, data.name].filter(Boolean))) {
        const hit = await qissaPosts(turkish, 1).catch(() => null);
        const siteName = String(hit?.posts[0]?.title?.rendered || "").match(/^مسلسل (.+?) الحلقة /)?.[1];
        if (siteName) names.unshift(siteName);
      }
    }
    player.qissaNames = names.map((n) => n.trim()).filter((n, i, all) => all.findIndex((m) => foldArabic(m) === foldArabic(n)) === i).slice(0, 5);
    for (const name of player.qissaNames) {
      const [subUrl, live] = await Promise.all([
        // An indexed series is searched for no further: an episode the index
        // leaves out is one the site has no video for.
        indexed || (number && !player.qissaSub.length ? qissaEpisodeUrl(name, number, false) : null),
        dub.length ? null : qissaPosts(`${name} مدبلجة`, 1),
      ]);
      const count = live && foldArabic(live.posts[0]?.title?.rendered).startsWith(`مسلسل ${foldArabic(name)} `) ? live.total : 0;
      if (subUrl || count) {
        found(name, subUrl, count ? [{ label: "", name, count }] : dub);
        return;
      }
    }
  } catch {
    // Site unreachable or TMDB has no Arabic name -- the other servers apply.
  }
  if (dub.length || indexed) found(player.qissaNames?.[0] || "", indexed, dub);
}

// Re-points the Arabic-subtitled server at another episode of the playing
// series (an episode picked from the list swaps the player in place).
async function refreshQissaEpisode(season, episode) {
  const player = currentPlayer;
  if (!player?.qissaSub) return;
  const number = absoluteEpisode(player, season, episode);
  let name = player.qissa?.name;
  let subUrl = await indexedSubUrl(player, season, episode);
  for (const candidate of subUrl || player.qissaSub.length ? [] : name ? [name] : player.qissaNames || []) {
    subUrl = number ? await qissaEpisodeUrl(candidate, number, false).catch(() => null) : null;
    if (subUrl) {
      name = candidate;
      break;
    }
  }
  if (player.qissa) Object.assign(player.qissa, { subUrl, season, episode });
  else if (subUrl) player.qissa = { name: name || player.qissaNames?.[0] || "", subUrl, dub: [], dubUrl: null, season, episode };
}

// The subtitled episodes of the playing series on the source that has the
// most of them.
function subtitledSource(player) {
  const sources = [
    { site: "sk", parts: player.skSub || [] },
    { site: "qissa", parts: player.qissaSub || [] },
    { site: "lodynet", parts: player.lodynetSub || [] },
  ];
  const count = (source) => source.parts.reduce((sum, part) => sum + Object.keys(part.eps).length, 0);
  return sources.reduce((best, source) => (count(source) > count(best) ? source : best));
}

// Second row under the player: the series' subtitled episodes as the source
// numbers them. TMDB sometimes lists another cut of a series than the
// Turkish broadcast the sites follow (Arafta: 148 episodes on TMDB, 71
// broadcast), and then the season/episode list can't lead to an episode --
// this picker always can.
function setupSubtitledPicker(info) {
  $("#watch-sub-row")?.remove();
  const player = currentPlayer;
  const { site, parts } = subtitledSource(player);
  if (!parts.length) return;
  const row = document.createElement("div");
  row.className = "episodes-season-row";
  row.id = "watch-sub-row";
  const seasons = parts.map((part, i) => `<option value="${i}">${part.label || "Season 1"}</option>`).join("");
  row.innerHTML = `<span>Arabic-subtitled episodes (Turkish broadcast numbering)</span>
     ${parts.length > 1 ? `<select id="watch-sub-season">${seasons}</select>` : ""}
     <select id="watch-sub-select"></select>
     <button type="button" class="watch-source-btn" id="watch-sub-play">Play</button>`;
  info.appendChild(row);
  const season = $("#watch-sub-season");
  const select = $("#watch-sub-select");
  const shown = () => parts[Number(season?.value || 0)];
  const fill = () => {
    select.innerHTML = Object.keys(shown().eps).map((n) => `<option value="${n}">${n}</option>`).join("");
  };
  fill();
  // Starts on the episode the page was opened on, when the source has it.
  const wanted = String(absoluteEpisode(player, player.season, player.episode));
  if (shown().eps[wanted]) select.value = wanted;
  season?.addEventListener("change", fill);
  $("#watch-sub-play").addEventListener("click", async () => {
    const ref = shown().eps[select.value];
    const url =
      site === "sk"
        ? `${SK_SITE}?emb=true&id=${ref}&serv=0`
        : site === "lodynet"
          ? `${LODYNET_SITE}?p=${ref}#IframeWetch`
          : await qissaPostUrl(ref).catch(() => null);
    if (!url || player !== currentPlayer) {
      showToast(`Episode ${select.value} isn't available`);
      return;
    }
    player.qissa ||= { name: "", dub: [], dubUrl: null };
    Object.assign(player.qissa, { subUrl: url, season: player.season, episode: player.episode });
    setPlayerSourceId("qissa");
    showSourceLabel();
    injectPlayer(url);
  });
}

const LS_DUB_EPISODE = "mtflix_dub_episode";
const LS_VOICE_TURKISH = "mtflix_voice_turkish";

function readLsMap(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") || {};
  } catch {
    return {};
  }
}

function writeLsMap(key, id, value) {
  const map = readLsMap(key);
  if (value == null) delete map[id];
  else map[id] = value;
  localStorage.setItem(key, JSON.stringify(map));
}

// A series with an Arabic dub plays in Arabic unless the viewer switched
// that series to Turkish (remembered per series). A dub the site has under
// half the episodes of (Bahar: 5 of 181) is offered but not the default.
function arabicVoiceWanted() {
  const parts = currentPlayer?.qissa?.dub || [];
  const numbers = parts.map(dubNumbers);
  const have = numbers.reduce((sum, list) => sum + list.length, 0);
  const span = numbers.reduce((sum, list) => sum + Math.max(...list), 0);
  return have > 0 && have * 2 >= span && !readLsMap(LS_VOICE_TURKISH)[currentPlayer.id];
}

// The dubbed episode last played of the playing series -- stored as
// "<part>:<number>" -- or its first one.
function savedDubEpisode() {
  const parts = currentPlayer.qissa.dub;
  const [a, b] = String(readLsMap(LS_DUB_EPISODE)[currentPlayer.id] || "").split(":").map(Number);
  // A bare number is from before dubs were split into seasons.
  let [part, number] = b ? [a, b] : [0, a];
  if (!parts[part]) part = 0;
  const numbers = dubNumbers(parts[part]);
  return { part, number: numbers.includes(number) ? number : numbers[0] };
}

// Points the "Arabic dubbed" server at one dubbed episode. False when the
// site doesn't have that episode.
async function selectDubEpisode(part, number) {
  const q = currentPlayer?.qissa;
  if (!q?.dub[part]) return false;
  const url = await dubEpisodeUrl(q.dub[part], number).catch(() => null);
  if (!url) return false;
  q.dubUrl = url;
  q.dubPart = part;
  q.dubEpisode = number;
  writeLsMap(LS_DUB_EPISODE, currentPlayer.id, `${part}:${number}`);
  setPlayerSourceId("qissadub");
  return true;
}

function showSourceLabel() {
  const label = $("#watch-source-label");
  if (!label) return;
  const id = getPlayerSourceId();
  const q = currentPlayer?.qissa;
  const dubbed = id === "qissadub" ? [q.dub[q.dubPart].label, `Ep ${q.dubEpisode}`].filter(Boolean) : [];
  label.textContent = [PLAYER_SOURCES[id].label, ...dubbed].join(" · ");
}

// Voice row under the player, only for series the site has a dub of. In
// Arabic (the default) it picks the dubbed season and episode -- the dub is
// cut and numbered differently from the season/episode list below, which
// stays for the Turkish original -- and offers the switch to Turkish; in
// Turkish it offers the way back.
function setupDubRow() {
  $("#watch-dub-row")?.remove();
  $("#watch-sub-row")?.remove();
  const q = currentPlayer?.qissa;
  const info = $(".watch-info");
  if (!info || currentPlayerLang !== "tr" || currentPlayer?.type !== "tv") return;
  if (!q?.dub.length) {
    // Every Turkish series gets the row, so it is plain what exists for it.
    const none = document.createElement("div");
    none.className = "episodes-season-row";
    none.id = "watch-dub-row";
    const subs = PLAYER_SOURCES.qissa.buildUrl("tv", currentPlayer.id, currentPlayer.season, currentPlayer.episode);
    none.innerHTML = `<span>${subs ? "Voice: Turkish with Arabic subtitles" : "No Arabic subtitles found for this episode"} · no Arabic dub available for this series</span>`;
    info.appendChild(none);
    setupSubtitledPicker(info);
    return;
  }
  const arabic = getPlayerSourceId() === "qissadub";
  const row = document.createElement("div");
  row.className = "episodes-season-row";
  row.id = "watch-dub-row";
  const seasons = q.dub.map((part, i) => `<option value="${i}">${part.label}</option>`).join("");
  row.innerHTML = arabic
    ? `<span>Arabic dubbed${q.dub.length > 1 ? "" : " · Episode"}</span>
       ${q.dub.length > 1 ? `<select id="watch-dub-season">${seasons}</select>` : ""}
       <select id="watch-dub-select"></select>
       <button type="button" class="watch-source-btn" id="watch-dub-next">Next</button>
       <button type="button" class="watch-source-btn" id="watch-voice-turkish">Switch to Turkish</button>`
    : `<span>Voice: Turkish</span>
       <button type="button" class="watch-source-btn" id="watch-voice-arabic">Switch to Arabic</button>`;
  info.appendChild(row);

  const playDub = async (part, number) => {
    if (!(await selectDubEpisode(part, number))) {
      showToast(`Arabic dubbed episode ${number} isn't available`);
      return false;
    }
    showSourceLabel();
    injectPlayer(q.dubUrl);
    return true;
  };

  if (!arabic) {
    $("#watch-voice-arabic").addEventListener("click", async () => {
      const saved = savedDubEpisode();
      if (!(await playDub(saved.part, saved.number))) return;
      writeLsMap(LS_VOICE_TURKISH, currentPlayer.id, null);
      setupDubRow();
    });
    return;
  }

  const season = $("#watch-dub-season");
  const select = $("#watch-dub-select");
  // Fills the episode picker for one dubbed season.
  const showPart = (part, number) => {
    if (season) season.value = String(part);
    select.innerHTML = dubNumbers(q.dub[part]).map((n) => `<option value="${n}">${n}</option>`).join("");
    select.value = String(number);
  };
  const shownPart = () => Number(season?.value || 0);
  // A failed pick puts the pickers back on the episode that is playing.
  const play = async (part, number) => {
    showPart(part, number);
    if (!(await playDub(part, number))) showPart(q.dubPart, q.dubEpisode);
  };
  showPart(q.dubPart, q.dubEpisode);
  season?.addEventListener("change", () => play(shownPart(), dubNumbers(q.dub[shownPart()])[0]));
  select.addEventListener("change", () => play(shownPart(), Number(select.value)));
  $("#watch-dub-next").addEventListener("click", () => {
    const numbers = dubNumbers(q.dub[q.dubPart]);
    const next = numbers[numbers.indexOf(q.dubEpisode) + 1];
    if (next) play(q.dubPart, next);
    else if (q.dub[q.dubPart + 1]) play(q.dubPart + 1, dubNumbers(q.dub[q.dubPart + 1])[0]);
  });
  $("#watch-voice-turkish").addEventListener("click", () => {
    writeLsMap(LS_VOICE_TURKISH, currentPlayer.id, 1);
    playerSourceIdMem = null;
    showSourceLabel();
    setupDubRow();
    resumeCurrentPlayer();
  });
}

const LS_PROFILES = "cineverse_profiles";
const LS_SESSION = "cineverse_session";
const AVATAR_GRADIENTS = [
  "linear-gradient(135deg,#e50914,#7a0008)",
  "linear-gradient(135deg,#6c5ce7,#341f97)",
  "linear-gradient(135deg,#0984e3,#083b66)",
  "linear-gradient(135deg,#00b894,#00694f)",
  "linear-gradient(135deg,#fdcb6e,#b8860b)",
  "linear-gradient(135deg,#e17055,#8b3a2b)",
  "linear-gradient(135deg,#fd79a8,#a4135c)",
  "linear-gradient(135deg,#636e72,#2d3436)",
];
const GUEST_AVATAR_GRADIENT = "linear-gradient(135deg,#00cec9,#006d6a)";
function avatarGradientFor(p) {
  if (p.id === "p_main" && p.name === "Guest") return GUEST_AVATAR_GRADIENT;
  return AVATAR_GRADIENTS[(p.g ?? 0) % AVATAR_GRADIENTS.length];
}
let appStarted = false;
let gateEditing = false;
let editorState = null;
let editingProfileId = null;
let listTab = "list";

const LS_USERS = "cineverse_users";
const LS_AUTH = "cineverse_auth";
const LS_TRACK = "cineverse_track";
const LS_EPWATCH = "cineverse_epwatch";
const TRACK_STATUSES = [
  { id: "plan", label: "Plan to Watch" },
  { id: "watching", label: "Watching" },
  { id: "completed", label: "Completed" },
  { id: "hold", label: "On Hold" },
  { id: "dropped", label: "Dropped" },
];
const STATUS_MAP = Object.fromEntries(TRACK_STATUSES.map((s) => [s.id, s.label]));

const DICE_STYLES = ["adventurer", "bottts", "fun-emoji", "lorelei", "micah", "pixel-art", "thumbs"];

const I18N = {
  en: {
    nav_home: "Home", nav_movies: "Movies", nav_tv: "TV Shows", nav_list: "My List",
    search_ph: "Titles, people, genres",
    gate_title: "Who's watching?", gate_manage: "Manage Profiles",
    menu_settings: "Settings", menu_manage: "Manage Profiles", menu_switch: "Switch Profile", menu_signout: "Sign Out",
    auth_in: "Sign In", auth_up: "Sign Up", auth_email: "Email", auth_pass: "Password",
    auth_pass_min: "Password (min 6 characters)", auth_pass2: "Confirm password", auth_name: "Display name",
    signin_btn: "Sign In", signup_btn: "Create Account", guest_link: "Continue as guest",
    verify_title: "Check your email", pin_enter_title: "Enter profile PIN", cancel: "Cancel",
    settings_title: "Settings", sec_playback: "Playback", sec_language: "Language", sec_privacy: "Privacy & Security",
    set_autoplay_label: "Auto-play next episode", set_autoplay_desc: "When an episode ends, automatically start the next one.",
    set_lang_desc: "App interface and movie descriptions language.",
    privacy_pin_desc: "Require a 4-digit PIN to open this profile.",
    pin_new: "New PIN (4 digits)", pin_confirm: "Confirm PIN", pin_current: "Current PIN", pin_save: "Save",
    pin_enable: "Enable PIN", pin_change: "Change PIN", pin_disable: "Disable PIN", pin_enabled_on: "PIN protection is ON for this profile.",
    pw_desc: "Update the password for your MTFlix account.", pw_current: "Current password", pw_new: "New password",
    pw_confirm: "Confirm new password", pw_update: "Update Password",
    profile_add_title: "Add a profile", profile_edit_title: "Edit profile",
    profile_name_ph: "Name", profile_save: "Save", profile_cancel: "Cancel", profile_delete: "Delete",
    tab_colors: "Colors", tab_avatars: "Avatars", tab_custom: "Custom", btn_upload: "Choose Image", btn_random: "🎲 Random",
    list_watchlist: "Watchlist", list_tracking: "Tracking",
    hdr_trailer: "Watch Trailer", hdr_play: "Play", hdr_resume: "Resume", hdr_start_over: "Start Over",
    mylist_add: "Add to My List", mylist_in: "In My List ✓",
    toast_start_over: "Starting over",
    st_plan: "Plan to Watch", st_watching: "Watching", st_completed: "Completed", st_hold: "On Hold", st_dropped: "Dropped",
    row_trending: "Trending Now", row_popmovies: "Popular Movies", row_toprated: "Top Rated of All Time", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Action & Adventure", row_scifi: "Sci-Fi Worlds",
    row_horror: "Lights Off — Horror", row_comedy: "Comedies to Chill With", row_animation: "Animation for Everyone",
    row_continue: "Continue Watching", row_see_more: "See more",
    row_tr_series: "Turkish Series",
    filter_all_genres: "All Genres", filter_all_years: "All Years", filter_load_more: "Load More",
    sort_popular: "Most Popular", sort_top: "Top Rated", sort_newest: "Newest First", sort_oldest: "Oldest First", sort_az: "A – Z",
    kind_all: "All Types", kind_live: "Live Action", kind_anime: "Anime", kind_cartoon: "Cartoons",
    filter_no_results: "No titles match those filters", filter_no_results_sub: "Try a different genre or year.",
  },
  es: {
    nav_home: "Inicio", nav_movies: "Películas", nav_tv: "Series", nav_list: "Mi Lista",
    search_ph: "Títulos, personas, géneros",
    gate_title: "¿Quién está viendo?", gate_manage: "Administrar perfiles",
    menu_settings: "Ajustes", menu_manage: "Administrar perfiles", menu_switch: "Cambiar perfil", menu_signout: "Cerrar sesión",
    auth_in: "Iniciar sesión", auth_up: "Registrarse", auth_email: "Correo electrónico", auth_pass: "Contraseña",
    auth_pass_min: "Contraseña (mínimo 6 caracteres)", auth_pass2: "Confirmar contraseña", auth_name: "Nombre visible",
    signin_btn: "Iniciar sesión", signup_btn: "Crear cuenta", guest_link: "Continuar como invitado",
    verify_title: "Revisa tu correo", pin_enter_title: "Introduce el PIN del perfil", cancel: "Cancelar",
    settings_title: "Ajustes", sec_playback: "Reproducción", sec_language: "Idioma", sec_privacy: "Privacidad y seguridad",
    set_autoplay_label: "Reproducir siguiente episodio automáticamente", set_autoplay_desc: "Cuando termina un episodio, empieza el siguiente automáticamente.",
    set_lang_desc: "Idioma de la interfaz y de las descripciones.",
    privacy_pin_desc: "Pedir un PIN de 4 dígitos para abrir este perfil.",
    pin_new: "PIN nuevo (4 dígitos)", pin_confirm: "Confirmar PIN", pin_current: "PIN actual", pin_save: "Guardar",
    pin_enable: "Activar PIN", pin_change: "Cambiar PIN", pin_disable: "Desactivar PIN", pin_enabled_on: "La protección por PIN está ACTIVADA para este perfil.",
    pw_desc: "Actualiza la contraseña de tu cuenta MTFlix.", pw_current: "Contraseña actual", pw_new: "Contraseña nueva",
    pw_confirm: "Confirmar nueva contraseña", pw_update: "Actualizar contraseña",
    profile_add_title: "Añadir un perfil", profile_edit_title: "Editar perfil",
    profile_name_ph: "Nombre", profile_save: "Guardar", profile_cancel: "Cancelar", profile_delete: "Eliminar",
    tab_colors: "Colores", tab_avatars: "Avatares", tab_custom: "Personalizado", btn_upload: "Elegir imagen", btn_random: "🎲 Aleatorio",
    list_watchlist: "Mi Lista", list_tracking: "Seguimiento",
    hdr_trailer: "Ver tráiler", hdr_play: "Reproducir", hdr_resume: "Reanudar", hdr_start_over: "Empezar de nuevo",
    mylist_add: "Añadir a Mi Lista", mylist_in: "En Mi Lista ✓",
    toast_start_over: "Empezando de nuevo",
    st_plan: "Pendiente", st_watching: "Viendo", st_completed: "Completado", st_hold: "En pausa", st_dropped: "Abandonado",
    row_trending: "Tendencias", row_popmovies: "Películas populares", row_toprated: "Las mejor valoradas", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Acción y aventura", row_scifi: "Mundos de ciencia ficción",
    row_horror: "Apaga la luz — Terror", row_comedy: "Comedias para relajar", row_animation: "Animación para todos",
    row_continue: "Seguir viendo", row_see_more: "Ver más",
    row_tr_series: "Series turcas",
  },
  fr: {
    nav_home: "Accueil", nav_movies: "Films", nav_tv: "Séries", nav_list: "Ma Liste",
    search_ph: "Titres, personnes, genres",
    gate_title: "Qui est-ce ?", gate_manage: "Gérer les profils",
    menu_settings: "Paramètres", menu_manage: "Gérer les profils", menu_switch: "Changer de profil", menu_signout: "Se déconnecter",
    auth_in: "Se connecter", auth_up: "S'inscrire", auth_email: "E-mail", auth_pass: "Mot de passe",
    auth_pass_min: "Mot de passe (min. 6 caractères)", auth_pass2: "Confirmer le mot de passe", auth_name: "Nom affiché",
    signin_btn: "Se connecter", signup_btn: "Créer un compte", guest_link: "Continuer en invité",
    verify_title: "Vérifiez votre e-mail", pin_enter_title: "Entrez le code du profil", cancel: "Annuler",
    settings_title: "Paramètres", sec_playback: "Lecture", sec_language: "Langue", sec_privacy: "Confidentialité et sécurité",
    set_autoplay_label: "Lecture auto de l'épisode suivant", set_autoplay_desc: "À la fin d'un épisode, lance automatiquement le suivant.",
    set_lang_desc: "Langue de l'interface et des descriptions.",
    privacy_pin_desc: "Exiger un code à 4 chiffres pour ouvrir ce profil.",
    pin_new: "Nouveau code (4 chiffres)", pin_confirm: "Confirmer le code", pin_current: "Code actuel", pin_save: "Enregistrer",
    pin_enable: "Activer le code", pin_change: "Modifier le code", pin_disable: "Désactiver le code", pin_enabled_on: "La protection par code est ACTIVE pour ce profil.",
    pw_desc: "Mettez à jour le mot de passe de votre compte MTFlix.", pw_current: "Mot de passe actuel", pw_new: "Nouveau mot de passe",
    pw_confirm: "Confirmer le nouveau mot de passe", pw_update: "Mettre à jour",
    profile_add_title: "Ajouter un profil", profile_edit_title: "Modifier le profil",
    profile_name_ph: "Nom", profile_save: "Enregistrer", profile_cancel: "Annuler", profile_delete: "Supprimer",
    tab_colors: "Couleurs", tab_avatars: "Avatars", tab_custom: "Personnalisé", btn_upload: "Choisir une image", btn_random: "🎲 Aléatoire",
    list_watchlist: "Ma Liste", list_tracking: "Suivi",
    hdr_trailer: "Voir la bande-annonce", hdr_play: "Lecture", hdr_resume: "Reprendre", hdr_start_over: "Recommencer",
    mylist_add: "Ajouter à Ma Liste", mylist_in: "Dans Ma Liste ✓",
    toast_start_over: "Reprise depuis le début",
    st_plan: "À voir", st_watching: "En cours", st_completed: "Terminé", st_hold: "En pause", st_dropped: "Abandonné",
    row_trending: "Tendances", row_popmovies: "Films populaires", row_toprated: "Les mieux notés", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Action et aventure", row_scifi: "Univers science-fiction",
    row_horror: "Lumières éteintes — Horreur", row_comedy: "Comédies détente", row_animation: "Animation pour tous",
    row_continue: "Reprendre", row_see_more: "Voir plus",
    row_tr_series: "Séries turques",
  },
  de: {
    nav_home: "Startseite", nav_movies: "Filme", nav_tv: "Serien", nav_list: "Meine Liste",
    search_ph: "Titel, Personen, Genres",
    gate_title: "Wer schaut zu?", gate_manage: "Profile verwalten",
    menu_settings: "Einstellungen", menu_manage: "Profile verwalten", menu_switch: "Profil wechseln", menu_signout: "Abmelden",
    auth_in: "Anmelden", auth_up: "Registrieren", auth_email: "E-Mail", auth_pass: "Passwort",
    auth_pass_min: "Passwort (mind. 6 Zeichen)", auth_pass2: "Passwort bestätigen", auth_name: "Anzeigename",
    signin_btn: "Anmelden", signup_btn: "Konto erstellen", guest_link: "Als Gast fortfahren",
    verify_title: "Prüfe dein Postfach", pin_enter_title: "Profil-PIN eingeben", cancel: "Abbrechen",
    settings_title: "Einstellungen", sec_playback: "Wiedergabe", sec_language: "Sprache", sec_privacy: "Datenschutz & Sicherheit",
    set_autoplay_label: "Nächste Folge automatisch abspielen", set_autoplay_desc: "Wenn eine Folge endet, startet die nächste automatisch.",
    set_lang_desc: "Sprache der Oberfläche und der Beschreibungen.",
    privacy_pin_desc: "Eine 4-stellige PIN zum Öffnen dieses Profils erforderlich.",
    pin_new: "Neue PIN (4 Ziffern)", pin_confirm: "PIN bestätigen", pin_current: "Aktuelle PIN", pin_save: "Speichern",
    pin_enable: "PIN aktivieren", pin_change: "PIN ändern", pin_disable: "PIN deaktivieren", pin_enabled_on: "PIN-Schutz ist für dieses Profil AKTIV.",
    pw_desc: "Aktualisiere das Passwort deines MTFlix-Kontos.", pw_current: "Aktuelles Passwort", pw_new: "Neues Passwort",
    pw_confirm: "Neues Passwort bestätigen", pw_update: "Passwort aktualisieren",
    profile_add_title: "Profil hinzufügen", profile_edit_title: "Profil bearbeiten",
    profile_name_ph: "Name", profile_save: "Speichern", profile_cancel: "Abbrechen", profile_delete: "Löschen",
    tab_colors: "Farben", tab_avatars: "Avatare", tab_custom: "Eigenes", btn_upload: "Bild auswählen", btn_random: "🎲 Zufällig",
    list_watchlist: "Meine Liste", list_tracking: "Verfolgung",
    hdr_trailer: "Trailer ansehen", hdr_play: "Abspielen", hdr_resume: "Fortsetzen", hdr_start_over: "Neu starten",
    mylist_add: "Zur Meine Liste hinzufügen", mylist_in: "In Meine Liste ✓",
    toast_start_over: "Von vorn beginnen",
    st_plan: "Geplant", st_watching: "Am Schauen", st_completed: "Abgeschlossen", st_hold: "Pausiert", st_dropped: "Abgebrochen",
    row_trending: "Im Trend", row_popmovies: "Beliebte Filme", row_toprated: "Beste aller Zeiten", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Action & Abenteuer", row_scifi: "Sci-Fi-Welten",
    row_horror: "Licht aus — Horror", row_comedy: "Comedys zum Entspannen", row_animation: "Animation für alle",
    row_continue: "Weiterschauen", row_see_more: "Mehr anzeigen",
    row_tr_series: "Türkische Serien",
  },
  pt: {
    nav_home: "Início", nav_movies: "Filmes", nav_tv: "Séries", nav_list: "Minha Lista",
    search_ph: "Títulos, pessoas, gêneros",
    gate_title: "Quem está assistindo?", gate_manage: "Gerenciar perfis",
    menu_settings: "Configurações", menu_manage: "Gerenciar perfis", menu_switch: "Trocar perfil", menu_signout: "Sair",
    auth_in: "Entrar", auth_up: "Cadastrar", auth_email: "E-mail", auth_pass: "Senha",
    auth_pass_min: "Senha (mínimo 6 caracteres)", auth_pass2: "Confirmar senha", auth_name: "Nome de exibição",
    signin_btn: "Entrar", signup_btn: "Criar conta", guest_link: "Continuar como convidado",
    verify_title: "Verifique seu e-mail", pin_enter_title: "Digite o PIN do perfil", cancel: "Cancelar",
    settings_title: "Configurações", sec_playback: "Reprodução", sec_language: "Idioma", sec_privacy: "Privacidade e segurança",
    set_autoplay_label: "Reproduzir próximo episódio automaticamente", set_autoplay_desc: "Quando um episódio termina, o próximo começa automaticamente.",
    set_lang_desc: "Idioma da interface e das descrições.",
    privacy_pin_desc: "Exigir um PIN de 4 dígitos para abrir este perfil.",
    pin_new: "Novo PIN (4 dígitos)", pin_confirm: "Confirmar PIN", pin_current: "PIN atual", pin_save: "Salvar",
    pin_enable: "Ativar PIN", pin_change: "Alterar PIN", pin_disable: "Desativar PIN", pin_enabled_on: "A proteção por PIN está ATIVA neste perfil.",
    pw_desc: "Atualize a senha da sua conta MTFlix.", pw_current: "Senha atual", pw_new: "Nova senha",
    pw_confirm: "Confirmar nova senha", pw_update: "Atualizar senha",
    profile_add_title: "Adicionar um perfil", profile_edit_title: "Editar perfil",
    profile_name_ph: "Nome", profile_save: "Salvar", profile_cancel: "Cancelar", profile_delete: "Excluir",
    tab_colors: "Cores", tab_avatars: "Avatares", tab_custom: "Personalizado", btn_upload: "Escolher imagem", btn_random: "🎲 Aleatório",
    list_watchlist: "Minha Lista", list_tracking: "Acompanhamento",
    hdr_trailer: "Assistir trailer", hdr_play: "Reproduzir", hdr_resume: "Retomar", hdr_start_over: "Começar de novo",
    mylist_add: "Adicionar à Minha Lista", mylist_in: "Na Minha Lista ✓",
    toast_start_over: "Começando de novo",
    st_plan: "Planejo ver", st_watching: "Assistindo", st_completed: "Concluído", st_hold: "Em pausa", st_dropped: "Abandonado",
    row_trending: "Em alta", row_popmovies: "Filmes populares", row_toprated: "Melhores de todos os tempos", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Ação e aventura", row_scifi: "Mundos de ficção científica",
    row_horror: "Luzes apagadas — Terror", row_comedy: "Comédias para relaxar", row_animation: "Animação para todos",
    row_continue: "Continuar assistindo", row_see_more: "Ver mais",
    row_tr_series: "Séries turcas",
  },
  tr: {
    nav_home: "Ana Sayfa", nav_movies: "Filmler", nav_tv: "Diziler", nav_list: "Listem",
    search_ph: "Başlık, kişi, tür",
    gate_title: "Kim izliyor?", gate_manage: "Profilleri Yönet",
    menu_settings: "Ayarlar", menu_manage: "Profilleri Yönet", menu_switch: "Profil Değiştir", menu_signout: "Çıkış Yap",
    auth_in: "Giriş Yap", auth_up: "Kayıt Ol", auth_email: "E-posta", auth_pass: "Şifre",
    auth_pass_min: "Şifre (en az 6 karakter)", auth_pass2: "Şifreyi Onayla", auth_name: "Görünen ad",
    signin_btn: "Giriş Yap", signup_btn: "Hesap Oluştur", guest_link: "Misafir olarak devam et",
    verify_title: "E-postanı kontrol et", pin_enter_title: "Profil PIN kodunu gir", cancel: "İptal",
    settings_title: "Ayarlar", sec_playback: "Oynatma", sec_language: "Dil", sec_privacy: "Gizlilik ve Güvenlik",
    set_autoplay_label: "Sonraki bölümü otomatik oynat", set_autoplay_desc: "Bir bölüm bittiğinde sonraki otomatik olarak başlar.",
    set_lang_desc: "Arayüz ve film açıklamaları dili.",
    privacy_pin_desc: "Bu profili açmak için 4 haneli PIN gerekli.",
    pin_new: "Yeni PIN (4 hane)", pin_confirm: "PIN'i onayla", pin_current: "Mevcut PIN", pin_save: "Kaydet",
    pin_enable: "PIN'i etkinleştir", pin_change: "PIN'i değiştir", pin_disable: "PIN'i kapat", pin_enabled_on: "Bu profil için PIN koruması AÇIK.",
    pw_desc: "MTFlix hesabının şifresini güncelle.", pw_current: "Mevcut şifre", pw_new: "Yeni şifre",
    pw_confirm: "Yeni şifreyi onayla", pw_update: "Şifreyi güncelle",
    profile_add_title: "Profil ekle", profile_edit_title: "Profili düzenle",
    profile_name_ph: "İsim", profile_save: "Kaydet", profile_cancel: "İptal", profile_delete: "Sil",
    tab_colors: "Renkler", tab_avatars: "Avatarlar", tab_custom: "Özel", btn_upload: "Resim seç", btn_random: "🎲 Rastgele",
    list_watchlist: "Listem", list_tracking: "Takip",
    hdr_trailer: "Fragmanı izle", hdr_play: "Oynat", hdr_resume: "Devam Et", hdr_start_over: "Baştan Başlat",
    mylist_add: "Listeme Ekle", mylist_in: "Listemde ✓",
    toast_start_over: "Baştan başlatılıyor",
    st_plan: "İzleyecek", st_watching: "İzliyor", st_completed: "Tamamladı", st_hold: "Bekletiyor", st_dropped: "Bıraktı",
    row_trending: "Popüler", row_popmovies: "Popüler Filmler", row_toprated: "Tüm Zamanların En İyileri", row_marvel: "Marvel", row_dc: "DC",
    row_action: "Aksiyon ve Macera", row_scifi: "Bilim Kurgu Dünyaları",
    row_horror: "Işıkları Kapat — Korku", row_comedy: "Keyifli Komediler", row_animation: "Herkese Animasyon",
    row_continue: "İzlemeye Devam Et", row_see_more: "Daha fazla",
    row_tr_series: "Türk Dizileri",
  },
};

const LANGS = [
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "fr", label: "Français" },
  { id: "de", label: "Deutsch" },
  { id: "pt", label: "Português" },
  { id: "tr", label: "Türkçe" },
];

function activeProfile() {
  return getProfiles().find((p) => p.id === localStorage.getItem(LS_SESSION));
}

function lang() {
  return activeProfile()?.lang || "en";
}

function t(key) {
  const table = I18N[lang()] || I18N.en;
  return table[key] ?? I18N.en[key] ?? key;
}

function applyI18n() {
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
}

function diceUrl(style, seed) {
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${encodeURIComponent(seed || "x")}`;
}

function randomSeed() {
  return Math.random().toString(36).slice(2, 10);
}

function isDiceAvatar(p) {
  return Boolean(p?.avatar && p.avatar.type === "dice");
}

function hasImageAvatar(p) {
  return Boolean(p?.avatar && (p.avatar.type === "dice" || p.avatar.type === "custom"));
}

function avatarBackground(p) {
  if (!p?.avatar) return null;
  if (p.avatar.type === "dice") return `url("${diceUrl(p.avatar.style, p.avatar.seed)}") center / cover no-repeat`;
  if (p.avatar.type === "custom") return `url("${p.avatar.data}") center / cover no-repeat`;
  return null;
}

function fileToAvatarDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("not-image"));
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const scale = Math.max(size / image.width, size / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      image.onerror = () => reject(new Error("bad-image"));
      image.src = reader.result;
    };
    reader.onerror = () => reject(new Error("read-error"));
    reader.readAsDataURL(file);
  });
}

function renderAvatarInto(el, p) {
  if (!el || !p) return;
  const bg = avatarBackground(p);
  if (bg) {
    el.textContent = "";
    el.style.background = bg;
  } else {
    el.textContent = (p.name[0] || "?").toUpperCase();
    el.style.background = avatarGradientFor(p);
  }
}

let apiKey =
  TMDB_API_KEY && TMDB_API_KEY !== "YOUR_TMDB_API_KEY"
    ? TMDB_API_KEY
    : localStorage.getItem(LS_KEY) || "";

let genreMaps = { movie: {}, tv: {} };
let heroItems = [];
let heroGroups = []; // heroItems chunked into 3s -- one triangle-of-rectangles per slide
let heroIndex = 0;
let heroTimer = null;
let searchTimer = null;

// The hero rotation has no reason to keep fetching backdrop images and
// touching the DOM while it's hidden behind an open modal, or while the tab
// itself is backgrounded (mobile browsers keep JS timers alive even when
// switched away from) -- competing with an actively-decoding video for CPU
// this way is a real source of stutter/glitches on weaker mobile hardware.
function startHeroRotation() {
  clearInterval(heroTimer);
  if (!heroGroups.length) return;
  if (activeProfile()?.heroRotate === false) return;
  heroTimer = setInterval(() => {
    setHeroSlide((heroIndex + 1) % heroGroups.length);
  }, 8000);
}

function stopHeroRotation() {
  clearInterval(heroTimer);
  heroTimer = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopHeroRotation();
  } else if (currentFilter === "home" && !$("#modal-overlay") && heroGroups.length) {
    startHeroRotation();
  }
});

const ROWS = [
  { id: "trending", titleKey: "row_trending", path: "/trending/all/day", icon: "flame" },
  { id: "popular-movies", titleKey: "row_popmovies", path: "/movie/popular", icon: "crown" },
  { id: "top-rated", titleKey: "row_toprated", path: "/movie/top_rated", icon: "star" },
  // Studio rows: TMDB production company IDs (Marvel Studios / Marvel
  // Entertainment; DC Comics / DC Entertainment / DC Studios), OR-ed with "|".
  { id: "marvel", titleKey: "row_marvel", path: "/discover/movie", params: { with_companies: "420|7505", sort_by: "popularity.desc" }, icon: "marvel" },
  { id: "dc", titleKey: "row_dc", path: "/discover/movie", params: { with_companies: "429|9993|128064", sort_by: "popularity.desc" }, icon: "dc" },
  { id: "action", titleKey: "row_action", path: "/discover/movie", params: { with_genres: 28, sort_by: "popularity.desc" }, icon: "swords" },
  { id: "scifi", titleKey: "row_scifi", path: "/discover/movie", params: { with_genres: 878, sort_by: "popularity.desc" }, icon: "ufo" },
  { id: "horror", titleKey: "row_horror", path: "/discover/movie", params: { with_genres: 27, sort_by: "popularity.desc" }, icon: "ghost" },
  { id: "comedy", titleKey: "row_comedy", path: "/discover/movie", params: { with_genres: 35, sort_by: "popularity.desc" }, icon: "masks" },
  { id: "animation", titleKey: "row_animation", path: "/discover/movie", params: { with_genres: 16, sort_by: "popularity.desc" }, icon: "clapper" },
];

const $ = (sel) => document.querySelector(sel);

function placeholderImage(label) {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='450'><rect width='100%' height='100%' fill='%231e1e2b'/><text x='50%25' y='50%25' fill='%23555a6a' font-family='sans-serif' font-size='20' text-anchor='middle' dominant-baseline='middle'>" +
    (label || "No Image") +
    "</text></svg>";
  return "data:image/svg+xml," + svg;
}

function img(path, size) {
  if (!path) return placeholderImage("No Image");
  // "@" prefix = absolute image URL (TVmaze filler for titles TMDB has no
  // poster for) -- used as-is instead of the TMDB CDN path form.
  if (String(path).startsWith("@")) return String(path).slice(1);
  return IMG_BASE + size + path;
}

// --- TVmaze metadata filler (added) -----------------------------------------
// TVmaze (tvmaze.com) is a free, open TV database with CORS enabled, and it
// carries full data for many Turkish and international series that TMDB
// leaves sparse (missing poster, empty overview). It's queried ONLY to fill
// gaps -- anything TMDB already has always wins. Results are cached per id
// in sessionStorage so a row of 18 cards doesn't fire 18 identical lookups.
const TVMAZE_API = "https://api.tvmaze.com";
const TVMAZE_TTL = 1000 * 60 * 60 * 12; // 12h, session-scoped

function tvmazeCacheGet(key) {
  try {
    const raw = sessionStorage.getItem("mtflix_tvmaze");
    if (!raw) return null;
    const cache = JSON.parse(raw);
    const hit = cache[key];
    if (hit && Date.now() - hit.at < TVMAZE_TTL) return hit.data;
    if (hit) delete cache[key];
  } catch {}
  return null;
}

function tvmazeCacheSet(key, data) {
  try {
    const raw = sessionStorage.getItem("mtflix_tvmaze");
    const cache = raw ? JSON.parse(raw) : {};
    cache[key] = { at: Date.now(), data };
    sessionStorage.setItem("mtflix_tvmaze", JSON.stringify(cache));
  } catch {}
}

// Best-effort: resolve a TMDB show/movie to a TVmaze record via its IMDb id
// (strongest match), falling back to a name + year search. Returns null on
// any failure -- enrichment must never break rendering.
async function tvmazeLookup(r) {
  const cacheKey = r.id != null ? `id:${r.id}` : null;
  if (cacheKey) {
    const hit = tvmazeCacheGet(cacheKey);
    if (hit !== null) return hit;
  }
  let result = null;
  try {
    if (r.external_ids?.imdb_id || r.imdb_id) {
      const res = await fetch(`${TVMAZE_API}/lookup/shows?imdb=${r.external_ids?.imdb_id || r.imdb_id}`);
      if (res.ok) result = await res.json();
    }
    if (!result && r.title) {
      const res = await fetch(`${TVMAZE_API}/search/shows?q=${encodeURIComponent(r.title)}`);
      if (res.ok) {
        const list = await res.json();
        const tmdbYear = year(r.date || "");
        const exact = list.find(
          (x) => x.show?.name.toLowerCase() === r.title.toLowerCase() && (!tmdbYear || !x.show?.premiered || x.show.premiered.startsWith(tmdbYear))
        );
        const loose = list.find((x) => x.show?.name.toLowerCase() === r.title.toLowerCase());
        result = exact?.show || loose?.show || null;
      }
    }
  } catch {
    result = null;
  }
  if (cacheKey) tvmazeCacheSet(cacheKey, result);
  return result;
}

// Fills ONLY what's missing on a TMDB card: blank overview and/or missing
// poster (TVmaze's original "image" is usually a quality poster).
async function enrichItem(item) {
  const needs = item;
  if (!needs || (needs.overview && needs.poster_path)) return item;
  const tvm = await tvmazeLookup({ id: item.id, title: item.tmdb_title || item.title, date: item.date });
  if (!tvm) return item;
  const fixed = { ...item };
  if (!fixed.overview && tvm.summary) {
    const tmp = document.createElement("div");
    tmp.innerHTML = tvm.summary || "";
    fixed.overview = (tmp.textContent || "").trim();
  }
  if (!fixed.poster_path && tvm.image?.original) fixed.poster_path = "@" + tvm.image.original;
  return fixed;
}

// Runs enrichment over a batch of normalized items in parallel.
async function enrichItems(items) {
  return Promise.all(items.map(enrichItem));
}

const LANG_REGION = { en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", pt: "pt-BR", tr: "tr-TR" };

async function tmdb(path, params = {}) {
  const url = new URL(API_BASE + path);
  url.searchParams.set("api_key", apiKey);
  if (!params.language) params.language = LANG_REGION[lang()] || "en-US";
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url);
  if (!res.ok) {
    if (res.status === 401) throw new Error("INVALID_KEY");
    throw new Error(`TMDB request failed (${res.status})`);
  }
  const data = await res.json();
  await learnArabicTitles(url, data);
  return data;
}

// Turkish titles are shown under the name they're known by in the Arab
// world (romanized) instead of TMDB's English title. Keyed by
// "<media_type>:<tmdb id>"; anything not listed keeps its TMDB title.
const TR_ARABIC_TITLES = {
  "tv:274556": "Al Madeena Al Ba'eeda", // Uzak Şehir
  "tv:82328": "Mararat Al Hobb", // Bir Zamanlar Çukurova
  "tv:17635": "Al Ishq Al Mamnu'", // Aşk-ı Memnu
  "tv:34899": "Hareem Al Sultan", // Muhteşem Yüzyıl
  "tv:60930": "Al Sultana Kosem", // Muhteşem Yüzyıl: Kösem
  "tv:70926": "Noor", // Gümüş
  "tv:65555": "Hob Aama", // Kara Sevda
  "tv:60929": "Al Ishq Al Aswad", // Kara Para Aşk
  "tv:44807": "Fatima", // Fatmagül'ün Suçu Ne?
  "tv:34587": "Wadi Al Dhi'ab", // Kurtlar Vadisi
  "tv:74823": "Al Hufra", // Çukur
  "tv:66017": "Qiyamat Ertugrul", // Diriliş: Ertuğrul
  "tv:95603": "Al Mu'assis Othman", // Kuruluş Osman
  "tv:104877": "Anta Atruq Babi", // Sen Çal Kapımı
  "tv:80411": "Al Ta'ir Al Mubakkir", // Erkenci Kuş
  "tv:133490": "Al Qada'", // Yargı
  "tv:213194": "Sharab Al Toot", // Kızılcık Şerbeti
  "tv:210865": "Ta'ir Al Rafraf", // Yalı Çapkını
  "tv:76530": "Hob Abyad Aswad", // Siyah Beyaz Aşk
  "tv:70798": "Aroos Istanbul", // İstanbullu Gelin
  "tv:63549": "Hob Lil Ijar", // Kiralık Aşk
  "tv:68569": "Ommi", // Anne
  "tv:77532": "Imra'a", // Kadın
  "tv:82369": "Ibnati", // Kızım
  "tv:119267": "Ikhwati", // Kardeşlerim
  "tv:96305": "Ibnat Al Safeer", // Sefirin Kızı
  "tv:87623": "Zahrat Al Thaluth", // Hercai
  "tv:100868": "Al Amana", // Emanet
  "tv:7723": "Al Qasam", // Yemin
  "tv:61867": "Al Madd Wal Jazr", // Medcezir
  "tv:62922": "Alf Layla Wa Layla", // Binbir Gece
  "tv:17915": "Alf Layla Wa Layla", // Binbir Gece
  "tv:67570": "Al Hob La Yafham Al Kalam", // Aşk Laftan Anlamaz
  "tv:68388": "Fil Dakhil", // İçerde
  "tv:71096": "Al Ahd", // Söz
  "tv:69459": "Anta Watani", // Vatanım Sensin
  "tv:39014": "Al Awraq Al Mutasaqita", // Yaprak Dökümü
  "tv:64535": "Qutta' Al Turuq Lan Yahkumu Al Alam", // Eşkıya Dünyaya Hükümdar Olmaz
  "tv:90302": "Anta Fi Kul Makan", // Her Yerde Sen
  "tv:73506": "Al Badr", // Dolunay
  "tv:42099": "Al Shamal Wal Janoub", // Kuzey Güney
  "tv:69238": "Hutam", // Paramparça
  "tv:68848": "Jasour Wal Jameela", // Cesur ve Güzel
  "tv:88024": "Istanbul Al Zalima", // Zalim İstanbul
  "tv:92967": "Al Tabib Al Mu'jiza", // Mucize Doktor
  "tv:105052": "Al Sayyid Al Khati'", // Bay Yanlış
  "tv:70788": "Al Sultan Abdul Hamid", // Payitaht: Abdülhamid
  "tv:119806": "Al Munazzama", // Teşkilat
  "tv:219290": "Zuhoor Al Dam", // Kan Çiçekleri
  "tv:231503": "Al Barri", // Yabani
  "tv:219446": "Al A'ila", // Aile
  "tv:121435": "Fatat Al Nafitha", // Camdaki Kız
  "tv:109905": "Shaqqat Al Abriya'", // Masumlar Apartmanı
  "tv:110562": "Al Kha'in", // Sadakatsiz
  "tv:108904": "Al Ghurfa Al Hamra'", // Kırmızı Oda
  "tv:137713": "Thalathat Quroosh", // Üç Kuruş
  "tv:136506": "Al Malhama", // Destan
  "tv:215709": "Al Asira", // Esaret
  "tv:231100": "Hob Bila Hudood", // Hudutsuz Sevda
  "tv:241020": "Al Bara'em Al Hamra'", // Kızıl Goncalar
  "tv:243832": "Habbat Al Lu'lu'", // İnci Taneleri
  "tv:271014": "Al Qalb Al Aswad", // Siyah Kalp
  "tv:245841": "Al Aroos", // Gelin
  "tv:280777": "Itha Khasira Al Malik", // Kral Kaybederse
  "tv:240335": "Ra'ihat Al Sundooq", // Sandık Kokusu
  "tv:218265": "Tuyoor Al Nar", // Ateş Kuşları
  "tv:233314": "Shakhs Akhar", // Bambaşka Biri
  "tv:228979": "Matha Law Ahbabta Katheeran", // Ya Çok Seversen
  "tv:221244": "Risalat Wada'", // Veda Mektubu
  "tv:127588": "Hob Mantiq Intiqam", // Aşk Mantık İntikam
  "tv:62217": "Mawsim Al Karaz", // Kiraz Mevsimi
  "tv:64164": "Banat Al Shams", // Güneşin Kızları
  "tv:80229": "La Tatruk Yadi", // Elimi Bırakma
  "tv:83584": "Al Istidam", // Çarpışma
  "tv:88794": "Al Ghurab", // Kuzgun
  "tv:153515": "Al Sajeen", // Mahkum
  "tv:152326": "Lu'bat Qadari", // Kaderimin Oyunu
  "tv:114973": "Al Aqrab", // Akrep
  "tv:136890": "Al Ghareeba", // Elkızı
  "tv:134155": "Kul Shay' An Al Zawaj", // Evlilik Hakkında Her Şey
  "tv:203572": "Ajmal Minka", // Senden Daha Güzel
  "tv:126248": "Jarh Al Qalb", // Kalp Yarası
  "tv:94607": "Ismi Malak", // Benim Adım Melek
  "tv:113570": "Al Kaffara", // Kefaret
  "tv:50532": "Hayat Jadeeda", // Yeni Hayat
  "tv:50236": "Al Warda Al Sawda'", // Karagül
  "tv:66124": "Tilka Hayati", // O Hayat Benim
  "tv:74660": "Jara'im Sagheera", // Ufak Tefek Cinayetler
  "tv:76560": "Al Sayyida Fazilet Wa Banatuha", // Fazilet Hanım ve Kızları
  "tv:73933": "Hikayatuna", // Bizim Hikaye
  "tv:76500": "Al Muharib", // Savaşçı
  "tv:52645": "Al Tuffaha Al Muharrama", // Yasak Elma
  "tv:78058": "Al Fina'", // Avlu
  "tv:85545": "Al Halaqa", // Halka
  "tv:246621": "Mehmed: Sultan Al Futuhat", // Mehmed: Fetihler Sultanı
  "tv:232132": "Salah Al Din Al Ayyubi: Fatih Al Quds", // Kudüs Fatihi: Selahaddin Eyyubi
  "tv:110655": "Nahdat Al Salajiqa Al Uthma", // Uyanış: Büyük Selçuklu
  "tv:136125": "Al Nadi", // Kulüp
  "tv:79026": "Al Hami", // Hakan: Muhafız
  "tv:100897": "Hob 101", // Aşk 101
  "tv:214079": "Al Khayyat", // Terzi
  "tv:157219": "Muntasaf Al Layl Fi Pera Palas", // Pera Palas’ta Gece Yarısı
  "movie:637920": "Mu'jiza Fil Zinzana 7", // 7. Koğuştaki Mucize
  "movie:785534": "Hayat Waraqiyya", // Kağıttan Hayatlar
  "movie:56919": "Al Hob Yuhibb Al Sudaf", // Aşk Tesadüfleri Sever
  "movie:89584": "Al Fath 1453", // Fetih 1453
  "tv:256440": "Ali Kara", // Alıkara
  "tv:300388": "Wurood Wa Dhunoob", // Güller ve Günahlar
  "tv:302063": "Hatha Al Bahr Sawfa Yafeed", // Taşacak Bu Deniz
  "tv:283123": "Hulm Ashraf", // Eşref Rüya
  "tv:317883": "Ma Zilt Fi 17", // Daha 17
  "tv:320760": "Ana A'rifuk", // Seni Tanıyorum
  "tv:306215": "Anta Man Uhibb", // Sevdiğim Sensin
  "tv:309328": "Fi Al Zill", // Yeraltı
  "tv:49071": "Wadi Al Dhi'ab: Al Kameen", // Kurtlar Vadisi: Pusu
  "tv:306118": "Al A'raf", // Arafta
  "tv:298629": "Al Khalifa", // Halef: Köklerin Çağrısı
  "tv:219826": "Ismi Farah", // Adım Farah
  "tv:321928": "Istanbul Ra'san Ala Aqib", // Altı Üstü İstanbul
  "tv:100624": "Al Da'ira", // Çember
  "tv:242551": "Tall Al Riyah", // Rüzgarlı Tepe
  "tv:259812": "Layla", // Leyla: Hayat... Aşk... Adalet...
  "tv:69246": "Al Azhar Al Hazeena", // Kırgın Çiçekler
  "tv:40417": "Majnoon Layla", // Leyla ile Mecnun
  "tv:93409": "Al Hob Yaj'aluna Nabki", // Aşk Ağlatır
  "tv:76755": "Al Bahr Allathi Fi Qalbi", // Kalbimdeki Deniz
  "tv:85969": "Al Bahr Al Akhdar", // Yeşil Deniz
  "tv:322499": "Ihtimal Hob", // Muhtemel Aşk
  "tv:39176": "Behzat C", // Behzat Ç.: Bir Ankara Polisiyesi
  "tv:32519": "Ezel", // Ezel
  "tv:245914": "Bahar", // Bahar
  "tv:306529": "Akhi", // A.B.İ.
  "tv:214081": "Al Makhlooq", // Yaratılan
  "tv:206180": "Thatun Ukhra", // Zeytin Ağacı
  "tv:271548": "Al Musharradoon", // Sahipsizler
  "tv:131906": "Al Awwal Wal Akheer Anta", // İlk ve Son
  "tv:39892": "Ala Marr Al Zaman", // Öyle Bir Geçer Zaman Ki
  "tv:209544": "Al Qaleel Min Daw' Al Nahar", // Bir Küçük Gün Işığı
  "tv:315179": "Al Qabeeha", // Çirkin
  "tv:215721": "Awdat Al Rooh", // Çınarın Gölgesinde
  "tv:47711": "Feriha", // Adını Feriha Koydum
  "tv:97852": "Ramo", // Ramo
  "tv:68605": "Ta'm Al Hob", // Hangimiz Sevmedik
  "tv:89671": "Al Ishq Al Fakhir", // Afili Aşk
  "tv:322280": "Al Mu'allima Omur", // Ömür Usta
  "tv:158339": "Thalath Akhawat", // Üç Kız Kardeş
  "tv:77994": "Al Shakhsiyya", // Şahsiyet
  "tv:111685": "Jabal Gonul: Hikaya Anadoliyya", // Gönül Dağı
  "tv:204255": "Al Maqbara", // Mezarlık
  "tv:288676": "Jirah Al Rooh", // Alaca
  "tv:251883": "Man Al Tali?", // Kimler Geldi Kimler Geçti
  "tv:292516": "Tathakkar Al Hob", // Aşkı Hatırla
  "tv:48037": "Nisa' Ha'irat", // Umutsuz Ev Kadınları
  "tv:62630": "Al Ishq Mujaddadan", // Aşk Yeniden
  "tv:115464": "Al Sayf Al Akheer", // Son Yaz
  "tv:330784": "Al Qahwa Al Maliha", // Tuzlu Kahve
  "movie:1550338": "Al Mashhad Al Akheer", // Öngörü
  "tv:285594": "Wafa Sultan", // Vefa Sultan
  "tv:65163": "Poyraz Karayel", // Poyraz Karayel
  "tv:301693": "Al Muhtaloon", // Sahtekarlar
  "tv:77026": "Al Bahr Al Aswad", // Sen Anlat Karadeniz
  "tv:69322": "Ra'ihat Al Farawla", // Çilek Kokusu
  "tv:225970": "Jalal Al Din Al Rumi", // Mevlânâ Celâleddîn-i Rûmî
  "tv:99169": "Awlad Al Shawari'", // Sokağın Çocukları
  "tv:197188": "Tabib Al Balda", // Kasaba Doktoru
  "tv:96775": "Manzili", // Doğduğun Ev Kaderindir
  "tv:126255": "Hikayat Jazeera", // Ada Masalı
  "tv:220377": "El Turco", // El Turco
  "tv:284419": "Al Zawja Al Ukhra", // Kuma - The Other Wife
  "tv:101081": "Yakfi An Tabtasim", // Gülümse Yeter
  "tv:278009": "Al Mal Al Qadeem", // Enfes Bir Akşam
  "tv:200680": "Al Teeba", // İyilik
  "tv:302658": "Al Mu'assis Orhan", // Kuruluş: Orhan
  "tv:108179": "Ittasil Bi Mudeer A'mali", // Menajerimi Ara
  "tv:310239": "Mathaf Al Bara'a", // Masumiyet Müzesi
  "tv:202010": "Al Tumooh Al A'ma", // Kus uçusu
  "tv:215275": "Rajul Al Asa", // Çöp Adam
  "movie:1422227": "Al Hob Mujarrad Lahza", // Aşk Sadece Bir An
  "tv:331693": "Hubbi Huwa Al Bahr Al Aswad", // Sevdam Karadeniz
  "tv:297751": "Al Khafaqan", // Çarpıntı
  "tv:278100": "Al Balda Al Sagheera", // Kasaba
  "tv:202736": "Ma Ba'd Al Qudban", // Kıyma
  "tv:229095": "Nuqtat Tahawwul", // Dönence
  "tv:213624": "Waja' Al Qalb", // Yürek Çıkmazı
  "tv:49489": "Sanawat Al Daya'", // Ihlamurlar Altinda
  "tv:111414": "Al Laheeb", // Alev Alev
  "tv:113720": "Janibi Al Aysar", // Sol Yanım
  "tv:233524": "Rawabit Al Qadar", // Kader Bağları
  "tv:320296": "Hayat Al Akhareen", // Başkalarının Hayatı
  "tv:304774": "Al A'ila Al Thamina", // Sekizinci Aile
  "tv:240798": "Ghaddar", // Gaddar
  "tv:205588": "Isma'ni", // Duy Beni
  "tv:256400": "Al Abqari", // Deha
  "tv:225964": "Al Abqari Al Sagheer: Ibn Sina", // Küçük Dahi: İbn-i Sina
  "tv:100628": "Al Sadd", // Baraj
  "tv:49513": "Aziza", // Azize
  "tv:214078": "Shahmaran", // Şahmaran
  "tv:69535": "Qalb Al Madeena", // Bu Şehir Arkandan Gelecek
  "tv:31252": "Asi", // Asi
  "tv:93216": "Najmat Al Shamal", // Kuzey Yıldızı: İlk Aşk
  "movie:1556616": "Bayt Sayfi", // Yaz Evi
  "tv:108382": "Ali Rida", // Arıza
  "tv:314048": "Al Shuja'", // Delikanlı
  "tv:98633": "Al Anqa'", // Zümrüdüanka
  "tv:62553": "Layth Wa Noura", // Kurt Seyit ve Şura
  "tv:210676": "Hatha Al Alam La Yasa'uni", // Ben Bu Cihana Sığmazam
  "tv:226032": "Al Jilani", // Hay Sultan
  "tv:305469": "Wijdan", // Vicdansız
  "tv:280030": "Ghassal", // Gassal
  "tv:138171": "Al Sultan Alp Arslan", // Alparslan: Büyük Selçuklu
  "tv:300926": "Tashreeh Al Fawda", // Kaosun Anatomisi
  "tv:96663": "Bareeq Al Amal", // Baharı Beklerken
  "tv:63030": "Filinta", // Filinta: Bir Osmanlı Polisiyesi
  "movie:1522377": "Alaman, Umniya Wahida", // İki Dünya Bir Dilek
  "tv:156000": "Indama Ya'shaq Al Rajul", // Erkek Severse
  "tv:238711": "Matahat Al Hob", // Sakla Beni
  "tv:253808": "Abwab Al Qadar", // Zamanın Kapıları
  "tv:73766": "Al Ishq Inadan", // İnadına Aşk
  "tv:278006": "Rasa'il Ila Al Mustaqbal", // Geleceğe Mektuplar
  "tv:63858": "Al Harib", // Kaçak
  "tv:300030": "Neeran Al Hasad", // Kıskanmak
  "tv:112745": "Tayf Istanbul", // Bir Başkadır
  "tv:218477": "Al Raya", // Al Sancak
  "tv:66088": "Ughniyat Al Hayat", // Hayat Şarkısı
  "tv:231092": "Al Yaqoot", // Safir
  "tv:79125": "Al Lu'lu'a Al Sawda'", // Siyah İnci
  "tv:310045": "Al Hob Wal Fuqdan", // Ayrılık da Sevdaya Dahil
  "tv:305996": "Mithl Al Hulm", // Rüya Gibi
  "tv:251317": "Al Mawazeen: An Takoon Shakhsan Ma", // Dengeler: Biri Olmak
  "tv:236215": "Hayati Al Ra'i'a", // Şahane Hayatım
  "tv:204925": "Asdiqa' Al Umr", // Tozluyaka
  "tv:303453": "Al Itar Al Akheer", // Son Kare
  "tv:76835": "Ya Istanbul", // Ulan İstanbul
  "tv:97293": "Babel", // Babil
  "tv:48041": "Ishroon Daqeeqa", // 20 Dakika
  "tv:154610": "Abi", // Baba
  "tv:49933": "Ameel Al Hob", // Ruhun Duymaz
  "tv:233492": "Asrar Al Buyoot", // Kirli Sepeti
  "tv:137840": "Aziz", // Aziz
  "tv:333894": "Al Ishq Wal Arsh", // Aşk ve Taht
  "tv:278404": "Zamalat Al Ushaq Al Majhooleen", // Adsız Aşıklar
  "tv:314172": "Lan Yahduth Lana Shay'", // Bize Bi'Şey Olmaz
  "tv:120131": "Al Asif Iskender", // Tozkoparan İskender
  "tv:224054": "Gulcemal", // Gülcemal
  "tv:278272": "Al Mutadarrib", // Çırak
  "tv:244812": "Hob Wa Ghuroor", // Aşk ve Gurur
  "tv:82007": "Dima' Abadiyya Fi Urooq Turkiyya", // Yaşamayanlar
  "tv:320294": "Tabi'at Al Hob", // Doğanın Kanunu
  "tv:49767": "Ba'i'at Al Ward", // Gönülçelen
  "tv:132752": "Barbarossa: Sayf Al Bahr Al Mutawassit", // Barbaroslar: Akdeniz'in Kılıcı
  "tv:205770": "Lita'ti Al Hayat Kama Tasha'", // Gelsin Hayat Bildiği Gibi
  "tv:48619": "Nabd Al Hayat", // Doktorlar
  "tv:49503": "Lughz Al Madi", // Son
  "tv:72893": "Siraj Al Layl", // Ateşböceği
  "tv:301213": "Ana Leman", // Ben Leman
  "tv:65566": "Tareeq Al Hob", // Kördüğüm
  "tv:49482": "Ishq Wa Jaza'", // Aşk ve Ceza
  "tv:110069": "Al Ughniya Allati La Tantahi", // Bitmeyen Şarkı
  "tv:84949": "Al Asif", // Tozkoparan
  "tv:85544": "Al Wisal", // Vuslat
  "tv:139705": "Influencer", // #Etkileyici
  "tv:67144": "Yunus Emre", // Yunus Emre: Aşkın Yolculuğu
  "tv:329662": "Al Zawaj Jameel", // Evlilik Güzeldir
  "tv:198189": "Al Huroob", // Kaçış
  "tv:111980": "Marasli", // Maraşlı
  "tv:238883": "Al Hob Wal Amal", // Aşk ve Umut
  "tv:75365": "Al Dhi'b", // Börü
  "tv:70929": "Lu'bat Al Qadar", // Kaderimin Yazıldığı Gün
  "tv:212799": "Al Fakh", // Tuzak
  "tv:306355": "Al Yasmeen", // Jasmine
  "tv:204990": "Layth The King", // Kral Şakir
  "tv:299847": "Atfal Al Janna", // Cennetin Çocukları
  "tv:312939": "Aisha", // Ayşe
  "tv:69786": "Tilka Al Layla", // Masum
  "tv:76661": "Kut Al Amara", // Mehmetçik: Kut'ül-Amare
  "tv:332679": "Hubbuka Nar", // Sevdan Bir Ateş
  "tv:96342": "Hekimoglu", // Hekimoğlu
  "tv:125527": "Lu'bat Al Hazz", // Baht Oyunu
  "movie:1495723": "Amali Al Akheer", // Metruk Adam
  "tv:51586": "Lu'bat Al Hob", // Unutulmaz
  "tv:225989": "Hala Ijtima'iyya", // Aşkımız Yeter
  "tv:67643": "Shams Al Shita'", // Kış Güneşi
  "tv:158809": "A'ilat Uysal", // Uysallar
  "tv:243959": "Madrasat Al Hurriyya", // Kurtulus Lisesi
  "tv:246614": "Malhamat Al Shajara Al Sawda'", // Kara Ağaç Destanı
  "tv:49378": "Tabbakh Al Sultan", // Yamak Ahmet
  "tv:319994": "Al Shita' Al Aswad", // Kara Kış
  "tv:48296": "Al Farashat Al Zarqa'", // Mavi Kelebekler
  "tv:203699": "Fi Al Sirr Wal Khafa'", // Gizli Saklı
  "tv:226675": "Al Bahth", // Arayış
  "tv:69270": "Ismuhu Al Sa'ada", // Adı Mutluluk
  "tv:71591": "Al Aroos Al Jadeeda", // Yeni Gelin
  "tv:212818": "Al Ra's Al Mahmoom", // Sıcak Kafa
  "tv:107415": "Sharikat Al A'ila", // Aile Şirketi
  "tv:78203": "Mehmed Al Fatih", // Mehmed: Bir Cihan Fatihi
  "tv:50528": "Qasr Al Usfoora", // Serçe Sarayı
  "tv:200761": "Ibtasim Li Qadarik", // Gülümse Kaderine
  "tv:84346": "Fi Qalbi Lil Abad", // Dayan Yüreğim
  "tv:296502": "Al Wareeth", // Veliaht
  "tv:126251": "Wasfat Al Hob", // Aşkın Tarifi
  "tv:304413": "Gupi", // Gupi
  "tv:82345": "Sarkhat Al Umm", // Gülperi
  "tv:47669": "Intiqam", // İntikam
  "tv:226084": "Ma'rakat Watan", // Mahsusa
  "tv:320916": "Qasr Al Marjan", // Mercan Köşk
  "tv:273940": "Intiqam Al Mafia", // Marnalı
  "tv:278004": "Mawsoo'at Istanbul", // İstanbul Ansiklopedisi
  "tv:110068": "Tatar Ramazan", // Tatar Ramazan: Ben Bu Oyunu Bozarım
  "tv:67611": "Al Tabaqa Al Mukhmaliyya", // Yüksek Sosyete
  "tv:332614": "Al Karama", // Haysiyet
  "tv:90210": "La Ahad Ya'lam", // Kimse Bilmez
  "tv:109917": "Al Anbar", // Kehribar
  "tv:138072": "Al Mu'jaba", // Fandom
  "tv:277590": "A'ilat Shakir Pasha", // Şakir Paşa Ailesi: Mucizeler ve Skandallar
  "tv:80164": "Sultan Qalbi", // Kalbimin Sultanı
  "tv:218052": "Ameera Bila Taj", // Taçsız Prenses
  "tv:66071": "Al Intiqam Al Hulw", // Tatlı İntikam
  "tv:228980": "Hikayat Zawaj", // Kendi Düşen Ağlamaz
  "tv:219064": "Mimman Kunna Nahrub Ya Ummi", // Biz Kimden Kaçıyorduk Anne?
  "tv:252791": "Al Kithba", // Yalan
  "tv:222799": "Al Malika", // Kraliçe
  "tv:112167": "Ihtiram", // Saygı
  "tv:233558": "Hajar Al Umniyat", // Dilek Taşı
  "tv:123138": "Fatma", // Fatma
  "tv:134840": "Aradi Bila Qawaneen", // Kanunsuz Topraklar
  "tv:50541": "Al Hayat Ahyanan Hulwa", // Hayat Bazen Tatlıdır
  "tv:93505": "Al Batal", // Şampiyon
  "tv:322554": "Ahwal Layla", // Leyla Hâli
  "tv:274955": "Assaf", // Asaf
  "tv:246701": "Hajara Waraqa Miqass", // Taş Kağıt Makas
  "tv:115661": "Al Mighwar", // Akıncı
  "tv:201694": "Berna Wa Belgin", // Aslında Özgürsün
  "tv:103357": "Wajh Akhar", // Yarım Kalan Aşklar
  "tv:278011": "Al Hob Al Aflatooni", // Platonik
  "tv:104857": "Ya Asafi Ala Shababi", // Gençliğim Eyvah
  "movie:1248795": "Fann Al Hob", // Romantik Hırsız
  "tv:120810": "Abi Al Batal", // Kahraman Babam
  "tv:211144": "Hikaya Khayaliyya", // Bir Peri Masalı
  "tv:270538": "Ard Al Hob Al Jameel", // Güzel Aşklar Diyarı
  "tv:87572": "Aroosat Haribat", // Kaçak Gelinler
  "tv:300322": "Al Aradi Al Mubaraka", // Bereketli Topraklar
  "tv:204553": "Tahweedat Al Balqan", // Balkan Ninnisi
  "tv:51410": "Al Ard Al Tayyiba", // Tek Türkiye
  "tv:210742": "Ahlam Zeynep", // O Kız
  "tv:281280": "Qatarat Al Thalj", // Kardelenler
  "tv:225968": "Al Bahr Al Akhdar: Awdat Al Asdiqa'", // Yeşil Deniz: Milenyum
  "tv:123725": "Yesilcam", // Yeşilçam
  "tv:305505": "Al Mudarrib", // Antrenör
  "tv:242692": "Ma Qablak", // Senden Önce
  "tv:117829": "Al Bara'a", // Masumiyet
  "tv:325358": "Sumood", // Sumud
  "tv:298652": "Khuyoot Al Hayat", // Can Bağı
  "tv:275228": "Al Fata Al Asasi", // Esas Oğlan
  "tv:301373": "Ghareeb Fi Al Mir'at", // Aynadaki Yabancı
  "tv:297058": "Aynaka Kal Bahr Al Aswad", // Gözleri Karadeniz
  "tv:288472": "Funduq Al Ahlam", // Çift Kişilik Oda
  "tv:209144": "Al Musta'jir Al Mithali", // Kusursuz Kiracı
  "tv:310430": "Al Tabib: Fi Hayat Ukhra", // Doktor: Başka Hayatta
  "tv:126416": "Museebat Ra'si", // Baş Belası
  "tv:320578": "Ghaseel Amwal", // Temiz Para
  "tv:274482": "Ummi Ankara", // Annem Ankara
  "tv:228632": "Zawjat Al Ab", // Üvey Anne
  "tv:80664": "Al Hob Al Awwal", // 4N1K İlk Aşk
  "tv:78028": "Maral", // Maral: En Güzel Hikayem
  "tv:304024": "Aqni'a", // Persona
  "tv:205149": "Akhfaytuka Fi Qalbi", // Seni Kalbime Sakladım
  "tv:118888": "Al Dhi'b 2039", // Börü 2039
  "tv:137659": "Hayati Ana", // Benim Hayatım
  "tv:125262": "Asquf Zujajiyya", // Cam Tavanlar
  "tv:271596": "Al Tahqeeq", // Sorgu
  "tv:240800": "Al Azhar Al Barriyya", // Yaban Çiçekleri
  "tv:323385": "Shu'la", // Şule: Senin Hikâyen
  "tv:333438": "Haythu Tushriq Al Shams", // Güneşin Doğduğu Yer
  "tv:47746": "Dumoo' Al Ward", // Aci hayat
  "tv:213059": "Al Jeel Al Thalith", // Darmaduman
  "tv:77474": "Ismuha Zahra", // Adı: Zehra
  "tv:85606": "Abna' Al Ikhwa", // Kardeş Çocukları
  "tv:294338": "Al Mar'a Al Asriyya", // Modern Kadın
  "movie:1044302": "Al Nida' Al Akheer Ila Istanbul", // İstanbul İçin Son Çağrı
  "tv:157438": "Rihlat Al Hob: Haji Bayram Wali", // Aşkın Yolculuğu: Hacı Bayram-ı Veli
  "tv:256401": "Al Dam Al Fasid", // Kötü Kan
  "tv:216199": "Sipahi", // Sipahi
  "movie:468261": "Tayf La Yagheeb", // Sonsuz Aşk
  "movie:32926": "Recep Ivedik 3", // Recep İvedik 3
  "tv:82972": "Al Intiqam", // Can Kırıkları
  "tv:248557": "Al Ghurfa Al Mujawira", // Yan Oda
  "tv:209475": "Behzat C: Mitraqa Wa Warda", // Çekiç ve Gül: Bir Behzat Ç. Hikayesi
  "tv:157297": "Ibni", // Oğlum
  "tv:118918": "Jalal Al Din Al Khawarizmi", // Bozkır Arslanı Celaleddin
  "movie:1006911": "Ij'alni Usaddiq", // Sen İnandır
  "movie:11818": "Wadi Al Dhi'ab: Al Iraq", // Kurtlar Vadisi: Irak
  "tv:316474": "Mira: Al Hayat Ba'd Al Talaq", // Mira: Her Şey Yolundaymış Gibi
  "tv:213664": "Toprak Wa Fidan", // Toprak ile Fidan
  "tv:66494": "Ala Ajnihat Tuyoor Al Hob", // Sevda Kuşun Kanadında
  "tv:216396": "Khayr Al Din Barbarossa: Marsoom Al Sultan", // Barbaros Hayreddin: Sultanın Fermanı
  "tv:111317": "Al Tufoola", // Çocukluk
  "tv:281746": "Kan Ya Makan Fi Istanbul", // Bir Zamanlar İstanbul
  "tv:112369": "Al Mamnoo'", // Yasak
  "movie:1362101": "Al Kahf Al Azraq", // Mavi Mağara
  "tv:298792": "Mira Wa Selim", // Aşk ve Gözyaşı
  "tv:121772": "Waqt Al Mawt", // Ölüm Zamanı
  "tv:285397": "Al Sada: Al Yad Al Khafiyya", // Yankı: Görünmez El
  "tv:240799": "Al Mutasharrid", // Kopuk
  "tv:291671": "Al Qubba'a Al Sawda'", // Siyah Bere
  "tv:99616": "Al Mu'allim", // Öğretmen
  "tv:244842": "Tasfeeq Harr", // Kuvvetli Bir Alkış
  "tv:238522": "Ta'irat Al Sunoonu", // Kod Adı: Kırlangıç
  "tv:209793": "Rajul Ma'a Waqf Al Tanfeeth", // Andropoz
  "tv:112534": "Al Riyah Al Shamaliyya", // Kuzey Rüzgarı
  "tv:280541": "Zembilli", // Zembilli
  "movie:75317": "Al Jathoom", // Dabbe
  "tv:324695": "Ismi Aylamaz", // Benim Adım Aylamaz
  "tv:282141": "Al Ghazal", // Sustalı Ceylan
  "tv:157858": "Al Haqeeqa Wal Khayal", // Hayaller ve Hayatlar
  "tv:303450": "Fera", // FER
  "tv:234669": "Awraq Al Nisyan", // Sarmaşık Zamanı
  "movie:265169": "Al Bayat Al Shatawi", // Kış Uykusu
  "tv:63841": "Ishq", // A.Ş.K.
  "tv:278693": "Duyoon Al Hayat", // Can Borcu
  "movie:1230550": "Fi Aydin Ameena 2", // Sen Büyümeye Bak
  "tv:226090": "Hurr", // Hür
  "tv:67112": "Al Hayat Jameela Bil Hob", // Hayat Sevince Güzel
  "tv:231254": "Ard Al Dam", // Magarsus
  "tv:216913": "Yawm Al Hasm", // Sıfırıncı Gün
  "tv:137320": "Al Mutakhaffi", // Saklı
  "tv:78759": "Hal Yuhibbuni", // Seviyor Sevmiyor
  "tv:92630": "Sa U'teeka Sirran", // Sana Bir Sır Vereceğim
  "tv:112665": "Alwan", // Rengarenk
  "tv:131814": "Hayat Muhattama", // Kırık Hayatlar
  "tv:156416": "Al Dhi'b Al Waheed", // Yalnız Kurt
  "tv:80331": "Hob Al Mala'ika", // Meleklerin Aşkı
  "tv:240282": "Kam Min Al Sufun Ahraqt", // Ne Gemiler Yaktım
  "tv:152500": "Al Hob Al Khafi", // Annemizi Saklarken
  "tv:333821": "Nisf Al Umm", // Anne Yarısı
  "tv:226053": "Akif", // Akif
  "tv:203205": "Al Faqeera Wal Ameer", // Seversin
  "tv:123187": "Mavera", // Mavera: Hace Ahmed Yesevi
  "movie:1285660": "Al Mudallal", // Şımarık
  "movie:1230085": "Al Ramad", // Kül
  "tv:226086": "Al Bab", // Kapı
  "tv:247219": "Al Uqda", // Düğüm
  "tv:312053": "Tahta Nafs Al Matar", // Aynı Yağmur Altında
  "tv:248029": "La Takhaf Ana Bi Janibik", // Korkma Ben Yanındayım
  "tv:111982": "Qissa Qadeema", // Eski Hikaye
  "tv:88521": "Al Latkha", // Leke
  "tv:109914": "Waqt Al Hijra", // Göç Zamanı
  "movie:952062": "Recep Ivedik 7", // Recep İvedik 7
  "tv:277856": "La Tabki Istanbul", // Sen Ağlama İstanbul
  "tv:111531": "Wa'd Sharaf", // Şeref Sözü
  "tv:262936": "Al Muhtal", // Kalpazan
  "tv:120812": "Kan Ya Makan Fi Qubrus", // Bir Zamanlar Kıbrıs
  "tv:117578": "Laqad Intazartuka Katheeran", // Seni Çok Bekledim
  "tv:226035": "Qasr Ramazan Bey", // Eyvah! Ramazan Bey
  "tv:283483": "Al Murahana Ala Al Shabah", // Bir İhtimal Daha Var
  "movie:1387198": "Taqatu' Turuq", // 39 Derecede Aşk
  "tv:282224": "Yawm Akhar", // Başka Bir Gün
  "tv:71562": "Al I'sar Allathi Bi Dakhili", // İçimdeki Fırtına
  "tv:120756": "Al Wakala", // Acans
  "tv:126300": "Hob Bil Sudfa", // Kazara Aşk
  "tv:226054": "Al Sitar", // Şebeke
  "tv:222899": "Mu'jizat Al Qarn", // Yüz Yıllık Mucize
  "tv:319473": "Fi Al Zill", // في الظل
  "tv:105749": "Hob Fi Al Illiyya", // Çatı Katı Aşk
  "movie:1386792": "Lefter: Qissa Ghayr Adiyya", // Lefter: Bir Ordinaryüs Hikayesi
  "movie:1074262": "10 Ayyam Min Hayat Rajul Sayyi'", // Kötü Adamın 10 Günü
  "tv:228995": "Ughniyat Al Sayf", // Yaz Şarkısı
  "tv:82621": "Litr Dumoo'", // Bir Litre Gözyaşı
  "tv:49835": "Al Sa'ada Al A'iliyya", // Aile Saadeti
  "tv:284640": "Al Sooq", // Piyasa
  "tv:80543": "Al Ummahat Wal Walidat", // Analar ve Anneler
  "movie:254712": "Al Jathoom: Rooh Mal'oona", // Dabbe: Cin Çarpması
  "tv:278180": "Al Sharika", // Holding
  "tv:48732": "Al Yateema", // Eve Düşen Yıldırım
  "tv:225965": "Al Fath Al Atheem", // Kızılelma: Bir Fetih Öyküsü
  "movie:292828": "Al Jathoom: Bi Dakhili Shabah", // Dabbe: Zehr-i Cin
  "tv:238876": "Aduww Al Hob", // Aşka Düşman
  "tv:226039": "Yawmiyyat Al Jami'a", // Üniversdeli
  "tv:302928": "Marfood", // Sakıncalı
  "tv:76532": "Gulizar", // Gülizar
  "tv:82377": "Riyah Majnoona", // Bir Deli Rüzgar
  "tv:111839": "Al Amana", // Emanet
  "tv:261942": "Al Nuqta Al Amya'", // Kör Nokta
  "movie:994751": "Ah Belinda", // Aaahh Belinda
  "tv:225971": "Ayyam Al Nar", // Yangın Günleri: Independenta
  "movie:1315706": "Sijjin 8", // Siccîn 8
  "tv:252766": "Arjen", // Arjen: Azap Yolu
  "tv:212796": "Lu'bat Al Hayat", // Hayat Bugün
  "movie:133666": "Al Jathoom 2", // Dabbe 2
  "movie:443486": "Istanbul Al Hamra'", // İstanbul Kırmızısı
  "tv:82606": "Amal Wahid Yakfi", // Bir Umut Yeter
  "tv:119259": "La Shay'", // Hiç
  "movie:629583": "Hakatha Hiya Al Dunya", // Dünya Hali
  "movie:1169361": "10 Ayyam Min Hayat Rajul Katheer Al Tasa'ul", // Meraklı Adamın 10 Günü
  "movie:944152": "Daqa Al Khinaq", // Boğa Boğa
  "tv:49778": "Sanawat Fi Mahabb Al Reeh", // Doludizgin Yıllar
  "tv:92620": "Asdiqa' Jayyidoon", // Arkadaşlar İyidir
  "movie:566067": "Mughamarat Khabeer Al Kofta", // Hedefim Sensin
  "tv:239492": "Bahar: Al'ab Al Qadar", // Kader Oyunları
  "tv:86628": "Al Qanoon", // Racon: Ailem İçin
  "tv:227099": "Al Manfa Al Azraq", // Maviye Sürgün
  "tv:84151": "Al Malhama Al Akheera", // Son Destan
  "tv:270775": "Al Toot Al Aswad", // Karadut
  "tv:115597": "10 Alaf Khutwa", // 10 Bin Adım
  "movie:577990": "Tijara Munazzama 2", // Organize İşler: Sazan Sarmalı
  "tv:109919": "Al Amal La Yumkin Taqyeeduh", // Umuda Kelepçe Vurulmaz
  "movie:140485": "Hayy Yurzaq", // Sağ Salim
  "tv:228523": "Lan U'teeki Lil Ghareeb", // Vermem Seni Ellere
  "movie:1289004": "Sijjin 7", // Siccîn 7
  "tv:111940": "Katabtu Ismaka Fi Qalbi", // Adını Kalbime Yazdım
  "tv:321223": "Al Hissa", // P.A.Y.
  "movie:603566": "Sirr Al Mutanazzah Al Khafi", // Can Dostlar
  "movie:568490": "Dhi'b", // Börü
  "movie:456669": "In Adat Fa Hiya Lak", // Dönerse Senindir
  "tv:138071": "Hatman Yawman Ma", // Elbet Bir Gün
  "tv:288820": "10 A'wam Fi Jazeerat Al Shaytan", // Şeytan Adası'nda Esir Türk: Polis Cemil
  "movie:321050": "Araka Bi Qalbi", // Mucize
  "movie:522828": "Zawj Ummi", // Cici Babam
  "movie:327301": "Al Sooq", // Çarşı Pazar
  "tv:241209": "Al Nahb", // Kara
  "tv:273506": "Al Hadeeqa Al Sirriyya", // Gizli Bahçe
  "tv:78178": "Al Hayat Al Masrooqa", // Çalınmış Hayatlar
  "movie:414827": "Sijjin 3: Al Ishq Al Mal'oon", // Siccîn 3: Cürmü Aşk
  "movie:31061": "Recep Ivedik 2", // Recep İvedik 2
  "tv:205204": "Ah Ayn", // Ah Nerede
  "movie:236317": "Dunyaya", // Benim Dünyam
  "movie:706085": "Al Mulahaqa", // AV The Hunt
  "tv:104529": "Waqt Al Ishq", // Aşk Zamanı
  "movie:391649": "Sani' Al Aqfal", // Küçük Esnaf
  "tv:301899": "Ana Ummuha", // Ben Onun Annesiyim
  "movie:505544": "Qa'at Al Zafaf", // Düğüm Salonu
  "movie:1314169": "Al Tawila", // Tezgah
  "movie:528372": "Muslum", // Müslüm
  "tv:156751": "Hal Satakoon Minna?", // Bizden Olur Mu?
  "movie:388192": "Sijjin 2", // Siccîn 2
  "movie:334175": "Sijjin", // Siccîn
  "tv:245238": "Wa Matha Ba'd?", // Yarın Yokmuş Gibi
  "movie:946726": "Bayna Aydin Ameena", // Sen Yaşamaya Bak
  "movie:38614": "Comedia Romansiyya", // Romantik Komedi
  "movie:376050": "Hikayatuna", // Bizim Hikaye
  "movie:211505": "Al Jathoom: Istihwath Al Jinn", // Dabbe: Bir Cin Vakası
  "movie:657247": "Meerath Abi", // Baba Parası
  "tv:49921": "Jurh Al Firaq", // Hicran Yarası
  "tv:244340": "Dumoo' Al Aroos", // Bir Sevdadır
  "movie:474698": "Sijjin 4", // Siccîn 4
  "movie:1001692": "Ughniyat Al Quloob", // Gönül
  "movie:1210338": "Ba'd Al Wilada", // Lohusa
  "tv:240801": "Al Nujoom Ba'eeda Anni", // Yıldızlar Bana Uzak
  "movie:615982": "Sijjin 6", // Siccîn 6
  "movie:438703": "Recep Ivedik 5", // Recep İvedik 5
  "movie:1575732": "Al Utla Al Akheera", // Son Bayram
  "movie:52667": "Al Hayat Al Asliyya", // Neşeli Hayat
  "movie:385194": "Ibta'id Anni!", // Git Başımdan
  "movie:171160": "Hulm Al Farasha", // Kelebeğin Rüyası
  "movie:683809": "Zengo", // Zengo
  "movie:210408": "Al Ishq Ahmar", // Aşk Kırmızı
  "tv:277303": "Laqad Aqsamt", // Bir Yemin Ettim
  "movie:474720": "Murr Hulw Hamid", // Acı Tatlı Ekşi
  "movie:1737364": "Al Intiqam: Australia", // Revenge: Australia
  "tv:236079": "Al Ghamam Al Aswad", // Kuzgun: Dipsiz Karanlık
  "tv:109101": "Sayyidat Al Qarya", // Hanım Köylü
  "tv:195021": "Ismuhu Al Hob", // Adı Sevgi
  "movie:674349": "Mu'tamar Al Tujjar", // Bayi Toplantısı
  "movie:429235": "Ukht Zawji", // Görümce
  "tv:49614": "Hurqat Al Hob", // Aşk Yakar
  "movie:257343": "Recep Ivedik 4", // Recep İvedik 4
  "tv:225967": "Al Mun'ataf", // Şanzelize Düğün Salonu
  "movie:606413": "Al Sihr", // Aykut Enişte
  "movie:271910": "Hayy Yurzaq 2: Al Awda Ila Nuqtat Al Bidaya", // Sağ Salim 2: Sil Baştan
  "tv:204164": "Ismi Gultepe", // Benim Adım Gültepe
  "movie:171179": "Wada'an Lil Uzoobiyya", // Romantik Komedi 2: Bekarlığa Veda
  "movie:1026822": "Hulwati", // Cici
  "movie:52148": "Al Dameer", // Vicdan
  "tv:195368": "Rihlati Ila Al Shuhra", // Nasıl Fenomen Oldum
  "tv:277580": "Al Hob, Al Zawaj, Al Talaq", // Aşk Evlilik Boşanma
  "tv:201881": "Nisfi Al Akhar", // Diğer Yarım
  "movie:58637": "Wadi Al Dhi'ab: Filasteen", // Kurtlar Vadisi: Filistin
  "tv:225972": "Da'ha Li", // Organizasyon Bizim İşimiz
  "tv:298614": "Sajeen Al Hob", // Aşka Mahkum
  "movie:453498": "Ma Thanb Fatmagul?", // Fatmagül'ün Suçu Ne
  "tv:310774": "Al Tareeq Ila Al Manzil", // Eve Giden Yol
  "movie:562280": "Umoor Mutashabika", // Kafalar Karışık
  "movie:477297": "Madrasat Al Raqs", // Sen Kiminle Dans Ediyorsun?
  "movie:529488": "Kul Shay' Ma'ak Jameel", // Her Şey Seninle Güzel
  "movie:546507": "Sijjin 5", // Siccîn 5
  "tv:230091": "Al Madar", // Dönence
  "movie:879080": "Mahrajan Al Troubadour", // Âşıklar Bayramı
  "movie:657229": "Hob Bila Wa'y", // Şuursuz Aşk
  "movie:474718": "Badlat Al Arees", // Damat Takımı
  "movie:499639": "Kayhan", // Kayhan
  "movie:549650": "Asdiqa' Al Tareeq 2", // Yol Arkadaşım 2
  "movie:1501698": "Al Rihla Al Akheera", // Son Sefer
  "movie:361411": "Al Ghool", // Gulyabani
  "movie:710277": "Hayat", // Hayat
  "movie:1415670": "Al Abtal", // Şampiyonlar
  "movie:859546": "Saff Al Mushaghibeen Mujaddadan", // Hababam Sınıfı: Yaz Oyunları
  "movie:477300": "Akhi Ana 2", // Kardeşim Benim 2
  "movie:445650": "Anti Kul Shay'", // Sen Benim Her Şeyimsin
  "movie:745514": "Al Muhtal", // Gelincik
  "movie:256546": "Mushkilat Aylool Al Sagheera", // Bi Küçük Eylül Meselesi
  "movie:539186": "Al Akhawat", // Kız Kardeşler
  "tv:238882": "Al Qafas Al Thahabi", // Altın Kafes
  "movie:665090": "Al Comedia Al Sawda' 2: Majaneen", // Karakomik Filmler 2: Deli
  "tv:226028": "Jareemat Qatl Fi Funduq Biltmore Am 1973", // 1973 Biltmore Oteli Cinayeti
  "movie:631475": "Manahil Al Asal", // Kovan
  "movie:665089": "Al Comedia Al Sawda' 2: Al Meerath", // Karakomik Filmler 2: Emanet
  "movie:334613": "Yusuf Yusuf", // Yusuf & Yusuf
  "tv:69336": "Al Arees Al Ra'i'", // Şahane Damat
  "movie:1625084": "Al Awda Ila Al Bayt", // Dönmek İçin Eve
  "movie:459914": "4N1K", // 4N1K
  "movie:817889": "Qiyamat Al Hob", // Aşkın Kıyameti
  "movie:386591": "Jurh Ummi", // Annemin Yarası
  "movie:187976": "Al Raqs Ma'a Al Wuhoosh 2: Nuhibb Thalik Ya Jaddi", // Çakallarla Dans 2: Hastasıyız Dede!
  "movie:665766": "Al Atrak Qadimoon: Sayf Al Adala", // Türkler Geliyor: Adaletin Kılıcı
  "movie:496748": "Deliha 2", // Deliha 2
  "movie:381938": "Akhi Ana", // Kardeşim Benim
  "tv:335720": "Al Madeena Al Ba'eeda - Mudablaj", // المدينة البعيدة - مدبلج
  "movie:585969": "Uqtulni Ya Habibi", // Öldür Beni Sevgilim
  "movie:474715": "Waqt Al Sa'ada", // Mutluluk Zamanı
  "movie:1237081": "Thikraka Takfi", // Hatıran Yeter
  "movie:54269": "Al Uthmani Al Akheer", // Son Osmanlı: Yandım Ali
  "movie:502127": "Heena Yaghfu Al Hob", // Aşk Uykusu
  "tv:238079": "Asateer Al Tareekh", // Tarihin Efsaneleri
  "movie:546511": "Gurbuz: Kun Hathiran", // Gürbüz: Hadi Allah'a Emanet
  "movie:625489": "Recep Ivedik 6", // Recep İvedik 6
  "movie:332971": "Al Risala Al Akheera", // Son Mektup
  "movie:493614": "Gharam Fi Istanbul", // İstanbul'da Randevu
  "movie:419530": "Ab Hindu-Turki", // Bir Baba Hindu
  "movie:940124": "Majmoo'a Bila Hadaf", // Amacı Olmayan Grup
  "movie:30634": "Tijara Munazzama", // Organize İşler
  "movie:433138": "Hooriyya Ala Qaribi", // Olanlar Oldu
  "movie:231030": "Al Awda Lil Watan", // Eve Dönüş: Sarıkamış 1915
  "tv:124125": "Al Khatt Al Fasil", // Bizi Ayıran Çizgi
  "movie:597066": "Shaytan Al Bosphorus", // Vahşi Bir Erkek Sevdim
  "movie:77862": "Fi Sama' Al Watan", // Anadolu Kartalları
  "movie:422991": "Al Tuffah Al Hamid", // Ekşi Elmalar
  "movie:447447": "Al Habib", // Tatlım Tatlım
  "movie:1084293": "Khass Bil Nisa'", // Kadınlara Mahsus
  "movie:411785": "Isabat Al Nisa'", // Beş Ateşli Kadın
  "movie:625462": "Qal'at Al Hikayat", // Masal Şatosu: Sihirli Davet
  "movie:578796": "Ghubar Al Madi", // Toz
  "movie:67077": "Shajarat Al Dulb", // Çınar Ağacı
  "movie:511912": "Azraq Azraq", // Mavi Mavi
  "movie:356159": "Omer Sa'ih Fi Al Jazeera Al Arabiyya", // Turist Ömer Arabistan'da
  "movie:1368165": "Al Qadar", // Mukadderat
  "movie:435792": "Zawaj Ala Al Waraq", // El Değmemiş Aşk
  "movie:751696": "Al Mathar 5 (Maryam)", // Araf 4: Meryem
  "movie:699395": "Malazgirt 1071", // Malazgirt 1071
  "movie:278317": "Risala Min Al Janna", // Kendime İyi Bak
  "movie:629500": "Zakhrafat Al Qatl", // Cinayet Süsü
  "movie:66574": "Mahattat Tahseel Al Rusoom", // Gişe Memuru
  "movie:1502089": "Khareef Al Umr", // Bir Ömrün Sonbaharı
  "movie:584556": "Madrasat Al Mawahib", // Aslı Gibidir
  "movie:752973": "Masroor Bima Anjazt", // İyi ki Yapmışım
  "movie:668427": "Zal Al Ba's", // Geçmiş Olsun
  "tv:332366": "Nisf Al Umm", // Anne Yarısı
  "movie:49834": "Al Alamiyya", // Beynelmilel
  "movie:658788": "Layla Qadima", // Gece Gelen: Cin Bebek
  "movie:436824": "Hob Fi Al Hisab", // Hesapta Aşk
  "movie:35963": "Ejder Kapani", // Ejder Kapanı
  "movie:595171": "Al Bab", // Kapı
  "movie:1042633": "Bi Tareeqati Al Khassa", // Kendi Yolumda
  "movie:473181": "Al Haris Murad", // Fatih'in Fedaisi Kara Murat
  "movie:1101377": "Lusoos Ala Maw'id", // Boğaziçi Soygunu
  "movie:418515": "Thata Marra Tifl", // Bir Gün Bir Çocuk
  "movie:602908": "Shiryan Al Hayat: Suriya", // Hayat Çizgisi: Suriye
  "tv:72939": "Tuyoor Bila Ajniha", // Kanatsız Kuşlar
  "tv:33935": "Lu'bat Al Hayat", // لعبة الحياة
  "tv:121461": "Al Tuffaha Al Muharrama", // التفاحة المحرمة
  "tv:337372": "Ashraf Tek", // Eşref Tek
};

// Arabic names for every other Turkish title, learned from TMDB's Arabic
// translations as lists and details load (see learnArabicTitles). Same keys
// as the table above; kept in localStorage so saved titles keep their name.
const LS_AR_TITLES = "mtflix_ar_titles";
const arTitleCache = (() => {
  try {
    return JSON.parse(localStorage.getItem(LS_AR_TITLES)) || {};
  } catch {
    return {};
  }
})();
// Turkish titles TMDB has no Arabic name for -- not asked about again this session.
const arTitleMisses = new Set();

// Rough letter-by-letter romanization, used only for Turkish titles whose
// Arabic name isn't in the table above (new releases). Arabic doesn't write
// short vowels, so the result is approximate ("Halm" for "Hulm") -- adding
// the title to the table is the real fix.
const AR_LETTERS = {
  "ا": "a", "أ": "a", "إ": "i", "آ": "a", "ى": "a", "ة": "a", "ع": "a", "ء": "", "ؤ": "u", "ئ": "i",
  "ب": "b", "ت": "t", "ث": "th", "ج": "j", "ح": "h", "خ": "kh", "د": "d", "ذ": "dh", "ر": "r", "ز": "z",
  "س": "s", "ش": "sh", "ص": "s", "ض": "d", "ط": "t", "ظ": "z", "غ": "gh", "ف": "f", "ق": "q", "ك": "k",
  "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w", "ي": "y", "،": ",", "؟": "?",
};

function romanizeArabic(text) {
  if (!/[؀-ۿ]/.test(text)) return text;
  const isConsonant = (c) => c !== undefined && /^[b-df-hj-np-tv-z]+$/.test(AR_LETTERS[c] || "");
  const word = (w) => {
    if (w === "و") return "Wa";
    let prefix = "";
    if (w.length > 4 && w.startsWith("وال")) [prefix, w] = ["Wal ", w.slice(3)];
    else if (w.length > 3 && w.startsWith("ال")) [prefix, w] = ["Al ", w.slice(2)];
    const chars = [...w];
    let out = "";
    chars.forEach((c, i) => {
      let r = c in AR_LETTERS ? AR_LETTERS[c] : c;
      // و / ي read as long vowels after a consonant, unless a vowel follows.
      if ((c === "و" || c === "ي") && isConsonant(chars[i - 1]) && (i === chars.length - 1 || isConsonant(chars[i + 1]))) {
        r = c === "و" ? "oo" : i === chars.length - 1 ? "i" : "ee";
      } else if (isConsonant(c) && isConsonant(chars[i + 1]) && chars[i + 1] !== "و" && chars[i + 1] !== "ي") {
        // Break up clusters the unwritten short vowels would have separated.
        if (i === 0 || isConsonant(chars[i + 2])) r += "a";
      }
      out += r;
    });
    return prefix + out.charAt(0).toUpperCase() + out.slice(1);
  };
  return text
    .replace(/[ً-ْـ]/g, "")
    .split(/\s+/)
    .map(word)
    .join(" ");
}

function arabicTitle(type, id, fallback) {
  const key = `${type}:${id}`;
  return TR_ARABIC_TITLES[key] || (arTitleCache[key] && romanizeArabic(arTitleCache[key])) || fallback;
}

function tmdbItemKey(r) {
  return `${r.media_type || ("title" in r ? "movie" : "tv")}:${r.id}`;
}

// Every movie/show object in a TMDB response: the response itself (details),
// its result lists, and lists appended one level down (similar, credits...).
function tmdbTitleItems(data) {
  const out = [];
  const visit = (o, depth) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach((x) => visit(x, depth));
    if (o.id && o.original_language) out.push(o);
    if (depth < 2) Object.values(o).forEach((v) => visit(v, depth + 1));
  };
  visit(data, 0);
  return out;
}

// When a response contains Turkish titles whose Arabic name isn't known yet,
// repeats the same request in Arabic and remembers the names. Never throws:
// a failure just leaves those titles under their TMDB name.
async function learnArabicTitles(url, data) {
  const unknown = (r) => {
    const key = tmdbItemKey(r);
    return r.original_language === "tr" && !TR_ARABIC_TITLES[key] && !arTitleCache[key] && !arTitleMisses.has(key);
  };
  const missing = tmdbTitleItems(data).filter(unknown);
  if (!missing.length) return;
  try {
    const arUrl = new URL(url);
    arUrl.searchParams.set("language", "ar-SA");
    const res = await fetch(arUrl);
    if (!res.ok) return;
    const names = {};
    tmdbTitleItems(await res.json()).forEach((r) => (names[tmdbItemKey(r)] = r.title || r.name || ""));
    missing.forEach((r) => {
      const key = tmdbItemKey(r);
      // Untranslated titles come back in English/Turkish -- only keep real Arabic.
      if (/[\u0600-\u06FF]/.test(names[key] || "")) arTitleCache[key] = names[key];
      else arTitleMisses.add(key);
    });
    localStorage.setItem(LS_AR_TITLES, JSON.stringify(arTitleCache));
  } catch {}
}

// Keys of the Turkish titles whose Arabic name contains the query, ignoring
// case, spaces and apostrophes ("al madeena", "almadeena", "Ba'eeda").
function arabicTitleMatches(query) {
  const fold = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const q = fold(query);
  if (q.length < 3) return [];
  // Learned names match in either spelling: Arabic letters or romanized.
  const names = (key) => [TR_ARABIC_TITLES[key], arTitleCache[key], arTitleCache[key] && romanizeArabic(arTitleCache[key])];
  return [...new Set([...Object.keys(TR_ARABIC_TITLES), ...Object.keys(arTitleCache)])]
    .filter((key) => names(key).some((name) => name && fold(name).includes(q)))
    .slice(0, 8);
}

// TMDB's search doesn't know the Arabic names, so titles matched by Arabic
// name are fetched by id and listed ahead of TMDB's own results.
async function searchMulti(query, params = {}) {
  const [data, byArabicName] = await Promise.all([
    tmdb("/search/multi", { query, include_adult: false, ...params }),
    Promise.all(
      arabicTitleMatches(query).map(async (key) => {
        const [type, id] = key.split(":");
        try {
          return { ...(await tmdb(`/${type}/${id}`, { ...params })), media_type: type };
        } catch {
          return null;
        }
      })
    ),
  ]);
  const found = byArabicName.filter(Boolean);
  const seen = new Set(found.map((r) => `${r.media_type}:${r.id}`));
  return { ...data, results: [...found, ...data.results.filter((r) => !seen.has(`${r.media_type}:${r.id}`))] };
}

function normalizeItem(r, forcedType) {
  const type = r.media_type || forcedType || "movie";
  const tmdbTitle = r.title || r.name || "Untitled";
  return {
    id: r.id,
    media_type: type,
    title: arabicTitle(type, r.id, tmdbTitle),
    // TMDB's own title, kept for the TVmaze name search.
    tmdb_title: tmdbTitle,
    poster_path: r.poster_path,
    backdrop_path: r.backdrop_path,
    vote_average: r.vote_average || 0,
    date: r.release_date || r.first_air_date || "",
    overview: r.overview || "",
  };
}

// TMDB's "Science Fiction" (id 878) is shown under the shorter "Sci-Fi".
function genreName(g) {
  return g.id === 878 ? "Sci-Fi" : g.name;
}

async function loadGenres() {
  try {
    const [m, t] = await Promise.all([tmdb("/genre/movie/list"), tmdb("/genre/tv/list")]);
    m.genres.forEach((g) => (genreMaps.movie[g.id] = genreName(g)));
    t.genres.forEach((g) => (genreMaps.tv[g.id] = g.name));
  } catch (_) {}
}

function year(dateStr) {
  return dateStr ? dateStr.slice(0, 4) : "";
}

function rating(v) {
  return v ? v.toFixed(1) : "—";
}

function bookmarkSvg() {
  return '<svg viewBox="0 0 24 24"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>';
}

// Wide 16:9 card for the Continue Watching row: backdrop, title, what is
// left of it, a play badge and the teal progress bar along the bottom.
function landscapeCardHTML(item, opts = {}) {
  const pct = item.progressPct || 0;
  const left = !item.remainingMin
    ? ""
    : item.remainingMin >= 60
    ? `${Math.floor(item.remainingMin / 60)}h ${item.remainingMin % 60}m left`
    : `${item.remainingMin}m left`;
  const sub =
    item.media_type === "tv" && item.episode
      ? (() => {
          const shown = displayEpisode(item.id, item.season || 1, item.episode);
          return `S${shown.season} · E${shown.episode}${pct ? ` · ${pct}%` : ""}`;
        })()
      : left || (pct ? `${pct}% watched` : "Continue");
  const menu = opts.removable
    ? `<button class="card-menu-btn" data-remove-continue-id="${item.id}" aria-label="More options" aria-haspopup="true">⋮</button>`
    : "";
  // Two pictures: the wide backdrop for a PC screen, and the poster for a
  // phone, where the card is a small upright tile with its name underneath.
  return `
    <article class="card card-landscape${opts.removable ? " has-menu" : ""}" data-type="${item.media_type}" data-id="${item.id}">
      <div class="card-landscape-media">
        <img class="card-landscape-img" loading="lazy" src="${img(item.backdrop_path || item.poster_path, item.backdrop_path ? "w780" : "w500")}" alt="" onerror="this.onerror=null;this.src=placeholderImage()">
        <img class="card-landscape-poster" loading="lazy" src="${img(item.poster_path, "w342")}" alt="" onerror="this.onerror=null;this.src=placeholderImage()">
        <span class="card-landscape-shade"></span>
        <span class="card-landscape-play" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        ${menu}
      </div>
      ${pct ? `<div class="card-progress"><span style="width:${pct}%"></span></div>` : ""}
      <div class="card-landscape-info">
        <div class="card-landscape-title">${escapeHtml(item.title)}</div>
        <div class="card-landscape-sub">${escapeHtml(sub)}</div>
      </div>
    </article>`;
}

function cardHTML(item, opts = {}) {
  if (opts.landscape) return landscapeCardHTML(item, opts);
  const shownCardEp = item.episode ? displayEpisode(item.id, item.season || 1, item.episode) : null;
  const epBadge = shownCardEp ? `<div class="card-ep-badge">S${shownCardEp.season} · E${shownCardEp.episode}</div>` : "";
  const menu = opts.removable
    ? `<button class="card-menu-btn" data-remove-continue-id="${item.id}" aria-label="More options" aria-haspopup="true">⋮</button>`
    : "";
  return `
    <article class="card${opts.removable ? " has-menu" : ""}" data-type="${item.media_type}" data-id="${item.id}">
      <img class="card-poster" loading="lazy" src="${img(item.poster_path, "w500")}" alt="${escapeHtml(item.title)}" onerror="this.onerror=null;this.src=placeholderImage()">
      ${item.progressPct ? `<div class="card-progress"><span style="width:${item.progressPct}%"></span></div>` : ""}
      ${epBadge}
      ${menu}
      <div class="card-info">
        <div class="card-title">${escapeHtml(item.title)}</div>
        <div class="card-sub">
          <span class="card-rating">★ ${rating(item.vote_average)}</span>
          <span>${year(item.date)}</span>
        </div>
      </div>
    </article>`;
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str == null ? "" : str;
  return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function skeletonRow(count = 8) {
  return Array.from({ length: count }, () => '<div class="skeleton-card"></div>').join("");
}

// Small coloured icon in front of a row's name -- a flame for Trending, a
// crown for Popular, the Marvel and DC marks, a star, swords, a saucer, a
// mask, the comedy masks and a clapperboard. Each one is a plain inline SVG
// with its own gradient, so nothing extra has to be downloaded; the soft glow
// around it comes from styles.css (.row-icon).
const ROW_ICONS = {
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="url(#icRow)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="icRow" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="M7 4.5v15M17 4.5v15M2.5 9.5h4.5M2.5 14.5h4.5M17 9.5h4.5M17 14.5h4.5"/></svg>',
  flame:
    // The fire emoji shape (flame with a hollow middle), in the site's teal.
    '<svg viewBox="0 0 24 24"><defs><linearGradient id="icFlame" x1="0" y1="1" x2="0.4" y2="0"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><path fill="url(#icFlame)" fill-rule="evenodd" d="M13.1 1.8c.4 2.7 2.6 4.3 4.1 6.4 1.6 2.2 2.5 4.3 2.1 6.6a7.4 7.4 0 0 1-14.6-.9c.2-2.2 1.2-4 2.7-5.6-.4 1.9.5 3.3 1.7 3.6 1.4.3 2.3-1.1 2.1-2.9-.3-2.9 0-5.5 1.9-7.2zM12.9 12.4c1.9 1.4 2.8 2.8 2.8 4.2a2.9 2.9 0 1 1-5.8 0c0-1.4 1-2.9 3-4.2z"/></svg>',
  crown:
    '<svg viewBox="0 0 24 24"><defs><linearGradient id="icCrown" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><path fill="url(#icCrown)" d="M2.6 7.4l4.3 3.1L12 3.6l5.1 6.9 4.3-3.1-1.9 11.1H4.5L2.6 7.4z"/><path fill="url(#icCrown)" d="M4.6 20.4h14.8v1.6H4.6z"/></svg>',
  marvel:
    '<svg viewBox="0 0 44 16"><defs><linearGradient id="icMarvel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><rect x="0.9" y="0.9" width="42.2" height="14.2" rx="2.2" fill="none" stroke="url(#icMarvel)" stroke-width="1.6"/><text x="22" y="11.6" text-anchor="middle" font-family="Arial Black, Impact, sans-serif" font-size="8.4" font-weight="900" fill="url(#icMarvel)" letter-spacing="0.2">MARVEL</text></svg>',
  dc: '<svg viewBox="0 0 24 24"><defs><linearGradient id="icDc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><circle cx="12" cy="12" r="10.2" fill="none" stroke="url(#icDc)" stroke-width="1.7"/><text x="12" y="15.8" text-anchor="middle" font-family="Arial Black, Impact, sans-serif" font-size="8.6" font-weight="900" fill="url(#icDc)">DC</text></svg>',
  star: '<svg viewBox="0 0 24 24"><defs><linearGradient id="icStar" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><path fill="url(#icStar)" d="M12 2.6l2.9 6 6.5 1-4.7 4.6 1.1 6.5L12 17.6l-5.8 3.1 1.1-6.5L2.6 9.6l6.5-1L12 2.6z"/></svg>',
  swords:
    '<svg viewBox="0 0 24 24" fill="none" stroke="url(#icRow2)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="icRow2" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><path d="M4.5 21L18 6.5"/><path d="M19.5 21L6 6.5"/><path d="M15.4 4.6h4v4"/><path d="M8.6 4.6h-4v4"/><path d="M4.5 17.4l2.2 2.2M19.5 17.4l-2.2 2.2"/></svg>',
  ufo: '<svg viewBox="0 0 24 24"><defs><linearGradient id="icUfo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ef4ff"/><stop offset="1" stop-color="#0ea5c6"/></linearGradient></defs><path fill="url(#icUfo)" opacity="0.5" d="M9.4 14.4l1.4 6.6h2.4l1.4-6.6z"/><ellipse cx="12" cy="13.2" rx="9" ry="3.3" fill="url(#icUfo)"/><path fill="url(#icUfo)" d="M12 3.6c2.9 0 4.9 2.5 4.9 5.4H7.1c0-2.9 2-5.4 4.9-5.4z"/></svg>',
  ghost:
    '<svg viewBox="0 0 24 24"><defs><linearGradient id="icGhost" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ef4ff"/><stop offset="1" stop-color="#0ea5c6"/></linearGradient></defs><path fill="url(#icGhost)" d="M12 2c5 0 8 3.6 8 9v9c0 1.6-1.4 2-2.4 1L16 19.4 14.4 21c-.7.7-1.7.7-2.4 0L10.4 19.4 8.4 21C7.4 22 6 21.6 6 20v-9c0-5.4 3-9 6-9z"/><ellipse cx="9.2" cy="9.4" rx="1.5" ry="2.4" fill="#0b0b10"/><ellipse cx="14.8" cy="9.4" rx="1.5" ry="2.4" fill="#0b0b10"/><path fill="#0b0b10" d="M12 13c1.1 0 1.8 1.2 1.8 2.4 0 1-.8 1.6-1.8 1.6s-1.8-.6-1.8-1.6c0-1.2.7-2.4 1.8-2.4z"/></svg>',
  masks:
    '<svg viewBox="0 0 24 24"><defs><linearGradient id="icMasks" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ef4ff"/><stop offset="1" stop-color="#0ea5c6"/></linearGradient></defs><path fill="url(#icMasks)" d="M3 4.6h8V13a4 4 0 0 1-8 0V4.6z"/><path fill="url(#icMasks)" opacity="0.45" d="M13.4 6.6h7.6v8.2a3.8 3.8 0 0 1-7.6 0V6.6z"/><circle cx="5.4" cy="8" r="0.9" fill="#0b0b10"/><circle cx="8.6" cy="8" r="0.9" fill="#0b0b10"/><path fill="none" stroke="#0b0b10" stroke-width="1.2" stroke-linecap="round" d="M5.2 11c.7 1 2 1 2.7 0"/></svg>',
  clapper:
    '<svg viewBox="0 0 24 24"><defs><linearGradient id="icClap" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0ea5c6"/><stop offset="1" stop-color="#8ef4ff"/></linearGradient></defs><path fill="url(#icClap)" d="M2.6 9.6l.8-4.4 18.2 2.2-.6 2.2z"/><rect x="2.6" y="9.6" width="18.8" height="11.4" rx="2.4" fill="none" stroke="url(#icClap)" stroke-width="1.8"/><path fill="url(#icClap)" d="M10.4 12.8l4.8 2.7-4.8 2.7z"/></svg>',
};

function rowIconHTML(name) {
  const svg = ROW_ICONS[name];
  if (!svg) return "";
  const wide = name === "marvel";
  return `<span class="row-icon${wide ? " is-wide" : ""}">${svg}</span>`;
}

function buildRowSection(rowDef) {
  const section = document.createElement("section");
  section.className = "row-section";
  section.dataset.rowId = rowDef.id;
  section.innerHTML = `
    <div class="row-header">
      <h2 class="row-title">${rowIconHTML(rowDef.icon)}${escapeHtml(t(rowDef.titleKey))}</h2>
      ${rowDef.path ? `<button type="button" class="row-see-more">${escapeHtml(t("row_see_more"))}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>` : ""}
    </div>
    <div class="row-body">
      <button class="row-nav prev" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg></button>
      <div class="row-scroller">${skeletonRow()}</div>
      <button class="row-nav next" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg></button>
    </div>`;
  section.querySelector(".row-see-more")?.addEventListener("click", () => openRowAll(rowDef.id));
  return section;
}

function fillRow(section, items, opts = {}) {
  const scroller = section.querySelector(".row-scroller");
  scroller.innerHTML = items.map((item) => cardHTML(item, opts)).join("");
}

function wireRowArrows(section) {
  const scroller = section.querySelector(".row-scroller");
  section.querySelectorAll(".row-nav").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = btn.classList.contains("next") ? 1 : -1;
      scroller.scrollBy({ left: dir * scroller.clientWidth * 0.85, behavior: "smooth" });
    });
  });
}

// Bumped on every render: the home rows load one TMDB request at a time, so a
// switch to Movies / TV mid-load must stop the old loop from appending its
// remaining rows underneath the new view.
let rowsRenderId = 0;

async function renderRows(filter) {
  const renderId = ++rowsRenderId;
  const container = $("#rows");
  container.innerHTML = "";

  if (filter === "home") {
    const continueWatching = continueItems();
    if (continueWatching.length) {
      const cwSection = buildRowSection({ id: "continue", titleKey: "row_continue", icon: "film" });
      container.appendChild(cwSection);
      wireRowArrows(cwSection);
      fillRow(cwSection, continueWatching, { removable: true, landscape: true });
    }
  }

  if (filter === "list") {
    renderMyListView(container);
    return;
  }

  if (filter === "movie" || filter === "tv") {
    renderDiscoverGrid(filter, container);
    return;
  }

  if (isRowAllFilter(filter)) {
    const def = ROWS.find((r) => r.id === filter.slice(ROW_ALL_PREFIX.length));
    if (def) renderRowAllView(def, container);
    return;
  }

  for (const def of ROWS) {
    if (renderId !== rowsRenderId) return;
    const section = buildRowSection(def);
    container.appendChild(section);
    wireRowArrows(section);
    try {
      const data = await tmdb(def.path, { language: "en-US", ...def.params });
      let items = data.results
        .map((r) => normalizeItem(r, def.mediaType))
        .filter((i) => i.poster_path)
        .slice(0, 18);
      // TMDB's Turkish catalog is often missing posters and
      // descriptions -- backfill those gaps from TVmaze before rendering.
      if (def.id === "tr-tv") {
        items = await enrichItems(items);
      }
      if (renderId !== rowsRenderId) return;
      fillRow(section, items);
    } catch (err) {
      handleFetchError(err, section);
    }
  }
}

// --- "See more" view ---------------------------------------------------------
// A home row only shows its first 18 titles. Its "See more" button opens the
// row's full catalog as a grid: the same TMDB query, paged until it runs out
// (more pages load as the viewer nears the bottom). It's a filter like
// Movies / TV Shows ("row:<id>"), so the back button returns to Home.
const ROW_ALL_PREFIX = "row:";
let rowAllState = { def: null, page: 1, totalPages: 1, loading: false, seen: new Set() };
let rowAllObserver = null;

function isRowAllFilter(filter) {
  return typeof filter === "string" && filter.startsWith(ROW_ALL_PREFIX);
}

function openRowAll(rowId) {
  if (currentFilter === "home") pushNav();
  setFilter(ROW_ALL_PREFIX + rowId);
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

function renderRowAllView(def, container) {
  rowAllState = { def, page: 1, totalPages: 1, loading: false, seen: new Set() };
  rowAllObserver?.disconnect();

  const section = document.createElement("section");
  section.className = "discover-view";
  section.innerHTML = `
    <div class="row-all-header">
      <button type="button" class="row-all-back" id="row-all-back" aria-label="Back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg></button>
      <h2 class="results-title">${escapeHtml(t(def.titleKey))}</h2>
    </div>
    <div class="discover-grid" id="row-all-grid">${skeletonRow(12)}</div>
    <div class="discover-load-wrap">
      <button class="btn btn-ghost hidden" id="row-all-load-more">${t("filter_load_more")}</button>
    </div>`;
  container.appendChild(section);

  $("#row-all-back").addEventListener("click", () => {
    if (navDepth > 0) history.back();
    else setFilter("home");
  });
  const loadBtn = $("#row-all-load-more");
  const loadNext = () => {
    if (rowAllState.loading || rowAllState.page >= rowAllState.totalPages) return;
    rowAllState.page += 1;
    loadRowAllPage(false);
  };
  loadBtn.addEventListener("click", loadNext);
  if ("IntersectionObserver" in window) {
    rowAllObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadNext();
      },
      { rootMargin: "600px" }
    );
    rowAllObserver.observe(loadBtn);
  }

  loadRowAllPage(true);
}

async function loadRowAllPage(reset) {
  if (rowAllState.loading) return;
  const state = rowAllState;
  const { def, page } = state;
  const grid = $("#row-all-grid");
  const loadBtn = $("#row-all-load-more");
  if (!grid) return;
  state.loading = true;
  loadBtn?.classList.add("hidden");

  try {
    const data = await tmdb(def.path, { language: "en-US", ...def.params, page });
    // The viewer left (or opened another row) while this page was loading.
    if (state !== rowAllState || !grid.isConnected) return;
    // TMDB caps paging at 500 pages regardless of total_pages.
    state.totalPages = Math.min(data.total_pages || 1, 500);
    let items = data.results
      .map((r) => normalizeItem(r, def.mediaType))
      .filter((i) => i.poster_path && !state.seen.has(`${i.media_type}_${i.id}`));
    items.forEach((i) => state.seen.add(`${i.media_type}_${i.id}`));
    if (def.id === "tr-tv") {
      items = await enrichItems(items);
      if (state !== rowAllState || !grid.isConnected) return;
    }

    if (reset) {
      grid.innerHTML = items.length
        ? items.map((item) => cardHTML(item)).join("")
        : `<div class="empty-state"><h2>${t("filter_no_results")}</h2></div>`;
    } else {
      grid.insertAdjacentHTML("beforeend", items.map((item) => cardHTML(item)).join(""));
    }
    loadBtn?.classList.toggle("hidden", state.page >= state.totalPages);
  } catch (err) {
    if (reset) handleFetchError(err, grid);
    else loadBtn?.classList.remove("hidden");
  } finally {
    state.loading = false;
  }
}

let discoverState = { type: "movie", genres: [], year: "", page: 1, totalPages: 1, loading: false, seq: 0 };

function yearOptions() {
  const current = new Date().getFullYear() + 1;
  const opts = [];
  for (let y = current; y >= 1950; y--) opts.push(y);
  return opts;
}

const DISCOVER_SORTS = ["popular", "top", "newest", "oldest", "az"];
const DISCOVER_KINDS = ["live", "anime", "cartoon"];
const ANIMATION_GENRE = "16";

// Live action = not animated; anime = Japanese animation; cartoon = any other animation.
function titleKind(r) {
  if (!(r.genre_ids || []).includes(16)) return "live";
  return r.original_language === "ja" ? "anime" : "cartoon";
}

function discoverParams(state, page) {
  const { type, genres, year, sort, kinds } = state;
  const movie = type === "movie";
  const dateField = movie ? "primary_release_date" : "first_air_date";
  const params = { page };
  switch (sort) {
    case "top":
      params.sort_by = "vote_average.desc";
      params["vote_count.gte"] = 200;
      break;
    case "newest":
      params.sort_by = `${dateField}.desc`;
      // Skip announced-but-unreleased titles.
      params[`${dateField}.lte`] = new Date().toISOString().slice(0, 10);
      params["vote_count.gte"] = 5;
      break;
    case "oldest":
      params.sort_by = `${dateField}.asc`;
      params["vote_count.gte"] = 50;
      break;
    case "az":
      params.sort_by = movie ? "title.asc" : "name.asc";
      params["vote_count.gte"] = 50;
      break;
    default:
      params.sort_by = "popularity.desc";
  }

  // Narrow on TMDB's side where one query can express it; the rest is
  // filtered per title after the page comes back.
  const withGenres = [...genres];
  if (!kinds.has("live")) {
    if (!withGenres.includes(ANIMATION_GENRE)) withGenres.push(ANIMATION_GENRE);
    if (!kinds.has("cartoon")) params.with_original_language = "ja";
  } else if (!kinds.has("anime") && !kinds.has("cartoon")) {
    params.without_genres = ANIMATION_GENRE;
  }
  // Comma = titles that have every picked genre.
  if (withGenres.length) params.with_genres = withGenres.join(",");
  if (year) params[movie ? "primary_release_year" : "first_air_date_year"] = year;
  return params;
}

function renderDiscoverGrid(type, container) {
  discoverState = {
    type, genres: [], year: "", sort: "popular", kinds: new Set(DISCOVER_KINDS),
    page: 1, totalPages: 1, loading: false, seq: 0,
  };

  const genreMap = genreMaps[type] || {};
  const genreOptionsHTML = Object.entries(genreMap)
    // Sci-Fi (movies 878, TV 10765) first, the rest A-Z.
    .sort((a, b) => (["878", "10765"].includes(b[0]) - ["878", "10765"].includes(a[0])) || a[1].localeCompare(b[1]))
    .map(([id, name]) => `<label class="genre-option"><input type="checkbox" value="${id}" /><span>${escapeHtml(name)}</span></label>`)
    .join("");
  const yearOptionsHTML = yearOptions()
    .map((y) => `<option value="${y}">${y}</option>`)
    .join("");

  const section = document.createElement("section");
  section.className = "discover-view";
  section.innerHTML = `
    <div class="discover-filterbar">
      <div class="genre-select" id="discover-genre">
        <button type="button" class="genre-select-btn" aria-haspopup="true" aria-expanded="false">
          <span class="genre-select-label">${t("filter_all_genres")}</span>
        </button>
        <div class="genre-select-panel hidden">
          <button type="button" class="genre-option genre-clear">${t("filter_all_genres")}</button>
          ${genreOptionsHTML}
        </div>
      </div>
      <select id="discover-year">
        <option value="">${t("filter_all_years")}</option>
        ${yearOptionsHTML}
      </select>
      <select id="discover-sort">
        ${DISCOVER_SORTS.map((s) => `<option value="${s}">${t("sort_" + s)}</option>`).join("")}
      </select>
      <div class="genre-select" id="discover-kind">
        <button type="button" class="genre-select-btn" aria-haspopup="true" aria-expanded="false">
          <span class="genre-select-label">${t("kind_all")}</span>
        </button>
        <div class="genre-select-panel align-right hidden">
          ${DISCOVER_KINDS.map((k) => `<label class="genre-option"><input type="checkbox" value="${k}" checked /><span>${t("kind_" + k)}</span></label>`).join("")}
        </div>
      </div>
    </div>
    <div class="discover-grid" id="discover-grid">${skeletonRow(12)}</div>
    <div class="discover-load-wrap">
      <button class="btn btn-ghost hidden" id="discover-load-more">${t("filter_load_more")}</button>
    </div>`;
  container.appendChild(section);

  const genreWrap = $("#discover-genre");
  const genreBtn = genreWrap.querySelector(".genre-select-btn");
  const genrePanel = genreWrap.querySelector(".genre-select-panel");
  const genreBoxes = [...genrePanel.querySelectorAll("input[type=checkbox]")];
  const setGenrePanel = (open) => {
    genrePanel.classList.toggle("hidden", !open);
    genreWrap.classList.toggle("open", open);
    genreBtn.setAttribute("aria-expanded", String(open));
  };
  const applyGenres = () => {
    const picked = genreBoxes.filter((b) => b.checked);
    discoverState.genres = picked.map((b) => b.value);
    const names = picked.map((b) => genreMap[b.value]);
    genreWrap.querySelector(".genre-select-label").textContent =
      names.length === 0 ? t("filter_all_genres") : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
    genreWrap.classList.toggle("has-value", names.length > 0);
    discoverState.page = 1;
    loadDiscoverPage(true);
  };
  genreBtn.addEventListener("click", () => setGenrePanel(genrePanel.classList.contains("hidden")));
  genreBoxes.forEach((b) => b.addEventListener("change", applyGenres));
  genrePanel.querySelector(".genre-clear").addEventListener("click", () => {
    if (!genreBoxes.some((b) => b.checked)) return setGenrePanel(false);
    genreBoxes.forEach((b) => (b.checked = false));
    applyGenres();
    setGenrePanel(false);
  });
  const closeGenrePanel = (e) => {
    if (!genreWrap.isConnected) return document.removeEventListener("pointerdown", closeGenrePanel);
    if (!genreWrap.contains(e.target)) setGenrePanel(false);
  };
  document.addEventListener("pointerdown", closeGenrePanel);
  $("#discover-year").addEventListener("change", (e) => {
    discoverState.year = e.target.value;
    discoverState.page = 1;
    loadDiscoverPage(true);
  });
  $("#discover-sort").addEventListener("change", (e) => {
    discoverState.sort = e.target.value;
    discoverState.page = 1;
    loadDiscoverPage(true);
  });

  // "Show" dropdown: uncheck Live Action / Anime / Cartoons to hide them.
  const kindWrap = $("#discover-kind");
  const kindBtn = kindWrap.querySelector(".genre-select-btn");
  const kindPanel = kindWrap.querySelector(".genre-select-panel");
  const kindBoxes = [...kindPanel.querySelectorAll("input[type=checkbox]")];
  const setKindPanel = (open) => {
    kindPanel.classList.toggle("hidden", !open);
    kindWrap.classList.toggle("open", open);
    kindBtn.setAttribute("aria-expanded", String(open));
  };
  kindBtn.addEventListener("click", () => setKindPanel(kindPanel.classList.contains("hidden")));
  kindBoxes.forEach((b) =>
    b.addEventListener("change", () => {
      let picked = kindBoxes.filter((x) => x.checked);
      // At least one type has to stay on.
      if (!picked.length) {
        b.checked = true;
        picked = [b];
      }
      discoverState.kinds = new Set(picked.map((x) => x.value));
      const all = picked.length === kindBoxes.length;
      kindWrap.querySelector(".genre-select-label").textContent = all
        ? t("kind_all")
        : picked.map((x) => t("kind_" + x.value)).join(", ");
      kindWrap.classList.toggle("has-value", !all);
      discoverState.page = 1;
      loadDiscoverPage(true);
    })
  );
  const closeKindPanel = (e) => {
    if (!kindWrap.isConnected) return document.removeEventListener("pointerdown", closeKindPanel);
    if (!kindWrap.contains(e.target)) setKindPanel(false);
  };
  document.addEventListener("pointerdown", closeKindPanel);

  $("#discover-load-more").addEventListener("click", () => {
    discoverState.page += 1;
    loadDiscoverPage(false);
  });

  loadDiscoverPage(true);
}

async function loadDiscoverPage(reset) {
  // A filter change (reset) supersedes whatever is loading; Load More waits.
  if (discoverState.loading && !reset) return;
  const state = discoverState;
  state.loading = true;
  const seq = ++state.seq;
  const { type, kinds } = state;
  const grid = $("#discover-grid");
  const loadBtn = $("#discover-load-more");
  if (!grid) {
    state.loading = false;
    return;
  }
  if (reset) grid.innerHTML = skeletonRow(12);
  loadBtn?.classList.add("hidden");

  try {
    // The type filter can drop titles from a page, so keep pulling pages
    // (a few at most) until there's a decent batch to show.
    const items = [];
    let page = state.page;
    for (let tries = 0; tries < 5; tries++) {
      const data = await tmdb(`/discover/${type}`, discoverParams(state, page));
      // The viewer switched between Movies / TV Shows (or left) or changed a
      // filter while this page was loading -- don't pour it into the grid.
      if (state !== discoverState || !grid.isConnected || seq !== state.seq) return;
      state.totalPages = Math.min(data.total_pages || 1, 500);
      state.page = page;
      items.push(
        ...data.results
          .filter((r) => r.poster_path && kinds.has(titleKind(r)))
          .map((r) => normalizeItem(r, type))
      );
      if (items.length >= 12 || page >= state.totalPages) break;
      page += 1;
    }

    if (reset) {
      if (!items.length) {
        grid.innerHTML = `<div class="empty-state"><h2>${t("filter_no_results")}</h2><p>${t("filter_no_results_sub")}</p></div>`;
      } else {
        grid.innerHTML = items.map(cardHTML).join("");
      }
    } else {
      grid.querySelectorAll(".skeleton-card").forEach((s) => s.remove());
      grid.insertAdjacentHTML("beforeend", items.map(cardHTML).join(""));
    }

    if (loadBtn) loadBtn.classList.toggle("hidden", state.page >= state.totalPages);
  } catch (err) {
    if (state === discoverState && seq === state.seq) handleFetchError(err, grid);
  } finally {
    if (seq === state.seq) state.loading = false;
  }
}

function renderMyListView(container) {
  const section = document.createElement("section");
  section.className = "search-results";
  section.style.padding = "140px 4% 60px";
  section.innerHTML = `
    <h2 class="results-title">${listTab === "list" ? t("list_watchlist") : t("list_tracking")}</h2>
    <div class="view-tabs">
      <button data-tab="list" class="${listTab === "list" ? "active" : ""}" type="button">${t("list_watchlist")}</button>
      <button data-tab="tracking" class="${listTab === "tracking" ? "active" : ""}" type="button">${t("list_tracking")}</button>
    </div>
    <div id="tab-content"></div>`;
  container.appendChild(section);
  section.querySelectorAll(".view-tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      listTab = b.dataset.tab;
      renderRows("list");
    })
  );
  const content = section.querySelector("#tab-content");
  if (listTab === "tracking") renderTrackingTab(content);
  else renderWatchlistTab(content);
}

function renderWatchlistTab(content) {
  const list = getList();
  if (!list.length) {
    content.innerHTML = `
      <div class="empty-state">
        <h2>Your list is empty</h2>
        <p>Open any title and tap “My List” to save it here.</p>
      </div>`;
    return;
  }
  content.innerHTML = `<p class="results-sub">${list.length} saved titles</p><div class="results-grid mylist-grid"></div>`;
  content.querySelector(".results-grid").innerHTML = list.map(cardHTML).join("");
}

function renderTrackingTab(content) {
  const entries = Object.entries(getTrackStore()).filter(([, t]) => t.title && t.poster_path);
  if (!entries.length) {
    content.innerHTML = `
      <div class="empty-state">
        <h2>Nothing tracked yet</h2>
        <p>Open any movie or show, then set a status and rating to track it here.</p>
      </div>`;
    return;
  }
  let html = "";
  TRACK_STATUSES.forEach((s) => {
    const items = entries.filter(([, t]) => t.status === s.id);
    if (!items.length) return;
    html += `<div class="tracking-section"><h3>${t(`st_${s.id}`)}<span class="count-chip">${items.length}</span></h3><div class="results-grid">${items
      .map(([id, t]) => trackCardHTML(id, t))
      .join("")}</div></div>`;
  });
  const ratedOnly = entries.filter(([, t]) => !t.status && t.rating);
  if (ratedOnly.length) {
    html += `<div class="tracking-section"><h3>Rated<span class="count-chip">${ratedOnly.length}</span></h3><div class="results-grid">${ratedOnly
      .map(([id, t]) => trackCardHTML(id, t))
      .join("")}</div></div>`;
  }
  content.innerHTML = html;
}

function trackCardHTML(id, item) {
  item = { ...item, title: arabicTitle(item.media_type || "movie", id, item.title) };
  const w = getWatch(id);
  const pct = w.d ? Math.min(100, Math.round((w.t / w.d) * 100)) : 0;
  return `
    <article class="card" data-type="${item.media_type || "movie"}" data-id="${id}">
      <img class="card-poster" loading="lazy" src="${img(item.poster_path, "w500")}" alt="${escapeHtml(item.title)}" onerror="this.onerror=null;this.src=placeholderImage()">
      <span class="card-status-badge badge-${item.status}">${item.status ? t(`st_${item.status}`) : "★"}</span>
      ${item.rating ? `<span class="card-track-meta">${"★".repeat(item.rating)}</span>` : ""}
      ${pct ? `<div class="card-progress"><span style="width:${pct}%"></span></div>` : ""}
      <div class="card-info">
        <div class="card-title">${escapeHtml(item.title)}</div>
        <div class="card-sub">
          <span class="card-rating">★ ${rating(item.vote_average || 0)}</span>
          <span>${year(item.date || "")}</span>
        </div>
      </div>
    </article>`;
}

function handleFetchError(err, scope) {
  if (scope) scope.querySelectorAll(".skeleton-card").forEach((s) => s.remove());
  if (err.message === "INVALID_KEY") {
    localStorage.removeItem(LS_KEY);
    showSetup(true);
  }
}

async function startApp() {
  await loadGenres();
  await Promise.all([buildHero(), renderRows(currentFilter)]);
  appStarted = true;
  // Returning from the player: the fresh reload lost the browse position
  // (scrollRestoration is manual, see the back-navigation notes) -- put the
  // grid back where it was instead of dropping the user at the top.
  const savedScroll = Number(sessionStorage.getItem("mtflix_scroll") || 0);
  if (savedScroll > 0) {
    sessionStorage.removeItem("mtflix_scroll");
    requestAnimationFrame(() => window.scrollTo(0, savedScroll));
  }
}

let currentFilter = "home";

// --- Back-button navigation ---
// Every time a "layer" opens (a movie's detail popup, search results, the
// Episodes list, Settings, the Admin dashboard, or switching to a non-Home
// tab), we push one browser history entry for it. Pressing the phone/browser
// back button then closes just that one layer instead of leaving the site.
//
// The browser's own scroll restoration ("auto", the default) fights this:
// on popstate it snaps the page back to whatever position was recorded when
// that history entry was first created, which races updateBodyScrollLock()'s
// own window.scrollTo() and usually wins, so going back from a movie's modal
// dropped the grid back to the top instead of where you'd scrolled to (and
// on top of that, the grid was still `position: fixed` for a frame, which is
// what made scrolling look stuck right after). Taking restoration over
// entirely avoids that fight.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
let navDepth = 0;
let suppressPopstate = false;

function pushNav() {
  navDepth++;
  history.pushState({ mtflixNav: navDepth }, "", location.href);
}

function popNavIfNeeded() {
  if (navDepth > 0) {
    navDepth--;
    suppressPopstate = true;
    history.back();
  }
}

function closeTopLayer() {
  if ($("#admin-overlay")) {
    $("#admin-overlay").remove();
    updateBodyScrollLock();
    return;
  }
  if ($("#modal-overlay")) {
    closeModal();
    updateBodyScrollLock();
    return;
  }
  if (!$("#settings-screen").classList.contains("hidden")) {
    closeSettings();
    return;
  }
  if (!$("#search-results").classList.contains("hidden")) {
    exitSearch();
    return;
  }
  if (currentFilter !== "home") {
    setFilter("home");
    return;
  }
}

window.addEventListener("popstate", () => {
  if (suppressPopstate) {
    suppressPopstate = false;
    return;
  }
  navDepth = Math.max(0, navDepth - 1);
  closeTopLayer();
});

let bodyLockScrollY = 0;

function updateBodyScrollLock() {
  const shouldLock = !!((document.body.dataset.page !== "detail" && $("#modal-overlay")) || $("#admin-overlay"));
  const isLocked = document.body.classList.contains("body-locked");
  if (shouldLock && !isLocked) {
    bodyLockScrollY = window.scrollY || window.pageYOffset || 0;
    document.body.style.top = `-${bodyLockScrollY}px`;
    document.body.classList.add("body-locked");
  } else if (!shouldLock && isLocked) {
    document.body.classList.remove("body-locked");
    document.body.style.top = "";
    // The page's global `scroll-behavior: smooth` (styles.css) hijacks a
    // plain scrollTo(x, y) call into an animated scroll -- and since it
    // starts right as body-locked's `position: fixed` is lifted, before
    // layout has caught back up to the page's real (taller) height, the
    // animation's target gets clamped short and it lands at the wrong spot
    // (usually 0) instead of where the viewer actually was. `instant`
    // bypasses that and snaps straight there.
    window.scrollTo({ top: bodyLockScrollY, left: 0, behavior: "instant" });
  }
}

function setFilter(filter) {
  currentFilter = filter;
  document.querySelectorAll(".nav-links a, .bottom-nav a").forEach((a) =>
    a.classList.toggle("active", a.dataset.filter === filter)
  );
  const heroHidden = filter === "list" || filter === "movie" || filter === "tv" || isRowAllFilter(filter);
  $("#hero").classList.toggle("hidden", heroHidden);
  $("#rows").classList.toggle("no-hero", heroHidden);
  if (heroHidden) stopHeroRotation();
  else if (!document.hidden && !$("#modal-overlay")) startHeroRotation();
  renderRows(filter);
}

async function buildHero() {
  const hero = $("#hero");
  try {
    // Turkish and Arabic titles (original_language "tr" / "ar", or an
    // Arabic-script title) stay out of the top deck.
    // Pull page by page until there are enough other titles for 3 decks.
    const picked = [];
    const seen = new Set();
    const ARABIC_SCRIPT = /[\u0600-\u06ff]/;
    const skipLang = (r) =>
      r.original_language === "tr" ||
      r.original_language === "ar" ||
      ARABIC_SCRIPT.test(r.title || r.name || r.original_title || r.original_name || "");
    for (let page = 1; page <= 3 && picked.length < 15; page++) {
      const data = await tmdb("/trending/all/day", { page });
      for (const r of data.results || []) {
        if (skipLang(r)) continue;
        if (!r.backdrop_path || !(r.title || r.name)) continue;
        const key = `${r.media_type}_${r.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        picked.push(r);
        if (picked.length >= 15) break;
      }
      if (!data.results || page >= (data.total_pages || 1)) break;
    }
    // 15 = three full 5-card decks, so the carousel still has slides to
    // rotate through (the old 3-card layout only needed 9).
    heroItems = picked.map((r) => normalizeItem(r));
    if (!heroItems.length) return;

    heroGroups = [];
    for (let i = 0; i < heroItems.length; i += 5) heroGroups.push(heroItems.slice(i, i + 5));
    // A partial trailing group (fewer than 5 trending titles) would render
    // cards with no neighbor to tuck under, breaking the deck composition --
    // drop it rather than stretch a 2-3 card "deck".
    heroGroups = heroGroups.filter((g) => g.length === 5);
    if (!heroGroups.length) return;

    hero.innerHTML = `
      <div class="hero-track" id="hero-track">
        ${heroGroups
          .map(
            (group, gi) => `
          <div class="hero-slide" data-group="${gi}">
            ${heroBackdropHTML(group)}
            ${heroCopyHTML(group[2])}
            <div class="hero-deck">
              <div class="hero-deck-glow"></div>
              ${group.map((item, idx) => heroDeckCardHTML(item, idx)).join("")}
            </div>
          </div>`
          )
          .join("")}
      </div>
      <button type="button" class="hero-nav hero-nav-prev" id="hero-prev" aria-label="Previous"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>
      <button type="button" class="hero-nav hero-nav-next" id="hero-next" aria-label="Next"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg></button>
      <div class="hero-dots" id="hero-dots"></div>`;

    const dots = $("#hero-dots");
    heroGroups.forEach((_, i) => {
      const dot = document.createElement("button");
      dot.className = "hero-dot" + (i === 0 ? " active" : "");
      dot.addEventListener("click", () => {
        setHeroSlide(i);
        startHeroRotation();
      });
      dots.appendChild(dot);
    });

    setHeroSlide(0);
    startHeroRotation();
    wireHeroSwipe();

    $("#hero-prev").addEventListener("click", () => {
      setHeroSlide((heroIndex - 1 + heroGroups.length) % heroGroups.length);
      startHeroRotation();
    });
    $("#hero-next").addEventListener("click", () => {
      setHeroSlide((heroIndex + 1) % heroGroups.length);
      startHeroRotation();
    });
    // PC: a click opens the title. Phone: the first tap only picks the card
    // (lifts it, swaps the banner picture and the words underneath, as a mouse
    // hover does on a PC) and a second tap on that same card opens the title.
    const touchHero = window.matchMedia("(hover: none)").matches;
    let pickedCard = null;
    hero.querySelectorAll(".hero-deck-card").forEach((card) => {
      card.addEventListener("click", () => {
        const open = () => openDetail(card.dataset.type, card.dataset.id, false);
        if (!touchHero) {
          open();
          return;
        }
        if (pickedCard === card) {
          pickedCard = null;
          open();
          return;
        }
        pickedCard = card;
        // Keep the picked card on screen: pause rotation so it doesn't jump
        // to the next slide and reset the name back to the centre card.
        stopHeroRotation();
        setHeroPick(card.closest(".hero-slide"), Number(card.dataset.slot));
      });
    });
    // Pointing at a card swaps the banner picture AND the words (name, score,
    // buttons) to that card; leaving the deck brings the centre card back.
    // Rotation pauses while the pointer is on the deck so it doesn't reset
    // the card under the pointer.
    hero.querySelectorAll(".hero-slide").forEach((slide) => {
      slide.querySelectorAll(".hero-deck-card").forEach((card) => {
        card.addEventListener("mouseenter", () => {
          if (touchHero) return;
          stopHeroRotation();
          setHeroPick(slide, Number(card.dataset.slot));
        });
      });
      slide.querySelector(".hero-deck")?.addEventListener("mouseleave", () => {
        if (touchHero) return;
        setHeroPick(slide, 2);
        startHeroRotation();
      });
    });

    wireHeroParallax();
  } catch (err) {
    handleFetchError(err);
  }
}

// Subtly shifts each deck card opposite the cursor, by a different amount
// per slot, so the composition feels like it has real depth instead of five
// flat posters pasted side by side. Skipped on touch devices (no hover to
// drive it, and it'd fight the swipe drag).
const HERO_DECK_DEPTH = { 0: 16, 1: 10, 2: 5, 3: 10, 4: 16 };

function wireHeroParallax() {
  const hero = $("#hero");
  if (!hero || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  hero.addEventListener("mousemove", (e) => {
    if (heroDragging) return; // don't fight the swipe drag's own card movement
    const rect = hero.getBoundingClientRect();
    const nx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const ny = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    hero.querySelectorAll(".hero-deck-card").forEach((card) => {
      const depth = HERO_DECK_DEPTH[card.dataset.slot] || 8;
      card.style.translate = `${-nx * depth}px ${-ny * depth}px`;
    });
  });
  hero.addEventListener("mouseleave", () => {
    hero.querySelectorAll(".hero-deck-card").forEach((card) => (card.style.translate = "0 0"));
  });
}

// The banner's own picture: one backdrop per card of the slide, stacked.
// Slot 2 (the centre card) shows; pointing at another card cross-fades to
// that card's backdrop, so the top of the page follows the title under the
// pointer. A dark layer over them (styles.css) keeps the words and the cards
// easy to read.
function heroBackdropHTML(group) {
  const layers = group
    .map((item, i) =>
      item.backdrop_path
        ? `<img class="hero-backdrop-img${i === 2 ? " active" : ""}" data-index="${i}" src="${img(item.backdrop_path, "w1280")}" alt=""${i === 2 ? "" : ' loading="lazy"'} />`
        : ""
    )
    .join("");
  if (!layers) return "";
  return `<div class="hero-backdrop" aria-hidden="true">${layers}</div>`;
}

// The words on the left of the banner: the centre card of the slide, spelled
// out. Hidden on phones, where the deck keeps the whole banner.
function heroCopyHTML(item) {
  return `<div class="hero-copy">${heroCopyInnerHTML(item)}</div>`;
}

// The inside of that block, on its own, so a tap on another card of the deck
// can swap the words without rebuilding the whole slide.
function heroCopyInnerHTML(item) {
  const meta = [
    item.vote_average ? `<span class="hero-copy-score">★ ${rating(item.vote_average)}</span>` : "",
    year(item.date) ? `<span>${year(item.date)}</span>` : "",
    `<span>${item.media_type === "tv" ? "Series" : "Film"}</span>`,
  ]
    .filter(Boolean)
    .join('<span class="hero-copy-dot">·</span>');
  return `
      <p class="hero-copy-eyebrow">FEATURED</p>
      <h2 class="hero-copy-title">${escapeHtml(item.title)}</h2>
      ${item.overview ? `<p class="hero-copy-text">${escapeHtml(item.overview)}</p>` : ""}
      <div class="hero-copy-meta">${meta}</div>
      <div class="hero-copy-actions">
        <button type="button" class="btn btn-accent hero-watch" data-type="${item.media_type}" data-id="${item.id}">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>Watch Now
        </button>
        <button type="button" class="btn btn-ghost hero-more" data-type="${item.media_type}" data-id="${item.id}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>More Info
        </button>
      </div>`;
}

// Wires the two buttons of a slide's words. Called again after a tap swaps
// those words for another card's.
function wireHeroCopy(slide) {
  slide.querySelectorAll(".hero-watch").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      startPlayback(btn.dataset.type, btn.dataset.id);
    });
  });
  slide.querySelectorAll(".hero-more").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openDetail(btn.dataset.type, btn.dataset.id, false);
    });
  });
}

// "Pick" a card of a slide: it lifts like a hovered card on a PC, its picture
// fills the banner and its name and score replace the centre card's. Used by a
// tap on a phone, where there is no hover, and to put a slide back to its
// centre card.
function setHeroPick(slide, slot) {
  if (!slide) return;
  const group = heroGroups[Number(slide.dataset.group)];
  if (!group) return;
  const realSlot = group[slot] ? slot : 2;
  slide.querySelectorAll(".hero-deck-card").forEach((card) =>
    card.classList.toggle("is-picked", Number(card.dataset.slot) === realSlot)
  );
  slide.querySelectorAll(".hero-backdrop-img").forEach((layer) =>
    layer.classList.toggle("active", Number(layer.dataset.index) === realSlot)
  );
  const copy = slide.querySelector(".hero-copy");
  if (copy && group[realSlot]) {
    copy.innerHTML = heroCopyInnerHTML(group[realSlot]);
    wireHeroCopy(slide);
  }
}

// One card of the poster-deck hero. Slot 2 is the tall center card; slots
// 0-1 and 3-4 step down in size and tuck behind their inner neighbor, with
// only an edge peeking out -- the fanned, curved-corner composition from the
// owner's sketch. Portrait posters (w342) -- the sketch draws tall rects.
function heroDeckCardHTML(item, slot) {
  return `
    <button type="button" class="hero-deck-card hero-deck-slot-${slot}" data-id="${item.id}" data-type="${item.media_type}" data-slot="${slot}">
      <img class="hero-deck-img" loading="lazy" src="${img(item.poster_path, "w342")}" alt="" />
      <span class="hero-deck-shine"></span>
      <span class="hero-deck-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
      <div class="hero-deck-info">
        <span class="hero-deck-badge">${item.media_type === "tv" ? "SERIES" : "FILM"}</span>
        <h3 class="hero-deck-title">${escapeHtml(item.title)}</h3>
        <span class="hero-deck-rating">★ ${rating(item.vote_average)}</span>
      </div>
    </button>`;
}

// Lets the featured-titles banner be swiped (touch) or dragged (mouse) left/
// right to change movies, instead of only the auto-rotation and the small
// dots. Pointer Events cover touch + mouse in one listener set; the track is
// only committed to a new slide past a distance threshold, otherwise it
// springs back to where it was.
const HERO_SWIPE_THRESHOLD = 50;
let heroDragging = false; // shared with wireHeroParallax so a swipe doesn't fight the parallax hover effect

function wireHeroSwipe() {
  const hero = $("#hero");
  const track = $("#hero-track");
  if (!hero || !track) return;
  // Listens on the whole banner rather than just the track: the triangle
  // cards are clickable buttons layered on top of it, so a listener on the
  // track alone would only ever see drags started on the sliver of banner
  // not covered by a card. A plain tap/click on a card never moves enough to
  // flip `decided`, so its own click handler still fires normally.
  let startX = 0;
  let startY = 0;
  let deltaX = 0;
  let dragging = false;
  let decided = false; // becomes true once we know this gesture is horizontal, not a page scroll

  const setTrackX = (px) => {
    track.style.transform = `translateX(calc(-${heroIndex * 100}% + ${px}px))`;
  };

  hero.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragging = true;
    heroDragging = true;
    decided = false;
    startX = e.clientX;
    startY = e.clientY;
    deltaX = 0;
  });

  hero.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    deltaX = e.clientX - startX;
    const deltaY = e.clientY - startY;
    if (!decided) {
      if (Math.abs(deltaX) < 6 && Math.abs(deltaY) < 6) return;
      // A steeper vertical drag is the viewer scrolling the page, not
      // swiping the banner -- bail out and let that scroll happen.
      if (Math.abs(deltaY) > Math.abs(deltaX)) {
        dragging = false;
        return;
      }
      decided = true;
      track.classList.add("dragging");
      hero.setPointerCapture?.(e.pointerId);
    }
    e.preventDefault();
    setTrackX(deltaX);
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    heroDragging = false;
    track.classList.remove("dragging");
    if (decided && Math.abs(deltaX) > HERO_SWIPE_THRESHOLD) {
      const dir = deltaX < 0 ? 1 : -1;
      setHeroSlide((heroIndex + dir + heroGroups.length) % heroGroups.length);
    } else if (decided) {
      setHeroSlide(heroIndex);
    }
    if (decided) startHeroRotation();
    decided = false;
  };
  hero.addEventListener("pointerup", endDrag);
  hero.addEventListener("pointercancel", endDrag);
}

function setHeroSlide(i) {
  heroIndex = i;
  const track = $("#hero-track");
  if (track) {
    track.style.transform = `translateX(-${i * 100}%)`;
    // Restart the cards' fly-in animation for whichever slide just became
    // active -- removing the class, forcing a reflow, then re-adding it is
    // what makes a CSS animation replay instead of only firing once.
    const activeSlide = track.children[i];
    const cards = activeSlide?.querySelectorAll(".hero-deck-card");
    cards?.forEach((c) => c.classList.remove("hero-deck-enter"));
    void activeSlide?.offsetWidth;
    cards?.forEach((c) => c.classList.add("hero-deck-enter"));
    // A slide always comes back to its centre card: its picture, its name and
    // no lifted card.
    if (activeSlide) setHeroPick(activeSlide, 2);
  }
  document.querySelectorAll(".hero-dot").forEach((d, di) =>
    d.classList.toggle("active", di === i)
  );
}

function hasPlayer() {
  return true;
}

function buildPlayerUrl(type, id, season, episode, resumeSeconds) {
  let source = resolvePlayerSource();
  if (source.buildUrl) {
    const url = source.buildUrl(type, id, season, episode);
    if (url) return url;
    // Not in the index after all -- play it on the default server instead.
    source = resolvePlayerSource(DEFAULT_PLAYER_SOURCE);
  }
  const base =
    type === "tv"
      ? source.tv.replace("{id}", id).replace("{season}", season || 1).replace("{episode}", episode || 1)
      : source.movie.replace("{id}", id);
  const params = source.buildParams(type, resumeSeconds || 0);
  const qs = params.toString();
  // Sources whose own template already carries query params must get `&`,
  // not a second `?`.
  return qs ? `${base}${base.includes("?") ? "&" : "?"}${qs}` : base;
}

// Single funnel for "play this title" actions (Play/Resume/Start Over from
// the detail modal): playback happens on the watch page, whose play overlay
// mounts the player, exactly like every other server.
function startPlayback(type, id, season, episode, opts = {}) {
  openWatchTab(type, id, season, episode, opts);
}

// Swaps the active player after a source/sub-server switch: the iframe
// reloads in place.
async function resumeCurrentPlayer() {
  if (!currentPlayer) return;
  const watch = getWatch(currentPlayer.id);
  const url = buildPlayerUrl(currentPlayer.type, currentPlayer.id, currentPlayer.season || 1, currentPlayer.episode || 1, watch.t);
  injectPlayer(url);
}

let heartbeatTimer = null;
let nextEpisodePromptActive = false;

// Fraction of the episode still remaining at which the "Next Episode" prompt
// appears, on every source. 3% of a ~40min episode is ~72s -- roughly the
// end-credits window -- and it scales with episode length instead of being a
// fixed number of seconds.
const NEXT_EP_PROMPT_RATIO = 0.03;
// Episode key (`${id}_s${season}e${episode}`) the user explicitly dismissed
// the outro prompt for, so a source that keeps reporting progress inside the
// outro window doesn't just pop it right back up.
let outroPromptDismissedKey = null;

// The most recent REAL (non-estimated) playback position a source has
// reported for the currently-playing episode, so the heartbeat below can
// extrapolate from it instead of waiting on that source's own event cadence.
// Some sources only post a handful of postMessage events over the
// course of an episode, which made the outro prompt land accurately but late
// -- this lets the 15s heartbeat close that gap once real data exists.
let lastKnownPlayback = null; // { key, t, d, at }
// Whether the last real "play"/"pause" event we saw said the video is
// paused. While paused, the heartbeat must not keep extrapolating the real
// anchor forward in wall-clock time, or a long pause would make it look like
// playback ran straight into the outro and auto-advance to the wrong spot.
let realPlaybackPaused = false;

function playbackKey(player) {
  return player.type === "tv" ? `${player.id}_s${player.season}e${player.episode}` : String(player.id);
}

// Fallback progress tracking that doesn't depend on the embed player
// cooperating at all: every 15s, estimate elapsed watch time. When the
// current source has sent at least one real update for this episode, that
// real position (frozen while paused) is used as the base and only the wall-
// clock gap since it arrived is extrapolated -- accurate enough to treat as
// real. Otherwise this falls back to a guess from wall-clock time since the
// player was opened, using TMDB's own runtime as the estimated duration.
// Real postMessage updates (when a source sends them) still apply on top of
// this via the same applyPlaybackUpdate function — whichever arrives last
// simply wins.
//
// A pure wall-clock guess never reports `finished`, even past the estimated
// duration: it has no idea whether you're actually still watching, paused,
// or scrubbed back, and using it to auto-advance to the next episode caused
// random mid-watch jumps to the wrong episode. Only a real "ended" postMessage,
// or an extrapolation anchored on real data, should auto-advance.
function startPlaybackHeartbeat(startSeconds) {
  clearInterval(heartbeatTimer);
  if (!currentPlayer) return;
  const heartbeatStart = Date.now();
  const player = currentPlayer;
  heartbeatTimer = setInterval(() => {
    if (currentPlayer !== player) {
      clearInterval(heartbeatTimer);
      return;
    }
    const anchor = lastKnownPlayback && lastKnownPlayback.key === playbackKey(player) ? lastKnownPlayback : null;
    const elapsed = anchor
      ? anchor.t + (realPlaybackPaused ? 0 : (Date.now() - anchor.at) / 1000)
      : startSeconds + (Date.now() - heartbeatStart) / 1000;
    applyPlaybackUpdate({
      id: player.id,
      mediaType: player.type,
      season: player.season,
      episode: player.episode,
      currentTime: elapsed,
      duration: anchor ? anchor.d : player.estimatedDurationSec || 0,
      finished: false,
      estimated: !anchor,
    });
  }, 15000);
}

// Page-level fullscreen fallback for the player stage, DISABLED (see
// mountStageFsBtn below) since fixing the real cause of embed fullscreen
// breakage -- the iframe's `allow` policy (see injectPlayer) -- made the
// servers' own fullscreen buttons work again.
const stageFsBtnHTML = `
    <button type="button" class="watch-stage-fs-btn" id="watch-stage-fs-btn" aria-label="Fullscreen" title="Fullscreen">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3"/></svg>
    </button>`;

function toggleStageFullscreen(stage) {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
    return;
  }
  // Safari (desktop) only exposes the prefixed, promise-less API.
  const req = stage.requestFullscreen?.() || stage.webkitRequestFullscreen?.();
  if (req?.catch)
    req.catch(() => showToast("Fullscreen was blocked by the browser."));
  else if (!stage.requestFullscreen && !stage.webkitRequestFullscreen)
    showToast("Fullscreen isn't supported in this browser.");
}

// The stage's innerHTML is rebuilt on every render (play overlay, server
// switch, episode change), which wipes the button -- so it is (re)inserted and
// rebound right after each rebuild. It's the same node position every time,
// and any pending fullscreen state targets the stage itself, never the button.
// DISABLED at the owner's request (the embeds' own fullscreen controls work
// with the new HD sources): this early return keeps the button from ever
// mounting. Delete the return to bring it back.
function mountStageFsBtn(area) {
  return;
  area.insertAdjacentHTML("beforeend", stageFsBtnHTML);
  $("#watch-stage-fs-btn")?.addEventListener("click", () => toggleStageFullscreen(area));
}

document.addEventListener("fullscreenchange", () => {
  const btn = $("#watch-stage-fs-btn");
  if (!btn) return;
  const fs = !!document.fullscreenElement;
  btn.title = fs ? "Exit fullscreen" : "Fullscreen";
  btn.setAttribute("aria-label", btn.title);
});

function injectPlayer(url) {
  const heroArea = $("#modal-hero");
  if (!heroArea) return;
  // Swapping out an iframe while it's the fullscreen element leaves the
  // Fullscreen API stuck in some browsers (fullscreen silently stops working
  // until the page is reloaded) -- always exit cleanly first.
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  // The next-episode poll must die with the player that spawned it, or a
  // mid-credits server switch would leave it running against the new embed.
  clearInterval(nextEpEndTimer);
  nextEpisodePromptActive = false;
  outroPromptDismissedKey = null;
  realPlaybackPaused = false;
  if (currentPlayer) startPlaybackHeartbeat(getWatch(currentPlayer.id).t || 0);

  heroArea.classList.add("is-playing");
  heroArea.style.backgroundImage = "";
  const cropped = FRAMED_SITES.find((framed) => url.startsWith(framed.site));
  heroArea.innerHTML = `
    <div class="modal-trailer">
      <!-- Note: the allow attribute uses FULLSET with a wildcard, not bare
           FULLSET: an allow attribute takes precedence over the
           allowfullscreen attribute (MDN), and the bare form only covers
           the framed origin itself. VidSrc's and CineSrc's videos live
           in NESTED cross-origin iframes inside their embeds -- with the
           bare form their own fullscreen buttons were silently denied. The
           wildcard delegates fullscreen down the whole frame tree, so the
           servers' native buttons work again. -->
      <iframe src="${url}" frameborder="0"${cropped ? ' scrolling="no"' : ""} allow="autoplay; encrypted-media; fullscreen *; picture-in-picture; display-capture" allowfullscreen></iframe>
    </div>`;
  if (cropped) cropSiteFrame(heroArea, cropped);
  else if (url.startsWith(SK_SITE)) showSlowPlayerNote(heroArea.querySelector(".modal-trailer"));
  mountStageFsBtn(heroArea);
}

// Populates the top-bar source dropdown and, when the chosen source bundles
// multiple backends (VidSrc: Cinesrc / 4K), the nested "SERVER"
// pill dropdown that picks between them -- like other streaming sites do.
function setupSourceDropdown() {
  const dropdown = $("#watch-source-dropdown");
  const btn = $("#watch-source-btn");
  const label = $("#watch-source-label");
  const menu = $("#watch-source-menu");
  if (!dropdown || !btn || !menu) return;

  // The SERVER pill is injected next to the source dropdown only when the
  // active source actually has sub-servers, so nothing changes visually for
  // single-backend sources.
  const render = () => {
    const activeId = getPlayerSourceId();
    const active = PLAYER_SOURCES[activeId];
    const sub = getPlayerSubServer(activeId);
    if (label) label.textContent = active.label;
    if (sub) {
      let pill = $("#watch-server-dropdown");
      if (!pill) {
        pill = document.createElement("div");
        pill.className = "watch-source-dropdown watch-server-dropdown";
        pill.id = "watch-server-dropdown";
        pill.innerHTML = `
          <button type="button" class="watch-source-btn watch-server-btn" id="watch-server-btn">
            <span class="watch-server-label-text">SERVER</span>
            <span id="watch-server-name">Server</span>
            <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div class="watch-source-menu" id="watch-server-menu"></div>`;
        dropdown.after(pill);
      }
      $("#watch-server-name").textContent = sub.label;
      $("#watch-server-menu").innerHTML = active.servers
        .map(
          (srv) =>
            `<button type="button" class="watch-source-option${srv.id === sub.id ? " active" : ""}" data-subserver="${srv.id}">${srv.label}</button>`
        )
        .join("");
      $("#watch-server-menu").querySelectorAll(".watch-source-option").forEach((opt) => {
        opt.addEventListener("click", () => {
          pill.classList.remove("open");
          if (opt.dataset.subserver === getPlayerSubServer(activeId)?.id) return;
          setPlayerSubServer(activeId, opt.dataset.subserver);
          render();
          if (!currentPlayer) return; // choice is saved; applies when play starts
          resumeCurrentPlayer();
        });
      });
    } else {
      $("#watch-server-dropdown")?.remove();
    }
    menu.innerHTML = Object.entries(PLAYER_SOURCES)
      .filter(([, src]) => !src.menuHidden && (!src.turkishOnly || currentPlayerLang === "tr"))
      .map(
        ([id, src]) =>
          `<button type="button" class="watch-source-option${id === activeId ? " active" : ""}" data-source="${id}">${src.label}</button>`
      )
      .join("");
    menu.querySelectorAll(".watch-source-option").forEach((opt) => {
      opt.addEventListener("click", () => {
        dropdown.classList.remove("open");
        if (opt.dataset.source === getPlayerSourceId() || !currentPlayer) return;
        const picked = PLAYER_SOURCES[opt.dataset.source];
        if (picked.buildUrl && !picked.buildUrl(currentPlayer.type, currentPlayer.id, currentPlayer.season, currentPlayer.episode)) {
          showToast(`${picked.label} doesn't have this ${currentPlayer.type === "tv" ? "episode" : "title"}`);
          return;
        }
        setPlayerSourceId(opt.dataset.source);
        render();
        setupDubRow();
        resumeCurrentPlayer();
      });
    });
  };
  render();

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    dropdown.classList.toggle("open");
    $("#watch-server-dropdown")?.classList.remove("open");
  });
  // The pill button is re-created by render(), so wire its click handler via
  // delegation on a stable ancestor -- guarded so loadWatch() running more
  // than once doesn't stack duplicate handlers (a double-toggle cancels out).
  const delegationRoot = dropdown.parentElement;
  if (delegationRoot && !delegationRoot.dataset.serverDelegation) {
    delegationRoot.dataset.serverDelegation = "1";
    delegationRoot.addEventListener("click", (e) => {
      const pillBtn = e.target.closest("#watch-server-btn");
      if (!pillBtn) return;
      e.stopPropagation();
      dropdown.classList.remove("open");
      $("#watch-server-dropdown")?.classList.toggle("open");
    });
  }
  document.addEventListener("click", (e) => {
    if (!dropdown.contains(e.target) && !$("#watch-server-dropdown")?.contains(e.target)) {
      dropdown.classList.remove("open");
      $("#watch-server-dropdown")?.classList.remove("open");
    }
  });
}

function maybeShowNextEpisodePrompt(id, season, episode, opts) {
  if (!currentPlayer || String(currentPlayer.id) !== String(id) || currentPlayer.type !== "tv") return;
  if (activeProfile()?.autoplay === false) return;
  if (nextEpisodePromptActive) return;
  if (!$("#modal-overlay") || !$("#modal-hero")) return;
  nextEpisodePromptActive = true;
  showNextEpisodeCountdown(season, episode, opts);
}

// Seconds left in the current episode, from whichever data is best: real
// reported progress, or the wall-clock extrapolation for sources that never
// report anything. Returns null when there's no usable duration to compare
// against.
function remainingSecondsOfEpisode() {
  if (!currentPlayer || currentPlayer.type !== "tv") return null;
  const key = playbackKey(currentPlayer);
  const anchor = lastKnownPlayback && lastKnownPlayback.key === key ? lastKnownPlayback : null;
  const duration = anchor ? anchor.d : currentPlayer.estimatedDurationSec || 0;
  if (!(duration > 0)) return null;
  const position = anchor ? anchor.t + (realPlaybackPaused ? 0 : (Date.now() - anchor.at) / 1000) : 0;
  return Math.max(0, duration - position);
}

// The prompt itself is source-agnostic -- every server gets the same button
// at the same 3%-remaining mark. What differs is auto-advance: sources with
// real events also report "ended", so the countdown only fires there when
// playback truly finishes (pause-aware); sources that never report anything
// get a manual-only button rather than a guess-based silent jump.
function showNextEpisodeCountdown(season, episode, { autoAdvance = false } = {}) {
  const heroArea = $("#modal-hero");
  if (!heroArea) return;
  heroArea.querySelector("#next-ep-prompt")?.remove();
  clearInterval(nextEpEndTimer);
  const shownNext = currentPlayer ? displayEpisode(currentPlayer.id, season, episode) : { season, episode };
  const shownNow = currentPlayer
    ? displayEpisode(currentPlayer.id, currentPlayer.season, currentPlayer.episode)
    : shownNext;

  const wrap = document.createElement("div");
  wrap.className = autoAdvance ? "next-ep-prompt" : "next-ep-prompt manual";
  wrap.id = "next-ep-prompt";
  wrap.innerHTML = `
    <button class="next-ep-cancel" id="next-ep-cancel" type="button" aria-label="Cancel">✕</button>
    <button class="next-ep-btn" id="next-ep-play" type="button">
      ${autoAdvance ? `<span class="next-ep-fill" id="next-ep-fill"></span>` : ""}
      <span class="next-ep-content">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
        ${shownNow.season !== shownNext.season ? "Next Season" : "Next Episode"}
        <small>S${shownNext.season} · E${shownNext.episode}</small>
      </span>
    </button>`;
  heroArea.appendChild(wrap);

  const stop = () => {
    clearInterval(nextEpEndTimer);
    wrap.remove();
    nextEpisodePromptActive = false;
  };
  const advance = () => {
    stop();
    playNextEpisode(season, episode);
  };

  // For event-capable sources, poll until the reported position actually
  // crosses the end of the episode (or the credits window closes) instead of
  // firing a flat 4s after the prompt appeared -- a flat timer either cut off
  // the ending or advanced way too early while paused.
  let endChecks = 0;
  nextEpEndTimer = autoAdvance
    ? setInterval(() => {
        endChecks++;
        const left = remainingSecondsOfEpisode();
        const hasAnchor = !!(lastKnownPlayback && currentPlayer && lastKnownPlayback.key === playbackKey(currentPlayer));
        const ended = left !== null && left <= 0.5;
        // ~4min cap: past the credits window. Only advance on the cap when a
        // real anchor exists -- with no real data there's nothing to trust,
        // so just stand down instead of guessing.
        const gaveUp = endChecks > 240 && hasAnchor;
        if (ended || gaveUp) advance();
      }, 1000)
    : null;

  wrap.querySelector("#next-ep-cancel").addEventListener("click", () => {
    if (currentPlayer) outroPromptDismissedKey = `${currentPlayer.id}_s${currentPlayer.season}e${currentPlayer.episode}`;
    stop();
  });
  wrap.querySelector("#next-ep-play").addEventListener("click", advance);
}

// Ticker for the auto-advance poll inside showNextEpisodeCountdown.
let nextEpEndTimer = null;

// Moves the watch page to another episode of the same series. The progress
// entry is rewritten for the new episode before the frame loads: leaving the
// old episode's position in place made the heartbeat treat the new episode as
// already minutes in, which could pop the outro prompt on its first tick.
async function playNextEpisode(season, episode) {
  if (!currentPlayer) return;
  const id = currentPlayer.id;
  const type = currentPlayer.type;
  currentPlayer.season = season;
  currentPlayer.episode = episode;
  markEpWatched(id, season, episode);

  if (document.body.dataset.page === "watch") {
    const store = getWatchStore();
    const prev = store[String(id)] || {};
    store[String(id)] = {
      t: 0,
      d: 0,
      media_type: "tv",
      season,
      episode,
      title: currentPlayer.title || prev.title,
      poster_path: prev.poster_path || currentPlayer.poster_path,
      backdrop_path: prev.backdrop_path || currentPlayer.backdrop_path,
    };
    localStorage.setItem(pKey(LS_PROGRESS), JSON.stringify(store));
    scheduleCloudSync();
    lastKnownPlayback = null;
    realPlaybackPaused = false;

    // The Turkish servers hold one named episode, so they have to be pointed
    // at the new one before the frame is built.
    if (PLAYER_SOURCES[getPlayerSourceId()]?.turkishOnly) await refreshQissaEpisode(season, episode);
    setupDubRow();
    showSourceLabel();
  }

  const url = buildPlayerUrl(type, id, season, episode, 0);
  if (!url) {
    showToast(`${PLAYER_SOURCES[getPlayerSourceId()]?.label || "This server"} doesn't have this episode`);
    return;
  }
  injectPlayer(url);
}

// Playback happens in its own full-tab page (watch.html) instead of an
// inline modal player, so it isn't cramped inside the title card. Navigates
// in the same tab rather than window.open()'ing a new one -- as an installed
// PWA, opening a second window re-triggers Android/iOS's native launch splash
// (the app icon flashing on screen before the page paints), which just reads
// as a glitch. `reset` starts over from 0 instead of resuming wherever the
// title was left off.
function openWatchTab(type, id, season, episode, { reset = false } = {}) {
  const params = new URLSearchParams({ type, id: String(id) });
  if (type === "tv") {
    params.set("s", String(season || 1));
    params.set("e", String(episode || 1));
  }
  if (reset) params.set("reset", "1");
  // Flag the session so the home page's next load (the Back press after
  // watching) skips the intro splash, and remember the browse scroll so it
  // can be put back -- together these kill the "went back and the app
  // restarted" glitch. Watch-page callers (next episode) don't overwrite
  // the saved scroll: it belongs to the browse page.
  sessionStorage.setItem("mtflix_returning", "1");
  // The durable marker is consumed only when index.html has to cold-load.
  // It expires quickly so a genuinely new visit still shows the intro.
  localStorage.setItem("mtflix_returning_at", String(Date.now()));
  if (document.body.dataset.page !== "watch") {
    sessionStorage.setItem("mtflix_scroll", String(window.scrollY));
  }
  // Opened from the details page: replace the details entry in history with
  // the player, so Back from a movie (or the browser's back) lands on Home
  // again instead of the same movie's info page.
  const target = `watch.html?${params.toString()}`;
  if (document.body.dataset.page === "detail") location.replace(target);
  else location.href = target;
}

async function initDetailPage() {
  const params = new URLSearchParams(location.search);
  const type = params.get("type") === "tv" ? "tv" : "movie";
  const id = Number(params.get("id"));
  if (!id || !activeProfile()) {
    location.replace("index.html");
    return;
  }
  startLastSeenTracking();
  startProfileLockHeartbeat(activeProfile().id);
  // Similar titles and cast on the details page use the same click handling
  // as the home page.
  setupGlobalClickDelegation();
  // Back goes to the previous page (Home) when this site is the referrer;
  // otherwise it opens Home directly.
  $("#detail-back")?.addEventListener("click", (e) => {
    e.preventDefault();
    if (document.referrer && new URL(document.referrer, location.href).origin === location.origin) {
      history.back();
      const fallback = setTimeout(() => {
        if (document.visibilityState === "visible") location.href = "index.html";
      }, 800);
      window.addEventListener("pagehide", () => clearTimeout(fallback), { once: true });
      return;
    }
    location.href = "index.html";
  });
  await renderDetail(type, id, params.get("autoplay") === "1");
}

async function initWatchPage() {
  const params = new URLSearchParams(location.search);
  const type = params.get("type") === "tv" ? "tv" : "movie";
  const id = Number(params.get("id"));
  const reset = params.get("reset") === "1";

  if (!id || !activeProfile()) {
    location.replace("index.html");
    return;
  }
  startLastSeenTracking();
  startProfileLockHeartbeat(activeProfile().id);

  let data;
  try {
    data = await tmdb(`/${type}/${id}`, {});
  } catch (err) {
    $("#modal-hero").innerHTML = `<div class="empty-state"><h2>Couldn't load this title</h2><p>Check your connection and try again.</p></div>`;
    return;
  }

  const tmdbTitle = data.title || data.name || "Untitled";
  const title = arabicTitle(type, data.id, tmdbTitle);
  // TVmaze backfill (added): fill a missing description from TVmaze.
  if (!data.overview) {
    const tvm = await tvmazeLookup({ id: data.id, title: tmdbTitle, date: data.first_air_date || "" });
    if (tvm?.summary) {
      const tmp = document.createElement("div");
      tmp.innerHTML = tvm.summary;
      data.overview = (tmp.textContent || "").trim();
    }
  }
  document.title = `${title} — MTFlix`;

  if ($("#watch-type-tag")) $("#watch-type-tag").textContent = type === "tv" ? "TV Series" : "Movie";
  if ($("#watch-info-title")) $("#watch-info-title").textContent = title;
  if ($("#watch-info-desc")) $("#watch-info-desc").textContent = data.overview || "No description available.";

  const seasonEpisodeCounts = {};
  if (type === "tv") {
    (data.seasons || []).forEach((s) => {
      if (s.season_number > 0) seasonEpisodeCounts[s.season_number] = s.episode_count;
    });
  }
  const estimatedDurationSec =
    type === "tv"
      ? (data.episode_run_time && data.episode_run_time[0] ? data.episode_run_time[0] : 40) * 60
      : (data.runtime || 100) * 60;

  const resumeWatch = reset ? { t: 0, d: 0 } : getWatch(id);
  const season = type === "tv" ? Number(params.get("s")) || resumeWatch.season || 1 : 1;
  const episode = type === "tv" ? Number(params.get("e")) || resumeWatch.episode || 1 : 1;

  currentPlayer = {
    type,
    id,
    title,
    poster_path: data.poster_path,
    backdrop_path: data.backdrop_path,
    season,
    episode,
    seasonEpisodeCounts,
    estimatedDurationSec,
  };
  currentPlayerLang = data.original_language || null;
  currentPlayerType = type;
  // Awaited so the source dropdown and the first play already know what
  // the Arabic servers have of this series.
  if (type === "tv" && currentPlayerLang === "tr") {
    await prepareQissa(currentPlayer, data);
    if (arabicVoiceWanted()) {
      const saved = savedDubEpisode();
      await selectDubEpisode(saved.part, saved.number);
    }
  }

  if (reset) removeContinueWatchingCard(id);

  if (type === "tv") {
    const seasonsForPicker = pickerSeasons(data);
    const episodesSection = $("#watch-episodes");
    const seasonSelect = $("#episodes-season-select");
    if (seasonsForPicker.length && episodesSection && seasonSelect) {
      episodesSection.classList.remove("hidden");
      seasonSelect.innerHTML = seasonsForPicker
        .map((s, i) => `<option value="${i}">${escapeHtml(s.label)}</option>`)
        .join("");
      const initialSeason = pickerIndexFor(seasonsForPicker, season, episode);

      seasonSelect.value = String(initialSeason);
      seasonSelect.addEventListener("change", (e) => {
        loadSeasonEpisodes(data, seasonsForPicker[Number(e.target.value)]);
      });
      loadSeasonEpisodes(data, seasonsForPicker[initialSeason]);
    }
  }

  const sameProgress = type === "tv" ? season === resumeWatch.season && episode === resumeWatch.episode : true;
  const startAt = !reset && sameProgress ? resumeWatch.t : 0;

  setupSourceDropdown();
  setupDubRow();
  showSourceLabel();
  // Start playing straight away -- picking a title is the "play" click, so
  // there's no extra play-button overlay to tap first.
  // A dubbed episode isn't the Turkish episode this page was opened on.
  if (type === "tv" && getPlayerSourceId() !== "qissadub") markEpWatched(id, season, episode);
  injectPlayer(buildPlayerUrl(type, id, season, episode, startAt));

  $("#watch-back")?.addEventListener("click", (e) => {
    e.preventDefault();
    // watch.html is reached via a same-tab navigation from index.html (see
    // openWatchTab), so a real back-navigation lands there. Only trust
    // history.back() when this site really is the referrer: some mobile
    // browsers report history.length > 1 even when the previous entry is
    // another site, and backing into THAT reads as the app glitching out.
    if (document.referrer && new URL(document.referrer, location.href).origin === location.origin) {
      history.back();
      // Embeds that navigate inside their iframe over a long session add
      // their own history entries, so back() can just step the player back
      // instead of leaving the page. If we're still here, go home directly.
      const fallback = setTimeout(() => {
        if (document.visibilityState === "visible") location.href = "index.html";
      }, 800);
      window.addEventListener("pagehide", () => clearTimeout(fallback), { once: true });
      return;
    }
    location.href = "index.html";
  });
}


// TMDB sometimes names a season by its part (for example "Part 3" for season
// 2), so add the season number to keep the list clear.
function seasonOptionLabel(s) {
  const plain = `Season ${Number(s.season_number)}`;
  const name = (s.name || "").trim();
  if (!name || name.toLowerCase() === plain.toLowerCase()) return plain;
  return `${plain} · ${name}`;
}

// Some shows put two released parts inside one TMDB season. Lupin (96677)
// keeps Part 1 and Part 2 in TMDB season 1 (episodes 1-5 and 6-10), but IMDb
// and viewers count them as Season 1 and Season 2. Each entry lists the
// episode ranges of one TMDB season that the site shows as separate seasons.
// Playback, progress and watched marks keep the real TMDB season/episode
// numbers, because the video sources use those.
const SEASON_PARTS = {
  96677: { 1: [[1, 5], [6, 10]] },
};

// How many extra seasons the split adds before this TMDB season.
function splitSeasonOffset(id, tmdbSeason) {
  const parts = SEASON_PARTS[id];
  if (!parts) return 0;
  let extra = 0;
  Object.keys(parts).forEach((key) => {
    if (Number(key) < Number(tmdbSeason)) extra += parts[key].length - 1;
  });
  return extra;
}

// The season and episode numbers the site shows for a TMDB pair.
function displayEpisode(id, tmdbSeason, episode) {
  const s = Number(tmdbSeason) || 1;
  const e = Number(episode) || 1;
  const parts = SEASON_PARTS[id];
  const start = s + splitSeasonOffset(id, s);
  const list = parts && parts[s];
  if (!list) return { season: start, episode: e };
  let index = 0;
  list.forEach(([from], i) => {
    if (e >= from) index = i;
  });
  const [from, to] = list[index];
  return { season: start + index, episode: Math.min(Math.max(e - from + 1, 1), to - from + 1) };
}

// The season picker entries for a show: { label, tmdbSeason, from, to }.
function pickerSeasons(data) {
  const seasons = (data.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0);
  if (!SEASON_PARTS[data.id]) {
    return seasons.map((s) => ({
      label: seasonOptionLabel(s),
      tmdbSeason: s.season_number,
      from: 1,
      to: s.episode_count,
    }));
  }
  const rows = [];
  seasons.forEach((s) => {
    const list = SEASON_PARTS[data.id][s.season_number];
    if (!list) {
      rows.push({
        label: `Season ${displayEpisode(data.id, s.season_number, 1).season}`,
        tmdbSeason: s.season_number,
        from: 1,
        to: s.episode_count,
      });
      return;
    }
    list.forEach(([from, to]) => {
      rows.push({
        label: `Season ${displayEpisode(data.id, s.season_number, from).season}`,
        tmdbSeason: s.season_number,
        from,
        to,
      });
    });
  });
  return rows;
}

// The picker row that holds a saved TMDB season/episode pair.
function pickerIndexFor(rows, tmdbSeason, episode) {
  const s = Number(tmdbSeason);
  const e = Number(episode) || 1;
  const exact = rows.findIndex((r) => r.tmdbSeason === s && e >= r.from && e <= r.to);
  if (exact >= 0) return exact;
  const sameSeason = rows.findIndex((r) => r.tmdbSeason === s);
  return sameSeason >= 0 ? sameSeason : 0;
}

async function loadSeasonEpisodes(data, part) {
  const list = $("#episodes-list");
  if (!list) return;
  const seasonNumber = part.tmdbSeason;
  list.innerHTML = skeletonRow(4);

  let seasonData;
  try {
    seasonData = await tmdb(`/tv/${data.id}/season/${seasonNumber}`, {});
  } catch {
    list.innerHTML = `<div class="empty-state"><h2>Couldn't load episodes</h2><p>Check your connection and try again.</p></div>`;
    return;
  }

  const episodes = (seasonData.episodes || []).filter(
    (ep) => ep.episode_number >= part.from && ep.episode_number <= part.to
  );

  list.innerHTML = episodes
    .map((ep) => {
      const watched = isEpWatched(data.id, seasonNumber, ep.episode_number);
      const shownNumber = ep.episode_number - part.from + 1;
      return `
      <div class="episode-row" data-ep="${ep.episode_number}" role="button" tabindex="0">
        <img class="episode-thumb" loading="lazy" src="${img(ep.still_path, "w300")}" alt="" onerror="this.onerror=null;this.src=placeholderImage('No Image');" />
        <div class="episode-info">
          <div class="episode-num">${String(shownNumber).padStart(2, "0")}</div>
          <div class="episode-title">${escapeHtml(ep.name || `Episode ${shownNumber}`)}</div>
          <div class="episode-desc">${escapeHtml(ep.overview || "No description available.")}</div>
        </div>
        <span class="episode-play" aria-hidden="true">›</span>
        <span class="episode-watched-toggle${watched ? " watched" : ""}" aria-hidden="true"></span>
      </div>`;
    })
    .join("");

  list.querySelectorAll(".episode-row").forEach((row) =>
    row.addEventListener("click", () => playEpisode(data, seasonNumber, Number(row.dataset.ep)))
  );
}

async function playEpisode(data, season, episode) {
  if (currentPlayer) {
    currentPlayer.season = season;
    currentPlayer.episode = episode;
  }
  markEpWatched(data.id, season, episode);

  // Persist the season/episode selection to the watch store immediately,
  // rather than waiting for a real playback progress event (which can take
  // 10-15+ seconds to arrive) -- otherwise reopening the episode picker
  // right after clicking still shows the previous season.
  const store = getWatchStore();
  const prev = store[String(data.id)] || {};
  const sameEpisode = prev.season === season && prev.episode === episode;
  const resumeSeconds = sameEpisode ? prev.t || 0 : 0;
  store[String(data.id)] = {
    t: resumeSeconds,
    d: sameEpisode ? prev.d || 0 : 0,
    media_type: "tv",
    season,
    episode,
    title: currentPlayer?.title || prev.title,
    poster_path: prev.poster_path || currentPlayer?.poster_path,
    backdrop_path: prev.backdrop_path || currentPlayer?.backdrop_path,
  };
  localStorage.setItem(pKey(LS_PROGRESS), JSON.stringify(store));
  scheduleCloudSync();

  // Picking an episode from the watch page's own list should swap the
  // current player in place, not stack another watch tab on top of it.
  if (document.body.dataset.page === "watch") {
    // The list holds the Turkish broadcast's episodes, so a pick from it
    // plays the original: the dub steps aside for now (the series' default
    // voice isn't changed) and the Arabic-subtitled server is pointed at
    // the picked episode before a server is chosen.
    if (playerSourceIdMem === "qissadub") playerSourceIdMem = null;
    await refreshQissaEpisode(season, episode);
    setupDubRow();
    showSourceLabel();
    injectPlayer(buildPlayerUrl("tv", data.id, season, episode, resumeSeconds));
  } else {
    openWatchTab("tv", data.id, season, episode);
  }
}

async function openAdminDashboard() {
  const overlay = document.createElement("div");
  overlay.className = "admin-overlay";
  overlay.id = "admin-overlay";
  overlay.innerHTML = `
    <div class="admin-panel">
      <div class="admin-head">
        <button class="episodes-back" id="admin-close" aria-label="Close">←</button>
        <h2>Admin Dashboard</h2>
      </div>
      <input id="admin-search" class="admin-search" type="text" placeholder="Search by email…" autocomplete="off" />
      <div class="admin-stats" id="admin-stats"></div>
      <div class="admin-list" id="admin-list">${skeletonRow(4)}</div>
    </div>`;
  $("#modal-root").appendChild(overlay);
  pushNav();
  updateBodyScrollLock();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      overlay.remove();
      popNavIfNeeded();
      updateBodyScrollLock();
    }
  });
  $("#admin-close").addEventListener("click", () => {
    overlay.remove();
    popNavIfNeeded();
    updateBodyScrollLock();
  });

  let allAccounts = [];
  try {
    const snap = await db.collection("users").get();
    allAccounts = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  } catch (e) {
    $("#admin-list").innerHTML = `<div class="empty-state"><h2>Couldn't load accounts</h2><p>${escapeHtml(
      e.message || "Check your Firestore rules allow admin read access."
    )}</p></div>`;
    return;
  }

  allAccounts.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const doReset = async (uid) => {
    if (!confirm("Reset this account's data? This clears their profiles, watchlists, and tracking, but their login keeps working — they'll just start fresh.")) return;
    const acc = allAccounts.find((a) => a.uid === uid);
    try {
      await db.collection("users").doc(uid).set({
        profiles: [],
        watchlist: {},
        progress: {},
        tracking: {},
        epwatch: {},
        email: acc?.email || "",
        createdAt: acc?.createdAt || "",
        lastSignIn: acc?.lastSignIn || "",
        lastSeen: acc?.lastSeen || 0,
        updatedAt: Date.now(),
      });
      if (acc) {
        acc.profiles = [];
        acc.watchlist = {};
        acc.progress = {};
        acc.tracking = {};
        acc.epwatch = {};
      }
      showToast("Account data reset ✓");
      renderList(allAccounts);
    } catch (e) {
      alert("Couldn't reset account: " + (e.message || e));
    }
  };

  const doDelete = async (uid) => {
    if (!confirm("Delete this account's data completely? This cannot be undone. Note: their login will still work unless you also remove them in the Firebase Console (link on their card).")) return;
    try {
      await db.collection("users").doc(uid).delete();
      allAccounts = allAccounts.filter((a) => a.uid !== uid);
      showToast("Account data deleted ✓");
      renderList(allAccounts);
    } catch (e) {
      alert("Couldn't delete account: " + (e.message || e));
    }
  };

  const doRenameAccount = async (uid) => {
    const input = document.querySelector(`.admin-name-input[data-uid="${uid}"]`);
    if (!input) return;
    const val = input.value.trim();
    try {
      await db.collection("users").doc(uid).set({ displayNameOverride: val, updatedAt: Date.now() }, { merge: true });
      const acc = allAccounts.find((a) => a.uid === uid);
      if (acc) acc.displayNameOverride = val;
      showToast("Display name updated ✓");
    } catch (e) {
      alert("Couldn't update name: " + (e.message || e));
    }
  };

  const doPasswordReset = async (email) => {
    if (!email) return alert("This account has no email on file.");
    if (!confirm(`Send a password reset email to ${email}?`)) return;
    try {
      await auth.sendPasswordResetEmail(email);
      showToast("Password reset email sent ✓");
    } catch (e) {
      alert("Couldn't send reset email: " + (e.message || e));
    }
  };

  const saveProfilesForAccount = async (uid, profiles) => {
    await db.collection("users").doc(uid).set({ profiles, updatedAt: Date.now() }, { merge: true });
    const acc = allAccounts.find((a) => a.uid === uid);
    if (acc) acc.profiles = profiles;
  };

  const doRenameProfile = async (uid, pid) => {
    const input = document.querySelector(`.admin-profile-name-input[data-pid="${pid}"]`);
    if (!input) return;
    const val = input.value.trim();
    if (!val) return alert("Name can't be empty.");
    const acc = allAccounts.find((a) => a.uid === uid);
    if (!acc) return;
    const profiles = (acc.profiles || []).map((p) => (p.id === pid ? { ...p, name: val.slice(0, 20) } : p));
    try {
      await saveProfilesForAccount(uid, profiles);
      showToast("Profile renamed ✓");
      renderList(allAccounts);
    } catch (e) {
      alert("Couldn't rename profile: " + (e.message || e));
    }
  };

  const doRemoveProfilePin = async (uid, pid) => {
    if (!confirm("Remove the PIN from this profile?")) return;
    const acc = allAccounts.find((a) => a.uid === uid);
    if (!acc) return;
    const profiles = (acc.profiles || []).map((p) => {
      if (p.id !== pid) return p;
      const { pinHash, pinSalt, ...rest } = p;
      return rest;
    });
    try {
      await saveProfilesForAccount(uid, profiles);
      showToast("PIN removed ✓");
      renderList(allAccounts);
    } catch (e) {
      alert("Couldn't remove PIN: " + (e.message || e));
    }
  };

  const doDeleteProfile = async (uid, pid) => {
    const acc = allAccounts.find((a) => a.uid === uid);
    if (!acc) return;
    const profile = (acc.profiles || []).find((p) => p.id === pid);
    if (!confirm(`Delete profile "${profile?.name || pid}"? This also removes its watchlist and tracking.`)) return;
    const profiles = (acc.profiles || []).filter((p) => p.id !== pid);
    const watchlist = { ...(acc.watchlist || {}) };
    delete watchlist[pid];
    const progress = { ...(acc.progress || {}) };
    delete progress[pid];
    const tracking = { ...(acc.tracking || {}) };
    delete tracking[pid];
    const epwatch = { ...(acc.epwatch || {}) };
    delete epwatch[pid];
    try {
      await db.collection("users").doc(uid).set(
        { profiles, watchlist, progress, tracking, epwatch, updatedAt: Date.now() },
        { merge: true }
      );
      Object.assign(acc, { profiles, watchlist, progress, tracking, epwatch });
      showToast("Profile deleted ✓");
      renderList(allAccounts);
    } catch (e) {
      alert("Couldn't delete profile: " + (e.message || e));
    }
  };

  const renderList = (accounts) => {
    const totalProfiles = accounts.reduce((s, a) => s + (a.profiles?.length || 0), 0);
    const totalWatchlist = accounts.reduce(
      (s, a) => s + Object.values(a.watchlist || {}).reduce((n, arr) => n + (arr?.length || 0), 0),
      0
    );
    $("#admin-stats").innerHTML = `
      <div class="admin-stat"><span class="admin-stat-num">${accounts.length}</span><span class="admin-stat-label">Accounts</span></div>
      <div class="admin-stat"><span class="admin-stat-num">${totalProfiles}</span><span class="admin-stat-label">Profiles</span></div>
      <div class="admin-stat"><span class="admin-stat-num">${totalWatchlist}</span><span class="admin-stat-label">Watchlist items</span></div>`;

    if (!accounts.length) {
      $("#admin-list").innerHTML = `<div class="empty-state"><h2>No accounts found</h2></div>`;
      return;
    }

    $("#admin-list").innerHTML = accounts
      .map((a) => {
        const profiles = a.profiles || [];
        const wlCount = Object.values(a.watchlist || {}).reduce((n, arr) => n + (arr?.length || 0), 0);
        const trackCount = Object.values(a.tracking || {}).reduce(
          (n, obj) => n + Object.keys(obj || {}).length,
          0
        );
        const created = a.createdAt ? new Date(a.createdAt).toLocaleDateString() : "—";
        const lastSignIn = a.lastSignIn ? new Date(a.lastSignIn).toLocaleString() : "—";
        const lastSeenAt = Number(a.lastSeen) || 0;
        const lastSeen = formatLastSeen(lastSeenAt);
        const lastSeenTitle = lastSeenAt ? new Date(lastSeenAt).toLocaleString() : "";
        const selfAccount = isAdmin(a.email);
        return `
        <div class="admin-card">
          <div class="admin-card-top">
            <div>
              <div class="admin-email">${escapeHtml(a.email || "(no email)")}${selfAccount ? ' <span class="admin-you-tag">you</span>' : ""}</div>
              <div class="admin-uid">UID: ${escapeHtml(a.uid)}</div>
            </div>
            <div class="admin-dates">
              <div>Joined: ${created}</div>
              <div>Last seen: <strong title="${escapeHtml(lastSeenTitle)}">${lastSeen}</strong></div>
              <div>Last sign-in: ${lastSignIn}</div>
            </div>
          </div>

          <div class="admin-field-row">
            <label class="admin-field-label">Display name</label>
            <div class="admin-field-inline">
              <input class="admin-name-input" data-uid="${a.uid}" maxlength="30" placeholder="(uses account default)" value="${escapeHtml(a.displayNameOverride || "")}" />
              <button class="btn btn-ghost admin-mini-btn admin-name-save-btn" data-uid="${a.uid}" type="button">Save</button>
            </div>
          </div>

          <div class="admin-field-row">
            <label class="admin-field-label">Profiles</label>
            <div class="admin-profile-list">
              ${
                profiles.length
                  ? profiles
                      .map(
                        (p) => `
                <div class="admin-profile-row">
                  <input class="admin-profile-name-input" data-pid="${p.id}" maxlength="20" value="${escapeHtml(p.name || "")}" />
                  <div class="admin-profile-row-actions">
                    ${p.pinHash ? `<button class="admin-mini-btn admin-pin-remove-btn" data-uid="${a.uid}" data-pid="${p.id}" type="button" title="Remove PIN">🔓</button>` : ""}
                    <button class="admin-mini-btn admin-profile-save-btn" data-uid="${a.uid}" data-pid="${p.id}" type="button" title="Save name">💾</button>
                    <button class="admin-mini-btn admin-profile-delete-btn" data-uid="${a.uid}" data-pid="${p.id}" type="button" title="Delete profile">✕</button>
                  </div>
                </div>`
                      )
                      .join("")
                  : `<span class="admin-profile-chip empty">No profiles yet</span>`
              }
            </div>
          </div>

          <div class="admin-card-stats">
            <span>📺 ${wlCount} in watchlist</span>
            <span>📊 ${trackCount} tracked</span>
          </div>
          ${
            selfAccount
              ? `<p class="admin-self-note">This is your admin account.</p>`
              : `<div class="admin-card-actions">
                  <a class="admin-console-link" href="https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/users" target="_blank" rel="noopener">Manage login in Firebase Console ↗</a>
                  <div class="admin-card-buttons">
                    <button class="btn btn-ghost admin-pwreset-btn" data-email="${escapeHtml(a.email || "")}" type="button">Reset Password</button>
                    <button class="btn btn-ghost admin-reset-btn" data-uid="${a.uid}" type="button">Reset Data</button>
                    <button class="btn btn-accent admin-delete-btn" data-uid="${a.uid}" type="button">Delete Account</button>
                  </div>
                </div>`
          }
        </div>`;
      })
      .join("");

    $("#admin-list").querySelectorAll(".admin-reset-btn").forEach((b) =>
      b.addEventListener("click", () => doReset(b.dataset.uid))
    );
    $("#admin-list").querySelectorAll(".admin-delete-btn").forEach((b) =>
      b.addEventListener("click", () => doDelete(b.dataset.uid))
    );
    $("#admin-list").querySelectorAll(".admin-name-save-btn").forEach((b) =>
      b.addEventListener("click", () => doRenameAccount(b.dataset.uid))
    );
    $("#admin-list").querySelectorAll(".admin-pwreset-btn").forEach((b) =>
      b.addEventListener("click", () => doPasswordReset(b.dataset.email))
    );
    $("#admin-list").querySelectorAll(".admin-profile-save-btn").forEach((b) =>
      b.addEventListener("click", () => doRenameProfile(b.dataset.uid, b.dataset.pid))
    );
    $("#admin-list").querySelectorAll(".admin-pin-remove-btn").forEach((b) =>
      b.addEventListener("click", () => doRemoveProfilePin(b.dataset.uid, b.dataset.pid))
    );
    $("#admin-list").querySelectorAll(".admin-profile-delete-btn").forEach((b) =>
      b.addEventListener("click", () => doDeleteProfile(b.dataset.uid, b.dataset.pid))
    );
  };

  renderList(allAccounts);

  $("#admin-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) return renderList(allAccounts);
    renderList(allAccounts.filter((a) => (a.email || "").toLowerCase().includes(q)));
  });
}

function getWatchStore() {
  try {
    return JSON.parse(localStorage.getItem(pKey(LS_PROGRESS))) || {};
  } catch {
    return {};
  }
}

function removeContinueWatchingCard(id) {
  const store = getWatchStore();
  delete store[String(id)];
  localStorage.setItem(pKey(LS_PROGRESS), JSON.stringify(store));
  // Push immediately instead of the usual debounce: a deliberate removal is
  // rare enough that there's no batching benefit, and if the user refreshes
  // right after clicking, the debounce window was letting pullCloudData on
  // the next load restore the old cloud copy and bring the entry back.
  clearTimeout(cloudSyncTimer);
  pushCloudData();

  const card = document.querySelector(`.row-section[data-row-id="continue"] .card[data-id="${id}"]`);
  const section = card?.closest(".row-section");
  card?.remove();
  if (!section) return;
  const remaining = section.querySelectorAll(".card").length;
  if (remaining === 0) section.remove();
}

function getEpWatchStore() {
  try {
    return JSON.parse(localStorage.getItem(pKey(LS_EPWATCH))) || {};
  } catch {
    return {};
  }
}

function isEpWatched(showId, season, ep) {
  return !!getEpWatchStore()[`${showId}_s${season}e${ep}`];
}

function markEpWatched(showId, season, ep) {
  const store = getEpWatchStore();
  store[`${showId}_s${season}e${ep}`] = true;
  localStorage.setItem(pKey(LS_EPWATCH), JSON.stringify(store));
  scheduleCloudSync();
}

function nextEpisodeOf(player, season, episode) {
  const counts = player.seasonEpisodeCounts || {};
  const epCount = counts[season];
  if (!epCount) {
    // Episode counts unavailable — fall back to a naive same-season increment.
    return { season, episode: episode + 1 };
  }
  if (episode < epCount) return { season, episode: episode + 1 };
  if (counts[season + 1] != null) return { season: season + 1, episode: 1 };
  return null;
}

function getWatch(id) {
  return getWatchStore()[String(id)] || { t: 0, d: 0 };
}

function fmtTime(total) {
  total = Math.max(0, Math.floor(total || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function continueItems() {
  return Object.entries(getWatchStore())
    .filter(([, w]) => (w.t > 30 || w.upNext) && w.title && w.poster_path)
    .map(([id, w]) => ({
      id: Number(id),
      media_type: w.media_type || "movie",
      title: arabicTitle(w.media_type || "movie", id, w.title),
      poster_path: w.poster_path,
      backdrop_path: w.backdrop_path,
      vote_average: 0,
      date: "",
      overview: "",
      season: w.season,
      episode: w.episode,
      progressPct: w.d ? Math.min(100, Math.round((w.t / w.d) * 100)) : 0,
      remainingMin: w.d && w.t ? Math.max(1, Math.round((w.d - w.t) / 60)) : null,
    }));
}

async function openPersonModal(personId) {
  // On the full-page details shell, closing "the modal" must only close this
  // cast popup, never the details page underneath it.
  const onDetailPage = document.body.dataset.page === "detail";
  const hadModal = !!$("#modal-overlay");
  if (!onDetailPage) closeModal();
  if (hadModal && !onDetailPage) popNavIfNeeded();
  let data;
  try {
    data = await tmdb(`/person/${personId}`, {
      language: "en-US",
      append_to_response: "combined_credits",
    });
  } catch (err) {
    handleFetchError(err);
    return;
  }

  const seen = new Set();
  const filmography = (data.combined_credits?.cast || [])
    .filter(
      (c) =>
        c.poster_path &&
        (c.media_type === "movie" || (c.media_type === "tv" && (c.episode_count || 0) > 1))
    )
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .filter((c) => {
      const key = `${c.media_type}-${c.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((c) => normalizeItem(c, c.media_type));

  const bio = data.biography ? data.biography.trim() : "";
  const bioShort = bio.length > 420 ? bio.slice(0, 420).trim() + "…" : bio;

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.id = onDetailPage ? "person-overlay" : "modal-overlay";
  overlay.innerHTML = `
    <div class="modal person-modal">
      <div class="modal-body person-modal-body">
        <button class="modal-close" id="modal-close" aria-label="Close">✕</button>
        <div class="person-head">
          <img class="person-photo" loading="lazy" src="${img(data.profile_path, "w185")}" alt="${escapeHtml(data.name || "")}" onerror="this.onerror=null;this.src=placeholderImage('No Photo');this.style.objectFit='contain';this.style.padding='14px'">
          <div>
            <h2 class="modal-title person-name">${escapeHtml(data.name || "")}</h2>
            ${data.known_for_department ? `<p class="modal-tagline">${escapeHtml(data.known_for_department)}</p>` : ""}
          </div>
        </div>
        ${bioShort ? `<p class="person-bio">${escapeHtml(bioShort)}</p>` : ""}
        ${
          filmography.length
            ? `<h3 class="modal-section-title">Known For</h3><div class="similar-grid">${filmography.map(cardHTML).join("")}</div>`
            : `<p style="color:var(--muted);margin-top:20px;">No titles found.</p>`
        }
      </div>
    </div>`;

  $("#modal-root").appendChild(overlay);
  stopHeroRotation();
  pushNav();
  updateBodyScrollLock();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      closeModal();
      popNavIfNeeded();
      updateBodyScrollLock();
    }
  });
  $("#modal-close").addEventListener("click", () => {
    closeModal();
    popNavIfNeeded();
    updateBodyScrollLock();
  });
}

// Details live on their own page (detail.html), opened in the same tab the
// way playback opens the watch page -- a real page, not a popup, and no
// second tab that makes the app look open twice. A click on a title while
// already on a details page loads that title in place.
function openDetail(type, id, autoplayTrailer) {
  const mediaType = type === "tv" ? "tv" : "movie";
  if (document.body.dataset.page === "detail") {
    const params = new URLSearchParams({ type: mediaType, id: String(id) });
    history.replaceState(null, "", `detail.html?${params.toString()}`);
    renderDetail(mediaType, id, autoplayTrailer);
    return;
  }
  // Mark the session so the details page's Back link lands on Home directly
  // (no intro splash, no "Who's watching?" gate) instead of looking like the
  // app restarted.
  sessionStorage.setItem("mtflix_returning", "1");
  localStorage.setItem("mtflix_returning_at", String(Date.now()));
  location.href = `detail.html?type=${mediaType}&id=${encodeURIComponent(id)}`;
}

async function renderDetail(type, id, autoplayTrailer) {
  const pageMode = document.body.dataset.page === "detail";
  const hadModal = !pageMode && !!$("#modal-overlay");
  if (!pageMode) {
    closeModal();
    if (hadModal) popNavIfNeeded();
  }
  let data;
  try {
    data = await tmdb(`/${type}/${id}`, {
      language: "en-US",
      append_to_response: "credits,videos,similar",
    });
  } catch (err) {
    handleFetchError(err);
    return;
  }

  const tmdbTitle = data.title || data.name || "Untitled";
  const title = arabicTitle(type, data.id, tmdbTitle);
  // TVmaze backfill (added): TMDB often leaves Turkish/international shows
  // with an empty overview -- TVmaze nearly always has one.
  if (!data.overview) {
    const tvm = await tvmazeLookup({ id: data.id, title: tmdbTitle, date: data.release_date || data.first_air_date || "" });
    if (tvm?.summary) {
      const tmp = document.createElement("div");
      tmp.innerHTML = tvm.summary;
      data.overview = (tmp.textContent || "").trim();
    }
  }
  const resumeWatch = getWatch(data.id);
  const seasonEpisodeCounts = {};
  if (type === "tv") {
    (data.seasons || []).forEach((s) => {
      if (s.season_number > 0) seasonEpisodeCounts[s.season_number] = s.episode_count;
    });
  }
  // TMDB often leaves episode_run_time empty for TV shows -- fall back to a
  // typical episode/movie length so the Continue Watching progress bar still
  // has a duration to show for sources that never send real progress events
  // (VidSrc), instead of showing nothing.
  const estimatedDurationSec =
    type === "tv"
      ? (data.episode_run_time && data.episode_run_time[0] ? data.episode_run_time[0] : 40) * 60
      : (data.runtime || 100) * 60;

  currentPlayer = {
    type,
    id,
    title,
    poster_path: data.poster_path,
    backdrop_path: data.backdrop_path,
    season: type === "tv" ? resumeWatch.season || 1 : 1,
    episode: type === "tv" ? resumeWatch.episode || 1 : 1,
    seasonEpisodeCounts,
    estimatedDurationSec,
  };
  currentPlayerLang = data.original_language || null;
  currentPlayerType = type;
  const tagline = data.tagline || "";
  const date = data.release_date || data.first_air_date || "";
  const runtime = data.runtime
    ? `${Math.floor(data.runtime / 60)}h ${data.runtime % 60}m`
    : data.episode_run_time && data.episode_run_time.length
    ? `${data.episode_run_time[0]}m per ep`
    : "";
  const seasons = data.number_of_seasons ? `${data.number_of_seasons} season${data.number_of_seasons > 1 ? "s" : ""}` : "";
  const genres = (data.genres || []).map((g) => `<span class="genre-pill">${genreName(g)}</span>`).join("");
  const cast = (data.credits?.cast || []).slice(0, 6);
  const similar = (data.similar?.results || [])
    .filter((s) => s.poster_path)
    .slice(0, 12)
    .map((s) => normalizeItem(s, type));

  const trailer =
    (data.videos?.results || []).find(
      (v) => v.site === "YouTube" && v.type === "Trailer" && v.official
    ) ||
    (data.videos?.results || []).find((v) => v.site === "YouTube" && v.type === "Trailer") ||
    (data.videos?.results || []).find((v) => v.site === "YouTube");

  const inMyList = inList(data.id);
  const watch = resumeWatch;
  // The episode after the saved one, for the details page's Next Episode
  // button. Offered only when there is a saved position to move on from: a
  // season's last episode offers the next season's first one, and a series
  // finale offers none.
  const nextEpisode =
    type === "tv" && watch.t > 30
      ? nextEpisodeOf(currentPlayer, watch.season || 1, watch.episode || 1)
      : null;
  const nextEpShown = nextEpisode ? displayEpisode(data.id, nextEpisode.season, nextEpisode.episode) : null;
  const trackNow = getTrack(data.id);
  const canStream = hasPlayer();
  const seasonsForPicker =
    type === "tv" ? pickerSeasons(data) : [];
  const overlay = document.createElement("div");
  overlay.className = `modal-overlay${pageMode ? " detail-page-overlay" : ""}`;
  overlay.id = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-hero" style="background-image:url(${img(data.backdrop_path, "w1280")})" id="modal-hero">
        ${pageMode ? "" : `<button class="modal-close" id="modal-close" aria-label="Close">✕</button>`}
      </div>
      <div class="modal-body">
        <div class="modal-title-row">
          <div>
            <h2 class="modal-title">${escapeHtml(title)}</h2>
            ${tagline ? `<p class="modal-tagline">“${escapeHtml(tagline)}”</p>` : ""}
            <div class="modal-facts">
              <span class="match">${Math.round((data.vote_average || 0) * 10)}% Match</span>
              <span class="fact-rating">★ ${rating(data.vote_average)}</span>
              ${date ? `<span>${year(date)}</span>` : ""}
              ${runtime ? `<span>${runtime}</span>` : ""}
              ${seasons ? `<span>${seasons}</span>` : ""}
              <span class="fact-border">HD</span>
            </div>
          </div>
        </div>
        <div class="modal-actions">
          ${
            canStream
              ? `<button class="btn btn-accent" id="play-now"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>${watch.t > 30 ? t("hdr_resume") : t("hdr_play")}</button>`
              : ""
          }
          ${
            canStream && nextEpisode
              ? `<button class="btn btn-ghost" id="play-next-ep"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l10 8-10 8z"/><path d="M17 4h2v16h-2z"/></svg>${nextEpShown.season !== displayEpisode(data.id, currentPlayer.season, currentPlayer.episode).season ? "Next Season" : "Next Episode"} · S${nextEpShown.season} E${nextEpShown.episode}</button>`
              : ""
          }
          ${
            canStream && watch.t > 30
              ? `<button class="btn btn-ghost" id="start-over"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>${t("hdr_start_over")}</button>`
              : ""
          }
          ${
            trailer
              ? `<button class="btn btn-${canStream ? "ghost" : "accent"}" id="play-trailer"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>${t("hdr_trailer")}</button>`
              : ""
          }
          <button class="btn btn-ghost ${inMyList ? "in-list" : ""}" id="modal-list-btn" data-id="${data.id}">
            <svg viewBox="0 0 24 24" fill="${inMyList ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>
            ${inMyList ? t("mylist_in") : t("mylist_add")}
          </button>
        </div>
        <div class="track-row">
          <div class="track-pills" id="track-pills">
            ${TRACK_STATUSES.map(
              (s) =>
                `<button class="track-pill${trackNow.status === s.id ? " active" : ""}" data-status="${s.id}" type="button">${t(`st_${s.id}`)}</button>`
            ).join("")}
          </div>
          <div class="star-rating" id="star-rating">
            ${[1, 2, 3, 4, 5]
              .map(
                (i) =>
                  `<button class="star${i <= (trackNow.rating || 0) ? " filled" : ""}" data-v="${i}" type="button" title="${i} star${i > 1 ? "s" : ""}">★</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="genre-pills">${genres}</div>
        ${
          type === "tv" && seasonsForPicker.length
            ? `<h3 class="modal-section-title">Episodes</h3>
               <div class="episodes-season-row">
                 <span>Season</span>
                 <select id="episodes-season-select">
                   ${seasonsForPicker.map((s, i) => `<option value="${i}">${escapeHtml(s.label)}</option>`).join("")}
                 </select>
               </div>
               <div class="episodes-list" id="episodes-list">${skeletonRow(4)}</div>`
            : ""
        }
        <h3 class="modal-section-title">Overview</h3>
        <p style="color:#cfd2da;line-height:1.65;font-size:.95rem;">${escapeHtml(data.overview || "No overview available.")}</p>
        ${
          cast.length
            ? `<h3 class="modal-section-title">Cast</h3><div class="cast-list">${cast
                .map(
                  (c) => `
                <div class="cast-item" data-person-id="${c.id}">
                  <img class="cast-photo" loading="lazy" src="${img(c.profile_path, "w185")}" alt="${escapeHtml(c.name)}" onerror="this.onerror=null;this.src=placeholderImage('No Photo');this.style.objectFit='contain';this.style.padding='22px'">
                  <div class="cast-name">${escapeHtml(c.name)}</div>
                  <div class="cast-role">${escapeHtml(c.character || "")}</div>
                </div>`
                )
                .join("")}</div>`
            : ""
        }
        ${
          similar.length
            ? `<h3 class="modal-section-title">More Like This</h3><div class="similar-grid">${similar.map(cardHTML).join("")}</div>`
            : ""
        }
      </div>
    </div>`;

  if (pageMode) {
    // Full-page mode: replace any title shown before and keep the page
    // itself (no overlay, no history entry, no scroll lock).
    $("#modal-root").innerHTML = "";
    document.title = `${title} — MTFlix`;
  }
  $("#modal-root").appendChild(overlay);
  if (pageMode) {
    window.scrollTo(0, 0);
  } else {
    stopHeroRotation();
    pushNav();
    updateBodyScrollLock();
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        closeModal();
        popNavIfNeeded();
        updateBodyScrollLock();
      }
    });
    $("#modal-close").addEventListener("click", () => {
      closeModal();
      popNavIfNeeded();
      updateBodyScrollLock();
    });
  }

  const playNow = () => {
    startPlayback(type, data.id, currentPlayer.season, currentPlayer.episode);
  };

  $("#play-now")?.addEventListener("click", playNow);

  $("#play-next-ep")?.addEventListener("click", () => {
    if (nextEpisode) startPlayback(type, data.id, nextEpisode.season, nextEpisode.episode);
  });

  $("#start-over")?.addEventListener("click", () => {
    // Start over restarts the episode last watched from 0: for a TV show it
    // keeps the saved season/episode instead of jumping back to season 1,
    // episode 1 and replaying the whole series.
    showToast(`${t("toast_start_over")} — "${title}"`);
    startPlayback(type, data.id, currentPlayer.season, currentPlayer.episode, { reset: true });
  });

  if (type === "tv" && seasonsForPicker.length) {
    const initialSeason = pickerIndexFor(seasonsForPicker, resumeWatch.season, resumeWatch.episode);


    const seasonSelect = $("#episodes-season-select");
    seasonSelect.value = String(initialSeason);
    seasonSelect.addEventListener("change", (e) => {
      loadSeasonEpisodes(data, seasonsForPicker[Number(e.target.value)]);
    });
    loadSeasonEpisodes(data, seasonsForPicker[initialSeason]);
  }

  const trailerBtn = $("#play-trailer");
  if (trailerBtn) {
    trailerBtn.addEventListener("click", () => playTrailer(trailer.key));
  }

  if (autoplayTrailer) {
    if (canStream) playNow();
    else if (trailer) playTrailer(trailer.key);
  }

  $("#modal-list-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleList(normalizeItem({ ...data, media_type: type }));
    syncModalListButton(data.id);
  });

  const refreshTrackUI = () => {
    const t = getTrack(data.id);
    document.querySelectorAll("#track-pills .track-pill").forEach((b) =>
      b.classList.toggle("active", b.dataset.status === t.status)
    );
    document.querySelectorAll("#star-rating .star").forEach((b) =>
      b.classList.toggle("filled", Number(b.dataset.v) <= (t.rating || 0))
    );
  };
  document.querySelectorAll("#track-pills .track-pill").forEach((b) =>
    b.addEventListener("click", () => {
      const next = getTrack(data.id).status === b.dataset.status ? "" : b.dataset.status;
      setTrackEntry(data.id, { status: next }, { title, poster_path: data.poster_path, media_type: type });
      showToast(next ? `${t(`st_${next}`)} — “${title}”` : `“${title}” ✓`);
      refreshTrackUI();
    })
  );
  document.querySelectorAll("#star-rating .star").forEach((b) =>
    b.addEventListener("click", () => {
      const v = Number(b.dataset.v);
      const cur = getTrack(data.id).rating || 0;
      setTrackEntry(data.id, { rating: cur === v ? 0 : v }, { title, poster_path: data.poster_path, media_type: type });
      refreshTrackUI();
    })
  );
}

function playTrailer(key) {
  const heroArea = $("#modal-hero");
  if (!heroArea) return;
  heroArea.querySelector(".modal-trailer")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "modal-trailer";
  wrap.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
  heroArea.appendChild(wrap);
}

function syncModalListButton(id) {
  const btn = $("#modal-list-btn");
  if (!btn) return;
  const active = inList(id);
  btn.classList.toggle("in-list", active);
  btn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="${active ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>
    ${active ? t("mylist_in") : t("mylist_add")}`;
}

function closeModal() {
  clearInterval(heartbeatTimer);
  $("#person-overlay")?.remove();
  // The details page shell is not a modal -- never remove it from under the
  // reader when a cast popup closes.
  if (document.body.dataset.page !== "detail") $("#modal-overlay")?.remove();
  resetPlayerSourceToDefault();
  refreshContinueWatchingRow();
  if (currentFilter === "home" && !document.hidden) startHeroRotation();
}

// Updates the Continue Watching row in place, without a full page refresh
// or refetching every other row's TMDB data -- called whenever the modal
// closes so a title you just started watching shows up immediately.
function refreshContinueWatchingRow() {
  if (currentFilter !== "home") return;
  const rowsEl = $("#rows");
  if (!rowsEl) return;
  const continueWatching = continueItems();
  let cwSection = rowsEl.querySelector('.row-section[data-row-id="continue"]');
  if (!continueWatching.length) {
    cwSection?.remove();
    return;
  }
  if (!cwSection) {
    cwSection = buildRowSection({ id: "continue", titleKey: "row_continue", icon: "film" });
    rowsEl.insertBefore(cwSection, rowsEl.firstChild);
    wireRowArrows(cwSection);
  }
  // Same wide card as the first render (see renderRows): without `landscape`
  // the row would swap back to the old tall poster card after the details
  // panel closes.
  fillRow(cwSection, continueWatching, { removable: true, landscape: true });
}

function pKey(key) {
  return `${key}_${localStorage.getItem(LS_SESSION) || "guest"}`;
}

function profilesKey() {
  const uid = getAuthUserId();
  return LS_PROFILES + (uid && uid !== "guest" ? "_" + uid : "");
}

function getProfiles() {
  try {
    return JSON.parse(localStorage.getItem(profilesKey())) || [];
  } catch {
    return [];
  }
}

function saveProfiles(list) {
  localStorage.setItem(profilesKey(), JSON.stringify(list));
  scheduleCloudSync();
}

let cloudSyncTimer = null;

function scheduleCloudSync() {
  const uid = getAuthUserId();
  if (!uid || uid === "guest") return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => pushCloudData(), 1200);
}

// The 1.2s debounce above means a write that happens right before the user
// closes the tab (very common: they watch until they're done, then leave)
// can be lost -- it never gets pushed, so it isn't there for pullCloudData
// to restore next time, and that pull silently overwrites the still-correct
// local progress with the older cloud copy, which looks like watch progress
// "resetting" days later. Flush any pending write immediately once the page
// is actually going away or backgrounded, instead of waiting on the timer.
function flushPendingCloudSync() {
  if (cloudSyncTimer == null) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  pushCloudData();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flushPendingCloudSync();
});
window.addEventListener("pagehide", flushPendingCloudSync);

// ---- "Last seen" tracking for the admin dashboard ----
// While a signed-in account uses the site, stamp its user document with the
// current time. The admin dashboard shows this as "Last seen". Guests have no
// user document, so they are skipped.
let lastSeenTimer = null;

async function touchLastSeen() {
  const uid = getAuthUserId();
  if (!uid || uid === "guest") return;
  try {
    await db.collection("users").doc(uid).set({ lastSeen: Date.now() }, { merge: true });
  } catch {}
}

function startLastSeenTracking() {
  const uid = getAuthUserId();
  if (!uid || uid === "guest") return;
  touchLastSeen();
  if (lastSeenTimer) return;
  lastSeenTimer = setInterval(() => {
    if (!document.hidden) touchLastSeen();
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) touchLastSeen();
  });
  window.addEventListener("pagehide", touchLastSeen);
}

function formatLastSeen(ms) {
  const t = Number(ms) || 0;
  if (!t) return "—";
  const diff = Date.now() - t;
  if (diff < 0) return new Date(t).toLocaleString();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr${hr > 1 ? "s" : ""} ago`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days} day${days > 1 ? "s" : ""} ago`;
  return new Date(t).toLocaleString();
}

async function pushCloudData() {
  const uid = getAuthUserId();
  if (!uid || uid === "guest") return;
  const profiles = getProfiles();
  const watchlist = {};
  const progress = {};
  const tracking = {};
  const epwatch = {};
  profiles.forEach((p) => {
    try { watchlist[p.id] = JSON.parse(localStorage.getItem(`${LS_LIST}_${p.id}`)) || []; } catch { watchlist[p.id] = []; }
    try { progress[p.id] = JSON.parse(localStorage.getItem(`${LS_PROGRESS}_${p.id}`)) || {}; } catch { progress[p.id] = {}; }
    try { tracking[p.id] = JSON.parse(localStorage.getItem(`${LS_TRACK}_${p.id}`)) || {}; } catch { tracking[p.id] = {}; }
    try { epwatch[p.id] = JSON.parse(localStorage.getItem(`${LS_EPWATCH}_${p.id}`)) || {}; } catch { epwatch[p.id] = {}; }
  });
  const payload = {
    profiles,
    watchlist,
    progress,
    tracking,
    epwatch,
    email: auth.currentUser?.email || "",
    createdAt: auth.currentUser?.metadata?.creationTime || "",
    lastSignIn: auth.currentUser?.metadata?.lastSignInTime || "",
    lastSeen: Date.now(),
    updatedAt: Date.now(),
  };
  const docRef = db.collection("users").doc(uid);
  try {
    // update() replaces each of these top-level fields wholesale, matching
    // local state exactly (so removed items actually stay removed) while
    // leaving unrelated fields like codeVerified untouched. set({merge:true})
    // would instead deep-merge the nested progress/watchlist/etc. maps,
    // which only adds/updates keys and can never delete one that's now
    // missing locally -- a removed Continue Watching entry would keep
    // getting merged back in from the stale cloud copy.
    await docRef.update(payload);
  } catch (e) {
    try {
      await docRef.set(payload, { merge: true });
    } catch (e2) {
      console.error("Cloud sync (push) failed", e2);
    }
  }
}

async function pullCloudData(uid) {
  try {
    const snap = await db.collection("users").doc(uid).get();
    if (!snap.exists) return;
    const data = snap.data();
    if (data.profiles) localStorage.setItem(LS_PROFILES + "_" + uid, JSON.stringify(data.profiles));
    if (data.watchlist) {
      Object.entries(data.watchlist).forEach(([pid, val]) =>
        localStorage.setItem(`${LS_LIST}_${pid}`, JSON.stringify(val))
      );
    }
    if (data.progress) {
      Object.entries(data.progress).forEach(([pid, val]) =>
        localStorage.setItem(`${LS_PROGRESS}_${pid}`, JSON.stringify(val))
      );
    }
    if (data.tracking) {
      Object.entries(data.tracking).forEach(([pid, val]) =>
        localStorage.setItem(`${LS_TRACK}_${pid}`, JSON.stringify(val))
      );
    }
    if (data.epwatch) {
      Object.entries(data.epwatch).forEach(([pid, val]) =>
        localStorage.setItem(`${LS_EPWATCH}_${pid}`, JSON.stringify(val))
      );
    }
    if (data.displayNameOverride) {
      localStorage.setItem(`cineverse_dispname_${uid}`, data.displayNameOverride);
    } else {
      localStorage.removeItem(`cineverse_dispname_${uid}`);
    }
  } catch (e) {
    console.error("Cloud sync (pull) failed", e);
  }
}

function getUsers() {
  try {
    return JSON.parse(localStorage.getItem(LS_USERS)) || [];
  } catch {
    return [];
  }
}

function saveUsers(users) {
  localStorage.setItem(LS_USERS, JSON.stringify(users));
}

function getAuthUserId() {
  return localStorage.getItem(LS_AUTH) || "";
}

function randomSalt() {
  if (window.crypto && crypto.getRandomValues) {
    return Array.from(crypto.getRandomValues(new Uint8Array(8)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

async function hashPassword(password, salt) {
  if (window.crypto && crypto.subtle) {
    const data = new TextEncoder().encode(salt + password);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 5381;
  const str = salt + password;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return "f" + h.toString(16);
}

function friendlyAuthError(err) {
  const map = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/user-not-found": "No account found with that email.",
    "auth/wrong-password": "Incorrect password. Try again.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/email-already-in-use": "An account with that email already exists.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Please wait a bit and try again.",
    "auth/network-request-failed": "Network error. Check your connection and try again.",
    "auth/operation-not-allowed": "Google sign-in is not turned on for this project yet.",
    "auth/unauthorized-domain": "Google sign-in is not set up for this site address yet.",
    "auth/account-exists-with-different-credential": "This email already has an account. Sign in with your email and password.",
  };
  return map[err.code] || "Something went wrong. Please try again.";
}

function initAuth() {
  // Finish a Google sign-in that came back from a redirect (used where the
  // browser blocks popups, like installed apps).
  auth.getRedirectResult?.().catch((err) => {
    if (err?.code && err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      authError("signin", friendlyAuthError(err));
    }
  });
  auth.onAuthStateChanged(async (fbUser) => {
    if (fbUser) {
      const isGoogleUser = (fbUser.providerData || []).some((p) => p.providerId === "google.com");
      let verified = await isCodeVerified(fbUser.uid);
      if (verified === null) {
        // Offline: keep the login and wait for the connection to come back.
        showOfflineScreen();
        return;
      }
      if (isGoogleUser && !verified) {
        // Google already confirmed this email address, so skip the emailed code.
        try {
          await markCodeVerified(fbUser.uid);
        } catch {}
        verified = true;
      }
      if (!verified) {
        showEmailVerifyGate(fbUser);
        return;
      }
      localStorage.setItem(LS_AUTH, fbUser.uid);
      await pullCloudData(fbUser.uid);
      const nameOverride = localStorage.getItem(`cineverse_dispname_${fbUser.uid}`);
      const user = {
        id: fbUser.uid,
        name: nameOverride || fbUser.displayName || (fbUser.email ? fbUser.email.split("@")[0] : "User"),
        email: fbUser.email || "",
      };
      enterAfterAuth(user);
    } else if (getAuthUserId() === "guest") {
      applyUserChrome({ id: "guest", name: "Guest", email: "" });
      enterGuestSession();
    } else if (!navigator.onLine) {
      // Signing in can't work offline anyway; show why instead.
      showOfflineScreen();
    } else {
      localStorage.removeItem(LS_AUTH);
      showAuthScreen("signin");
    }
  });
}

// Small spinner on the Sign In / Create Account button while the request
// runs. Kept on screen for at least a moment so it reads as a short loading
// step instead of flashing by.
function setAuthButtonLoading(form, loading) {
  const btn = $(`#form-${form} button[type="submit"]`);
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.classList.add("is-loading");
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>${form === "signup" ? "Creating account…" : "Signing in…"}`;
  } else {
    btn.disabled = false;
    btn.classList.remove("is-loading");
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
  }
}

async function submitAuthForm(form, fn) {
  const btn = $(`#form-${form} button[type="submit"]`);
  if (btn?.disabled) return;
  setAuthButtonLoading(form, true);
  const started = Date.now();
  let valid = true;
  try {
    const res = await fn();
    if (res === false) valid = false;
  } finally {
    if (valid) {
      const wait = Math.max(0, 650 - (Date.now() - started));
      if (wait) await new Promise((r) => setTimeout(r, wait));
    }
    setAuthButtonLoading(form, false);
  }
}

function wireAuth() {
  $("#form-signin").addEventListener("submit", (e) => {
    e.preventDefault();
    submitAuthForm("signin", handleSignIn);
  });
  $("#form-signup").addEventListener("submit", (e) => {
    e.preventDefault();
    submitAuthForm("signup", handleSignUp);
  });
  $("#guest-btn").addEventListener("click", continueAsGuest);
  $("#forgot-pass-btn").addEventListener("click", handleForgotPassword);
  $("#google-btn").addEventListener("click", handleGoogleSignIn);
  $("#switch-to-signup").addEventListener("click", () => switchAuthTab("signup"));
  $("#switch-to-signin").addEventListener("click", () => switchAuthTab("signin"));
}

// "Continue with Google": opens Google's account picker in a small popup
// window. Popup only -- no redirect fallback. The redirect path lost the
// login on browsers that block third-party storage (Chrome's default), so
// people came back to the sign-in screen; and auto-switching to redirect
// could leave a popup window AND a full tab open at once. The popup talks
// straight back to this page, and onAuthStateChanged finishes the sign-in.
async function handleGoogleSignIn() {
  authError("signin", "");
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const remember = $("#signin-remember")?.checked !== false;
    await auth.setPersistence(
      remember ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION
    );
    await auth.signInWithPopup(provider);
    // onAuthStateChanged takes over once Google answers.
  } catch (err) {
    if (err?.code === "auth/popup-closed-by-user" || err?.code === "auth/cancelled-popup-request") return;
    if (err?.code === "auth/popup-blocked") {
      authError("signin", "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.");
      return;
    }
    authError("signin", friendlyAuthError(err));
  }
}

async function handleForgotPassword() {
  const email = $("#signin-email").value.trim().toLowerCase();
  if (!email) {
    authError("signin", "Enter your email above first, then tap \"Forgot password?\" again.");
    return;
  }
  try {
    await auth.sendPasswordResetEmail(email);
    authError("signin", "");
    showToast("Password reset email sent — check your inbox (and spam folder) ✓");
  } catch (err) {
    authError("signin", friendlyAuthError(err));
  }
}

function switchAuthTab(tab) {
  const signup = tab === "signup";
  $("#auth-google").classList.remove("hidden");
  $("#auth-title").classList.remove("hidden");
  $("#auth-extra").classList.remove("hidden");
  $("#auth-title").textContent = signup ? "Create account" : "Login";
  $("#form-signin").classList.toggle("hidden", signup);
  $("#form-signup").classList.toggle("hidden", !signup);
  $("#forgot-pass-btn").classList.toggle("hidden", signup);
  $("#switch-to-signup").classList.toggle("hidden", signup);
  $("#switch-to-signin").classList.toggle("hidden", !signup);
  $("#form-verify").classList.add("hidden");
  authError("signin", "");
  authError("signup", "");
}

function showAuthScreen(tab) {
  $("#auth-screen").classList.remove("hidden");
  switchAuthTab(tab || "signin");
  maybeShowSignedOutApology();
}

// One-time apology for the devices that a bad update (Oct 29, 2026) signed
// out. Shown only where an account was used before (its profiles are still
// saved here), once per device, and only for a few weeks.
const LS_APOLOGY_SEEN = "mtflix_signout_apology_seen";

function maybeShowSignedOutApology() {
  try {
    if (localStorage.getItem(LS_APOLOGY_SEEN)) return;
    if (Date.now() > new Date("2026-12-01").getTime()) return;
    const hadAccount = Object.keys(localStorage).some((k) => k.startsWith(LS_PROFILES + "_"));
    if (!hadAccount) return;
    localStorage.setItem(LS_APOLOGY_SEEN, "1");
  } catch {
    return;
  }
  const note = document.createElement("div");
  note.className = "signout-apology";
  note.setAttribute("role", "status");
  note.innerHTML = `
    <span class="signout-apology-icon" aria-hidden="true">🙏</span>
    <div>
      <strong>Sorry, you were signed out</strong>
      <p>We were fixing some issues. Please sign in again — your profiles and lists are safe.</p>
    </div>
    <button type="button" aria-label="Close">✕</button>`;
  const close = () => {
    note.classList.add("leaving");
    setTimeout(() => note.remove(), 250);
  };
  note.querySelector("button").addEventListener("click", close);
  $("#auth-screen").appendChild(note);
  setTimeout(close, 12000);
}

function authError(form, msg) {
  const el = $(`#${form}-error`);
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
}

async function handleSignIn() {
  const email = $("#signin-email").value.trim().toLowerCase();
  const pass = $("#signin-pass").value;
  const remember = $("#signin-remember")?.checked !== false;
  if (!email || !pass) {
    authError("signin", "Please enter your email and password.");
    return false;
  }
  try {
    await auth.setPersistence(
      remember ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION
    );
    await auth.signInWithEmailAndPassword(email, pass);
    // onAuthStateChanged takes over from here
  } catch (err) {
    authError("signin", friendlyAuthError(err));
  }
}

async function handleSignUp() {
  const name = $("#signup-name").value.trim();
  const email = $("#signup-email").value.trim().toLowerCase();
  const pass = $("#signup-pass").value;
  const confirm = $("#signup-confirm").value;
  if (!name) {
    authError("signup", "Please enter a display name.");
    return false;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    authError("signup", "Please enter a valid email address.");
    return false;
  }
  if (pass.length < 6) {
    authError("signup", "Password must be at least 6 characters.");
    return false;
  }
  if (pass !== confirm) {
    authError("signup", "Passwords do not match.");
    return false;
  }
  try {
    const cred = await auth.createUserWithEmailAndPassword(email, pass);
    await cred.user.updateProfile({ displayName: name });
    // onAuthStateChanged takes over from here
  } catch (err) {
    authError("signup", friendlyAuthError(err));
  }
}

function continueAsGuest() {
  localStorage.setItem(LS_AUTH, "guest");
  $("#auth-screen").classList.add("hidden");
  applyUserChrome({ id: "guest", name: "Guest", email: "" });
  enterGuestSession();
}

function enterGuestSession() {
  let profiles = getProfiles();
  if (!profiles.length) {
    profiles = [{ id: "p_main", name: "Guest", g: 0 }];
    saveProfiles(profiles);
  }
  enterApp(profiles[0].id);
}

function maskEmail(email) {
  const [name, domain] = email.split("@");
  if (!domain) return email;
  return `${name[0]}${"*".repeat(Math.max(3, name.length - 1))}@${domain}`;
}

function authErrorVerify(msg) {
  const el = $("#verify-error");
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
}

// null = couldn't check (no connection), so the caller mustn't treat the
// account as unverified and bounce it to the sign-in screen.
async function isCodeVerified(uid) {
  try {
    const snap = await db.collection("users").doc(uid).get();
    return !!(snap.exists && snap.data().codeVerified);
  } catch (err) {
    if (!navigator.onLine || err?.code === "unavailable") return null;
    return false;
  }
}

function showOfflineScreen() {
  if (window.mtflixShowOffline) window.mtflixShowOffline();
}

async function markCodeVerified(uid) {
  await db.collection("users").doc(uid).set({ codeVerified: true }, { merge: true });
}

function generateVerificationCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function emailDeliveryEnabled() {
  return !!(EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && EMAILJS_TEMPLATE_ID);
}

function initEmailDelivery() {
  if (emailDeliveryEnabled() && window.emailjs) {
    emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY });
  }
}

async function sendVerificationEmail(email, code, minutes) {
  if (!emailDeliveryEnabled() || !window.emailjs) return { sent: false };
  try {
    await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, { to_email: email, code, minutes });
    return { sent: true };
  } catch (err) {
    console.error("EmailJS send failed:", err);
    return { sent: false, error: true };
  }
}

function renderDemoEmail(code, minutes) {
  $("#demo-email-body").innerHTML = `
    <p><strong>Hi!</strong></p>
    <p>Your MTFlix verification code is:</p>
    <div class="code-big">${code}</div>
    <p>This code expires in ${minutes} minutes. If you didn't request it, you can ignore this email.</p>
    <p class="muted">— The MTFlix Team</p>`;
}

let pendingVerifyCode = null;

async function deliverVerificationCode(fbUser) {
  const code = generateVerificationCode();
  pendingVerifyCode = { uid: fbUser.uid, code, expiresAt: Date.now() + 10 * 60 * 1000 };
  const note = $("#verify-sent-note");
  const demoWrap = $("#demo-email-wrap");
  note.classList.add("hidden");
  demoWrap.classList.add("hidden");
  const result = await sendVerificationEmail(fbUser.email, code, 10);
  if (result.sent) {
    note.textContent = `We just emailed a code to ${maskEmail(fbUser.email || "")}. Check your inbox (and spam folder).`;
    note.classList.remove("hidden");
    return;
  }
  if (result.error) {
    note.textContent = "Couldn't send the email — showing your code below instead.";
    note.classList.remove("hidden");
  }
  renderDemoEmail(code, 10);
  demoWrap.classList.remove("hidden");
}

function clearVerifyCodeBoxes() {
  $("#verify-code-row").querySelectorAll(".code-box").forEach((b) => (b.value = ""));
  $("#verify-code-row").querySelector(".code-box")?.focus();
}

async function showEmailVerifyGate(fbUser) {
  $("#auth-screen").classList.remove("hidden");
  $("#form-signin").classList.add("hidden");
  $("#form-signup").classList.add("hidden");
  $("#auth-google").classList.add("hidden");
  $("#auth-title").classList.add("hidden");
  $("#auth-extra").classList.add("hidden");
  $("#form-verify").classList.remove("hidden");
  $("#verify-sub").textContent = "We sent a 6-digit code to " + maskEmail(fbUser.email || "") + ".";
  authErrorVerify("");

  const submitCode = async (code) => {
    authErrorVerify("");
    if (!pendingVerifyCode || pendingVerifyCode.uid !== fbUser.uid || Date.now() > pendingVerifyCode.expiresAt) {
      authErrorVerify("This code has expired. Tap “Resend code” to get a new one.");
      clearVerifyCodeBoxes();
      return;
    }
    if (code !== pendingVerifyCode.code) {
      authErrorVerify("Incorrect code. Please check and try again.");
      clearVerifyCodeBoxes();
      return;
    }
    pendingVerifyCode = null;
    await markCodeVerified(fbUser.uid);
    $("#form-verify").classList.add("hidden");
    localStorage.setItem(LS_AUTH, fbUser.uid);
    await pullCloudData(fbUser.uid);
    enterAfterAuth({
      id: fbUser.uid,
      name: fbUser.displayName || (fbUser.email ? fbUser.email.split("@")[0] : "User"),
      email: fbUser.email || "",
    });
  };

  buildCodeRow($("#verify-code-row"), 6, submitCode, false);
  $("#verify-continue-btn").onclick = () => submitCode(collectDigits($("#verify-code-row")));

  $("#resend-btn").onclick = async () => {
    authErrorVerify("");
    clearVerifyCodeBoxes();
    await deliverVerificationCode(fbUser);
  };

  $("#verify-back").onclick = () => {
    auth.signOut();
    localStorage.removeItem(LS_AUTH);
    $("#form-verify").classList.add("hidden");
    switchAuthTab("signin");
  };

  await deliverVerificationCode(fbUser);
}

function signOut() {
  const uid = getAuthUserId();
  const currentProfile = localStorage.getItem(LS_SESSION);
  stopProfileLockHeartbeat();
  if (currentProfile) releaseProfileLock(currentProfile);
  localStorage.removeItem(LS_AUTH);
  // Signing out on purpose isn't the glitch the apology is about.
  localStorage.setItem(LS_APOLOGY_SEEN, "1");
  if (uid && uid !== "guest") {
    auth.signOut().finally(() => location.reload());
  } else {
    location.reload();
  }
}

function enterAfterAuth(user) {
  // Signed in fine: this device never needs the signed-out apology, even
  // if it's signed out some other way later.
  localStorage.setItem(LS_APOLOGY_SEEN, "1");
  $("#auth-screen").classList.add("hidden");
  applyUserChrome(user);
  initProfiles();
  startLastSeenTracking();
}

function applyUserChrome(user) {
  const head = $("#menu-user-head");
  if (!head) return;
  head.innerHTML = `<strong>${escapeHtml(user.name)}</strong>${user.email ? `<span>${escapeHtml(user.email)}</span>` : "<span>Browsing as guest</span>"}`;
  const isGuest = user.id === "guest";
  $("#menu-manage")?.classList.toggle("hidden", isGuest);
  $("#menu-switch")?.classList.toggle("hidden", isGuest);
  $("#menu-admin")?.classList.toggle("hidden", !isAdmin(user.email));
  const signoutBtn = $("#menu-signout");
  if (signoutBtn) {
    signoutBtn.dataset.i18n = isGuest ? "auth_in" : "menu_signout";
    signoutBtn.textContent = t(signoutBtn.dataset.i18n);
    // Red only for Sign Out; the guest's Sign In keeps the normal colour.
    signoutBtn.classList.toggle("guest-link-btn", isGuest);
  }
}

function wireAvatarMenu() {
  $("#nav-avatar").addEventListener("click", (e) => {
    e.stopPropagation();
    $("#avatar-menu").classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".avatar-wrap")) {
      $("#avatar-menu")?.classList.add("hidden");
    }
  });
  $("#menu-switch").addEventListener("click", () => openGate());
  $("#menu-signout").addEventListener("click", () => signOut());
  $("#menu-settings").addEventListener("click", () => {
    $("#avatar-menu").classList.add("hidden");
    openSettings("home");
  });
  $("#menu-manage").addEventListener("click", () => {
    $("#avatar-menu").classList.add("hidden");
    gateEditing = true;
    renderGate(false);
  });
  $("#menu-admin")?.addEventListener("click", () => {
    $("#avatar-menu").classList.add("hidden");
    openAdminDashboard();
  });
  $("#settings-close").addEventListener("click", () => {
    closeSettings();
    popNavIfNeeded();
  });
  $("#settings-back")?.addEventListener("click", () => renderSettings("home"));
}

function openSettings(section) {
  const screen = $("#settings-screen");
  const wasOpen = !screen.classList.contains("hidden");
  screen.classList.remove("hidden");
  if (!wasOpen) pushNav();
  renderSettings(section || "home");
}

function closeSettings() {
  $("#settings-screen").classList.add("hidden");
}

function renderSettings(section) {
  const content = $("#settings-content");
  const sec = section || "home";
  const back = $("#settings-back");
  if (back) back.classList.toggle("hidden", sec === "home");
  screenScrollTop();
  if (sec === "home") renderSettingsHome(content);
  else if (sec === "language") renderLanguageSettings(content);
  else if (sec === "activity") renderActivitySettings(content);
  else if (sec === "notifications") renderNotificationSettings(content);
  else if (sec === "devices") renderDevicesSettings(content);
  else if (sec === "data") renderDataSettings(content);
  else if (sec === "privacy") renderPrivacySettings(content);
  else if (sec === "about") renderAboutSettings(content);
}

function screenScrollTop() {
  const screen = $("#settings-screen");
  if (screen) screen.scrollTop = 0;
}

const SETTINGS_ICONS = {
  users:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M2.8 19c.6-3 3.2-4.6 6.2-4.6s5.6 1.6 6.2 4.6"/><path d="M16 5.2a3 3 0 010 5.6M18.3 14.7c1.7.6 2.7 2.1 3 4.3"/></svg>',
  userPen:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M2.8 19c.6-3 3.2-4.6 6.2-4.6 1 0 2 .2 2.9.6"/><path d="M15.5 20.5l4.6-4.6 1.6-4.9-1.2-1.2-4.9 1.6-4.6 4.6"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-2.9 8.3-7 10-4.1-1.7-7-5.6-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  globe:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>',
  bell:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 20a2 2 0 003.4 0"/></svg>',
  tv:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  db:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>',
  info:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>',
};

function renderSettingsHome(content) {
  const profile = activeProfile();
  const groups = [
    {
      label: "Profile & parental controls",
      rows: [
        { action: "manage-profiles", icon: "users", title: "Manage profiles", desc: "Add or edit who can watch" },
        { action: "edit-profile", icon: "userPen", title: "Edit this profile", desc: "Name and avatar" },
        { sec: "privacy", icon: "shield", title: "Privacy & Security", desc: "Profile PIN and password" },
      ],
    },
    {
      label: "Viewing experience",
      rows: [
        { sec: "language", icon: "globe", title: "Language & display", desc: "Language used throughout MTFlix" },
        { sec: "notifications", icon: "bell", title: "Notifications", desc: "New episodes, reminders and alerts" },
        { sec: "devices", icon: "tv", title: "Devices", desc: "Where your account is used" },
      ],
    },
    {
      label: "Activity & privacy",
      rows: [
        { sec: "activity", icon: "clock", title: "Viewing Activity", desc: "Titles you started watching" },
        { sec: "data", icon: "db", title: "Data & Storage", desc: "Clear Continue Watching and My List" },
        { sec: "about", icon: "info", title: "About", desc: "Version, updates and the app" },
      ],
    },
  ];
  content.innerHTML = `
    <div class="settings-profile-card">
      <div class="settings-avatar" id="settings-avatar"></div>
      <div class="settings-profile-info">
        <div class="settings-profile-name">${escapeHtml(profile?.name || "Profile")}</div>
        <div class="settings-profile-sub">Standard profile</div>
      </div>
      <button type="button" class="btn settings-switch-btn" id="settings-switch-profile">Switch profile</button>
    </div>
    <div class="settings-groups">
    ${groups
      .map(
        (g) => `
      <section class="settings-group-block">
        <div class="settings-group-label">${g.label}</div>
        <div class="settings-group">
          ${g.rows
            .map(
              (r) => `
          <button type="button" class="settings-row" data-sec="${r.sec || ""}" data-action="${r.action || ""}">
            <span class="settings-row-icon">${SETTINGS_ICONS[r.icon] || ""}</span>
            <span class="settings-row-text">
              <span class="settings-row-title">${r.title}</span>
              <span class="settings-row-desc">${r.desc}</span>
            </span>
            <span class="settings-row-chevron">\u203a</span>
          </button>`
            )
            .join("")}
        </div>
      </section>`
      )
      .join("")}
    </div>`;
  renderAvatarInto($("#settings-avatar"), profile);
  content.querySelectorAll(".settings-row").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.action === "manage-profiles") {
        closeSettings();
        popNavIfNeeded();
        openGate();
        gateEditing = true;
        renderGate(false);
        return;
      }
      if (b.dataset.action === "edit-profile") {
        const pid = profile?.id;
        closeSettings();
        popNavIfNeeded();
        openGate();
        if (pid) openProfileEditor(pid);
        return;
      }
      if (b.dataset.sec) openSettings(b.dataset.sec);
    })
  );
  $("#settings-switch-profile").addEventListener("click", () => {
    closeSettings();
    popNavIfNeeded();
    openGate();
  });
}

function updateActiveProfile(patch) {
  const profiles = getProfiles();
  const profile = profiles.find((p) => p.id === localStorage.getItem(LS_SESSION));
  if (!profile) return null;
  Object.assign(profile, patch);
  saveProfiles(profiles);
  return profile;
}

function renderActivitySettings(content) {
  const store = getWatchStore();
  const entries = Object.entries(store)
    .filter(([, w]) => w && w.title)
    .sort((a, b) => (b[1].at || b[1].ts || 0) - (a[1].at || a[1].ts || 0));
  const rows = entries
    .map(([id, w]) => {
      const shown =
        w.media_type === "tv" && w.episode ? displayEpisode(Number(id), w.season || 1, w.episode) : null;
      const pct = w.d ? Math.min(100, Math.round((w.t / w.d) * 100)) : 0;
      const sub = [
        w.media_type === "tv" ? "TV Show" : "Movie",
        shown ? `S${shown.season} E${shown.episode}` : "",
        pct ? `${pct}% watched` : "Started",
      ]
        .filter(Boolean)
        .join(" \u00b7 ");
      return `
      <div class="setting-row">
        <div class="setting-text">
          <div class="setting-name">${escapeHtml(w.title)}</div>
          <div class="setting-desc">${escapeHtml(sub)}</div>
        </div>
        <button type="button" class="btn btn-ghost settings-action-btn" data-activity-remove="${escapeHtml(id)}">Remove</button>
      </div>`;
    })
    .join("");
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">Viewing Activity</h3>
      <p class="settings-sub">Titles you started watching on this profile.</p>
    </div>
    ${
      entries.length
        ? rows
        : `<div class="privacy-card"><p class="setting-desc" style="margin-bottom:0;">Nothing watched yet. Titles you start appear here.</p></div>`
    }
    ${
      entries.length
        ? `<button type="button" class="btn btn-ghost settings-action-btn" id="clear-activity-btn" style="margin-top:4px;">Clear all viewing activity</button>`
        : ""
    }`;
  content.querySelectorAll("[data-activity-remove]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = getWatchStore();
      delete s[b.dataset.activityRemove];
      localStorage.setItem(pKey(LS_PROGRESS), JSON.stringify(s));
      refreshContinueWatchingRow();
      scheduleCloudSync();
      showToast("Removed from viewing activity \u2713");
      renderSettings("activity");
    })
  );
  $("#clear-activity-btn")?.addEventListener("click", () => {
    if (!confirm("Clear all viewing activity for this profile?")) return;
    localStorage.removeItem(pKey(LS_PROGRESS));
    refreshContinueWatchingRow();
    scheduleCloudSync();
    showToast("Viewing activity cleared \u2713");
    renderSettings("activity");
  });
}

function renderNotificationSettings(content) {
  const profile = activeProfile();
  const items = [
    {
      key: "notifyNewEpisodes",
      id: "notify-new",
      name: "New episodes & seasons",
      desc: "Get told when a show in My List has a new episode or season.",
    },
    {
      key: "notifyContinue",
      id: "notify-continue",
      name: "Continue watching reminders",
      desc: "Keep a reminder of the titles you left halfway.",
    },
    {
      key: "notifyAccount",
      id: "notify-account",
      name: "Account & security alerts",
      desc: "Messages about sign-ins and changes to your account.",
    },
  ];
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">Notifications</h3>
      <p class="settings-sub">Choose what MTFlix tells you about.</p>
    </div>
    ${items
      .map(
        (it) => `
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">${it.name}</div>
        <div class="setting-desc">${it.desc}</div>
      </div>
      <label class="switch">
        <input type="checkbox" id="${it.id}" ${profile?.[it.key] !== false ? "checked" : ""} />
        <span class="slider"></span>
      </label>
    </div>`
      )
      .join("")}`;
  items.forEach((it) => {
    $(`#${it.id}`).addEventListener("change", (e) => {
      updateActiveProfile({ [it.key]: e.target.checked });
      showToast(`${it.name}: ${e.target.checked ? "ON" : "OFF"}`);
    });
  });
}

async function renderDevicesSettings(content) {
  const me = activeProfile();
  const thisName = getDeviceName();
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">Devices</h3>
      <p class="settings-sub">Where this account is being used right now.</p>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">${escapeHtml(thisName)}</div>
        <div class="setting-desc">This device${me?.name ? ` \u00b7 signed in as \u201c${escapeHtml(me.name)}\u201d` : ""}</div>
      </div>
      <span class="settings-badge">Active</span>
    </div>
    <div id="devices-list"><div class="privacy-card"><p class="setting-desc" style="margin-bottom:0;">Checking other devices\u2026</p></div></div>`;
  const list = $("#devices-list");
  const uid = getAuthUserId();
  if (!uid || uid === "guest") {
    list.innerHTML = `<div class="privacy-card"><p class="setting-desc" style="margin-bottom:0;">Guests are only on this device. Sign in to see your devices.</p></div>`;
    return;
  }
  let locks = {};
  try {
    const snap = await db.collection("users").doc(uid).get();
    locks = (snap.exists && snap.data().profileLocks) || {};
  } catch {
    list.innerHTML = `<div class="privacy-card"><p class="setting-desc" style="margin-bottom:0;">Couldn\u2019t load devices. Check your connection.</p></div>`;
    return;
  }
  const profiles = getProfiles();
  const myDevice = getDeviceId();
  const rows = Object.entries(locks)
    .filter(([, l]) => l && l.device && l.at && l.device !== myDevice)
    .map(([pid, l]) => ({
      profile: profiles.find((p) => p.id === pid)?.name || "Profile",
      device: l.name || "Unknown device",
      activeNow: Date.now() - l.at < PROFILE_LOCK_TTL,
      at: l.at,
    }))
    .filter((r) => r.activeNow || Date.now() - r.at < 7 * 24 * 60 * 60 * 1000)
    .sort((a, b) => b.at - a.at);
  if (!rows.length) {
    list.innerHTML = `<div class="privacy-card"><p class="setting-desc" style="margin-bottom:0;">No other devices are using your profiles.</p></div>`;
    return;
  }
  list.innerHTML = rows
    .map(
      (r) => `
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">${escapeHtml(r.device)}</div>
        <div class="setting-desc">Profile \u201c${escapeHtml(r.profile)}\u201d \u00b7 ${r.activeNow ? "in use now" : `last active ${escapeHtml(formatLastSeen(r.at))}`}</div>
      </div>
      <span class="settings-badge">${r.activeNow ? "Active" : "Idle"}</span>
    </div>`
    )
    .join("");
}


function renderDataSettings(content) {
  const watchCount = Object.keys(getWatchStore()).length;
  const listCount = getList().length;
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">Data &amp; Storage</h3>
      <p class="settings-sub">Clear what this profile has saved on this device.</p>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">Continue Watching</div>
        <div class="setting-desc">${watchCount} title${watchCount === 1 ? "" : "s"} with saved progress.</div>
      </div>
      <button type="button" class="btn btn-ghost settings-action-btn" id="clear-continue-btn" ${watchCount ? "" : "disabled"}>Clear</button>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">My List</div>
        <div class="setting-desc">${listCount} saved title${listCount === 1 ? "" : "s"}.</div>
      </div>
      <button type="button" class="btn btn-ghost settings-action-btn" id="clear-list-btn" ${listCount ? "" : "disabled"}>Clear</button>
    </div>`;
  $("#clear-continue-btn")?.addEventListener("click", () => {
    if (!confirm("Clear Continue Watching for this profile?")) return;
    localStorage.removeItem(pKey(LS_PROGRESS));
    refreshContinueWatchingRow();
    scheduleCloudSync();
    showToast("Continue Watching cleared ✓");
    renderSettings("data");
  });
  $("#clear-list-btn")?.addEventListener("click", () => {
    if (!confirm("Remove every title from My List for this profile?")) return;
    localStorage.setItem(pKey(LS_LIST), "[]");
    refreshBookmarkButtons();
    if (currentFilter === "list") renderRows("list");
    scheduleCloudSync();
    showToast("My List cleared ✓");
    renderSettings("data");
  });
}

function renderAboutSettings(content) {
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">About</h3>
      <p class="settings-sub">MTFlix — your movies and shows, everywhere.</p>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">App version</div>
        <div class="setting-desc">MTFlix web app, always up to date.</div>
      </div>
      <span class="settings-badge">v1.0</span>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">Get the app</div>
        <div class="setting-desc">Download MTFlix for Android, Windows and iOS.</div>
      </div>
      <a class="btn btn-ghost settings-action-btn" href="download.html">Download</a>
    </div>
    <div class="setting-row">
      <div class="setting-text">
        <div class="setting-name">Check for updates</div>
        <div class="setting-desc">Clear the saved copy and reload the latest version.</div>
      </div>
      <button type="button" class="btn btn-ghost settings-action-btn" id="check-updates-btn">Reload</button>
    </div>`;
  $("#check-updates-btn")?.addEventListener("click", async () => {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {}
    location.reload();
  });
}

function renderLanguageSettings(content) {
  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">${t("sec_language")}</h3>
      <p class="settings-sub">${t("set_lang_desc")}</p>
    </div>
    <div class="lang-list">
      ${LANGS.map(
        (l) =>
          `<button type="button" class="lang-option${l.id === lang() ? " active" : ""}" data-lang="${l.id}">${l.id === lang() ? "✓ " : ""}${l.label}</button>`
      ).join("")}
    </div>`;
  content.querySelectorAll(".lang-option").forEach((b) =>
    b.addEventListener("click", async () => {
      updateActiveProfile({ lang: b.dataset.lang });
      applyI18n();
      if (appStarted && apiKey) await startApp();
      openSettings("language");
    })
  );
}

function renderPrivacySettings(content) {
  const profile = activeProfile();
  const uidNow = getAuthUserId();
  const user = uidNow && uidNow !== "guest" ? auth.currentUser : null;
  const pinHtml = `
    <div class="privacy-card">
      <div class="privacy-head">🔒 ${t("pin_enter_title")}</div>
      <p class="setting-desc">${profile?.pinHash ? t("pin_enabled_on") : t("privacy_pin_desc")}</p>
      ${
        profile?.pinHash
          ? `
        <input id="pin-cur" class="settings-input" type="password" inputmode="numeric" maxlength="4" placeholder="${t("pin_current")}" />
        <input id="pin-new" class="settings-input" type="password" inputmode="numeric" maxlength="4" placeholder="${t("pin_new")}" />
        <input id="pin-confirm" class="settings-input" type="password" inputmode="numeric" maxlength="4" placeholder="${t("pin_confirm")}" />
        <div class="panel-actions">
          <button type="button" class="btn btn-ghost" id="pin-disable-btn">${t("pin_disable")}</button>
          <button type="button" class="btn btn-accent" id="pin-change-btn">${t("pin_change")}</button>
        </div>`
          : `
        <input id="pin-new" class="settings-input" type="password" inputmode="numeric" maxlength="4" placeholder="${t("pin_new")}" />
        <input id="pin-confirm" class="settings-input" type="password" inputmode="numeric" maxlength="4" placeholder="${t("pin_confirm")}" />
        <button type="button" class="btn btn-accent" id="pin-enable-btn">${t("pin_enable")}</button>`
      }
      <p class="auth-error hidden" id="pin-error-s"></p>
    </div>`;

  const pwHtml = user
    ? `
    <div class="privacy-card">
      <div class="privacy-head">🔑 ${t("pw_update")}</div>
      <p class="setting-desc">${t("pw_desc")}</p>
      <input id="pw-cur" class="settings-input" type="password" placeholder="${t("pw_current")}" autocomplete="current-password" />
      <input id="pw-new" class="settings-input" type="password" placeholder="${t("pw_new")}" autocomplete="new-password" />
      <input id="pw-confirm" class="settings-input" type="password" placeholder="${t("pw_confirm")}" autocomplete="new-password" />
      <p class="auth-error hidden" id="pw-error-s"></p>
      <button type="button" class="btn btn-accent" id="pw-update-btn">${t("pw_update")}</button>
    </div>`
    : "";

  content.innerHTML = `
    <div class="settings-head">
      <h3 class="settings-h3">${t("sec_privacy")}</h3>
      <p class="settings-sub">Protect your profile and your account.</p>
    </div>
    ${pinHtml}
    ${pwHtml}`;

  const errPin = (msg) => {
    const el = $("#pin-error-s");
    el.textContent = msg;
    el.classList.toggle("hidden", !msg);
  };
  const validPin = (v) => /^\d{4}$/.test(v);

  const enableBtn = $("#pin-enable-btn");
  if (enableBtn) {
    enableBtn.addEventListener("click", async () => {
      const a = $("#pin-new").value.trim();
      const b = $("#pin-confirm").value.trim();
      if (!validPin(a)) return errPin(t("pin_new"));
      if (a !== b) return errPin(t("pw_confirm"));
      const salt = randomSalt();
      updateActiveProfile({ pinSalt: salt, pinHash: await hashPassword(a, salt) });
      showToast("🔒 " + t("pin_enable"));
      renderSettings("privacy");
    });
  }
  const changeBtn = $("#pin-change-btn");
  if (changeBtn) {
    changeBtn.addEventListener("click", async () => {
      const cur = $("#pin-cur").value.trim();
      const curHash = await hashPassword(cur, profile.pinSalt || "");
      if (curHash !== profile.pinHash) return errPin(t("pin_current"));
      const a = $("#pin-new").value.trim();
      const b = $("#pin-confirm").value.trim();
      if (!validPin(a)) return errPin(t("pin_new"));
      if (a !== b) return errPin(t("pw_confirm"));
      const salt = randomSalt();
      updateActiveProfile({ pinSalt: salt, pinHash: await hashPassword(a, salt) });
      showToast(t("pin_change") + " ✓");
      renderSettings("privacy");
    });
  }
  const disableBtn = $("#pin-disable-btn");
  if (disableBtn) {
    disableBtn.addEventListener("click", async () => {
      const cur = $("#pin-cur").value.trim();
      const curHash = await hashPassword(cur, profile.pinSalt || "");
      if (curHash !== profile.pinHash) return errPin(t("pin_current"));
      updateActiveProfile({ pinSalt: null, pinHash: null });
      showToast(t("pin_disable") + " ✓");
      renderSettings("privacy");
    });
  }

  const pwUpdateBtn = $("#pw-update-btn");
  if (pwUpdateBtn) {
    pwUpdateBtn.addEventListener("click", async () => {
      const err = (m) => {
        const el = $("#pw-error-s");
        el.textContent = m;
        el.classList.toggle("hidden", !m);
      };
      const cur = $("#pw-cur").value;
      const nw = $("#pw-new").value;
      const cf = $("#pw-confirm").value;
      const fbUser = auth.currentUser;
      if (!fbUser) return err("You must be signed in to change your password.");
      if (nw.length < 6) return err(t("auth_pass_min"));
      if (nw !== cf) return err(t("pw_confirm"));
      try {
        const credential = firebase.auth.EmailAuthProvider.credential(fbUser.email, cur);
        await fbUser.reauthenticateWithCredential(credential);
        await fbUser.updatePassword(nw);
        showToast(t("pw_update") + " ✓");
        renderSettings("privacy");
      } catch (e) {
        err(friendlyAuthError(e));
      }
    });
  }
}

function openGate() {
  $("#avatar-menu").classList.add("hidden");
  gateEditing = false;
  const current = localStorage.getItem(LS_SESSION);
  stopProfileLockHeartbeat();
  if (current) releaseProfileLock(current);
  renderGate(false);
}

function getTrackStore() {
  try {
    return JSON.parse(localStorage.getItem(pKey(LS_TRACK))) || {};
  } catch {
    return {};
  }
}

function getTrack(id) {
  return getTrackStore()[String(id)] || { status: "", rating: 0 };
}

function setTrackEntry(id, patch, meta) {
  const store = getTrackStore();
  const cur = store[String(id)] || { status: "", rating: 0 };
  store[String(id)] = { ...cur, ...patch };
  if (meta) {
    store[String(id)].title = meta.title;
    store[String(id)].poster_path = meta.poster_path;
    store[String(id)].media_type = meta.media_type;
  }
  if (!store[String(id)].status && !store[String(id)].rating) delete store[String(id)];
  localStorage.setItem(pKey(LS_TRACK), JSON.stringify(store));
  scheduleCloudSync();
}

function initProfiles() {
  const profiles = getProfiles();
  const uid = getAuthUserId();
  // Only run the old legacy-data migration for guest/local-only sessions.
  // Running it for a signed-in cloud account risks overwriting profiles
  // (and anything on them, like a PIN) that were just pulled down from Firestore
  // with a blank default profile — which then gets pushed back up, corrupting
  // the synced data for every device on that account.
  if (!profiles.length && (!uid || uid === "guest")) {
    const legacyList =
      localStorage.getItem(`${LS_LIST}_p_main`) || localStorage.getItem(LS_LIST);
    const legacyProgress =
      localStorage.getItem(`${LS_PROGRESS}_p_main`) || localStorage.getItem(LS_PROGRESS);
    if (legacyList || legacyProgress) {
      saveProfiles([{ id: "p_main", name: "Main", g: 0 }]);
      if (legacyList) localStorage.setItem(`${LS_LIST}_p_main`, legacyList);
      if (legacyProgress) localStorage.setItem(`${LS_PROGRESS}_p_main`, legacyProgress);
      localStorage.removeItem(LS_LIST);
      localStorage.removeItem(LS_PROGRESS);
    }
  }
  // A quick Back from the player restores the home page from the browser's
  // back/forward cache, but after a long time on watch.html the browser drops
  // that cache and index.html cold-loads -- which used to land on the profile
  // gate, so returning from a long movie looked like the whole site had
  // restarted. The profile was already picked (and any PIN entered) before
  // playback started, so go straight back into it.
  const resumeProfile = window.mtflixResumeHome && activeProfile();
  window.mtflixResumeHome = false;
  if (resumeProfile) {
    enterApp(resumeProfile.id);
    return;
  }
  renderGate(false);
}

function renderGate(openAddForm) {
  const profiles = getProfiles();
  const grid = $("#profile-grid");
  grid.innerHTML = "";
  grid.classList.toggle("gate-editing", gateEditing);

  profiles.forEach((p) => {
    const tile = document.createElement("button");
    tile.className = "profile-item";
    tile.innerHTML = `
      <span class="profile-box">
        <span class="profile-initial">${escapeHtml((p.name || "?")[0].toUpperCase())}</span>
        <span class="profile-delete" title="Delete profile">✕</span>
        <span class="profile-pencil" title="Edit profile">✎</span>
      </span>
      <span class="profile-label">${escapeHtml(p.name)}</span>`;
    const boxEl = tile.querySelector(".profile-box");
    const tileBg = avatarBackground(p);
    if (tileBg) {
      tile.querySelector(".profile-initial").style.display = "none";
      boxEl.style.background = tileBg;
    } else {
      boxEl.style.background = avatarGradientFor(p);
    }
    if (p.pinHash) {
      const lock = document.createElement("span");
      lock.className = "profile-lock";
      lock.textContent = "🔒";
      boxEl.appendChild(lock);
    }
    tile.addEventListener("click", () => {
      if (gateEditing) {
        openProfileEditor(p.id);
        return;
      }
      if (p.pinHash) showPinScreen(p);
      else enterApp(p.id);
    });
    tile.querySelector(".profile-pencil").addEventListener("click", (e) => {
      e.stopPropagation();
      openProfileEditor(p.id);
    });
    tile.querySelector(".profile-delete").addEventListener("click", (e) => {
      e.stopPropagation();
      if (confirm(`Delete profile “${p.name}” and all of its saved data?`)) {
        deleteProfile(p.id);
      }
    });
    grid.appendChild(tile);
  });

  const addTile = document.createElement("button");
  addTile.className = "profile-item add-tile";
  addTile.innerHTML = `
    <span class="profile-box"><span class="profile-initial">＋</span></span>
    <span class="profile-label">＋</span>`;
  addTile.addEventListener("click", () => openProfileEditor(null));
  grid.appendChild(addTile);

  // Always show the "Who's watching" picker here, never the PIN pad: when a
  // profile is busy on another device the app returns to this screen.
  $("#pin-screen")?.classList.add("hidden");
  $("#profile-gate").classList.remove("hidden");
  $("#gate-manage").textContent = gateEditing ? t("cancel") : t("gate_manage");
  $("#add-profile-panel").classList.add("hidden");
  $("#bottom-nav")?.classList.add("hidden");
}

function openProfileEditor(profileId) {
  const panel = $("#add-profile-panel");
  const profiles = getProfiles();
  const existing = profileId ? profiles.find((p) => p.id === profileId) : null;
  editingProfileId = profileId;

  editorState = existing
    ? {
        type: existing.avatar?.type === "dice" || existing.avatar?.type === "custom" ? existing.avatar.type : "color",
        g: existing.g ?? 0,
        style: existing.avatar?.style || DICE_STYLES[0],
        seed: existing.avatar?.seed || randomSeed(),
        data: existing.avatar?.data || null,
      }
    : { type: "dice", g: Math.floor(Math.random() * AVATAR_GRADIENTS.length), style: DICE_STYLES[Math.floor(Math.random() * DICE_STYLES.length)], seed: randomSeed(), data: null };

  panel.classList.remove("hidden");
  panel.innerHTML = `
    <h2>${existing ? t("profile_edit_title") : t("profile_add_title")}</h2>
    <input id="editor-name" type="text" maxlength="20" placeholder="${t("profile_name_ph")}" autocomplete="off" spellcheck="false" value="${existing ? escapeHtml(existing.name) : ""}" />
    <div class="editor-tabs">
      <button type="button" data-avtab="colors" class="${editorState.type === "color" ? "active" : ""}">${t("tab_colors")}</button>
      <button type="button" data-avtab="avatars" class="${editorState.type === "dice" ? "active" : ""}">${t("tab_avatars")}</button>
      <button type="button" data-avtab="custom" class="${editorState.type === "custom" ? "active" : ""}">${t("tab_custom")}</button>
    </div>
    <div class="swatch-row" id="editor-colors"></div>
    <div class="avatar-grid-wrap ${editorState.type === "dice" ? "" : "hidden"}" id="editor-avatars">
      <div class="avatar-grid" id="avatar-grid"></div>
      <button type="button" class="link-btn" id="random-avatar-btn">${t("btn_random")}</button>
    </div>
    <div class="custom-upload ${editorState.type === "custom" ? "" : "hidden"}" id="editor-custom">
      <div class="avatar-choice custom-preview ${editorState.type === "custom" && editorState.data ? "has-img" : ""}" id="custom-preview">
        ${editorState.type === "custom" && editorState.data ? `<img src="${editorState.data}" alt="" />` : "＋"}
      </div>
      <label class="btn btn-ghost file-btn" for="custom-file">${t("btn_upload")}</label>
      <input type="file" id="custom-file" accept="image/*" hidden />
    </div>
    <div class="panel-actions">
      ${
        existing
          ? `<button type="button" class="btn btn-ghost" id="editor-delete">${t("profile_delete")}</button>`
          : ""
      }
      <button type="button" class="btn btn-ghost" id="editor-cancel">${t("profile_cancel")}</button>
      <button type="button" class="btn btn-accent" id="editor-save">${t("profile_save")}</button>
    </div>`;

  renderEditorColors();
  renderEditorAvatars();
  wireCustomUpload();

  panel.querySelectorAll(".editor-tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      const map = { colors: "color", avatars: "dice", custom: "custom" };
      editorState.type = map[b.dataset.avtab] || "color";
      panel.querySelectorAll(".editor-tabs button").forEach((x) =>
        x.classList.toggle("active", x === b)
      );
      $("#editor-colors").classList.toggle("hidden", editorState.type !== "color");
      $("#editor-avatars").classList.toggle("hidden", editorState.type !== "dice");
      $("#editor-custom").classList.toggle("hidden", editorState.type !== "custom");
    })
  );
  $("#random-avatar-btn").addEventListener("click", () => {
    editorState.style = DICE_STYLES[Math.floor(Math.random() * DICE_STYLES.length)];
    editorState.seed = randomSeed();
    renderEditorAvatars();
  });
  $("#editor-cancel").addEventListener("click", () => {
    panel.classList.add("hidden");
  });
  $("#editor-save").addEventListener("click", saveProfileEditor);
  const delBtn = $("#editor-delete");
  if (delBtn) {
    delBtn.addEventListener("click", () => {
      if (confirm(`Delete profile “${existing.name}” and all of its saved data?`)) {
        deleteProfile(existing.id);
      }
    });
  }
  $("#editor-name").focus();
}

function renderEditorColors() {
  const wrap = $("#editor-colors");
  wrap.innerHTML = "";
  wrap.classList.toggle("hidden", editorState.type !== "color");
  AVATAR_GRADIENTS.forEach((g, i) => {
    const s = document.createElement("button");
    s.type = "button";
    s.className = "swatch" + (editorState.type === "color" && editorState.g === i ? " active" : "");
    s.style.background = g;
    s.addEventListener("click", () => {
      editorState.type = "color";
      editorState.g = i;
      renderEditorColors();
    });
    wrap.appendChild(s);
  });
}

function renderEditorAvatars() {
  const grid = $("#avatar-grid");
  grid.innerHTML = "";
  grid.classList.remove("hidden");
  const seeds = [editorState.seed, ...Array.from({ length: 7 }, (_, i) => `${editorState.seed}${i}`)];
  seeds.forEach((seed, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const url = diceUrl(editorState.style, seed);
    btn.className =
      "avatar-choice" +
      (editorState.type === "dice" && i === 0 ? " active" : "");
    btn.style.background = `url("${url}") center / cover no-repeat`;
    btn.addEventListener("click", () => {
      editorState.type = "dice";
      editorState.seed = seed;
      grid.querySelectorAll(".avatar-choice").forEach((x, xi) =>
        x.classList.toggle("active", xi === i)
      );
    });
    grid.appendChild(btn);
  });
}

function wireCustomUpload() {
  const input = $("#custom-file");
  if (!input) return;
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      editorState.type = "custom";
      editorState.data = await fileToAvatarDataUrl(file);
      const preview = $("#custom-preview");
      preview.classList.add("has-img");
      preview.innerHTML = `<img src="${editorState.data}" alt="" />`;
    } catch {
      showToast("⚠ " + t("tab_custom"));
    }
    input.value = "";
  });
}

async function saveProfileEditor() {
  const nameInput = $("#editor-name");
  const name = nameInput.value.trim();
  if (!name) {
    nameInput.focus();
    return;
  }
  const profiles = getProfiles();
  if (editingProfileId) {
    const p = profiles.find((x) => x.id === editingProfileId);
    if (p) {
      p.name = name.slice(0, 20);
      p.g = editorState.g ?? 0;
      delete p.avatar;
      if (editorState.type === "dice") p.avatar = { type: "dice", style: editorState.style, seed: editorState.seed };
      else if (editorState.type === "custom" && editorState.data) p.avatar = { type: "custom", data: editorState.data };
    }
    saveProfiles(profiles);
  } else {
    const profile = {
      id: "p_" + Date.now().toString(36),
      name: name.slice(0, 20),
      g: editorState.g ?? 0,
      lang: lang(),
      autoplay: true,
    };
    if (editorState.type === "dice") profile.avatar = { type: "dice", style: editorState.style, seed: editorState.seed };
    else if (editorState.type === "custom" && editorState.data) profile.avatar = { type: "custom", data: editorState.data };
    profiles.push(profile);
    saveProfiles(profiles);
  }
  applyProfileChrome();
  $("#add-profile-panel").classList.add("hidden");
  renderGate(false);
}

function deleteProfile(id) {
  saveProfiles(getProfiles().filter((p) => p.id !== id));
  localStorage.removeItem(`${LS_LIST}_${id}`);
  localStorage.removeItem(`${LS_PROGRESS}_${id}`);
  if (localStorage.getItem(LS_SESSION) === id) {
    stopProfileLockHeartbeat();
    releaseProfileLock(id);
    localStorage.removeItem(LS_SESSION);
  }
  renderGate(false);
}

// ---- One device at a time per profile --------------------------------------
// A signed-in account's profile can be open on only one device at a time.
// Opening a profile claims it in the account's Firestore document with this
// device's id and a timestamp; a heartbeat keeps it fresh while the app is
// open. Another device that tries to open the same profile while the claim is
// fresh is turned away, and if a claim is taken over, the old device is sent
// back to the profile picker. Guests are local-only and skip this.
const LS_DEVICE = "mtflix_device_id";
const PROFILE_LOCK_TTL = 45000;
let profileLockTimer = null;

function getDeviceId() {
  let id = localStorage.getItem(LS_DEVICE);
  if (!id) {
    id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(LS_DEVICE, id);
  }
  return id;
}

// A friendly name for this device, built from the browser and system, for
// example "Chrome on Windows" or "Safari on iPhone".
function getDeviceName() {
  const ua = navigator.userAgent || "";
  let browser = "Browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/SamsungBrowser/.test(ua)) browser = "Samsung Internet";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";
  let os = "device";
  if (/iPhone/.test(ua)) os = "iPhone";
  else if (/iPad/.test(ua)) os = "iPad";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "Mac";
  else if (/CrOS/.test(ua)) os = "Chromebook";
  else if (/Linux/.test(ua)) os = "Linux";
  return `${browser} on ${os}`;
}

function profileLockRef() {
  const uid = getAuthUserId();
  if (!uid || uid === "guest") return null;
  return db.collection("users").doc(uid);
}

function lockIsOtherDevice(cur, device) {
  return !!(cur && cur.device && cur.device !== device && Date.now() - (cur.at || 0) < PROFILE_LOCK_TTL);
}

async function claimProfileLock(profileId) {
  const ref = profileLockRef();
  if (!ref) return true;
  const device = getDeviceId();
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const locks = (snap.exists && snap.data().profileLocks) || {};
      if (lockIsOtherDevice(locks[profileId], device)) return false;
      tx.set(
        ref,
        { profileLocks: { [profileId]: { device, at: Date.now(), name: getDeviceName() } } },
        { merge: true }
      );
      return true;
    });
  } catch {
    // Offline or blocked by rules: never lock someone out of their own app.
    return true;
  }
}

async function releaseProfileLock(profileId) {
  const ref = profileLockRef();
  if (!ref || !profileId) return;
  try {
    await ref.set({ profileLocks: { [profileId]: { device: "", at: 0 } } }, { merge: true });
  } catch {}
}

function stopProfileLockHeartbeat() {
  if (profileLockTimer) clearInterval(profileLockTimer);
  profileLockTimer = null;
}

function startProfileLockHeartbeat(profileId) {
  stopProfileLockHeartbeat();
  const ref = profileLockRef();
  if (!ref || !profileId) return;
  const device = getDeviceId();
  profileLockTimer = setInterval(async () => {
    if (document.hidden) return;
    try {
      const ok = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const locks = (snap.exists && snap.data().profileLocks) || {};
        if (lockIsOtherDevice(locks[profileId], device)) return false;
        tx.set(
          ref,
          { profileLocks: { [profileId]: { device, at: Date.now(), name: getDeviceName() } } },
          { merge: true }
        );
        return true;
      });
      if (!ok) kickFromProfile();
    } catch {}
  }, 15000);
}

function kickFromProfile() {
  stopProfileLockHeartbeat();
  showToast("This profile is now in use on another device.");
  localStorage.removeItem(LS_SESSION);
  const page = document.body.dataset.page;
  if (page === "watch" || page === "detail") {
    setTimeout(() => (location.href = "index.html"), 1200);
    return;
  }
  $("#settings-screen")?.classList.add("hidden");
  closeModal();
  renderGate(false);
}

function showSigningIn(profile) {
  // Close the phone keyboard first: the PIN boxes were focused, and the
  // keyboard would stay open over the "Signing you in..." screen.
  if (document.activeElement && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }
  const el = $("#signin-splash");
  if (!el || document.body.classList.contains("reduce-motion")) return Promise.resolve();
  renderAvatarInto($("#signin-avatar"), profile);
  const sub = $("#signin-sub");
  if (sub) sub.textContent = profile?.name ? `Welcome back, ${profile.name}` : "Getting things ready";
  el.classList.remove("hidden", "hide");
  void el.offsetWidth;
  el.classList.add("show");
  return new Promise((r) => setTimeout(r, 1000));
}

function hideSigningIn() {
  const el = $("#signin-splash");
  if (!el || el.classList.contains("hidden")) return;
  el.classList.remove("show");
  el.classList.add("hide");
  setTimeout(() => {
    el.classList.add("hidden");
    el.classList.remove("hide");
  }, 320);
}

async function enterApp(id) {
  const profile = getProfiles().find((p) => p.id === id);
  const shown = showSigningIn(profile);
  const allowed = await claimProfileLock(id);
  if (!allowed) {
    await shown;
    hideSigningIn();
    showToast("This profile is being used on another device right now.");
    renderGate(false);
    return;
  }
  await shown;
  enterAppNow(id);
  hideSigningIn();
  startProfileLockHeartbeat(id);
}

function enterAppNow(id) {
  localStorage.setItem(LS_SESSION, id);
  $("#profile-gate").classList.add("hidden");
  $("#pin-screen").classList.add("hidden");
  $("#bottom-nav")?.classList.remove("hidden");
  applyProfileChrome();
  applyI18n();
  closeModal();
  navDepth = 0;
  updateBodyScrollLock();
  $("#search-results").classList.add("hidden");
  $("#search-input").value = "";
  $("#rows").classList.remove("hidden");
  if (appStarted) {
    currentFilter = "home";
    document.querySelectorAll(".nav-links a").forEach((a) =>
      a.classList.toggle("active", a.dataset.filter === "home")
    );
    $("#hero").classList.remove("hidden");
    $("#rows").classList.remove("no-hero");
  }
  if (!apiKey) showSetup(false);
  else startApp();
}

let pinTarget = null;

function showPinScreen(profile) {
  pinTarget = profile;
  $("#profile-gate").classList.add("hidden");
  $("#pin-screen").classList.remove("hidden");
  $("#pin-sub").textContent = `“${profile.name}”`;
  buildCodeRow($("#pin-row"), 4, checkPin);
  authErrorPin("");
}

function buildCodeRow(rowEl, digits, onFull, masked = true) {
  rowEl.innerHTML = "";
  for (let i = 0; i < digits; i++) {
    const box = document.createElement("input");
    box.className = "code-box";
    box.type = masked ? "password" : "text";
    box.inputMode = "numeric";
    box.maxLength = 1;
    box.autocomplete = "off";
    box.setAttribute("aria-label", `Digit ${i + 1}`);
    box.addEventListener("input", () => {
      box.value = box.value.replace(/\D/g, "").slice(0, 1);
      if (box.value && i < digits - 1) rowEl.children[i + 1].focus();
      if (collectDigits(rowEl).length === digits) onFull(collectDigits(rowEl));
    });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !box.value && i > 0) {
        rowEl.children[i - 1].focus();
        rowEl.children[i - 1].value = "";
        e.preventDefault();
      }
    });
    box.addEventListener("paste", (e) => {
      e.preventDefault();
      const pasted = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, digits);
      pasted.split("").forEach((d, di) => {
        if (rowEl.children[di]) rowEl.children[di].value = d;
      });
      rowEl.children[Math.min(pasted.length, digits - 1)]?.focus();
      if (pasted.length === digits) onFull(pasted);
    });
    rowEl.appendChild(box);
  }
  rowEl.querySelector(".code-box")?.focus();
}

function collectDigits(rowEl) {
  return Array.from(rowEl.children)
    .map((b) => b.value || "")
    .join("");
}

async function checkPin(pin) {
  if (!pinTarget) return;
  const hash = await hashPassword(pin, pinTarget.pinSalt || "");
  if (hash !== pinTarget.pinHash) {
    authErrorPin("Incorrect PIN. Try again.");
    $("#pin-row")
      .querySelectorAll(".code-box")
      .forEach((b) => (b.value = ""));
    $("#pin-row").querySelector(".code-box")?.focus();
    return;
  }
  const target = pinTarget;
  pinTarget = null;
  document.activeElement?.blur?.();
  $("#pin-screen").classList.add("hidden");
  enterApp(target.id);
}

function authErrorPin(msg) {
  const el = $("#pin-error");
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
}

function applyProfileChrome() {
  const profile = getProfiles().find((p) => p.id === localStorage.getItem(LS_SESSION));
  renderAvatarInto($("#nav-avatar"), profile);
  document.body.classList.toggle("reduce-motion", !!profile?.reduceMotion);
}

function wireProfileGate() {
  $("#gate-manage").addEventListener("click", () => {
    gateEditing = !gateEditing;
    $("#add-profile-panel").classList.add("hidden");
    renderGate(false);
  });
  $("#pin-cancel").addEventListener("click", () => {
    pinTarget = null;
    authErrorPin("");
    $("#pin-screen").classList.add("hidden");
    $("#profile-gate").classList.remove("hidden");
  });
}

function getList() {
  try {
    const list = JSON.parse(localStorage.getItem(pKey(LS_LIST))) || [];
    // Titles saved before the Arabic names existed are renamed on read.
    return list.map((it) => ({ ...it, title: arabicTitle(it.media_type || "movie", it.id, it.title) }));
  } catch {
    return [];
  }
}

function inList(id) {
  return getList().some((i) => i.id === Number(id));
}

function toggleList(item) {
  let list = getList();
  const exists = list.some((i) => i.id === item.id);
  if (exists) {
    list = list.filter((i) => i.id !== item.id);
    showToast(`Removed “${item.title}” from your list`);
  } else {
    list.unshift(item);
    showToast(`Added “${item.title}” to your list`);
  }
  localStorage.setItem(pKey(LS_LIST), JSON.stringify(list.slice(0, 50)));
  scheduleCloudSync();
  refreshBookmarkButtons();
  if (currentFilter === "list" && $("#search-results").classList.contains("hidden")) {
    renderRows("list");
  }
}

function refreshBookmarkButtons() {
  document.querySelectorAll(".card").forEach((card) => {
    const btn = card.querySelector(".bookmark-btn");
    if (btn) btn.classList.toggle("active", inList(card.dataset.id));
  });
}

function showToast(msg) {
  const root = $("#toast-root");
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = msg;
  root.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
}

let suggestToken = 0;

function setupSearch() {
  const input = $("#search-input");
  const box = $("#search-suggest");

  input.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (!q) {
      hideSuggest();
      if (!$("#search-results").classList.contains("hidden")) exitSearch();
      return;
    }
    showSuggestLoading();
    searchTimer = setTimeout(() => runSuggest(q), 300);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(searchTimer);
      const q = input.value.trim();
      if (q) {
        hideSuggest();
        runSearch(q);
      }
    } else if (e.key === "Escape") {
      hideSuggest();
      input.blur();
    }
  });

  input.addEventListener("focus", () => {
    if (input.value.trim() && box.innerHTML) box.classList.remove("hidden");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".nav-search")) hideSuggest();
  });
}

function showSuggestLoading() {
  const box = $("#search-suggest");
  box.innerHTML = `<div class="search-suggest-loading">Searching…</div>`;
  box.classList.remove("hidden");
}

function hideSuggest() {
  $("#search-suggest").classList.add("hidden");
}

async function runSuggest(query) {
  const box = $("#search-suggest");
  const myToken = ++suggestToken;
  let data;
  try {
    data = await searchMulti(query);
  } catch {
    if (myToken !== suggestToken) return;
    box.innerHTML = `<div class="search-suggest-empty">Couldn't load results. Check your connection.</div>`;
    box.classList.remove("hidden");
    return;
  }
  if (myToken !== suggestToken) return;
  if ($("#search-input").value.trim() !== query) return;

  const results = data.results
    .map((r) => normalizeItem(r))
    .filter((r) => r.poster_path && (r.media_type === "movie" || r.media_type === "tv"))
    .slice(0, 6);

  if (!results.length) {
    box.innerHTML = `<div class="search-suggest-empty">No matches for “${escapeHtml(query)}”</div>`;
    box.classList.remove("hidden");
    return;
  }

  box.innerHTML =
    results
      .map(
        (r) => `
      <div class="search-suggest-item" data-id="${r.id}" data-type="${r.media_type}">
        <img src="${img(r.poster_path, "w92")}" alt="" loading="lazy" />
        <div>
          <div class="ss-title">${escapeHtml(r.title)}</div>
          <div class="ss-sub">${r.media_type === "tv" ? "TV Show" : "Movie"}${r.date ? " • " + r.date.slice(0, 4) : ""}</div>
        </div>
      </div>`
      )
      .join("") +
    `<div class="search-suggest-more" id="suggest-see-all">See all results for “${escapeHtml(query)}”</div>`;
  box.classList.remove("hidden");

  box.querySelectorAll(".search-suggest-item").forEach((el) =>
    el.addEventListener("click", () => {
      hideSuggest();
      openDetail(el.dataset.type, el.dataset.id, false);
    })
  );
  $("#suggest-see-all")?.addEventListener("click", () => {
    hideSuggest();
    runSearch(query);
  });
}

async function runSearch(query) {
  let data;
  try {
    data = await searchMulti(query, { language: "en-US" });
  } catch (err) {
    handleFetchError(err);
    return;
  }
  const results = data.results
    .map((r) => normalizeItem(r))
    .filter((r) => r.poster_path);

  const section = $("#search-results");
  const searchWasClosed = section.classList.contains("hidden");
  section.classList.remove("hidden");
  if (searchWasClosed) pushNav();
  $("#hero").classList.add("hidden");
  $("#rows").classList.add("hidden");

  if (!results.length) {
    section.innerHTML = `
      <h2 class="results-title">Results for “${escapeHtml(query)}”</h2>
      <p class="results-sub">0 titles found</p>
      <div class="empty-state"><h2>No matches found</h2><p>Try a different title, person, or keyword.</p></div>`;
    return;
  }

  section.innerHTML = `
    <h2 class="results-title">Results for “${escapeHtml(query)}”</h2>
    <p class="results-sub">${results.length} titles found</p>
    <div class="results-grid"></div>`;
  section.querySelector(".results-grid").innerHTML = results.map(cardHTML).join("");
}

function exitSearch() {
  $("#search-input").value = "";
  hideSuggest();
  $("#search-results").classList.add("hidden");
  $("#rows").classList.remove("hidden");
  if (currentFilter !== "list" && currentFilter !== "movie" && currentFilter !== "tv") {
    $("#hero").classList.remove("hidden");
  }
}

function closeCardMenu() {
  $("#card-menu-floating")?.remove();
}

function openCardMenu(btn) {
  closeCardMenu();
  const rect = btn.getBoundingClientRect();
  const menu = document.createElement("div");
  menu.className = "card-menu";
  menu.id = "card-menu-floating";
  menu.innerHTML = `<button class="card-menu-item" data-remove-continue-id="${btn.dataset.removeContinueId}" type="button">Remove</button>`;
  document.body.appendChild(menu);
  const menuWidth = menu.offsetWidth;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || menuWidth + 16;
  const left = Math.max(8, Math.min(rect.right - menuWidth, viewportWidth - menuWidth - 8));
  menu.style.top = `${rect.bottom + 6}px`;
  menu.style.left = `${left}px`;
}

function setupGlobalClickDelegation() {
  document.addEventListener("click", (e) => {
    const menuBtn = e.target.closest(".card-menu-btn");
    if (menuBtn) {
      e.stopPropagation();
      const reopening = $("#card-menu-floating")?.dataset.forBtn !== menuBtn.dataset.removeContinueId;
      closeCardMenu();
      if (reopening) {
        openCardMenu(menuBtn);
        $("#card-menu-floating").dataset.forBtn = menuBtn.dataset.removeContinueId;
      }
      return;
    }
    const removeItem = e.target.closest(".card-menu-item[data-remove-continue-id]");
    if (removeItem) {
      e.stopPropagation();
      removeContinueWatchingCard(removeItem.dataset.removeContinueId);
      closeCardMenu();
      return;
    }
    closeCardMenu();

    const bookmark = e.target.closest(".bookmark-btn");
    if (bookmark) {
      e.stopPropagation();
      const card = bookmark.closest(".card");
      const item = getList().find((i) => i.id === Number(card.dataset.id));
      const fallback = {
        id: Number(card.dataset.id),
        media_type: card.dataset.type,
        title: card.querySelector(".card-title")?.textContent || "Unknown",
        poster_path: null,
        backdrop_path: null,
        vote_average: 0,
        date: "",
        overview: "",
      };
      toggleListFromCard(card, item || fallback);
      return;
    }
    const castItem = e.target.closest(".cast-item[data-person-id]");
    if (castItem) {
      openPersonModal(castItem.dataset.personId);
      return;
    }
    const card = e.target.closest(".card");
    if (card) {
      openDetail(card.dataset.type, card.dataset.id, false);
    }
  });
  window.addEventListener("scroll", closeCardMenu, true);
}

function toggleListFromCard(card, item) {
  const exists = inList(item.id);
  if (!exists) {
    const imgEl = card.querySelector(".card-poster");
    if (imgEl && imgEl.src.includes("image.tmdb.org")) {
      item.poster_path = "/" + imgEl.src.split("/t/p/")[1]?.split("/")[1];
    }
  }
  toggleList(item);
}

function showSetup(isRetry) {
  const overlay = $("#setup-overlay");
  overlay.classList.remove("hidden");
  if (isRetry) $("#api-key-error").classList.remove("hidden");
  const input = $("#api-key-input");
  input.focus();

  const save = async () => {
    const key = input.value.trim();
    if (!key) return;
    try {
      const res = await fetch(`${API_BASE}/configuration?api_key=${encodeURIComponent(key)}`);
      if (!res.ok) throw new Error();
      apiKey = key;
      localStorage.setItem(LS_KEY, key);
      overlay.classList.add("hidden");
      startApp();
    } catch {
      $("#api-key-error").classList.remove("hidden");
    }
  };
  $("#api-key-save").onclick = save;
  input.onkeydown = (e) => {
    if (e.key === "Enter") save();
  };
}

// "Surprise me" (top nav): one page of popular results is fetched under a
// random page number, then one title from it is picked at random and its
// details open. Titles without a poster are skipped so the pick never opens
// a card with no artwork.
async function surpriseMe(type) {
  let data;
  try {
    data = await tmdb(`/discover/${type}`, {
      sort_by: "popularity.desc",
      "vote_count.gte": 100,
      include_adult: false,
      page: 1 + Math.floor(Math.random() * 10),
    });
  } catch (err) {
    handleFetchError(err);
    return;
  }
  const pool = (data.results || []).filter((r) => r.poster_path && (r.title || r.name));
  if (!pool.length) {
    showToast("No title came back. Try again.");
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  openDetail(type, pick.id);
}

// Wires every Surprise me control: the one in the top nav and the one in the
// phone bottom bar. Both share the .nav-surprise markup, so one loop covers
// them.
function setupSurpriseMe() {
  document.querySelectorAll(".nav-surprise").forEach((wrap) => {
    const btn = wrap.querySelector(".nav-surprise-btn, .bottom-nav-surprise-btn");
    const menu = wrap.querySelector(".nav-surprise-menu");
    if (!btn || !menu) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = wrap.classList.toggle("open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    menu.querySelectorAll("button[data-surprise]").forEach((opt) => {
      opt.addEventListener("click", () => {
        wrap.classList.remove("open");
        btn.setAttribute("aria-expanded", "false");
        surpriseMe(opt.dataset.surprise);
      });
    });
    document.addEventListener("click", (e) => {
      if (!wrap.contains(e.target)) {
        wrap.classList.remove("open");
        btn.setAttribute("aria-expanded", "false");
      }
    });
  });
}

function setupNav() {
  setupSurpriseMe();
  window.addEventListener("scroll", () => {
    $("#navbar").classList.toggle("scrolled", window.scrollY > 40);
  });
  document.querySelectorAll(".nav-links a[data-filter], .bottom-nav a[data-filter], #nav-home").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const dest = a.dataset.filter || "home";
      const searchWasOpen = !$("#search-results").classList.contains("hidden");
      exitSearch();
      if (searchWasOpen) popNavIfNeeded();
      if (currentFilter === "home" && dest !== "home") {
        pushNav();
      } else if (currentFilter !== "home" && dest === "home") {
        popNavIfNeeded();
      } else if (currentFilter !== "home" && dest !== "home" && dest !== currentFilter) {
        // Switching directly between two non-home sections (e.g. Movies ->
        // TV Shows) stays at the same nav depth -- relabel the current
        // history entry instead of back()+pushState(). Those two calls
        // raced each other (back() resolves async, pushState() is
        // synchronous), which could corrupt/exhaust the history stack and
        // eventually navigate past the site entirely on repeated switches.
        history.replaceState({ mtflixNav: navDepth }, "", location.href);
      }
      setFilter(dest);
      $("#nav-links")?.classList.remove("open");
      window.scrollTo(0, 0);
    });
  });
  $("#nav-burger")?.addEventListener("click", (e) => {
    e.stopPropagation();
    $("#nav-links").classList.toggle("open");
  });
  document.addEventListener("click", (e) => {
    const links = $("#nav-links");
    if (links && links.classList.contains("open") && !links.contains(e.target) && e.target !== $("#nav-burger")) {
      links.classList.remove("open");
    }
  });
}

// Applies a normalized playback update to the progress store. Different
// embed providers report progress in completely different shapes (see the
// two message parsers below) but they all funnel through here.
function applyPlaybackUpdate({ id, mediaType, season, episode, currentTime, duration, finished, estimated }) {
  if (!currentPlayer) return;
  const store = getWatchStore();
  const prev = store[id] || {};
  const isTv = mediaType === "tv";
  if (isTv) {
    currentPlayer.season = season || currentPlayer.season || 1;
    currentPlayer.episode = episode || currentPlayer.episode || 1;
  }
  if (finished) {
    if (isTv) {
      const finishedSeason = season || currentPlayer.season || 1;
      const finishedEpisode = episode || currentPlayer.episode || 1;
      markEpWatched(id, finishedSeason, finishedEpisode);
      const next = nextEpisodeOf(currentPlayer, finishedSeason, finishedEpisode);
      if (next) {
        store[id] = {
          t: 0,
          d: 0,
          media_type: "tv",
          season: next.season,
          episode: next.episode,
          upNext: true,
          title: currentPlayer.title || prev.title,
          poster_path: prev.poster_path || currentPlayer.poster_path,
          backdrop_path: prev.backdrop_path || currentPlayer.backdrop_path,
        };
        const source = PLAYER_SOURCES[getPlayerSourceId()];
        maybeShowNextEpisodePrompt(id, next.season, next.episode, {
          autoAdvance: !!source?.supportsEvents && !source?.hasInternalAutoNext,
        });
      } else {
        // No next episode known (series finale, or episode counts unavailable) — nothing left to continue.
        delete store[id];
      }
    } else {
      delete store[id];
    }
  } else if (currentTime >= 10) {
    // Ignore near-zero readings: some players briefly report a reset time
    // right after seeking to a resume point, which would otherwise wipe
    // out an already-saved Continue Watching entry.
    store[id] = {
      t: currentTime,
      d: duration || prev.d || 0,
      media_type: mediaType,
      season: isTv ? season || currentPlayer.season || 1 : undefined,
      episode: isTv ? episode || currentPlayer.episode || 1 : undefined,
      title: currentPlayer.title || prev.title,
      poster_path: prev.poster_path || currentPlayer.poster_path,
      backdrop_path: prev.backdrop_path || currentPlayer.backdrop_path,
    };
    if (isTv) {
      const resolvedDuration = store[id].d;
      const epKey = `${id}_s${store[id].season}e${store[id].episode}`;
      // Remember the latest real position so the heartbeat (see
      // startPlaybackHeartbeat) can extrapolate from it instead of waiting
      // on this source's own event cadence, which is what made the outro
      // prompt land late on sources that only post a handful of events
      // per episode.
      if (!estimated && resolvedDuration > 0) {
        lastKnownPlayback = { key: epKey, t: currentTime, d: resolvedDuration, at: Date.now() };
      }
      // The "Next Episode" button appears on EVERY source once 3% of the
      // episode remains. Only sources that send real (non-estimated) events
      // get auto-advance armed -- estimated ticks keep the prompt visible but
      // never silently jump on their own.
      const source = PLAYER_SOURCES[getPlayerSourceId()];
      // Sources whose own player already auto-advances internally
      // (`hasInternalAutoNext`) get a manual-only button here so the two
      // advance systems never race.
      const canAutoAdvance = !estimated && !!source?.supportsEvents && !source?.hasInternalAutoNext;
      if (
        resolvedDuration > 0 &&
        currentTime < resolvedDuration &&
        epKey !== outroPromptDismissedKey &&
        resolvedDuration - currentTime <= resolvedDuration * NEXT_EP_PROMPT_RATIO
      ) {
        const next = nextEpisodeOf(currentPlayer, store[id].season, store[id].episode);
        if (next) maybeShowNextEpisodePrompt(id, next.season, next.episode, { autoAdvance: canAutoAdvance });
      }
    }
  } else {
    return;
  }
  localStorage.setItem(pKey(LS_PROGRESS), JSON.stringify(store));
  scheduleCloudSync();
}

window.addEventListener("message", function (event) {
  // Different embed providers post messages differently: some send a JSON
  // string, others send a real structured-clone object directly. Handle both
  // instead of assuming one shape.
  let msg = event.data;
  if (typeof msg === "string") {
    try {
      msg = JSON.parse(msg);
    } catch {
      return;
    }
  }
  if (!msg || typeof msg !== "object" || !currentPlayer) return;
  if (!PLAYER_SOURCES[getPlayerSourceId()].supportsEvents) return;

  // CineSrc posts `cinesrc:*` events with the playback position at the top
  // level ({ type: "cinesrc:timeupdate", currentTime, duration }) -- a
  // different message shape from PLAYER_EVENT (legacy).
  if (typeof msg.type === "string" && msg.type.startsWith("cinesrc:")) {
    // Only trust cinesrc events that actually came from cinesrc.st.
    if (event.origin !== "https://cinesrc.st") return;
    const kind = msg.type.slice(8);
    if (kind === "nextepisode") {
      // The viewer switched episodes inside the player; keep tracking the
      // episode it actually moved to so progress lands on the right entry.
      if (currentPlayer.type === "tv" && msg.season && msg.episode) {
        currentPlayer.season = Number(msg.season);
        currentPlayer.episode = Number(msg.episode);
      }
      return;
    }
    // `ended` carries no currentTime/duration (it's just a type), so handle
    // it before the numeric checks below.
    if (kind === "ended") {
      applyPlaybackUpdate({
        id: currentPlayer.id,
        mediaType: currentPlayer.type,
        season: currentPlayer.season,
        episode: currentPlayer.episode,
        finished: true,
      });
      return;
    }
    if (typeof msg.currentTime !== "number") return;
    if (kind === "pause") realPlaybackPaused = true;
    else if (kind === "play" || kind === "timeupdate" || kind === "seeked") realPlaybackPaused = false;
    applyPlaybackUpdate({
      id: currentPlayer.id,
      mediaType: currentPlayer.type,
      season: currentPlayer.season,
      episode: currentPlayer.episode,
      currentTime: msg.currentTime,
      duration: msg.duration,
      finished: false,
    });
    const chip = document.querySelector("#messageArea");
    if (chip) {
      const icons = { play: "▶ ", pause: "⏸ ", ended: "✓ ", seeked: "⏩ ", timeupdate: "" };
      chip.innerText = (icons[kind] ?? "• ") + fmtTime(msg.currentTime) + (msg.duration ? " / " + fmtTime(msg.duration) : "");
    }
    return;
  }

  // A source that supports events may send one event per message, with
  // season/episode included directly.
  if (msg.type === "PLAYER_EVENT") {
    const d = msg.data || {};
    if (!d.id || typeof d.currentTime !== "number") return;
    if (d.event === "pause") realPlaybackPaused = true;
    else if (d.event === "play" || d.event === "timeupdate" || d.event === "seeked") realPlaybackPaused = false;
    applyPlaybackUpdate({
      id: d.id,
      mediaType: d.mediaType || currentPlayer.type,
      season: d.season,
      episode: d.episode,
      currentTime: d.currentTime,
      duration: d.duration,
      finished: d.event === "ended",
    });
    const chip = document.querySelector("#messageArea");
    if (chip) {
      const icons = { play: "▶ ", pause: "⏸ ", ended: "✓ ", seeked: "⏩ ", timeupdate: "" };
      chip.innerText = (icons[d.event] ?? "• ") + fmtTime(d.currentTime) + (d.duration ? " / " + fmtTime(d.duration) : "");
    }
    return;
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // watch.html's own page shell reuses id="modal-overlay" (so shared code
    // can check "is a player mounted" the same way on both pages) -- it is
    // NOT a closeable layer there. Without this guard, Escape on the watch
    // page called closeModal(), which deleted that entire shell (player,
    // back link, episode list, everything) out from under the viewer,
    // leaving the page blank while the URL stayed put.
    if (document.body.dataset.page === "detail") {
      // The details page shell is not a popup: Escape only closes a cast
      // popup opened on top of it.
      if ($("#person-overlay")) {
        $("#person-overlay").remove();
        updateBodyScrollLock();
      }
      return;
    }
    if (document.body.dataset.page !== "watch" && $("#modal-overlay")) {
      closeModal();
      popNavIfNeeded();
      updateBodyScrollLock();
    }
    if (!$("#search-results").classList.contains("hidden")) {
      exitSearch();
      popNavIfNeeded();
    }
  }
});

// Installed app only (html.is-app, set in each page's <head>): no
// browser-style long-press / right-click menu outside text fields, and no
// pinch or Ctrl+wheel page zoom -- the layout already scales to the screen.
if (document.documentElement.classList.contains("is-app")) {
  const isTextField = (el) => !!el?.closest?.("input, textarea, [contenteditable='true']");
  document.addEventListener("contextmenu", (e) => {
    if (!isTextField(e.target)) e.preventDefault();
  });
  // iOS ignores user-scalable=no, so pinch zoom is cancelled here instead.
  ["gesturestart", "gesturechange"].forEach((type) =>
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false })
  );
  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );
  window.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) e.preventDefault();
    },
    { passive: false }
  );
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && ["+", "=", "-", "0"].includes(e.key)) e.preventDefault();
  });
}

window.addEventListener("load", () => {
  if (document.body.dataset.page === "watch") {
    initWatchPage();
    return;
  }
  if (document.body.dataset.page === "detail") {
    initDetailPage();
    return;
  }
  applyI18n();
  setupNav();
  setupSearch();
  setupGlobalClickDelegation();
  wireProfileGate();
  wireAuth();
  wireAvatarMenu();
  initAuth();
  initEmailDelivery();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
    // A new worker may take control while someone is using the browser site.
    // Do not reload here: on mobile browsers that can discard the current
    // page and feel like the site has suddenly exited. The worker is
    // network-first, so the next navigation still receives the latest files.
  }
});
