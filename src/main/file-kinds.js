'use strict';
// The six file bins: which files go where, and how each looks. Used by the app and by its window.
const BINS = [
  { id: 'pictures', title: 'Pictures', color: '#ff7a59', one: 'picture', empty: 'No pictures yet. Ask an agent to make one and it will land here.', ext: 'png jpg jpeg webp gif svg bmp avif ico', icon: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9h.01' },
  { id: 'videos', title: 'Videos', color: '#8f7bea', one: 'video', empty: 'No videos yet. Clips from the video editor will land here.', ext: 'mp4 webm mov mkv avi m4v wmv mpg mpeg 3gp', icon: 'M3 6h18v12H3z M7 6v12 M17 6v12 M10.5 9.5v5l4-2.5z' },
  { id: 'audio', title: 'Audio', color: '#f5b82e', one: 'sound file', empty: 'No sound files yet. They will land here when an agent makes one.', ext: 'mp3 wav m4a ogg aac flac opus wma', icon: 'M9 17.5V6l10-2v11.5 M9 17.5a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0 M19 15.5a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0' },
  { id: 'websites', title: 'Websites', color: '#4aa8e0', one: 'web page', empty: 'No web pages yet. Pages your agents build will land here.', ext: 'html htm', icon: 'M3 5h18v14H3z M3 9.5h18 M6 7.2h.01 M9 7.2h.01' },
  { id: 'documents', title: 'Documents', color: '#4cb97a', one: 'document', empty: 'No documents yet. Reports, notes and sheets will land here.', ext: 'pdf doc docx odt rtf txt md markdown csv tsv xls xlsx ods ppt pptx odp srt vtt', icon: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6' },
  { id: 'other', title: 'Other', color: '#93a4ab', one: 'file', empty: 'Nothing here yet. Files that fit no other bin will land here.', ext: '', icon: 'M4 8l8-4 8 4v9l-8 4-8-4z M4 8l8 4 8-4 M12 12v9' },
];
const byExt = new Map(BINS.flatMap((b) => b.ext.split(' ').filter(Boolean).map((e) => [e, b.id])));
const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
const binOf = (name) => byExt.get(extOf(name)) || 'other';

const TEXT = new Set('txt md markdown csv tsv srt vtt css js mjs ts jsx tsx json xml yml yaml py php sql sh ps1 bat ini log'.split(' '));
/** How a file can be shown inside the app, or null when it can only be opened. */
function previewOf(name) {
  const bin = binOf(name), ext = extOf(name);
  return { pictures: 'picture', videos: 'video', audio: 'audio', websites: 'page' }[bin] || (ext === 'pdf' ? 'pdf' : TEXT.has(ext) ? 'text' : null);
}
module.exports = { BINS, binOf, extOf, previewOf };
