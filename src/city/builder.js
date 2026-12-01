// A small mesh builder: quads, boxes and lofts with any extra per-vertex attributes, packed into one
// BufferGeometry at the end. Everything the city draws is assembled through this.
import * as THREE from 'three/webgpu';

export class GeoBuilder {
  /** spec: { attributeName: itemSize } for the extra attributes every vertex carries. */
  constructor(spec = {}) {
    this.spec = spec;
    this.pos = [];
    this.nrm = [];
    this.extra = Object.fromEntries(Object.keys(spec).map((k) => [k, []]));
    this.idx = [];
    this.count = 0;
  }

  /** Adds one vertex. a: { name: number | number[] } for the extra attributes. */
  vertex(x, y, z, nx, ny, nz, a) {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    for (const k in this.spec) {
      const v = a[k];
      const out = this.extra[k];
      if (typeof v === 'number') out.push(v);
      else for (let i = 0; i < this.spec[k]; i++) out.push(v ? v[i] : 0);
    }
    return this.count++;
  }

  tri(a, b, c) { this.idx.push(a, b, c); }

  /**
   * A flat quad p0 p1 p2 p3 (counter-clockwise seen from the front) with one normal.
   * attrs(i) returns the extra attributes for corner i (0..3), or pass one object for all four.
   */
  quad(p, n, attrs) {
    const f = typeof attrs === 'function' ? attrs : () => attrs;
    const i0 = this.vertex(p[0][0], p[0][1], p[0][2], n[0], n[1], n[2], f(0));
    const i1 = this.vertex(p[1][0], p[1][1], p[1][2], n[0], n[1], n[2], f(1));
    const i2 = this.vertex(p[2][0], p[2][1], p[2][2], n[0], n[1], n[2], f(2));
    const i3 = this.vertex(p[3][0], p[3][1], p[3][2], n[0], n[1], n[2], f(3));
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  /**
   * An oriented box. c: centre of the base [x, y, z]; t: unit forward [tx, tz]; hw/hd: half extents
   * along t and across it; h: height. faces(face, corner) → extra attributes, where face is
   * 'front' (+t), 'back', 'right' (+across), 'left', 'top' and corner 0..3. wallW and height are passed so
   * facades can be mapped in metres. bottom: also close the underside.
   */
  box(c, t, hw, hd, h, faces, { bottom = false, skip = null } = {}) {
    const [tx, tz] = t;
    const ax = tz, az = -tx;                   // across: +X side when t = +Z
    const P = (a, b, y) => [c[0] + tx * a + ax * b, c[1] + y, c[2] + tz * a + az * b];
    const walls = [
      // name, corners (bottom-left, bottom-right seen from outside), normal, width
      ['front', [hw, hd], [hw, -hd], [tx, 0, tz], hd * 2],
      ['back', [-hw, -hd], [-hw, hd], [-tx, 0, -tz], hd * 2],
      ['right', [-hw, hd], [hw, hd], [ax, 0, az], hw * 2],
      ['left', [hw, -hd], [-hw, -hd], [-ax, 0, -az], hw * 2],
    ];
    for (const [name, l, r, n, w] of walls) {
      if (skip && skip.includes(name)) continue;
      // seen from outside: left-bottom, right-bottom, right-top, left-top
      const p = [P(l[0], l[1], 0), P(r[0], r[1], 0), P(r[0], r[1], h), P(l[0], l[1], h)];
      // The winding above runs clockwise from outside for some faces; fix it by checking the normal.
      const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
      const e2 = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
      const cx = e1[1] * e2[2] - e1[2] * e2[1], cz = e1[0] * e2[1] - e1[1] * e2[0];
      const cy = e1[2] * e2[0] - e1[0] * e2[2];
      const dotN = cx * n[0] + cy * n[1] + cz * n[2];
      const UV = [[0, 0], [w, 0], [w, h], [0, h]];
      if (dotN >= 0) this.quad(p, n, (i) => faces(name, i, UV[i], w));
      else this.quad([p[1], p[0], p[3], p[2]], n, (i) => faces(name, i, UV[[1, 0, 3, 2][i]], w));
    }
    if (!skip || !skip.includes('top')) {
      const top = [P(-hw, -hd, h), P(-hw, hd, h), P(hw, hd, h), P(hw, -hd, h)];
      const UV = [[0, 0], [hd * 2, 0], [hd * 2, hw * 2], [0, hw * 2]];
      this.orientedQuad(top, [0, 1, 0], (i) => faces('top', i, UV[i], hd * 2));
    }
    if (bottom) {
      const bot = [P(-hw, -hd, 0), P(hw, -hd, 0), P(hw, hd, 0), P(-hw, hd, 0)];
      this.orientedQuad(bot, [0, -1, 0], (i) => faces('bottom', i, [0, 0], 0));
    }
  }

  /**
   * A vertical extrusion of any outline (convex, listed in order round it) in a local frame: a along t,
   * b across. Walls carry a facade coordinate that runs on round the outline, so windows wrap the corners.
   * opts: smooth (round shapes: normals averaged at the corners), topScale (the top outline shrunk about
   * the centre: tapered towers, pyramids), topY(a, b) (a sloping top), top (close it), name for faces().
   */
  prism(c, t, outline, y0, h, faces, { smooth = false, topScale = 1, topY = null, top = true, uStart = 0 } = {}) {
    const [tx, tz] = t;
    const ax = tz, az = -tx;
    const n = outline.length;
    let ca = 0, cb = 0;
    for (const [a, b] of outline) { ca += a; cb += b; }
    ca /= n; cb /= n;
    const W = (a, b, y) => [c[0] + tx * a + ax * b, y, c[2] + tz * a + az * b];
    const tp = ([a, b]) => [ca + (a - ca) * topScale, cb + (b - cb) * topScale];
    const yTop = (a, b) => (topY ? topY(a, b) : y0 + h);
    const centre = W(ca, cb, y0);
    // outward horizontal normal of each edge
    const en = [];
    for (let i = 0; i < n; i++) {
      const [a0, b0] = outline[i], [a1, b1] = outline[(i + 1) % n];
      const p0 = W(a0, b0, 0), p1 = W(a1, b1, 0);
      let nx = p1[2] - p0[2], nz = -(p1[0] - p0[0]);
      const len = Math.hypot(nx, nz) || 1;
      nx /= len; nz /= len;
      const mx = (p0[0] + p1[0]) / 2 - centre[0], mz = (p0[2] + p1[2]) / 2 - centre[2];
      if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
      en.push([nx, nz]);
    }
    let u = uStart;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const A = outline[i], Bq = outline[j];
      const At = tp(A), Bt = tp(Bq);
      const p = [W(A[0], A[1], y0), W(Bq[0], Bq[1], y0), W(Bt[0], Bt[1], yTop(Bt[0], Bt[1])), W(At[0], At[1], yTop(At[0], At[1]))];
      const L = Math.hypot(p[1][0] - p[0][0], p[1][2] - p[0][2]);
      // face normal including any lean of a tapered wall
      const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
      const e2 = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
      let fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const fl = Math.hypot(...fn) || 1;
      fn = fn.map((v) => v / fl);
      const flip = fn[0] * en[i][0] + fn[2] * en[i][1] < 0;
      if (flip) fn = fn.map((v) => -v);
      const vn = (k) => {
        if (!smooth) return fn;
        const other = k === 0 || k === 3 ? en[(i - 1 + n) % n] : en[j];
        const hx = en[i][0] + other[0], hz = en[i][1] + other[1];
        const hl = Math.hypot(hx, hz) || 1;
        return [hx / hl * Math.hypot(fn[0], fn[2]), fn[1], hz / hl * Math.hypot(fn[0], fn[2])];
      };
      const UV = [[u, 0], [u + L, 0], [u + L, p[2][1] - y0], [u, p[3][1] - y0]];
      const ids = [0, 1, 2, 3].map((k) => {
        const q = p[k], nn = vn(k);
        return this.vertex(q[0], q[1], q[2], nn[0], nn[1], nn[2], faces('wall', k, UV[k], L));
      });
      if (flip) this.idx.push(ids[1], ids[0], ids[3], ids[1], ids[3], ids[2]);
      else this.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
      u += L;
    }
    if (top) {
      // a fan from the centre; if the top slopes its normal follows the slope
      const ct = W(ca, cb, yTop(ca, cb));
      const P0 = W(...tp(outline[0]), yTop(...tp(outline[0])));
      const P1 = W(...tp(outline[Math.floor(n / 3)]), yTop(...tp(outline[Math.floor(n / 3)])));
      let tn = [(P0[1] - ct[1]) * (P1[2] - ct[2]) - (P0[2] - ct[2]) * (P1[1] - ct[1]), (P0[2] - ct[2]) * (P1[0] - ct[0]) - (P0[0] - ct[0]) * (P1[2] - ct[2]), (P0[0] - ct[0]) * (P1[1] - ct[1]) - (P0[1] - ct[1]) * (P1[0] - ct[0])];
      if (tn[1] < 0) tn = tn.map((v) => -v);
      const tl = Math.hypot(...tn) || 1;
      tn = tn.map((v) => v / tl);
      const ci = this.vertex(ct[0], ct[1], ct[2], tn[0], tn[1], tn[2], faces('top', 0, [0, 0], 1));
      const rim = outline.map((q) => {
        const [a, b] = tp(q);
        const w = W(a, b, yTop(a, b));
        return this.vertex(w[0], w[1], w[2], tn[0], tn[1], tn[2], faces('top', 1, [a, b], 1));
      });
      for (let i = 0; i < n; i++) {
        const a = rim[i], b = rim[(i + 1) % n];
        // wind so the cap faces up
        const pa = this.pos.slice(a * 3, a * 3 + 3), pb = this.pos.slice(b * 3, b * 3 + 3);
        const cy = (pa[2] - ct[2]) * (pb[0] - ct[0]) - (pa[0] - ct[0]) * (pb[2] - ct[2]);
        if (cy >= 0) this.idx.push(ci, a, b); else this.idx.push(ci, b, a);
      }
    }
    return u;
  }

  /** A quad whose winding is fixed up to face n. */
  orientedQuad(p, n, attrs) {
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const f = typeof attrs === 'function' ? attrs : () => attrs;
    if (c[0] * n[0] + c[1] * n[1] + c[2] * n[2] >= 0) this.quad(p, n, f);
    else this.quad([p[1], p[0], p[3], p[2]], n, (i) => f([1, 0, 3, 2][i]));
  }

  /** Appends a prebuilt THREE geometry transformed by matrix, with constant extra attributes. */
  geometry(geo, matrix, a) {
    const g = geo.index ? geo : geo;
    const pos = g.attributes.position, nrm = g.attributes.normal;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const base = this.count;
    const f = typeof a === 'function' ? a : () => a;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      this.vertex(v.x, v.y, v.z, n.x, n.y, n.z, f(i, v));
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < pos.count; i++) this.idx.push(base + i);
  }

  get empty() { return this.count === 0; }

  /** Packs everything. zOffset is subtracted from every z (chunk-local geometry). */
  build(zOffset = 0) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(this.pos);
    if (zOffset) for (let i = 2; i < pos.length; i += 3) pos[i] -= zOffset;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
    for (const k in this.spec) geo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(this.extra[k]), this.spec[k]));
    const Index = this.count > 65535 ? Uint32Array : Uint16Array;
    geo.setIndex(new THREE.BufferAttribute(new Index(this.idx), 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}
