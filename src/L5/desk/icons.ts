export const $=(id:string)=>document.getElementById(id)!, E=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
function paths():Record<string,string>{return {
 dropper:'M14 7l4-4a2.1 2.1 0 013 3l-4 4m-5-5 7 7M13 7l-9 9-1 5 5-1 9-9M8 14h5',
 palette:'M12 3a9 9 0 100 18c3 0 3-2 2-3s-1-3 1-3h2a5 5 0 005-5c0-4-5-7-10-7M7 11h.1m3-4h.1m5 0h.1m3 4h.1',
 touch:'M9 12V5a2 2 0 014 0v6-2a2 2 0 014 0v2a2 2 0 014 0v4c0 3-2 6-5 6h-4a6 6 0 01-4-2l-5-6a2 2 0 013-2l3 3z',
 up:'M12 20V4m-6 6 6-6 6 6',down:'M12 4v16m-6-6 6 6 6-6',
 wand:'M3 19 15 7l3 3L6 22zM12 10l3 3M6 3v6M3 6h6M19 14v6m-3-3h6M17 2v3m-1.5-1.5h3',
 ruler:'M2 16 16 2l6 6L8 22zM6 12l3 3M9 9l2 2M12 6l3 3M15 3l2 2',
 paper:'M5 2h14v20H5zM8 7h8M8 11h8M8 15h5',settings:'M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10M8 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 photo:'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M14 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',camera:'M3 7h4l2-3h6l2 3h4v13H3zM8 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
 text:'M4 8V4h16v4M12 4v16m-4 0h8',math:'M18 5V3H5l8 9-8 9h13v-2',shapes:'M3 3h11v11H3zM10 15.5a5.5 5.5 0 1 0 11 0 5.5 5.5 0 1 0-11 0',
 clipboard:'M8 5H4v16h16V5h-4M8 3h8v4H8zM8 12h8m-8 4h5',focus:'M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6',bookmark:'M5 3h14v18l-7-5-7 5z',
 single:'M5 2h14v20H5z',flow:'M5 2h14v8H5zM5 14h14v8H5z',layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 library:'M4 4v16m5-16v16M14 5l3-1 4 15-3 1zM4 8h5',group:'M3 7h13a2 2 0 0 1 2 2v10H3zM7 4h13a1 1 0 0 1 1 1v10M4 11h13',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',star:'M12 2l3 6 6.8 1-5 4.8L18 21l-6-3.3L6 21l1.1-7.1L2 9l7-1z',restore:'M3 4v5h5M3.7 9a8.6 8.6 0 1 1-.25 5M12 7v5l3 2',side:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M9 4v16',plus:'M5 12h14M12 5v14',close:'M6 6l12 12M6 18 18 6',grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',import:'M12 15V3m-4 4 4-4 4 4M4 13v6a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',more:'M5 12h.1M12 12h.1M19 12h.1',check:'M4 12l5 5L20 6',pen:'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4M4 16l4 4',pdf:'M5 2h9l5 5v15H5zM14 2v6h5M8 13h8M8 17h5',note:'M5 3h14v18H5zM5 8h14M9 12h6M9 16h4',board:'M3 3h7v6H3zM14 15h7v6h-7zM7 9v9h7M17 15V6h-7',html:'M7 6l-5 6 5 6M17 6l5 6-5 6M14 4l-4 16',left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',chev:'M6 9l6 6 6-6',back:'M20 12H4m7-7-7 7 7 7',folder:'M3 19V5h7l2 3h9v11H3z',edit:'M4 20h16M5 15 16 4l3 3-11 11H5z',trash:'M3 6h18M9 6V3h6v3M6 7l1 14h10l1-14M10 10v7M14 10v7',info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v6m0-10v.5',open:'M14 4h6v6M20 4 10 14M10 5H4v15h15v-6',link:'M9 9l-3 3a4 4 0 0 0 6 6l2-2M15 15l3-3a4 4 0 0 0-6-6l-2 2M9 15l6-6'
}
}
export function I(k:string){return `<svg aria-hidden="true" class="ic" viewBox="0 0 24 24"><path d="${paths()[k]}" ${k==='more'?'style="stroke-width:3.6"':''}/></svg>`}
export const logo=`<svg viewBox="0 0 40 40"><defs><linearGradient id="logo" x2="1" y2="1"><stop stop-color="#629aff"/><stop offset="1" stop-color="#414ac7"/></linearGradient></defs><rect width="40" height="40" rx="12" fill="url(#logo)"/><path fill="#c2d6ff" d="M7 30 18 9l4 8-7 13z"/><path fill="white" d="M18 9h5l10 21h-6L19 14zM15 27l7-4 2 4z"/></svg>`
function types():Record<string,string[]>{return {Folder:['folder','#ca8219','#fff0d2'],Canvas:['pen','#6054cc','#eeeaff'],PDF:['pdf','#d45243','#ffe8e6'],Note:['note','#ae7015','#fff0d5'],Board:['board','#188675','#d7f3ec'],HTML:['html','#3872be','#e0efff']}
}
export function kind(d:{type:string},tiny=false){const [k,c,t]=types()[d.type]!;return `<span class="kind ${tiny?'tiny':''}" style="--c:${c};--tint:${t}" title="${d.type}">${I(k!)}</span>`}
