export const DETAIL_CSS = `

.dwb-detail-page {
  position:absolute; inset:0; box-sizing:border-box;
  background:radial-gradient(ellipse at top left,#243f56,transparent 66%),#101b27;
  color:#d5e2ed; font-size:clamp(15px,min(1.32vw,2.15vh),36px);
  padding:clamp(52px,6.8vh,140px) 3.4vw clamp(48px,6.5vh,136px);
}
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
.dwb-detail-info {
  display:flex; flex:none; align-items:center; gap:1em; min-width:0; padding:0 .3em;
}
.dwb-detail-copy {
  min-width:0; flex:1; display:grid; align-items:center; gap:.2em .75em;
  grid-template-columns:fit-content(43%) minmax(0,1fr) fit-content(42%);
  grid-template-rows:auto 1.35em auto;
}
.dwb-heading { display:contents; }
.dwb-heading > span,.dwb-in-family,.dwb-offer-summary {
  min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.dwb-heading > span { grid-row:2; color:#b6c8d9; font-size:.93em; }
.dwb-heading > .dwb-release { grid-column:2; }
.dwb-heading > .dwb-release:only-of-type { grid-column:1/3; }
.dwb-heading > span + span::before { content:"·"; margin-right:.75em; }
.dwb-details .dcc-overlay { display:none !important; }
.dwb-details button { min-width:0 !important; width:auto !important; padding:.48em .88em !important;
  font-size:1em !important; line-height:1.35 !important; min-height:2.35em !important; }
.dwb-detail-nav,.dwb-detail-tabs,.dwb-detail-actions,.dwb-deal-sort {
  display:flex !important; flex-direction:row; align-items:center; gap:.65em; min-width:0;
}
.dwb-detail-nav { flex:none; color:#bfd2e2; font-size:.93em; border-bottom:1px solid #ffffff24; padding-bottom:.7em; }
.dwb-detail-nav > span { font-variant-numeric:tabular-nums; min-width:11ch; }
.dwb-detail-nav { justify-content:center; }
.dwb-detail-nav > :not(.dwb-hero) { flex:none; white-space:nowrap; }
.dwb-details .dwb-detail-nav button.dwb-hero {
  flex:0 1 8em; padding:0 !important; min-height:0 !important; line-height:0 !important;
  border-radius:.3em; overflow:hidden; opacity:.58; transition:opacity .14s;
}
.dwb-hero img { display:block; width:100%; aspect-ratio:460/215; object-fit:cover; }
.dwb-details .dwb-detail-nav button.dwb-hero:is(:hover,:focus,.gpfocus,[aria-current=true]) { opacity:1; }
.dwb-details .dwb-detail-nav button.dwb-hero[aria-current=true] { box-shadow:0 0 0 2px #79d0ff; }
@media(max-width:720px) {
  .dwb-detail-nav > span { display:none; }
  .dwb-details .dwb-detail-nav button.dwb-hero { flex-basis:6em; }
}
.dwb-detail-nav svg { vertical-align:middle; font-size:.85em; }
.dwb-detail-name {
  grid-column:1/-1; grid-row:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  font-size:1.32em; font-weight:800; color:white; line-height:1.14;
}
.dwb-detail-badges span svg { width:1.2em; height:1.2em; }
.dwb-detail-badges { grid-column:1/-1; grid-row:3; display:flex; align-items:center; flex-wrap:wrap; gap:.22em .85em; }
.dwb-detail-badges span { display:flex; align-items:center; gap:.36em; font-size:.93em; font-weight:600; }
.dwb-in-family { grid-column:3; grid-row:2; font-size:.9em; color:#98d9ff; }
.dwb-in-family svg { vertical-align:middle; }
.dwb-detail-tabs { flex:none; line-height:1.35; padding:0.29em 0; }
.dwb-details .dwb-detail-tabs button { flex:none; padding:.25em .6em !important; font-size:.86em !important; }
.dwb-detail-tabs > div { min-width:0; white-space:normal; overflow-wrap:anywhere; line-height:1.35;
  text-align:center; padding:0.64em 0; flex:1; background:#ffffff0b; color:#becddd;
  border-radius:0.29em; font-weight:600; cursor:pointer; }
.dwb-detail-tabs > .is-selected { background:#375978; color:white; }
.dwb-details-content { flex:1 1 0; min-width:0; overscroll-behavior:contain; min-height:0; overflow-y:auto; padding:.29em; scrollbar-width:thin; scrollbar-color:#50708b transparent; scroll-padding:0.43em; scrollbar-gutter:stable; overflow-anchor:none; }
.dwb-kicker { font-size:0.86em; color:#a8c6dc; text-transform:uppercase; font-weight:700; letter-spacing:.06em; }
/* Size 16:9 media from the actual space left by Steam chrome, header and footer.
   Reserve the control row even while the trailer is loading. */
.dwb-showcase {
  --controls:2.6em;
  display:grid; grid-template-columns:minmax(0, 65fr) minmax(18em, 35fr);
  gap:1em; align-items:start;
}
@media(min-width:721px) and (min-height:651px) {
  @supports (width:1cqh) {
    .dwb-detail-page:not(.dwb-cinema) .dwb-details-content:has(.dwb-overview) { container:overview / size; }
    @container overview (max-height: 22em) {
      .dwb-overview .dwb-synopsis .dwb-about .clamped { -webkit-line-clamp:3; }
      .dwb-overview .dwb-synopsis:not(.is-expanded) :is(.dwb-tags,.dwb-features) { -webkit-line-clamp:1; }
    }
    .dwb-detail-page:not(.dwb-cinema) .dwb-showcase {
      grid-template-columns:minmax(0,min(68%, 100% - 19em, (100cqh - var(--controls)) * 16 / 9)) minmax(0,1fr);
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
.dwb-detail-page:not(.dwb-cinema) .dwb-gallery:has(.dwb-screen) {
  border-radius:.4em; background:#0b1621;
}
.dwb-detail-page:not(.dwb-cinema) .dwb-screen { border-radius:.4em .4em 0 0; }
.dwb-detail-page:not(.dwb-cinema) .dwb-media-controls {
  margin-top:0; padding:0 .3em; height:var(--controls);
}
.dwb-media-controls > span { flex:1; min-width:0; white-space:nowrap;
  overflow:hidden; text-overflow:ellipsis; font-size:.88em; }
.dwb-details .dwb-media-controls button { flex:none; padding:.35em .65em !important; min-height:2em !important; }
.dwb-media-controls svg { vertical-align:middle; }
.dwb-synopsis .dwb-about { padding:.15em; display:block; font-size:.94em; }
.dwb-synopsis {
  display:flex; flex-direction:column; box-sizing:border-box;
  background:linear-gradient(145deg,#20374b,#122333);
  border-radius:.4em; padding:.8em; gap:.62em;
}
.dwb-about .dwb-kicker { margin-bottom:.5em; }
.dwb-synopsis .dwb-about .clamped { -webkit-line-clamp:5; }
.dwb-synopsis .dwb-about b { display:block; margin-top:.2em; font-size:.9em; }
.dwb-tags,.dwb-features { font-size:.86em; line-height:1.4; overflow-wrap:anywhere; color:#a6d9fb; }
.dwb-features { color:#b8cbd8; }
.dwb-synopsis:not(.is-expanded) :is(.dwb-tags,.dwb-features) {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;
}
.dwb-overview .dwb-hltb {
  grid-template-columns:repeat(3,minmax(0,1fr)); padding:.55em .3em;
  margin:0; row-gap:.5em; font-size:.82em; align-items:start;
}
.dwb-overview .dwb-hltb .dwb-kicker { grid-column:1/-1; padding-left:.5em; }
.dwb-overview .dwb-hltb > div:nth-child(2) { border:0; }
.dwb-overview .dwb-hltb > div { overflow-wrap:anywhere; }
.dwb-overview .dwb-hltb strong { font-size:1.18em; }
.dwb-deck-links { font-size:.85em; }
.dwb-details .dwb-deck-links button { flex:1; white-space:normal; overflow-wrap:anywhere; padding:.38em .5em !important; }
.dwb-checks { padding:.7em; line-height:1.6; font-size:.9em; background:#172b3c; }
.dwb-header-price {
  flex:none; width:14em; text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap;
  border-left:1px solid #ffffff24; padding-left:1em;
}
.dwb-header-price strong { color:#c5fa76; font-size:1.4em; }
.dwb-header-price s { color:#a9bbc9; margin-left:.55em; }
.dwb-header-price span { font-size:.89em; color:#afc6db; }
.dwb-header-price b { color:#e4eff9; margin-left:.2em; }
.dwb-history .dwb-comparison { margin-top:1em; }
@media(max-width:720px) {
  .dwb-showcase { grid-template-columns:minmax(0,1fr); }
}
.dwb-detail-page.dwb-cinema { background:#05090e; padding:0; }
.dwb-cinema .dwb-details { max-width:none; }
.dwb-detail-page.dwb-cinema :is(.dwb-detail-nav,.dwb-detail-info,.dwb-detail-tabs,.dwb-detail-actions,
  .dwb-synopsis,.dwb-hltb,.dwb-deck-links,.dwb-checks) { display:none !important; }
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
.dwb-about { display:flex; gap:0.86em; padding:.5em; font-size:1em; line-height:1.4; cursor:pointer; }
.dwb-about .clamped { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.dwb-about b { color:#92cdf7; }
.dwb-details .dwb-detail-actions {
  display:grid !important; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr);
  flex:none; padding:.7em .3em .3em; border-top:1px solid #ffffff24;
}
.dwb-offer-summary { color:#bfd2e2; padding-inline:.6em; font-weight:600; }
.dwb-details .dwb-detail-actions button {
  width:100% !important; max-width:100% !important; box-sizing:border-box; margin:0 !important;
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis; transform:none !important;
}
.dwb-detail-actions button > span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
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
.dwb-details .dwb-highlight,.dwb-details :is(.dwb-detail-tab,.dwb-about,.dwb-retail-row).gpfocus {
  background-color:#395e7d; color:white; outline:2px solid white; border-radius:0.29em;
}


.dwb-history { font-size:.92em; color:#c6d5e1; }
.dwb-history-summary { display:flex; align-items:center; gap:.75em; }
.dwb-history-summary strong:first-child { flex:1; min-width:0; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
.dwb-history-controls { display:flex; gap:.4em; margin:.65em 0; flex-wrap:wrap; }
.dwb-history-controls button { padding:.35em .6em !important; }
.dwb-history-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:.5em; margin:.65em 0; }
.dwb-history-stats > div { background:#ffffff0c; border-radius:.4em; padding:.6em; overflow-wrap:anywhere; }
.dwb-history-stats strong { display:block; font-size:1.24em; margin:.2em 0; color:white; }
.dwb-history-legend { display:flex; flex-wrap:wrap; gap:.2em 1em; margin-bottom:.5em; }
.dwb-about span,.dwb-deal-sort span { min-width:0; overflow-wrap:anywhere; }
.dwb-about b { flex:none; }
@media(min-aspect-ratio:17/10) and (min-width:1101px) {
  .dwb-history > svg { max-width:96vh; margin-inline:auto; }
}

@media(max-width:1100px), (max-height:680px) {
  .dwb-detail-page { padding-inline:2.6vw; }
  .dwb-detail-page .dwb-details,.dwb-detail-pane,.dwb-detail-layout { gap:.45em; }
  .dwb-detail-nav { padding-bottom:.3em; }
  .dwb-detail-tabs > div { padding:.43em 0; }
  .dwb-details .dwb-detail-actions { padding-top:.45em; }
}
@media(max-width:1100px) {
  .dwb-detail-badges { min-height:2.95em; align-content:start; font-size:.92em; }
  .dwb-detail-name { font-size:1.24em; }
  .dwb-header-price { width:12em; }
}
@media(max-width:980px) {
  .dwb-detail-name { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2;
    white-space:normal; overflow-wrap:anywhere; height:2.28em; }
}
@media(min-width:721px) {
  .dwb-detail-page:not(.dwb-cinema) .dwb-details { padding:.3em 0; gap:.45em; }
  .dwb-detail-pane,.dwb-detail-layout { gap:.4em; }
  .dwb-detail-nav { padding-bottom:.38em; }
  .dwb-details .dwb-detail-nav button.dwb-hero { flex-basis:6.4em; }
  .dwb-detail-tabs > div { padding:.39em 0; }
  .dwb-details .dwb-detail-actions { padding-top:.45em; }
}
@media(min-width:981px) {
  .dwb-detail-copy { grid-template-columns:minmax(0,1fr) fit-content(32%); grid-template-rows:auto auto; }
  .dwb-heading { grid-column:1/-1; display:flex; align-items:baseline; min-width:0; gap:.7em; }
  .dwb-detail-name { flex:0 1 auto; min-width:0; }
  .dwb-heading > span { flex:0 1 auto; max-width:28%; }
  .dwb-heading > .dwb-release { flex-shrink:0; }
  .dwb-detail-badges { grid-row:2; min-height:0; }
  .dwb-detail-badges:has(+ .dwb-in-family) { grid-column:1; }
  .dwb-in-family { grid-column:2; }
}
@media(max-height:760px), (max-width:980px) {
  .dwb-synopsis { gap:.4em; padding:.55em; }
  .dwb-synopsis .dwb-about .clamped { -webkit-line-clamp:4; }
}
@media(min-width:1101px) and (min-height:636px) {
  .dwb-history-controls { margin:.45em 0; }
  .dwb-history-stats { margin:.45em 0; }
  .dwb-history-stats > div { padding:.42em .6em; }
  .dwb-history-stats strong { margin:0; }
}
@media(max-width:850px) {
  .dwb-history-summary { flex-wrap:wrap; gap:.3em .75em; }
  .dwb-history-summary strong:first-child { flex-basis:100%; }
}
@media(max-width:720px) {
  .dwb-detail-page { font-size:14px; }
  .dwb-detail-copy { grid-template-columns:fit-content(53%) minmax(0,1fr); grid-template-rows:auto 1.35em auto 1.25em; }
  .dwb-in-family { grid-row:4; grid-column:1/-1; }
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
  .dwb-detail-info { flex-direction:column; align-items:stretch; gap:.3em; }
  .dwb-header-price { display:flex; width:auto; flex-wrap:wrap; align-items:baseline; gap:.2em 1em; padding:0; border:none; }
  .dwb-detail-nav,.dwb-detail-actions { font-size:.9em; }
  .dwb-detail-nav svg { display:none; }
}
@media(max-width:560px) {
  .dwb-details .dwb-detail-actions { grid-auto-flow:row; grid-template-columns:minmax(0,1fr); }
}
@media(max-height:635px), (max-width:1100px) and (max-height:650px) {
  .dwb-details { overflow-y:auto; scroll-padding:1em 0; }
  .dwb-detail-layout,.dwb-detail-pane,.dwb-details-content { flex:1 0 auto; }
  .dwb-details-content { overflow:visible; }
  /* Keep the actions after the final offer when the whole page scrolls. */
  .dwb-details .dwb-detail-actions { position:static; }
}
`;
