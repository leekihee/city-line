// Shop signs drawn in code: one canvas atlas of Hangul shop names, horizontal boards across the top and
// tall vertical boards along the bottom. Nothing here is an image file.
import * as THREE from 'three/webgpu';

const WORDS = [
  '카페', '편의점', '치킨', '노래방', '약국', '병원', '부동산', '안경', '김밥', '분식', '호프', '한식당',
  '베이커리', '꽃집', '세탁소', 'PC방', '피트니스', '은행', '서점', '미용실', '수학학원', '치과', '마트', '갈비',
  '국수', '떡볶이', 'COFFEE', '24시', '헬스', '문구', '사진관', '정육점', '내과', '삼겹살', '빵집', '네일',
  '영어학원', '당구장', '스터디카페', '돈까스', '냉면', '족발', '횟집', '태권도', '피아노', '안과', '독서실', '곱창',
];
const VERTICAL = ['노래방', '약국', '병원', '치과', '모텔', '학원', '호프', '갈비', '헬스', '당구', '내과', '사우나', '카페', '안경', '찜질방', '한의원'];

// background, text, accent
const SCHEMES = [
  ['#c8102e', '#ffffff', '#ffd34d'], ['#0b3d91', '#ffffff', '#7fd1ff'], ['#ffffff', '#c8102e', '#1a1a1a'],
  ['#111111', '#ffcf3f', '#ff5a3c'], ['#0f7a4a', '#ffffff', '#c8f7a0'], ['#f6d32d', '#1a1a1a', '#c8102e'],
  ['#ffffff', '#0b3d91', '#0b3d91'], ['#5a1a7a', '#ffffff', '#ff9bf0'], ['#ff6a00', '#ffffff', '#fff2a8'],
  ['#1b1b2e', '#5ff3ff', '#ff4fd8'], ['#efe6d2', '#4a2d16', '#a0522d'], ['#0a5f74', '#ffffff', '#ffe066'],
];

export const ATLAS = { size: 2048, hCols: 4, hRows: 12, vCols: 16 };
const NUM_H = 128;          // a strip of apartment block numbers along the very bottom
const NUM_W = 128;
const FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';

export function createSignAtlas() {
  const { size, hCols, hRows, vCols } = ATLAS;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#222';
  x.fillRect(0, 0, size, size);
  const cw = size / hCols, ch = 128;
  for (let i = 0; i < hCols * hRows; i++) {
    const [bg, fg, ac] = SCHEMES[(i * 7) % SCHEMES.length];
    const word = WORDS[i % WORDS.length];
    const x0 = (i % hCols) * cw, y0 = Math.floor(i / hCols) * ch;
    x.fillStyle = bg;
    x.fillRect(x0, y0, cw, ch);
    // a frame and an accent stripe like a real light box
    x.fillStyle = ac;
    x.fillRect(x0, y0 + ch - 12, cw, 6);
    x.strokeStyle = 'rgba(0,0,0,0.35)';
    x.lineWidth = 6;
    x.strokeRect(x0 + 3, y0 + 3, cw - 6, ch - 6);
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    let fs = 78;
    x.font = `800 ${fs}px ${FONT}`;
    while (x.measureText(word).width > cw - 60 && fs > 30) { fs -= 4; x.font = `800 ${fs}px ${FONT}`; }
    x.fillText(word, x0 + cw / 2, y0 + ch / 2 - 2);
    // a small phone number or tag for texture
    x.font = `500 16px ${FONT}`;
    x.globalAlpha = 0.75;
    x.fillText(`02-${1000 + ((i * 7919) % 8999)}-${1000 + ((i * 104729) % 8999)}`, x0 + cw - 90, y0 + 20);
    x.globalAlpha = 1;
  }
  const vy0 = hRows * ch, vw = size / vCols, vh = size - vy0 - NUM_H;
  for (let i = 0; i < vCols; i++) {
    const [bg, fg, ac] = SCHEMES[(i * 5 + 3) % SCHEMES.length];
    const word = VERTICAL[i % VERTICAL.length];
    const x0 = i * vw;
    x.fillStyle = bg;
    x.fillRect(x0, vy0, vw, vh);
    x.fillStyle = ac;
    x.fillRect(x0 + 6, vy0 + 6, vw - 12, 8);
    x.fillRect(x0 + 6, vy0 + vh - 14, vw - 12, 8);
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const chars = [...word];
    const step = Math.min(110, (vh - 60) / chars.length);
    x.font = `800 ${Math.floor(step * 0.8)}px ${FONT}`;
    chars.forEach((chr, k) => x.fillText(chr, x0 + vw / 2, vy0 + 30 + step * (k + 0.5) + (vh - 60 - step * chars.length) / 2));
  }
  // apartment block numbers: dark lettering on a wall-coloured ground (16 of them, 101 to 116 repeating)
  for (let i = 0; i < 16; i++) {
    const x0 = i * NUM_W, y0 = size - NUM_H;
    x.fillStyle = '#e6e2d8';
    x.fillRect(x0, y0, NUM_W, NUM_H);
    x.fillStyle = '#3c4552';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = `800 52px ${FONT}`;
    x.fillText(`${101 + i}`, x0 + NUM_W / 2 - 14, y0 + NUM_H / 2 + 4);
    x.font = `700 30px ${FONT}`;
    x.fillText('동', x0 + NUM_W / 2 + 42, y0 + NUM_H / 2 + 10);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/** UV rectangle [u0, v0, u1, v1] of horizontal sign i or vertical sign i (canvas flipped: v = 1 at the top). */
export function signUV(i, vertical = false) {
  const { size, hCols, hRows, vCols } = ATLAS;
  if (!vertical) {
    const k = i % (hCols * hRows);
    const col = k % hCols, row = Math.floor(k / hCols);
    const pad = 2 / size;
    return [col / hCols + pad, 1 - ((row + 1) * 128) / size + pad, (col + 1) / hCols - pad, 1 - (row * 128) / size - pad];
  }
  const k = i % vCols;
  const vy0 = hRows * 128;
  return [k / vCols + 2 / size, NUM_H / size + 2 / size, (k + 1) / vCols - 2 / size, 1 - vy0 / size];
}

/** UV rectangle of an apartment block number (101…116). */
export function numberUV(num) {
  const { size } = ATLAS;
  const k = (num - 101) % 16;
  return [(k * NUM_W + 2) / size, 2 / size, ((k + 1) * NUM_W - 2) / size, (NUM_H - 2) / size];
}

// ---- rooftop company signs and apartment brands: lettering on a clear ground, cut out by alpha.
// All names are invented.
const COMPANIES = [
  ['새온생명', '#ffffff'], ['NOVERA', '#e8f1ff'], ['누리해운', '#ffffff'], ['HANUL', '#9fd8ff'],
  ['청람건설', '#ffffff'], ['다온은행', '#ffd45a'], ['SEORIN', '#ffffff'], ['라온텔레콤', '#ff6a5a'],
  ['가람증권', '#ffffff'], ['ARIUM', '#b8ffcf'], ['해솔그룹', '#ffffff'], ['K·VERA', '#ff9de0'],
  ['아라제약', '#9ff0ff'], ['DAEJIN', '#ffffff'], ['온마루호텔', '#ffe2a8'], ['MORAE', '#ffffff'],
];
const APT_BRANDS = ['라온채', '가람숲', '해온빌', '누리안', '솔빛마을', '다솜하임', '이음파크', '한결뷰'];
export const BRAND = { size: 2048, cols: 4, rows: 8, apartmentStart: 16 };

export function createBrandAtlas() {
  const { size, cols, rows } = BRAND;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.clearRect(0, 0, size, size);
  const cw = size / cols, ch = size / rows;
  const draw = (i, word, colour, weight) => {
    const x0 = (i % cols) * cw, y0 = Math.floor(i / cols) * ch;
    x.fillStyle = colour;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    let fs = 150;
    x.font = `${weight} ${fs}px ${FONT}`;
    while (x.measureText(word).width > cw - 40 && fs > 40) { fs -= 6; x.font = `${weight} ${fs}px ${FONT}`; }
    x.fillText(word, x0 + cw / 2, y0 + ch / 2 + 6);
  };
  COMPANIES.forEach(([w, col], i) => draw(i, w, col, 800));
  APT_BRANDS.forEach((w, i) => draw(BRAND.apartmentStart + i, w, '#2f3a48', 800));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/** UV rectangle of brand slot i (0–15 companies, 16–23 apartment brands). */
export function brandUV(i) {
  const { cols, rows } = BRAND;
  const col = i % cols, row = Math.floor(i / cols);
  return [col / cols + 0.004, 1 - (row + 1) / rows + 0.004, (col + 1) / cols - 0.004, 1 - row / rows - 0.004];
}
export const COMPANY_COUNT = COMPANIES.length;
export const APT_BRAND_COUNT = APT_BRANDS.length;
