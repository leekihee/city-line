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
