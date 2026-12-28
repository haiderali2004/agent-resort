'use strict';
// The "better agent" hint under the task box. Plain word rules on this computer: no AI, nothing is sent anywhere.
// When in doubt it says nothing: a wrong hint is worse than none.
const MAX_FILES = 10, MAX_TEXT = 20000;

// Words between a verb and its thing, as in "make [a nice red] picture". Stops at words that start another thought.
const STOP = 'for|of|about|with|without|to|on|in|at|from|and|or|that|which|who|using|into';
const gap = (n, stop = '') => `(?:(?!(?:${STOP}${stop && `|${stop}`})\\b)[^\\s]+ ){0,${n}}`;
const START = "^(?:(?:please|ok|okay|hi|hello|hey|now|then|and|also|first|just|can you|could you|would you|will you|i want you to|i need you to|i'd like you to|i would like you to|help me|let's),? )*";
const LEAD = `(?:${START}|(?:\\b(?:and|then|please|you|help me|(?:want|need|like|have) to)|,) )`;
const WANT = '\\b(?:want|need|like|get me) (?:an?|some|one|two|three|\\d+|new) ';
const BARE = `${START}(?:(?:an?|some|\\d+) ${gap(4)})?`;
const not = (words) => `\\b(?! (?:${words})\\b)`;
const re = (...parts) => new RegExp(parts.join(''));

const PICTURE = `(?:pictures?|photos?|images?|pics?|illustrations?|drawings?|paintings?|artworks?|wallpapers?|thumbnails?)${not('gallery|galleries|album|editor|editing|slider|carousel|grid|section|pages?|website|site|app|tool|captions?|descriptions?|ideas?|lists?|formats?|posts?|viewer|search|links?|upload|button')}`;
const SITE = `(?:website|web site|site|landing page|home ?page|web ?page)${not('pictures?|photos?|images?|thumbnails?|illustrations?|banner|logo|videos?|posts?|owners?|copy|text|names?|ideas?|captions?|audit|report|review|traffic|plan|visit|map|descriptions?|lists?')}`;
const POST = `(?:posts?|tweets?|hashtags?)${not('office|code|card|titles?|pictures?|photos?|images?|thumbnails?|videos?')}`;
const VIDEO = `(?:videos?|footage|clips?|recordings?|reels?|movies?|vlogs?|films?|animations?|\\S*\\.(?:mp4|mov|mkv|webm|avi|m4v))${not('titles?|thumbnails?|descriptions?|captions?|ideas?|plan|player|games?|gallery|section|pages?|posts?|website|site|call|editor|hooks?|outline|lists?|storyboard|background|course|reviews?|shorter|longer|vertical|smaller|bigger|louder|faster|slower')}`;

const EDITED = 'the|this|that|these|those|my|our|your'; // "make the picture brighter" is a change, not a new picture
const CUT = '(?<!\\b(?:this|that|the|an?|my|your|our|each|every|short|new|video|one|\\d+) )\\b(?:cut|clip|trim|crop|split|shorten|edit|subtitle)\\b';
const CUT_GAP = '(?:(?!(?:about|posts?|texts?|pages?|website|pictures?|photos?|images?|paragraphs?|articles?|titles?|captions?|descriptions?|prices?|costs?)\\b)\\S+ ){0,7}';
const ADD_CAPTIONS = `\\b(?:add|put|burn|make|create|generate) ${gap(3)}(?:captions?|subtitles?)`;

const has = (list) => (clauses) => clauses.some((c) => list.some((r) => r.test(c)));
const RULES = {
  images: has([
    re('\\b(?:make|create|generate|design|produce|paint|sketch|give me|get me|show me) ', gap(4, EDITED), PICTURE), re(WANT, gap(4), PICTURE), re(BARE, PICTURE, ' (?:of|for|showing)\\b'),
    re(LEAD, 'draw (?!(?:up|on|upon|from|attention|near|back|in|out)\\b)(?!(?:me )?(?:(?:an?|the|some|my) )?(?:\\S+ )?(?:conclusions?|lines?|comparisons?|parallels?|inspiration|diagrams?|charts?|graphs?|tables?|flowcharts?|plans?|winners?|names?|maps?|salary)\\b)\\S'),
  ]),
  web: has([re('\\b(?:make|create|build|design|redesign|develop|code|update|improve) ', gap(4), SITE), re(WANT, gap(4), SITE), re(BARE, SITE, ' (?:for|with|about)\\b')]),
  research: has([
    re(LEAD, "research\\b(?!')", not('papers?|shows|says|suggests|found|is|was|has|assistant|agent|section|notes|summary|page|post')), /\bdo (?:(?:some|a|more|deep|market|quick) )*research\b/,
    re(LEAD, 'compare\\b(?!(?: \\S+){0,5} (?:pictures?|photos?|images?|files?|drafts?|versions?|texts?|paragraphs?|documents?|docs?|pdfs?|sheets?|code|numbers?|lists?|clips?|videos?|posts?|essays?)\\b)'),
  ]),
};
const NEW_POST = has([re('\\b(?:write|make|create|draft|design|prepare|generate|give me) ', gap(4, `${EDITED}|blog|job|guest`), POST), re(WANT, gap(4, 'blog|job|guest'), POST), re(BARE, POST, ' (?:for|about)\\b'), re(LEAD, 'post about\\b')]);
const WRITE_CAPTION = has([re('\\b(?:write|draft|suggest) ', gap(4), 'captions?\\b')]);
const ANY_CAPTION = has([re('\\b(?:make|create|generate|give me|need|want) ', gap(4), 'captions?\\b(?! (?:on|in|to)\\b)'), re(BARE, 'captions? for\\b'), re(START, 'caption (?:this|these|my|our|the|an?) ')]);
const SOCIAL = /\b(?:instagram|insta|facebook|pinterest|reddit|tiktok|twitter|linkedin|threads|social media|socials)\b/;
const EDIT_VIDEO = has([
  re(CUT, ' ', CUT_GAP, VIDEO), re(LEAD, 'caption ', gap(3), VIDEO), re(ADD_CAPTIONS, ' (?:to|on|onto|in|into|for|over) ', gap(4), VIDEO),
  re('\\b(?:make|create|get|pull|take|extract|find|give me) ', gap(4), 'clips? (?:from|out of) ', gap(4), VIDEO),
]);
const EDIT_ATTACHED = has([re(LEAD, '(?:cut|clip|trim|crop|split|shorten|edit|subtitle|caption)\\b'), re(ADD_CAPTIONS, '\\b')]);
const NEW_VIDEO = has([re('\\b(?:make|create|generate|produce|animate) ', gap(4, EDITED), VIDEO), re(WANT, gap(4), VIDEO), re(BARE, VIDEO, ' (?:of|about|showing)\\b')]);
const HAS_SOURCE = /\bfrom (?!scratch|nothing|zero|text\b|a prompt|an idea)|\bout of\b|\battached\b|\btranscript|https?:|\.(?:mp4|mov|mkv|webm|avi|m4v)\b|\b(?:this|these|my|the|existing) (?:\S+ )?(?:videos?|clips?|footage|recordings?|reels?|movies?|films?)\b/;
const VIDEO_FILE = /\.(?:mp4|mov|mkv|webm|avi|m4v|wmv|mpe?g)$/i;
// "Write code that makes pictures" and "a prompt for a picture" are other jobs.
const OTHER_JOB = /\b(?:code|function|scripts?|app|api|plugin|prompts?|software|program|python|bugs?|errors?)\b/;

/** Short, lower-case pieces of the text, without the parts that say what is NOT wanted or only ask a question. */
function clausesOf(text) {
  return text.slice(0, 600).toLowerCase().replace(/[‘’]/g, "'").split(/[!?;\n]+|[.:](?=\s|$)/)
    .map((c) => c.replace(/\b(?:no|not|never|without|instead of|\w+n't|how|why|what|which|whether|should)\b[^,]*/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** The job types a text clearly asks for, plus 'new-video' for the one nobody can do. */
function wants(text, files = []) {
  const clauses = clausesOf(text), all = clauses.join(' , '), other = OTHER_JOB.test(all), video = files.some((f) => VIDEO_FILE.test(f)), found = new Set();
  if (RULES.web(clauses)) found.add('web');
  if (RULES.research(clauses)) found.add('research');
  if (other) return found;
  if (RULES.images(clauses)) found.add('images');
  if (NEW_POST(clauses) || (SOCIAL.test(all) && (WRITE_CAPTION(clauses) || (!video && !re('\\b', VIDEO).test(all) && ANY_CAPTION(clauses))))) found.add('posts');
  if (!/\btranscript/.test(all) && (EDIT_VIDEO(clauses) || (video && EDIT_ATTACHED(clauses)))) found.add('editor');
  if (!found.has('editor') && !video && !HAS_SOURCE.test(all) && NEW_VIDEO(clauses)) found.add('new-video');
  return found;
}

/** The job type stays the same when an agent is renamed. Agents the user made have none. */
const typeOf = (a) => a.preset || (a.custom ? null : a.id);
// These talk about other agents' work all day, so the words say little.
const QUIET = new Set(['boss', 'logs', 'planner', 'builder', 'reporter', 'prompts']);
// Agents that already do a piece of another one's job.
const ALSO = { clients: ['research'], deals: ['research'], ideas: ['research'], clips: ['posts'] };
const OWN_JOB = { web: /web|site|page/i, posts: /post|social|caption/i, research: /research|compar/i };

function isNamed(text, a) {
  return [a.name, a.job].some((n) => n && new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text));
}

/** What to show under the task box: { to: agent }, { newVideo: true }, or null for nothing. */
function betterAgent({ text, current, agents, files = [] }) {
  if (!text.trim() || current.lead || QUIET.has(typeOf(current)) || isNamed(text, current)) return null;
  const found = wants(text, files), mine = typeOf(current);
  if (found.has('new-video')) return { newVideo: true };
  if (found.size !== 1) return null; // nothing clear, or more than one job
  const [job] = found;
  if (job === mine || ALSO[mine]?.includes(job) || (!mine && OWN_JOB[job]?.test(current.job))) return null;
  const to = agents.find((a) => a.active && a.id !== current.id && typeOf(a) === job);
  return to ? { to } : null;
}

/** Put a moved text and its files with what was already waiting in the other agent's box. Nothing is dropped. */
function joinDrafts(moved, there) {
  const text = [there.text.trim() && there.text, moved.text].filter(Boolean).join('\n\n');
  if (text.length > MAX_TEXT) throw new Error('That agent already has a long text waiting, and both do not fit. Nothing was moved.');
  const files = [...new Set([...there.files, ...moved.files])];
  if (files.length > MAX_FILES) throw new Error(`That agent already has files waiting, and only ${MAX_FILES} fit. Nothing was moved.`);
  return { text, files };
}

module.exports = { betterAgent, joinDrafts };
