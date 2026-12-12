export const DETAIL_CSS = `
.dwb-detail-modal {
  width:min(1000px,94vw) !important; max-width:94vw !important; max-height:92vh !important;
  padding:0 !important; box-sizing:border-box !important; overflow:hidden !important;
}
.dwb-detail-modal [class*="DialogContent_InnerWidth"] { width:100% !important; max-width:none !important; }
.dwb-details {
  display:flex; flex-direction:column; height:min(700px,88vh); padding:14px 24px 18px;
  background:linear-gradient(125deg,#21394c,#172432 48%,#111b26);
  color:#d5e2ed; font-size:14px; gap:10px; box-sizing:border-box;
}
.dwb-details .dcc-overlay { display:none !important; }
.dwb-details button { min-width:0 !important; width:auto !important; padding:6px 14px !important;
  font-size:14px !important; line-height:1.45 !important; min-height:30px !important; }
.dwb-detail-nav,.dwb-detail-tabs,.dwb-detail-actions,.dwb-deal-sort {
  display:flex; align-items:center; gap:10px; flex:none;
}
.dwb-detail-nav { color:#bfd2e2; font-size:13px; }
.dwb-detail-nav span { font-variant-numeric:tabular-nums; }
.dwb-detail-nav button:last-child { margin-left:auto !important; }
.dwb-detail-nav svg { vertical-align:middle; font-size:11px; }
.dwb-details header { display:flex; gap:20px; align-items:center; flex:none; }
.dwb-details header img { width:27%; max-height:16vh; aspect-ratio:460/215; object-fit:cover;
  border-radius:6px; background:#101924; flex:none; }
.dwb-details header > div { min-width:0; }
.dwb-detail-name { font-size:23px; font-weight:800; color:white; line-height:1.14;
  display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.dwb-byline { margin:4px 0 7px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#b6c8d9; }
.dwb-detail-badges { display:flex; align-items:center; flex-wrap:wrap; gap:5px 14px; }
.dwb-detail-badges span,.dwb-in-family { display:flex; align-items:center; gap:5px; font-size:13px; font-weight:600; }
.dwb-in-family { margin-top:6px; color:#98d9ff; }
.dwb-detail-tabs { padding:4px 0; }
.dwb-detail-tabs > span { font-size:12px; font-weight:bold; border:1px solid #9cabb8; border-radius:5px; padding:2px 7px; }
.dwb-detail-tabs > div { text-align:center; padding:9px 0; flex:1; background:#ffffff0b; color:#becddd;
  border-radius:4px; font-weight:600; cursor:pointer; }
.dwb-detail-tabs > .is-selected { background:#375978; color:white; }
.dwb-details-content { flex:1; min-height:0; overflow-y:auto; padding:4px; margin:0 -4px; scroll-padding:6px; }
.dwb-kicker { font-size:12px; color:#a8c6dc; text-transform:uppercase; font-weight:700; letter-spacing:0.8px; }
.dwb-comparison { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.dwb-comparison section { background:#09162399; padding:13px 16px; min-width:0; border-radius:7px;
  overflow-wrap:anywhere; line-height:1.4; }
.dwb-best-price { display:flex; gap:10px; align-items:center; margin:6px 0; flex-wrap:wrap; }
.dwb-best-price strong { font-size:29px; line-height:1.2; color:white; }
.dwb-best-price b,.dwb-cheapest { background:#405f1e; color:#c5fa76; padding:3px 7px; border-radius:4px; }
.dwb-best-price s,.dwb-comparison small { color:#aabfce; }
.dwb-comparison dl { display:grid; grid-template-columns:auto auto; gap:3px; margin:6px 0; }
.dwb-comparison dd { margin:0; color:white; font-weight:700; text-align:right; }
.dwb-range { height:5px; border-radius:5px; background:linear-gradient(90deg,#98d672,#5a9dc9,#50647c);
  position:relative; margin:14px 6px 8px; }
.dwb-range i { position:absolute; width:11px; height:11px; transform:translate(-50%,-3px);
  background:white; box-shadow:0 0 0 2px #182b3d; border-radius:50%; }
.dwb-scale { display:flex; justify-content:space-between; font-size:12px; margin-bottom:2px; }
.dwb-hltb { display:grid; grid-template-columns:1.1fr repeat(3,1fr); padding:10px 16px; background:#ffffff09;
  margin:10px 0; align-items:center; font-size:13px; border-radius:6px; }
.dwb-hltb > div:not(:first-child) { text-align:center; border-left:1px solid #ffffff21; }
.dwb-hltb strong { display:block; font-size:18px; color:white; margin-top:2px; }
.dwb-about { display:flex; gap:12px; padding:7px; font-size:14px; line-height:1.4; cursor:pointer; }
.dwb-about .clamped { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.dwb-about b { color:#92cdf7; }
.dwb-detail-actions { padding-top:10px; border-top:1px solid #ffffff24; }
.dwb-detail-actions button { flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dwb-deal-sort { justify-content:space-between; color:#acc5d9; font-size:13px; }
.dwb-deal-sort button { flex:none; }
.dwb-retail-row { display:grid; align-items:center; grid-template-columns:1.6fr 1.35fr .75fr 1fr .8fr;
  gap:12px; padding:10px 12px; overflow-wrap:anywhere; }
.dwb-retail-row:not(.dwb-kicker) { background:#ffffff09; border-radius:5px; margin-bottom:5px; cursor:pointer; }
.dwb-store { display:flex; align-items:center; min-width:0; gap:4px; }
.dwb-store > span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dwb-store > :not(span) { flex:none; }
.dwb-retail-row svg { margin-right:5px; vertical-align:middle; }
.dwb-retail-row small { display:block; color:#a9cee7; }
.dwb-retail-row b { color:#bcf47a; }
.dwb-cheapest { margin-left:6px; font-size:11px; }
.dwb-details .dwb-highlight,.dwb-details .gpfocus:not(button) {
  background-color:#395e7d; color:white; outline:2px solid white; border-radius:4px;
}
@media(max-height:700px) {
  .dwb-details { padding:10px 16px; gap:6px; }
  .dwb-details header img { width:20%; }
  .dwb-detail-name { font-size:18px; }
  .dwb-comparison section { padding:8px; }
}
`;
