export const DETAIL_CSS = `

.dwb-detail-page {
  --dwb-accent:102,192,244; /* Steam blue #66c0f4 */
  position:absolute; inset:0; box-sizing:border-box; isolation:isolate;
  background:radial-gradient(ellipse at top left,#243f56,transparent 66%),#101b27;
  color:#d5e2ed; font-size:clamp(15px,min(1.32vw,2.15vh),36px);
  --dwb-title-inset:clamp(52px,6.8vh,140px);
  padding:var(--dwb-title-inset) 3.4vw clamp(48px,6.5vh,136px);
}
.dwb-backdrop { position:absolute; inset:0; overflow:hidden; pointer-events:none; z-index:-1; }
.dwb-backdrop img,.dwb-backdrop::after { position:absolute; inset:0; width:100%; height:100%; }
.dwb-backdrop img { object-fit:cover; object-position:center top; filter:blur(.65em) saturate(.35); transform:scale(1.05); }
.dwb-backdrop img:last-child { animation:dwb-reveal .5s ease-in-out; }
.dwb-backdrop::after { content:""; background:linear-gradient(#0c1b2bd9,#0b1928ed 56%,#101b27); }
.dwb-cinema .dwb-backdrop { display:none; }
/* Keep text readable throughout rapid LT/RT navigation. Leave focus targets still. */
@media (prefers-reduced-motion:no-preference) {
  .dwb-detail-page :is(.dwb-detail-name,.dwb-header-price,.dwb-copy-clip span,
    .dwb-detail-badges,.dwb-in-family,.dwb-hltb strong,.dwb-game-info dd) {
    animation:dwb-text-in .18s ease-out;
  }
}
@keyframes dwb-text-in { from { opacity:.72; } to { opacity:1; } }
@keyframes dwb-reveal { from { opacity:0; } to { opacity:1; } }
/* Keep title and tabs in separate layout boxes even when Steam styles Focusable. */
.dwb-detail-page .dwb-details {
  display:flex !important; flex-direction:column; width:100%; max-width:86em; height:100%; margin:auto;
  gap:.85em; padding:.55em 0; box-sizing:border-box; line-height:1.35;
}
.dwb-detail-layout,.dwb-detail-pane {
  display:flex; flex:1 1 0; min-height:0; min-width:0;
}
.dwb-detail-layout { flex-direction:column; gap:.55em; }
.dwb-detail-pane { flex-direction:column; gap:.85em; }
/* Match the overview's horizontal padding and reserved scrollbar width. */
.dwb-header-frame {
  flex:none; min-width:0; padding-inline:.29em; overflow:hidden;
  scrollbar-width:thin; scrollbar-gutter:stable;
}
.dwb-detail-info {
  /* Keep the same slots while the selected game's offers and artwork load. */
  --prices:13em; --stores:18em;
  display:grid !important; grid-template-columns:minmax(0,1fr) var(--prices) var(--stores);
  flex:none; align-items:center;
  gap:.7em; min-width:0; padding:.45em .65em; border-radius:.55em;
  border:1px solid rgba(var(--dwb-accent),.24);
  background:linear-gradient(120deg,rgba(var(--dwb-accent),.11),transparent),#101e2ce6;
}
.dwb-detail-badges:empty { display:none; }
.dwb-in-family {
  min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.dwb-synopsis.is-expanded .dwb-in-family { white-space:normal; overflow-wrap:anywhere; }
.dwb-details .dcc-overlay { display:none !important; }
.dwb-details button { min-width:0 !important; width:auto !important; padding:.48em .88em !important;
  font-size:1em !important; line-height:1.35 !important; min-height:2.35em !important; }
.dwb-detail-nav,.dwb-detail-tabs,.dwb-detail-actions,.dwb-deal-sort {
  display:flex !important; flex-direction:row; align-items:center; gap:.65em; min-width:0;
}
.dwb-detail-nav {
  container:game-title / inline-size; position:relative; height:2.7em; color:#bfd2e2;
}
.dwb-strip {
  display:flex; align-items:center; gap:.45em; width:100%; height:100%;
  min-width:0; font-size:.93em;
}

.dwb-strip > span { flex:none; text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; font-size:.9em; }
.dwb-details .dwb-strip > button { flex:none; white-space:nowrap; padding:.35em .5em !important; }
@container game-title (max-width:38em) {
  .dwb-strip > span { display:none; }
}
@container game-title (max-width:24em) {
  .dwb-details .dwb-strip > button svg { display:none; }
  .dwb-details .dwb-strip > button { padding-inline:.25em !important; font-size:.85em !important; }
}
@container game-title (max-width:14em) {
  .dwb-details .dwb-strip > button { display:none !important; }
  .dwb-strip-track { margin-inline:.4em; }
}
.dwb-strip-track {
  position:relative; flex:1; min-width:0; height:100%; max-height:4em;
  overflow:clip; overflow-clip-margin:.4em; clip-path:inset(-.4em -2px);
}
.dwb-strip-tile,.dwb-strip-selection {
  position:absolute; inset-block:0; margin-block:auto; max-height:100%;
}
.dwb-strip :is(.dwb-strip-tile,.dwb-strip-selection) {
  transition:left .22s cubic-bezier(.2,.75,.25,1);
}
.dwb-strip-selection {
  pointer-events:none; border-radius:.3em;
  box-shadow:0 0 0 2px rgb(var(--dwb-accent)),0 0 .8em rgba(var(--dwb-accent),.32);
}
.dwb-details .dwb-detail-nav button.dwb-hero {
  display:block; width:100% !important; height:100%; border:0 !important; padding:0 !important; min-height:0 !important;
  line-height:0 !important; border-radius:.3em; overflow:hidden; opacity:.58;
  transition:opacity .18s;
}
.dwb-strip-tile img { display:block; width:100%; height:100%; object-fit:contain; background:#101c29; }
.dwb-strip-tile > img { opacity:.58; border-radius:.3em; pointer-events:none; }
.dwb-details .dwb-detail-nav button.dwb-hero:is(:hover,:focus,.gpfocus,[aria-current=true]) { opacity:1; }
@media(max-width:720px) {
  .dwb-strip { gap:.3em; }
  .dwb-strip > span { display:none; }
}
.dwb-detail-nav svg { vertical-align:middle; font-size:.85em; }
.dwb-detail-name {
  min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  font-size:1.22em; font-weight:800; color:white; line-height:1.14;
}
.dwb-detail-badges { display:flex; align-items:center; flex-wrap:wrap; gap:.4em; font-size:.88em; }
.dwb-detail-badges > span {
  display:flex; align-items:center; gap:.36em; background:#0b1726aa; border-radius:.35em;
  padding:.24em .5em; line-height:1.25; color:#d9e6f1; white-space:nowrap;
}
.dwb-steam-score svg { width:1.15em; height:1.15em; }
.dwb-steam-score strong { font-size:1.1em; }
.dwb-steam-score small { border-left:1px solid #ffffff32; padding-left:.5em; color:#b4cada; font-size:.9em; }
.dwb-detail-badges .dwb-meta-score { padding-left:.18em; }
.dwb-meta-score strong { min-width:1.7em; text-align:center; border-radius:.22em; color:#101923; font-weight:800; line-height:1.4; }
@container summary (max-width:22em) {
  .dwb-steam-score small span { display:none; }
  .dwb-detail-badges { font-size:.82em; gap:.3em; }
  .dwb-detail-badges > span { padding-inline:.32em; gap:.28em; }
}
.dwb-detail-badges .dwb-early-access { background:#315a76; color:#def2ff; }
.dwb-in-family { font-size:.9em; color:#98d9ff; }
.dwb-in-family svg { vertical-align:middle; }
.dwb-detail-tabs { margin:.55em 0; flex:none; line-height:1.35; padding:0.29em 0; }
.dwb-detail-tabs > div { min-width:0; white-space:normal; overflow-wrap:anywhere; line-height:1.35;
  text-align:center; padding:0.64em 0; flex:1; background:#ffffff0b; color:#becddd;
  border-radius:0.29em; font-weight:600; cursor:pointer; }
.dwb-detail-tabs > .is-selected { background:rgba(var(--dwb-accent),.24); color:white; box-shadow:inset 0 0 0 1px rgba(var(--dwb-accent),.42); }
.dwb-details-content { flex:1 1 0; min-width:0; overscroll-behavior:contain; min-height:0; overflow-y:auto; padding:.29em; scrollbar-width:thin; scrollbar-color:#50708b transparent; scroll-padding:0.43em; scrollbar-gutter:stable; overflow-anchor:none; }
.dwb-kicker { font-size:0.86em; color:rgb(var(--dwb-accent)); text-transform:uppercase; font-weight:700; letter-spacing:.06em; }
/* Size 16:9 media from the actual space left by Steam chrome, header and footer.
   Reserve space for the controls and the first rows of game information. */
.dwb-showcase {
  --controls:3.25em;
  display:grid; grid-template-columns:minmax(0, 65fr) minmax(18em, 35fr);
  gap:.8em; align-items:stretch;
}
@media(min-width:721px) and (min-height:651px) {
  @supports (width:1cqh) {
    .dwb-detail-page:not(.dwb-cinema) .dwb-details-content:has(.dwb-overview) { container:overview / size; }
    @container overview (max-height: 28em) or ((max-width: 55em) and (max-height: 32em)) {
      .dwb-overview .dwb-synopsis { gap:.22em; }
    }
    .dwb-detail-page:not(.dwb-cinema) .dwb-showcase {
      grid-template-columns:minmax(0,min(68%, 100% - 19em, (100cqh - var(--controls) - 5.5em) * 16 / 9)) minmax(0,1fr);
    }
    .dwb-detail-page:not(.dwb-cinema) .dwb-price-panel {
      min-height:calc(100cqh - 3.8em);
    }
  }
}
.dwb-gallery,.dwb-synopsis { min-width:0; }
.dwb-screen,.dwb-media-loading { display:grid; place-items:center; position:relative; aspect-ratio:16/9;
  border-radius:.4em; overflow:hidden; background:#080f16; color:#c1d7ea; }
.dwb-screen { cursor:pointer; }
.dwb-screen video,.dwb-screen img,.dwb-media-loading img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
.dwb-media-loading { margin-bottom:var(--controls); }
.dwb-play { pointer-events:none; background:#0c182bd9; padding:.85em 1em; border-radius:.5em;
  z-index:1; font-weight:600; color:white; }
.dwb-play svg { display:block; font-size:1.5em; }
.dwb-media-controls,.dwb-deck-links { display:flex; gap:.45em; align-items:center; }
.dwb-media-controls { margin-top:.4em; height:2.1em; }
.dwb-detail-page:not(.dwb-cinema) :is(.dwb-gallery,.dwb-synopsis) {
  box-sizing:border-box; border:1px solid rgba(var(--dwb-accent),.24); border-radius:.55em;
  background:linear-gradient(145deg,rgba(var(--dwb-accent),.11),transparent),#101e2c;
}
.dwb-detail-page:not(.dwb-cinema) .dwb-gallery { padding:.4em; }
.dwb-detail-page:not(.dwb-cinema) .dwb-media-controls {
  margin-top:0; padding:0 .3em; height:var(--controls);
}
.dwb-details .dwb-media-controls button { flex:none; padding:.3em .42em !important; min-height:2em !important; }
.dwb-media-controls svg { vertical-align:middle; }
.dwb-media-strip {
  position:relative; flex:1; min-width:0; display:flex; align-items:center; gap:.35em;
  overflow-x:auto; scrollbar-width:none; padding:.32em;
}
.dwb-details .dwb-media-strip button.dwb-media-thumb {
  position:relative; width:4.1em !important; height:2.3em; border-radius:.25em;
  padding:0 !important; opacity:.68; overflow:hidden; line-height:0 !important;
}
.dwb-media-thumb img { width:100%; height:100%; object-fit:cover; }
.dwb-media-thumb svg { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); color:white; filter:drop-shadow(0 1px 3px black); }
.dwb-details .dwb-media-strip button.dwb-media-thumb:is([aria-current=true],:hover,:focus,.gpfocus) { opacity:1; }
.dwb-details .dwb-media-strip button.dwb-media-thumb[aria-current=true] { box-shadow:0 0 0 2px rgb(var(--dwb-accent)); }
.dwb-details :is(.dwb-strip,.dwb-media-controls) button:has(.dwb-bumper) {
  background:transparent !important; padding:.15em !important; min-height:0 !important;
}
.dwb-details button .dwb-bumper { display:block; font-size:.88em; }
.dwb-details button .dwb-bumper:first-child { border-radius:10px 4px 4px 4px; }
.dwb-details button[aria-label^="Next"] .dwb-bumper { border-radius:4px 10px 4px 4px; }
.dwb-details button:is(:focus,.gpfocus) .dwb-bumper { background:#fff; color:#142434; }
.dwb-synopsis {
  /* Let the player set the grid row height, even with expanded or late-loading text. */
  contain:size; container:summary / inline-size; min-height:0; overflow-y:auto; scrollbar-width:thin; scroll-padding:.5em;
  display:flex; flex-direction:column; padding:.75em; gap:.5em;
}
.dwb-synopsis > * { flex:none; }
.dwb-synopsis > .dwb-description {
  flex:1 0 0; min-height:2.8em; overflow:hidden; font-size:.94em; line-height:1.4;
  display:flex; flex-direction:column;
}
.dwb-synopsis.is-expanded > .dwb-description { flex:none; overflow:visible; }
.dwb-copy-clip { overflow:hidden; flex:none; }
.dwb-copy-clip span { display:block; overflow-wrap:anywhere; }
.dwb-about { width:fit-content; color:rgb(var(--dwb-accent)); font-weight:600; cursor:pointer; }
.dwb-review-spotlight {
  flex:0 1 auto; min-height:0; overflow:hidden; margin-top:auto;
  padding-top:.5em; border-top:1px solid rgba(255,255,255,.11); cursor:pointer;
}
.dwb-spotlight-slide {
  display:flex; flex-direction:column; gap:.26em;
  animation:dwb-spotlight-in .45s ease-out;
}
@keyframes dwb-spotlight-in { from { opacity:0; transform:translateY(3px); } to { opacity:1; transform:translateY(0); } }
.dwb-spotlight-head {
  display:flex; align-items:center; gap:.38em; font-size:.84em; color:#b8cde0;
  min-width:0; white-space:nowrap;
}
.dwb-spotlight-head svg { flex:none; font-size:.95em; }
.dwb-spotlight-verdict { display:inline-flex; align-items:center; gap:.3em; min-width:0; }
.dwb-spotlight-verdict[data-positive=true] { color:#66c0f4; }
.dwb-spotlight-verdict[data-positive=false] { color:#f08070; }
.dwb-spotlight-outlet { color:#eef5fb; overflow:hidden; text-overflow:ellipsis; }
.dwb-spotlight-mc { font-size:.88em; min-width:1.7em; padding:.06em .32em; line-height:1.25; }
.dwb-spotlight-head small { color:#90a9bf; overflow:hidden; text-overflow:ellipsis; }
.dwb-spotlight-dots { margin-left:auto; display:inline-flex; align-items:center; gap:.24em; flex:none; }
.dwb-spotlight-dots i { display:block; width:.32em; height:.32em; border-radius:50%; background:rgba(255,255,255,.26); }
.dwb-spotlight-dots i.is-active { background:rgb(var(--dwb-accent)); }
.dwb-spotlight-quote {
  margin:0; font-size:.88em; line-height:1.36; color:#cfe0ee; font-style:italic;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:var(--spotlight-lines, 2);
  overflow:hidden; overflow-wrap:anywhere;
}
.dwb-price-panel { min-height:56vh; }
.dwb-game-info {
  display:flex; gap:1em; align-items:start; margin-top:.5em; padding:.5em .75em;
  border-radius:.45em; background:#ffffff09; font-size:.9em; line-height:1.45;
}
.dwb-game-info dl {
  flex:1; display:grid; grid-template-columns:auto minmax(0,1fr); gap:.15em .65em;
  margin:0; min-width:0;
}
.dwb-game-info dl:first-child:not(:only-of-type) { flex:0 0 32%; }
.dwb-game-info dt { color:#9fb6ca; }
.dwb-game-info dd { margin:0; overflow-wrap:anywhere; color:#e4edf5; }
.dwb-tags,.dwb-features { display:flex; flex-wrap:wrap; gap:.15em .4em; }
.dwb-tags span { background:rgba(var(--dwb-accent),.14); color:rgb(var(--dwb-accent));
  border-radius:1em; padding:0 .55em; font-size:.94em; max-width:100%; box-sizing:border-box; }
.dwb-features span { margin-right:.35em; }
.dwb-features svg,.dwb-hltb svg { color:rgb(var(--dwb-accent)); vertical-align:-.08em; font-size:.86em; }
@media (prefers-reduced-motion:reduce) {
  .dwb-backdrop img:last-child, .dwb-spotlight-slide { animation:none; }
  .dwb-strip :is(.dwb-strip-tile,.dwb-strip-selection),.dwb-details .dwb-detail-nav button.dwb-hero { transition:none; }
}
.dwb-details .dwb-game-info button { flex:none; align-self:center; font-size:.92em !important; }
.dwb-overview .dwb-hltb {
  grid-template-columns:repeat(3,minmax(0,1fr)); padding:.55em .3em;
  margin:auto 0 0; row-gap:.5em; font-size:.82em; align-items:start;
}
.dwb-overview .dwb-hltb .dwb-kicker { grid-column:1/-1; padding-left:.5em; }
.dwb-overview .dwb-hltb > div:nth-child(2) { border:0; }
.dwb-overview .dwb-hltb > div { overflow-wrap:anywhere; }
.dwb-overview .dwb-hltb strong { font-size:1.18em; }
.dwb-deck-links { font-size:.85em; }
.dwb-details .dwb-deck-links button {
  flex:1; white-space:normal; overflow-wrap:anywhere; padding:.38em .5em !important;
  display:flex; align-items:center; justify-content:center; gap:.5em;
}
.dwb-deck-links svg { width:1.25em; height:1.25em; flex:none; }
.dwb-details .dwb-deck-links button:not(:focus,.gpfocus,:hover,:active) {
  box-shadow:inset 0 0 0 1px var(--status);
  background:color-mix(in srgb,var(--status) 17%,#111e2c) !important;
  color:color-mix(in srgb,var(--status) 50%,white) !important;
}
.dwb-details .dwb-deck-links button[aria-expanded=true] { outline:2px solid currentColor; }
.dwb-checks { padding:.7em; line-height:1.6; font-size:.9em; background:#172b3c; }
.dwb-header-price {
  display:grid; grid-template-columns:minmax(0,1fr) 5em; gap:.4em; align-items:center;
  font-variant-numeric:tabular-nums; white-space:nowrap; min-width:0; border-left:1px solid #ffffff24; padding-left:.65em;
}
.dwb-header-low,.dwb-header-discount {
  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:.1em;
  min-width:0; line-height:1.15;
}
.dwb-header-low { color:#bdd2e3; background:#ffffff0a; border-radius:.38em; padding:.24em; }
.dwb-header-low[data-low=record] { color:#ffda70; background:#ffda7017; }
.dwb-header-low[data-low=near] { color:#83e6bf; background:#53d7aa17; }
.dwb-header-low > span,.dwb-header-discount s { font-size:.8em; }
.dwb-header-low > span { font-weight:600; }
.dwb-header-discount s { color:#afc6db; }
.dwb-header-low > *,.dwb-header-discount s { max-width:100%; overflow:hidden; text-overflow:ellipsis; }
.dwb-header-saving {
  padding:.1em .36em; border-radius:.2em; background:#4c6b22; color:#beee11;
  font-size:.95em; font-weight:800;
}
.dwb-history .dwb-comparison { margin-top:1em; }
@media(max-width:720px) {
  .dwb-showcase { grid-template-columns:minmax(0,1fr); grid-auto-rows:1fr; }
}
.dwb-detail-page.dwb-cinema { background:#05090e; padding:0; }
.dwb-cinema .dwb-details { max-width:none; }
.dwb-detail-page.dwb-cinema :is(.dwb-header-frame,.dwb-detail-nav,.dwb-detail-info,.dwb-detail-tabs,.dwb-detail-actions,
  .dwb-game-info,.dwb-synopsis,.dwb-hltb,.dwb-deck-links,.dwb-checks,.dwb-price-panel) { display:none !important; }
.dwb-cinema :is(.dwb-detail-layout,.dwb-detail-pane,.dwb-details-content,.dwb-overview,.dwb-showcase,.dwb-gallery) {
  display:flex; flex-direction:column; flex:1; min-height:0; }
.dwb-cinema .dwb-showcase { align-items:stretch; }
.dwb-cinema .dwb-screen { aspect-ratio:auto; flex:1; }
.dwb-cinema .dwb-media-controls { padding:0 2em max(45px,5vh); }
.dwb-comparison { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0.71em; }
.dwb-comparison section { background:#09162399; padding:0.93em 1.14em; min-width:0; border-radius:.5em;
  overflow-wrap:anywhere; line-height:1.4; }
.dwb-best-price { display:flex; gap:0.71em; align-items:center; margin:0.43em 0; flex-wrap:wrap; }
.dwb-best-price strong { font-size:2.07em; line-height:1.2; color:white; }
.dwb-best-price b,.dwb-cheapest { background:#405f1e; color:#c5fa76; padding:0.21em .5em; border-radius:0.29em; }
.dwb-best-price s,.dwb-comparison small { color:#aabfce; }
.dwb-comparison dl { display:grid; grid-template-columns:auto auto; gap:0.21em; margin:0.43em 0; }
.dwb-comparison dd { margin:0; color:white; font-weight:700; text-align:right; }
.dwb-range { height:0.36em; border-radius:0.36em; background:linear-gradient(90deg,#98d672,#5a9dc9,#50647c);
  position:relative; margin:1em 0.43em 0.57em; }
.dwb-range i { position:absolute; width:0.79em; height:0.79em; transform:translate(-50%,-0.21em);
  background:white; box-shadow:0 0 0 2px #182b3d; border-radius:50%; }
.dwb-scale { display:flex; justify-content:space-between; font-size:0.86em; margin-bottom:2px; }
.dwb-hltb { display:grid; grid-template-columns:1.1fr repeat(3,1fr); padding:0.71em 1.14em; background:#ffffff09;
  margin:0.71em 0; align-items:center; font-size:0.93em; border-radius:0.43em; }
.dwb-hltb > div:not(:first-child) { text-align:center; border-left:1px solid #ffffff21; }
.dwb-hltb strong { display:block; font-size:1.29em; color:white; margin-top:2px; }
.dwb-details .dwb-detail-actions {
  display:grid !important; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.45em; font-size:.94em;
}
.dwb-details .dwb-detail-actions button {
  display:flex; align-items:center; justify-content:center; gap:.5em; width:100% !important; height:2.9em;
  margin:0 !important; padding:.2em .45em !important; box-sizing:border-box; transform:none !important;
}
.dwb-details .dwb-detail-actions .dwb-best-store {
  background:linear-gradient(110deg,#365d29,#254128) !important; color:#dcffac !important;
  box-shadow:inset 0 0 0 1px #a4de68; border-radius:.3em;
}
.dwb-detail-actions .dwb-best-store strong::before { content:"✓ "; }
.dwb-details .dwb-detail-actions .dwb-best-store:is(:focus,.gpfocus,:hover) {
  background:#dcffac !important; color:#122610 !important;
}
.dwb-detail-actions button:only-child { grid-column:1/-1; }
.dwb-detail-actions button svg { flex:none; }
.dwb-detail-actions button > span,.dwb-unlinked-offer {
  display:flex; flex-direction:column; min-width:0; text-align:left; line-height:1.14; gap:.08em;
}
.dwb-unlinked-offer { text-align:center; }
.dwb-detail-actions :is(small,strong) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dwb-detail-actions small { font-size:.8em; }
.dwb-detail-actions strong { font-size:1.08em; font-variant-numeric:tabular-nums; }
@media(max-width:980px) {
  .dwb-detail-info { --prices:11.5em; --stores:14em; gap:.45em; padding:.35em .45em; }
  .dwb-detail-info .dwb-header-price { font-size:.92em; padding-left:.45em; }
  .dwb-details .dwb-detail-actions button { padding-inline:.3em !important; }
  .dwb-detail-actions button svg { display:none; }
}
@media(max-width:800px) {
  .dwb-detail-info { --prices:10.8em; --stores:12em; }
  .dwb-detail-info .dwb-header-price { padding-left:0; border:none; grid-template-columns:minmax(0,1fr) 4.25em; }
}
@media(max-width:600px) {
  .dwb-detail-info { grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); }
  .dwb-detail-nav { grid-column:1/-1; }
}
@media(max-width:440px) {
  .dwb-synopsis .dwb-detail-name { font-size:1em; }
  .dwb-synopsis .dwb-hltb { padding-block:.3em; }
  .dwb-detail-info .dwb-header-price { font-size:.84em; }
}
.dwb-deal-sort { justify-content:space-between; color:#acc5d9; font-size:0.93em; }
.dwb-deal-sort button { flex:none; }
.dwb-retail-row { display:grid; align-items:center; grid-template-columns:1.6fr 1.35fr .75fr 1fr .8fr;
  gap:0.86em; padding:0.71em 0.86em; overflow-wrap:anywhere; }
.dwb-retail-row:not(.dwb-kicker) { background:#ffffff09; border-radius:0.36em; margin-bottom:0.36em; cursor:pointer; }
.dwb-store { display:flex; align-items:center; min-width:0; gap:0.29em; }
.dwb-store > span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dwb-store > :not(span) { flex:none; }
.dwb-retail-row svg { margin-right:0.36em; vertical-align:middle; }
.dwb-retail-row small { display:block; color:#a9cee7; }
.dwb-retail-row b { color:#bcf47a; }
.dwb-cheapest { margin-left:0.43em; font-size:0.79em; }
.dwb-details .dwb-highlight,.dwb-details :is(.dwb-detail-tab,.dwb-about,.dwb-retail-row,.dwb-review-card).gpfocus {
  background-color:#395e7d; color:white; outline:2px solid white; border-radius:0.29em;
}
.dwb-reviews-panel { display:flex; flex-direction:column; gap:.6em; font-size:.93em; color:#d5e2ed; }
.dwb-review-summary { display:flex; flex-wrap:wrap; align-items:center; gap:.5em .75em; padding:.55em .8em;
  background:#ffffff0a; border-radius:.45em; }
.dwb-review-summary small { color:#a8c1d4; }
.dwb-review-controls { display:flex !important; flex-wrap:wrap; align-items:center; gap:.4em; }
.dwb-review-controls button[aria-pressed=true] { background:rgba(var(--dwb-accent),.26) !important; color:white !important;
  box-shadow:inset 0 0 0 1px rgba(var(--dwb-accent),.55); }
.dwb-review-list { display:flex; flex-direction:column; gap:.55em; }
.dwb-review-card { background:#0c1926c4; border:1px solid #ffffff14; border-radius:.48em;
  padding:.72em .9em; display:flex; flex-direction:column; gap:.45em; }
.dwb-review-card[data-interactive=true] { cursor:pointer; }
.dwb-review-head { display:flex; flex-wrap:wrap; align-items:center; gap:.4em .65em; line-height:1.25; }
.dwb-review-verdict { display:inline-flex; align-items:center; gap:.38em; }
.dwb-review-verdict[data-positive=true] { color:#66c0f4; }
.dwb-review-verdict[data-positive=false] { color:#f08070; }
.dwb-review-source { color:white; font-size:1.02em; }
.dwb-review-hours { color:#9fb7cb; font-size:.88em; }
.dwb-review-tag { font-size:.78em; font-weight:700; padding:.14em .48em; border-radius:999px;
  background:rgba(var(--dwb-accent),.18); color:#b9e2ff; }
.dwb-review-date { margin-left:auto; color:#9eb5c8; font-size:.86em; white-space:nowrap; }
.dwb-review-body { white-space:pre-line; overflow-wrap:anywhere; line-height:1.48; color:#e2ecf4; }
.dwb-review-body.is-spoiler { color:#a8c0d4; font-style:italic; }
.dwb-review-foot { display:flex; justify-content:space-between; align-items:center; gap:.6em;
  font-size:.84em; color:#9bb6cc; padding-top:.15em; }
.dwb-review-more { color:rgb(var(--dwb-accent)); font-weight:600; }
.dwb-review-status { color:#b2c7d9; padding:.4em 0; }
.dwb-mc-pill { display:inline-flex; align-items:center; justify-content:center; min-width:2em;
  padding:.12em .4em; border-radius:.26em; color:#101923; font-weight:800; line-height:1.35;
  font-variant-numeric:tabular-nums; }


.dwb-history { font-size:.92em; color:#c6d5e1; }
.dwb-history-summary { display:flex; align-items:center; gap:.75em; }
.dwb-history-summary strong:first-child { flex:1; min-width:0; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
.dwb-history-controls { display:flex; gap:.4em; margin:.65em 0; flex-wrap:wrap; }
.dwb-history-controls button { padding:.35em .6em !important; }
.dwb-history-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:.5em; margin:.65em 0; }
.dwb-history-stats > div { background:#ffffff0c; border-radius:.4em; padding:.6em; overflow-wrap:anywhere; }
.dwb-history-stats strong { display:block; font-size:1.24em; margin:.2em 0; color:white; }
.dwb-history-legend { display:flex; flex-wrap:wrap; gap:.2em 1em; margin-bottom:.5em; }
.dwb-deal-sort span { min-width:0; overflow-wrap:anywhere; }
@media(min-aspect-ratio:17/10) and (min-width:1101px) {
  .dwb-history > svg { max-width:96vh; margin-inline:auto; }
}

@media(max-width:1100px), (max-height:680px) {
  .dwb-detail-page { padding-inline:2.6vw; }
  .dwb-detail-page .dwb-details,.dwb-detail-pane,.dwb-detail-layout { gap:.45em; }
  .dwb-detail-tabs > div { padding:.43em 0; }
}
@media(max-width:1100px) {
  .dwb-detail-name { font-size:1.24em; }
}
@media(min-width:721px) {
  .dwb-detail-page:not(.dwb-cinema) .dwb-details { padding:.3em 0; gap:.45em; }
  .dwb-detail-pane { gap:.4em; }
  .dwb-detail-layout { gap:.25em; }
  .dwb-detail-tabs > div { padding:.39em 0; }
}

@media(max-height:760px), (max-width:980px) {
  .dwb-synopsis { gap:.32em; padding:.5em; }
}
@media(min-width:1101px) and (min-height:636px) {
  .dwb-history-controls { margin:.45em 0; }
  .dwb-history-stats { margin:.45em 0; }
  .dwb-history-stats > div { padding:.42em .6em; }
  .dwb-history-stats strong { margin:0; }
}
@media(max-width:850px) {
  .dwb-game-info { flex-direction:column; gap:.3em; }
  .dwb-game-info dl { width:100%; grid-template-columns:7.5em minmax(0,1fr); }
  .dwb-details .dwb-game-info button { align-self:flex-end; }
  .dwb-history-summary { flex-wrap:wrap; gap:.3em .75em; }
  .dwb-history-summary strong:first-child { flex-basis:100%; }
}
@media(max-width:720px) {
  .dwb-detail-page { font-size:14px; }
  .dwb-comparison { grid-template-columns:minmax(0,1fr); }
  .dwb-history-stats { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .dwb-detail-tabs,.dwb-detail-nav,.dwb-detail-actions { gap:.32em; }
  .dwb-detail-tabs { font-size:.91em; }
  .dwb-details button { padding-inline:.48em !important; }
  .dwb-retail-row { grid-template-columns:minmax(0,1fr) auto auto; gap:.2em .7em; }
  .dwb-retail-row.dwb-kicker { display:none; }
  .dwb-platform { grid-row:2; grid-column:1/3; color:#b6c8d9; }
  .dwb-ends { grid-row:2; grid-column:3; text-align:right; }
  .dwb-ends { color:#ffcc83; }
  .dwb-hltb { grid-template-columns:repeat(3,1fr); }
  .dwb-hltb .dwb-kicker { grid-column:1/-1; margin-bottom:.6em; }
  .dwb-hltb > div:nth-child(2) { border:0; }
}
@media(max-width:560px), (max-height:540px) {
  .dwb-synopsis { padding:.35em; gap:.18em; }
  .dwb-synopsis .dwb-hltb .dwb-kicker { margin-bottom:0; }
  .dwb-detail-info { gap:.45em; }
  .dwb-detail-name { font-size:1.1em; }
  .dwb-detail-nav,.dwb-detail-actions { font-size:.9em; }
  .dwb-detail-nav svg { display:none; }
}
@media(max-height:635px), (max-width:1100px) and (max-height:650px) {
  .dwb-details { overflow-y:auto; scroll-padding:1em 0; }
  .dwb-detail-layout,.dwb-detail-pane,.dwb-details-content { flex:1 0 auto; }
  .dwb-details-content { overflow:visible; }
  .dwb-header-frame { scrollbar-gutter:auto; }
}
`;
