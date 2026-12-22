// Disegni delle armi in prima persona (SVG fatti a mano).
// Ogni arma ha due viste:
//  - rear: vista da dietro, quella con cui spari. Il punto di mira è sempre (200,52) su 400x400.
//  - side: vista di lato per l'animazione di ricarica (520x360).
// "k" è un prefisso per rendere unici gli id dei gradienti, "pc" il colore del giocatore (polsino).

const defs = (k, pc) => `
<defs>
  <linearGradient id="${k}m" x1="0" x2="1"><stop offset="0" stop-color="#101216"/><stop offset=".16" stop-color="#2a2e35"/><stop offset=".5" stop-color="#3d424b"/><stop offset=".84" stop-color="#282c33"/><stop offset="1" stop-color="#0e1013"/></linearGradient>
  <linearGradient id="${k}mv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f5661"/><stop offset=".35" stop-color="#2f333a"/><stop offset="1" stop-color="#15171b"/></linearGradient>
  <linearGradient id="${k}t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#66707c"/><stop offset="1" stop-color="#2b2f35"/></linearGradient>
  <linearGradient id="${k}tan" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a08562"/><stop offset="1" stop-color="#5c4a33"/></linearGradient>
  <radialGradient id="${k}g" cx=".42" cy=".22" r=".95"><stop offset="0" stop-color="#5b616b"/><stop offset=".38" stop-color="#33373e"/><stop offset="1" stop-color="#111214"/></radialGradient>
  <radialGradient id="${k}g2" cx=".62" cy=".2" r=".95"><stop offset="0" stop-color="#535861"/><stop offset=".4" stop-color="#2e3137"/><stop offset="1" stop-color="#0f1012"/></radialGradient>
  <radialGradient id="${k}d"><stop offset="0" stop-color="#f2fff9"/><stop offset=".35" stop-color="#3dffb0"/><stop offset="1" stop-color="#3dffb0" stop-opacity="0"/></radialGradient>
  <radialGradient id="${k}f"><stop offset="0" stop-color="#ffffff"/><stop offset=".25" stop-color="#fff2b0"/><stop offset=".6" stop-color="#ffab2e" stop-opacity=".9"/><stop offset="1" stop-color="#ff6a00" stop-opacity="0"/></radialGradient>
  <linearGradient id="${k}c" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pc}"/><stop offset="1" stop-color="${pc}" stop-opacity=".55"/></linearGradient>
  <pattern id="${k}st" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#1a1c20"/><circle cx="3" cy="3" r="1.3" fill="#2e3238"/></pattern>
</defs>`;

// fiammata alla bocca dell'arma (in coordinate della vista posteriore)
const flash = (k, x, y, s = 1) => `
<g class="mflash" transform="translate(${x} ${y}) scale(${s})">
  <circle r="34" fill="url(#${k}f)"/>
  <path d="M0-58 L7-12 L40-30 L12 0 L44 26 L4 10 L0 52 L-6 10 L-42 28 L-12 0 L-38-32 L-7-12Z" fill="#ffd36b" opacity=".9"/>
  <path d="M0-32 L4-6 L22-14 L6 2 L20 16 L0 6 L-4 22 L-6 4 L-22 12 L-8-2 L-18-18 L-4-6Z" fill="#fff8de"/>
</g>`;

// mano guantata vista da dietro (dorso), con protezione delle nocche e polsino colorato
function gloveBack(k, d, grad, knuckles, cuff) {
  return `<path d="${d}" fill="url(#${k}${grad})" stroke="#0b0c0e" stroke-width="2.5"/>
  ${knuckles.map(([x, y, w, h, r]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" transform="rotate(${r || 0} ${x + w / 2} ${y + h / 2})" fill="#3d424a" stroke="#0b0c0e" stroke-width="2"/><rect x="${x + 4}" y="${y + 3}" width="${w - 8}" height="${h * 0.35}" rx="${h * 0.17}" transform="rotate(${r || 0} ${x + w / 2} ${y + h / 2})" fill="#5d646e" opacity=".55"/>`).join('')}
  ${cuff ? `<path d="${cuff}" fill="url(#${k}c)" stroke="#0b0c0e" stroke-width="2.5"/>` : ''}`;
}

// ---------------------------------------------------------------- PISTOLA
function pistolRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear">${defs(k, pc)}
  <!-- dorso del carrello che si allontana verso il mirino (prospettiva) -->
  <path d="M186 50 H214 L246 96 H154Z" fill="url(#${k}t)" stroke="#0b0c0e" stroke-width="2"/>
  <path d="M200 52 V96" stroke="#7d8692" stroke-width="2" opacity=".5"/>
  <path d="M190 64 L172 90 M210 64 L228 90" stroke="#1a1d21" stroke-width="2"/>
  <!-- mirino anteriore -->
  <path d="M195 60 V47 Q195 42 200 42 Q205 42 205 47 V60Z" fill="#15171a"/>
  <circle cx="200" cy="52" r="8" fill="url(#${k}d)"/><circle cx="200" cy="52" r="2.8" fill="#f2fff9"/>
  <!-- carrello visto da dietro -->
  <path d="M154 96 H246 L256 108 V170 H144 V108Z" fill="url(#${k}m)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M151 114v50M158 114v50M242 114v50M249 114v50" stroke="#0c0d10" stroke-width="2.4"/>
  <!-- tacca di mira posteriore -->
  <path d="M152 84 H187 V96 H213 V84 H248 Q252 84 252 88 V106 H148 V88 Q148 84 152 84Z" fill="#1c1f24" stroke="#0b0c0e" stroke-width="2"/>
  <circle cx="168" cy="94" r="4" fill="#f4f4f4"/><circle cx="232" cy="94" r="4" fill="#f4f4f4"/>
  <!-- piastra posteriore e cane -->
  <rect x="184" y="118" width="32" height="44" rx="6" fill="#2a2e35" stroke="#0b0c0e" stroke-width="2"/>
  <rect x="193" y="126" width="14" height="12" rx="3" fill="#15171a"/>
  <!-- fusto e coda di castoro -->
  <path d="M146 170 H254 L249 186 Q200 204 151 186Z" fill="#1a1c20" stroke="#0b0c0e" stroke-width="2"/>
  <!-- mano sinistra (avvolge da sinistra) -->
  ${gloveBack(k, 'M190 200 C162 192 132 200 116 222 C94 256 82 320 70 400 H206 C206 330 200 262 190 200Z', 'g', [[96, 250, 46, 24, -20], [86, 290, 46, 24, -16], [80, 330, 46, 24, -10]], 'M66 384 C100 372 170 370 208 378 L208 400 H64Z')}
  <!-- mano destra (dorso sotto la coda di castoro) -->
  ${gloveBack(k, 'M158 188 C184 198 216 198 242 188 C266 194 278 218 286 248 C298 296 306 346 316 400 H190 C190 330 176 250 158 188Z', 'g2', [[250, 234, 46, 24, 16], [260, 276, 46, 24, 12], [266, 318, 46, 24, 8]], 'M188 384 C228 372 280 372 320 382 L322 400 H188Z')}
  <!-- pollici in avanti, sul lato sinistro del fusto -->
  <path d="M160 214 C146 206 140 186 146 172 C150 164 160 164 166 170 C172 186 174 202 172 214Z" fill="#3a3e45" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M146 240 C130 230 126 210 134 196 C138 188 148 188 154 196 C160 212 160 228 158 240Z" fill="#33373e" stroke="#0b0c0e" stroke-width="2.5"/>
  ${flash(k, 200, 36)}
  </svg>`;
}

function pistolSide(k, pc) {
  return `<svg viewBox="0 0 520 360" class="side">${defs(k, pc)}
  <g class="mag"><rect x="120" y="160" width="74" height="168" rx="6" transform="rotate(10 157 244)" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/>
  <g class="newmag"><rect x="120" y="160" width="74" height="168" rx="6" transform="rotate(10 157 244)" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/>
    <rect x="98" y="306" width="96" height="18" rx="5" transform="rotate(10 146 315)" fill="#2c3037" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M130 168 h44" stroke="#c9a14a" stroke-width="7" transform="rotate(10 157 244)"/></g>
    <rect x="98" y="306" width="96" height="18" rx="5" transform="rotate(10 146 315)" fill="#2c3037" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M130 168 h44" stroke="#c9a14a" stroke-width="7" transform="rotate(10 157 244)"/></g>
  <!-- impugnatura -->
  <path d="M128 140 H236 L230 162 L206 318 H104 L118 196Z" fill="url(#${k}st)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M122 150 L232 150" stroke="#0b0c0e" stroke-width="2"/>
  <!-- guardia del grilletto -->
  <path d="M248 156 C250 190 258 204 292 204 C306 204 312 190 312 156" fill="none" stroke="#1d2024" stroke-width="10"/>
  <path d="M272 160 C268 172 270 184 278 190" fill="none" stroke="#3a3f47" stroke-width="6" stroke-linecap="round"/>
  <!-- fusto con slitta -->
  <path d="M120 136 H436 V158 H120Z" fill="#1d2024" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M330 158 v-6 M350 158 v-6 M370 158 v-6 M390 158 v-6 M410 158 v-6" stroke="#0b0c0e" stroke-width="3"/>
  <!-- carrello (si muove) -->
  <g class="slide">
    <path d="M100 92 Q100 86 106 86 H436 Q444 86 444 94 V138 H100Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M118 96v36M128 96v36M138 96v36M148 96v36M158 96v36" stroke="#101215" stroke-width="3"/>
    <rect x="292" y="96" width="62" height="20" rx="3" fill="#0f1013"/>
    <path d="M422 86 v-10 h12 v10" fill="#15171a"/><circle cx="428" cy="80" r="3" fill="#3dffb0"/>
    <path d="M112 86 v-10 h18 v10" fill="#15171a"/>
    <path d="M100 100 H444" stroke="#69717d" stroke-width="2" opacity=".6"/>
  </g>
  <!-- mano destra: dorso e polso dietro l'impugnatura, dita che la avvolgono -->
  <path d="M62 196 C50 240 58 300 80 344 L150 360 L160 186 C130 172 84 176 62 196Z" fill="url(#${k}g2)" stroke="#0b0c0e" stroke-width="2.5"/>
  <g fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.2">
    <rect x="132" y="170" width="112" height="36" rx="18" transform="rotate(-8 188 188)"/>
    <rect x="128" y="208" width="106" height="36" rx="18" transform="rotate(-8 181 226)"/>
    <rect x="124" y="246" width="100" height="36" rx="18" transform="rotate(-8 174 264)"/>
  </g>
  <g fill="#4a5059" opacity=".5"><rect x="150" y="176" width="70" height="8" rx="4" transform="rotate(-8 188 188)"/><rect x="146" y="214" width="66" height="8" rx="4" transform="rotate(-8 181 226)"/><rect x="142" y="252" width="62" height="8" rx="4" transform="rotate(-8 174 264)"/></g>
  <path d="M112 146 C150 138 236 136 262 146 C272 152 266 164 250 166 L118 172Z" fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.2"/>
  <path d="M50 318 C80 340 130 346 158 332 L160 372 H44Z" fill="url(#${k}c)" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- mano sinistra con il caricatore nuovo -->
  <g class="handl">
    <path d="M60 330 C70 300 104 288 140 294 C170 300 196 312 200 330 C204 350 190 366 170 372 L70 372Z" fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M150 300 C166 290 190 292 196 306 C200 316 190 322 176 320Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  </g>
  </svg>`;
}

// ---------------------------------------------------------------- PISTOLA (foto)
// Foto con sfondo tolto (cartella img/). La vista da dietro è messa nello stesso spazio 400x400
// dei disegni: il puntino bianco del mirino anteriore (449.5, 5 nella foto) finisce su (200,52).
// Due foto: a fianco (pistola-dietro) e in mira (pistola-mira, col mirino allineato nella tacca).
const PR = { w: 900, h: 653, sx: 449.5, sy: 5, u: 0.72 };
const PA = { w: 900, h: 570, sx: 449.5, sy: 4.5, u: 0.72 };
const placed = (cls, src, P) => {
  const x = 200 - P.sx * P.u, y = 52 - P.sy * P.u;
  return `<image class="${cls}" href="${src}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(P.w * P.u).toFixed(1)}" height="${(P.h * P.u).toFixed(1)}"/>`;
};
function pistolPhotoRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear photo">${defs(k, pc)}
  ${placed('hipimg', 'img/pistola-dietro.webp', PR)}
  ${placed('adsimg', 'img/pistola-mira.webp', PA).replace('/>', ' opacity="0"/>')}
  ${flash(k, 200, 47, 0.7)}
  </svg>`;
}

// Vista di lato (900x594, coordinate della foto; il file ha il braccio allungato di 300 px a sinistra e in basso). Il caricatore e la mano sono davanti alla
// pistola, ma ritagliati: dentro l'impugnatura (sopra il bordo del pozzetto) non si vedono,
// così sembra che il caricatore entri ed esca davvero.
// Caricatore: ruotato in verticale come l'impugnatura, con la base sul bordo del pozzetto (566,400).
export const MAG = { len: 339, cx: 566, cy: 230 };
const MAGT = 'translate(566 400) rotate(-13.4) scale(0.766) translate(-93.5 -461)';
// la mano tiene lo stesso caricatore: stessa posizione, ricavata confrontando le due foto
const HANDT = MAGT + ' translate(-218 0) scale(0.86)';
function pistolPhotoSide(k) {
  return `<svg viewBox="0 0 900 594" class="side photo">
  <defs><clipPath id="${k}cl" clipPathUnits="userSpaceOnUse"><path clip-rule="evenodd" d="M-3000-3000H4000V4000H-3000Z M497 419 L634 384 L650 -600 L480 -600Z"/></clipPath></defs>
  <image href="img/pistola-lato.webp" x="-300" width="1200" height="814"/>
  <g clip-path="url(#${k}cl)">
    <g class="mag"><g transform="${MAGT}"><image href="img/pistola-caricatore.webp" width="268" height="500"/></g></g>
    <g class="handl"><g transform="${HANDT}"><image href="img/pistola-mano.webp" x="-300" width="872" height="960"/></g></g>
  </g>
  </svg>`;
}

// ---------------------------------------------------------------- MITRA (foto)
// Stesso sistema della pistola. La foto da dietro (1024x1024) serve sia a fianco sia in mira: il
// centro del vetro del mirino (512,262) finisce su (200,52), dove si disegna il puntino rosso.
const SR = { w: 1024, h: 1024, sx: 512, sy: 262, u: 0.6 };
function smgPhotoRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear photo">${defs(k, pc)}
  ${placed('hipimg', 'img/mitra-dietro.webp', SR)}
  <circle cx="200" cy="52" r="6" fill="#ff2d55" opacity=".35"/><circle cx="200" cy="52" r="2.4" fill="#ff5a77"/>
  ${flash(k, 200, 66, 0.7)}
  </svg>`;
}
// Di lato: la foto è scalata perché il fondo dell'impugnatura cada dove sta quello della pistola,
// così caricatore, ritaglio e mano sono gli stessi. La mano tiene il caricatore del mitra, che è
// disegnato sopra quello della pistola.
function smgPhotoSide(k) {
  const smag = '<image href="img/mitra-caricatore.webp" y="-339" width="360" height="840"/>';
  return `<svg viewBox="0 0 900 594" class="side photo">
  <defs><clipPath id="${k}cl" clipPathUnits="userSpaceOnUse"><path clip-rule="evenodd" d="M-3000-3000H4000V4000H-3000Z M497 419 L634 384 L660 -600 L470 -600Z"/></clipPath></defs>
  <image href="img/mitra-lato.webp" x="-178.2" y="-130" width="1284.8" height="889.8"/>
  <g clip-path="url(#${k}cl)">
    <g class="mag"><g transform="${MAGT}">${smag}</g></g>
    <g class="handl"><g transform="${HANDT}"><image href="img/pistola-mano.webp" x="-300" width="872" height="960"/></g><g transform="${MAGT}">${smag}</g></g>
  </g>
  </svg>`;
}

// ---------------------------------------------------------------- MITRA (disegnato, riserva)
function smgRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear">${defs(k, pc)}
  <!-- canna e silenziatore lontani -->
  <rect x="188" y="96" width="24" height="26" rx="5" fill="#15171a"/>
  <!-- mano sinistra sul paramano -->
  ${gloveBack(k, 'M150 150 C126 150 104 170 98 200 C92 230 96 262 110 280 C136 286 162 276 176 256 C186 236 182 196 176 166Z', 'g', [[112, 196, 40, 20, -30]], '')}
  <!-- castello -->
  <path d="M138 104 H262 Q272 104 272 114 V196 H128 V114 Q128 104 138 104Z" fill="url(#${k}m)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M272 140 h18 q6 0 6 6 v8 q0 6 -6 6 h-18Z" fill="#2a2e35" stroke="#0b0c0e" stroke-width="2"/>
  <rect x="176" y="132" width="48" height="52" rx="6" fill="#20242a" stroke="#0b0c0e" stroke-width="2"/>
  <!-- slitta e mirino olografico -->
  <rect x="146" y="90" width="108" height="16" rx="3" fill="#1b1e22" stroke="#0b0c0e" stroke-width="2"/>
  <path d="M146 94 h108" stroke="#0b0c0e" stroke-width="2" stroke-dasharray="6 6"/>
  <path d="M150 12 H250 Q262 12 262 24 V90 H138 V24 Q138 12 150 12Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="152" y="22" width="96" height="62" rx="8" fill="#16303a" opacity=".55" stroke="#0b0c0e" stroke-width="2"/>
  <path d="M158 28 L190 28 L164 76Z" fill="#9ee8ff" opacity=".18"/>
  <circle cx="200" cy="52" r="7" fill="#ff2d55" opacity=".35"/><circle cx="200" cy="52" r="3" fill="#ff5a77"/>
  <rect x="262" y="40" width="10" height="20" rx="3" fill="#24272c" stroke="#0b0c0e" stroke-width="2"/>
  <!-- mano destra sull'impugnatura -->
  ${gloveBack(k, 'M170 214 C196 204 238 206 262 220 C282 240 292 300 304 400 H176 C176 330 172 260 170 214Z', 'g2', [[250, 250, 46, 24, 14], [258, 294, 46, 24, 10]], 'M176 384 C216 372 266 372 306 382 L308 400 H176Z')}
  <path d="M176 236 C160 228 154 210 160 198 C164 190 176 190 182 198 C188 210 188 224 186 236Z" fill="#3a3e45" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M128 196 H272 V214 H128Z" fill="#1a1c20" stroke="#0b0c0e" stroke-width="2"/>
  ${flash(k, 200, 44, 1.05)}
  </svg>`;
}

function smgSide(k, pc) {
  return `<svg viewBox="0 0 520 360" class="side">${defs(k, pc)}
  <g class="mag"><path d="M300 150 L340 150 L356 318 L314 324Z" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/><path d="M308 170 L344 166" stroke="#c9a14a" stroke-width="6"/></g>
  <g class="newmag"><path d="M300 150 L340 150 L356 318 L314 324Z" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/><path d="M308 170 L344 166" stroke="#c9a14a" stroke-width="6"/></g>
  <!-- calcio ripiegato -->
  <path d="M40 104 H112 V124 H56 V150 H40Z" fill="#1d2024" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- castello e canna -->
  <path d="M100 96 H380 V158 H100Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="380" y="108" width="120" height="28" rx="6" fill="#16181b" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M396 108 v28 M412 108 v28 M428 108 v28" stroke="#2c3036" stroke-width="3"/>
  <rect x="230" y="108" width="56" height="16" rx="3" fill="#0f1013"/>
  <g class="slide"><rect x="330" y="104" width="34" height="12" rx="4" fill="#2f343b" stroke="#0b0c0e" stroke-width="2"/></g>
  <!-- slitta e olografico -->
  <rect x="140" y="84" width="200" height="12" rx="2" fill="#1b1e22" stroke="#0b0c0e" stroke-width="2"/>
  <path d="M190 84 V44 Q190 36 198 36 H286 Q294 36 294 44 V84Z" fill="#2a2e35" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="200" y="46" width="84" height="30" rx="4" fill="#16303a" opacity=".7"/>
  <!-- impugnatura e grilletto -->
  <path d="M190 158 H244 L232 270 H176Z" fill="url(#${k}st)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M244 158 C246 186 256 196 286 196 L296 158" fill="none" stroke="#1d2024" stroke-width="9"/>
  <!-- mano destra -->
  <path d="M170 186 C162 220 166 260 180 290 C206 302 240 296 252 276 L262 190 C244 176 200 174 170 186Z" fill="url(#${k}g2)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M244 196 C266 194 276 206 272 220 C268 230 256 232 244 228Z M244 236 C266 236 274 248 270 260 C266 268 254 270 242 266Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  <path d="M166 282 C196 300 236 300 256 282 L262 330 H160Z" fill="url(#${k}c)" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- mano sinistra col caricatore nuovo -->
  <g class="handl">
    <path d="M286 318 C292 292 330 280 360 290 C384 300 392 330 380 350 L300 362Z" fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M350 290 C364 282 384 288 386 302 C386 312 374 314 362 310Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  </g>
  </svg>`;
}

// ---------------------------------------------------------------- CECCHINO
function sniperRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear">${defs(k, pc)}
  ${flash(k, 200, 118, 1.25)}
  <rect x="190" y="112" width="20" height="18" rx="4" fill="#15171a"/>
  <!-- mano sinistra sotto -->
  ${gloveBack(k, 'M200 186 C170 184 140 198 132 226 C124 260 130 300 150 330 L230 330 C248 290 250 236 236 204 C228 192 216 186 200 186Z', 'g', [[150, 236, 44, 22, -8]], '')}
  <!-- castello -->
  <path d="M152 112 H248 Q256 112 256 120 V182 H144 V120 Q144 112 152 112Z" fill="url(#${k}m)" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- otturatore -->
  <g class="boltr"><path d="M254 150 H300 Q306 150 306 156 V164 H254Z" fill="#2f343b" stroke="#0b0c0e" stroke-width="2"/><circle cx="316" cy="166" r="17" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/><circle cx="311" cy="160" r="5" fill="#5a616c" opacity=".7"/></g>
  <!-- cannocchiale -->
  <rect x="160" y="96" width="80" height="22" rx="4" fill="#1a1c20" stroke="#0b0c0e" stroke-width="2"/>
  <rect x="236" y="30" width="20" height="30" rx="4" fill="#25282d" stroke="#0b0c0e" stroke-width="2"/>
  <rect x="185" y="-8" width="30" height="20" rx="4" fill="#25282d" stroke="#0b0c0e" stroke-width="2"/>
  <circle cx="200" cy="52" r="62" fill="url(#${k}m)" stroke="#0b0c0e" stroke-width="3"/>
  <circle cx="200" cy="52" r="50" fill="#0b1418" stroke="#2c3036" stroke-width="6"/>
  <circle cx="200" cy="52" r="40" fill="#10262e"/>
  <path d="M170 30 Q186 18 206 20" stroke="#9ee8ff" stroke-width="5" fill="none" opacity=".35" stroke-linecap="round"/>
  <path d="M200 22v60M170 52h60" stroke="#000" stroke-width="1.6" opacity=".8"/>
  <!-- mano destra -->
  ${gloveBack(k, 'M180 204 C204 196 240 198 262 212 C284 236 296 300 308 400 H184 C184 330 180 260 180 204Z', 'g2', [[252, 244, 46, 24, 14], [262, 288, 46, 24, 10], [268, 330, 46, 24, 8]], 'M184 384 C224 372 274 372 312 382 L314 400 H184Z')}
  <path d="M144 182 H256 V200 H144Z" fill="url(#${k}tan)" stroke="#0b0c0e" stroke-width="2"/>
  </svg>`;
}

function sniperSide(k, pc) {
  return `<svg viewBox="0 0 520 360" class="side">${defs(k, pc)}
  <g class="mag"><rect x="236" y="150" width="54" height="56" rx="4" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/><path d="M244 158 h38" stroke="#c9a14a" stroke-width="6"/></g>
  <g class="newmag"><rect x="236" y="150" width="54" height="56" rx="4" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/><path d="M244 158 h38" stroke="#c9a14a" stroke-width="6"/></g>
  <!-- calcio -->
  <path d="M0 110 H150 L170 170 L120 214 C90 222 40 210 0 196Z" fill="url(#${k}tan)" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- castello e canna lunga -->
  <path d="M150 110 H360 V156 H150Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="360" y="118" width="160" height="18" rx="5" fill="#16181b" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- otturatore -->
  <g class="slide"><path d="M300 140 L330 190" stroke="#2f343b" stroke-width="10" stroke-linecap="round"/><circle cx="334" cy="196" r="12" fill="#22252a" stroke="#0b0c0e" stroke-width="2.5"/></g>
  <!-- cannocchiale -->
  <path d="M150 74 L186 66 H330 L366 74 V96 L330 104 H186 L150 96Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="190" y="100" width="18" height="12" fill="#1a1c20"/><rect x="304" y="100" width="18" height="12" fill="#1a1c20"/>
  <rect x="248" y="52" width="22" height="16" rx="3" fill="#25282d" stroke="#0b0c0e" stroke-width="2"/>
  <!-- mano destra sull'impugnatura del calcio -->
  <path d="M120 160 C110 196 116 236 134 262 C164 272 196 262 206 242 L214 168 C190 150 146 150 120 160Z" fill="url(#${k}g2)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M204 170 C226 168 236 180 232 194 C228 204 216 206 204 202Z M202 210 C224 210 232 222 228 234 C224 242 212 244 200 240Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  <path d="M120 254 C150 274 196 274 212 254 L222 320 H112Z" fill="url(#${k}c)" stroke="#0b0c0e" stroke-width="2.5"/>
  <g class="handl">
    <path d="M220 206 C226 186 256 180 286 188 C306 196 312 222 300 244 L232 252Z" fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.5"/>
  </g>
  </svg>`;
}

// ---------------------------------------------------------------- POMPA
function shotgunRear(k, pc) {
  return `<svg viewBox="0 0 400 400" class="rear">${defs(k, pc)}
  <!-- volata e mirino a perla -->
  <circle cx="200" cy="62" r="11" fill="#15171a"/><circle cx="200" cy="62" r="5" fill="#050506"/>
  <circle cx="200" cy="52" r="4.5" fill="#e8c46a" stroke="#6b5420" stroke-width="1.5"/>
  <!-- bindella che converge verso la perla -->
  <path d="M186 104 L197 58 H203 L214 104Z" fill="#202328" stroke="#0b0c0e" stroke-width="1.5"/>
  <path d="M195 100 L199 62 M205 100 L201 62" stroke="#3a3f47" stroke-width="1.5"/>
  <!-- pompa con mano sinistra, lontana -->
  <rect x="178" y="76" width="44" height="22" rx="6" fill="#2a2e35" stroke="#0b0c0e" stroke-width="2"/>
  ${gloveBack(k, 'M196 84 C178 82 160 92 156 108 C154 122 164 132 180 134 C198 134 214 124 216 108 C216 96 208 86 196 84Z', 'g', [], '')}
  <!-- castello largo -->
  <path d="M146 104 H254 Q266 104 266 116 V196 H134 V116 Q134 104 146 104Z" fill="url(#${k}m)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M146 104 H254 L262 112 H138Z" fill="url(#${k}t)"/>
  <rect x="178" y="134" width="44" height="50" rx="6" fill="#20242a" stroke="#0b0c0e" stroke-width="2"/>
  <!-- mano destra sul calcio -->
  ${gloveBack(k, 'M164 210 C190 200 236 200 262 214 C284 236 296 300 310 400 H178 C176 330 170 260 164 210Z', 'g2', [[252, 244, 46, 24, 14], [262, 288, 46, 24, 10], [268, 330, 46, 24, 8]], 'M178 384 C218 372 270 372 314 382 L316 400 H178Z')}
  <path d="M172 232 C156 224 150 206 156 194 C160 186 172 186 178 194 C184 206 184 220 182 232Z" fill="#3a3e45" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M134 196 H266 V214 H134Z" fill="#1a1c20" stroke="#0b0c0e" stroke-width="2"/>
  ${flash(k, 200, 46, 1.35)}
  </svg>`;
}

function shotgunSide(k, pc) {
  return `<svg viewBox="0 0 520 360" class="side">${defs(k, pc)}
  <!-- calcio -->
  <path d="M0 112 H140 L156 168 L110 210 C80 218 36 208 0 194Z" fill="#1d2024" stroke="#0b0c0e" stroke-width="2.5"/>
  <g class="newmag"><rect x="210" y="176" width="22" height="50" rx="3" fill="#c8323a" stroke="#0b0c0e" stroke-width="2"/><rect x="210" y="214" width="22" height="14" rx="2" fill="#d9b25a" stroke="#0b0c0e" stroke-width="2"/></g>
  <!-- castello, canna, serbatoio -->
  <path d="M140 102 H300 V170 H140Z" fill="url(#${k}mv)" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="300" y="104" width="220" height="22" rx="4" fill="#16181b" stroke="#0b0c0e" stroke-width="2.5"/>
  <rect x="300" y="128" width="200" height="20" rx="4" fill="#1a1c20" stroke="#0b0c0e" stroke-width="2.5"/>
  <circle cx="508" cy="100" r="4" fill="#e8c46a"/>
  <rect x="200" y="166" width="60" height="10" rx="3" fill="#0f1013"/>
  <!-- pompa (si muove) -->
  <g class="slide"><rect x="320" y="124" width="110" height="40" rx="8" fill="#2a2e35" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M336 128v32M352 128v32M368 128v32M384 128v32M400 128v32M416 128v32" stroke="#16181b" stroke-width="4"/></g>
  <!-- mano destra -->
  <path d="M108 160 C98 196 104 236 122 262 C152 272 184 262 194 242 L202 168 C178 150 134 150 108 160Z" fill="url(#${k}g2)" stroke="#0b0c0e" stroke-width="2.5"/>
  <path d="M192 170 C214 168 224 180 220 194 C216 204 204 206 192 202Z M190 210 C212 210 220 222 216 234 C212 242 200 244 188 240Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  <path d="M108 254 C138 274 184 274 200 254 L210 320 H100Z" fill="url(#${k}c)" stroke="#0b0c0e" stroke-width="2.5"/>
  <!-- mano sinistra con la cartuccia -->
  <g class="handl">
    <path d="M184 236 C190 214 222 206 248 214 C270 222 276 250 262 270 L196 276Z" fill="url(#${k}g)" stroke="#0b0c0e" stroke-width="2.5"/>
    <path d="M236 214 C250 206 270 212 272 226 C272 236 260 238 248 234Z" fill="#3d424a" stroke="#0b0c0e" stroke-width="2.2"/>
  </g>
  </svg>`;
}

export const ART = {
  impulso: {
    rear: pistolPhotoRear, side: pistolPhotoSide, photo: true, sideVB: [900, 594],
    muzzle: [200, 44], port: [221, 90],
    // posizione a fianco / in mira per la foto
    cfg: { hx: 0.16, hy: 0.6, hs: 0.78, as: 0.92, hr: -4 },
  },
  // la pistola disegnata resta come riserva
  impulsoSvg: { rear: pistolRear, side: pistolSide, muzzle: [200, 36], port: [252, 100], mag: [-0.17, 1], inMag: [-0.17, 1], slide: [-34, 0] },
  raffica: {
    rear: smgPhotoRear, side: smgPhotoSide, photo: true, sideVB: [900, 594],
    muzzle: [200, 66], port: [236, 142],
    cfg: { hx: 0.16, hy: 0.6, hs: 0.78, as: 0.92, hr: -4 },
  },
  rafficaSvg: { rear: smgRear, side: smgSide, muzzle: [200, 44], port: [272, 150], mag: [0.25, 1], inMag: [0.25, 1], slide: [-40, 0] },
  cecchino: { rear: sniperRear, side: sniperSide, muzzle: [200, 118], port: [256, 150], mag: [0, 1], inMag: [0, 1], slide: [-40, 0] },
  pompa: { rear: shotgunRear, side: shotgunSide, muzzle: [200, 46], port: [266, 150], mag: [0.3, 1], inMag: [0, 1], slide: [-60, 0], shells: true },
};
