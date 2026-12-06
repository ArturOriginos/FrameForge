'use strict';
/* ====== 3D-модели: загрузка (GLB/glTF, OBJ, STL) и отрисовка через WebGL2 ======
   Без внешних библиотек. Модель разбирается один раз в обычные массивы (Model), а Gl3D рисует её в холст.
   Окно предпросмотра и экспорт используют один и тот же код, поэтому картинка совпадает. */
const M3D = (() => {
  /* ---------- матрицы 4×4 (по столбцам, как в WebGL) ---------- */
  const m4 = {
    id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    mul(a, b, o = new Float32Array(16)) {
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
      return o;
    },
    trs(t, q, s, o = new Float32Array(16)) {
      const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
      o[0] = (1 - (yy + zz)) * s[0]; o[1] = (xy + wz) * s[0]; o[2] = (xz - wy) * s[0]; o[3] = 0;
      o[4] = (xy - wz) * s[1]; o[5] = (1 - (xx + zz)) * s[1]; o[6] = (yz + wx) * s[1]; o[7] = 0;
      o[8] = (xz + wy) * s[2]; o[9] = (yz - wx) * s[2]; o[10] = (1 - (xx + yy)) * s[2]; o[11] = 0;
      o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
      return o;
    },
    translate: (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]),
    scale: (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]),
    rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
    rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
    rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); },
    perspective(fovy, asp, n, f) {
      const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
      o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
      return o;
    },
    invert(m) {
      const a = m, o = new Float32Array(16);
      const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5], b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6];
      const b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12], b08 = a[8] * a[15] - a[11] * a[12], b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
      let d = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!d) return m4.id();
      d = 1 / d;
      o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * d; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * d; o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * d; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * d;
      o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * d; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * d; o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * d; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * d;
      o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * d; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * d; o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * d; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * d;
      o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * d; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * d; o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * d; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * d;
      return o;
    },
    /** Матрица нормалей (обратная транспонированная 3×3) для view*model. */
    normal3(m) {
      const i = m4.invert(m);
      return new Float32Array([i[0], i[4], i[8], i[1], i[5], i[9], i[2], i[6], i[10]]);
    },
  };

  /* ---------- чтение бинарных данных ---------- */
  const b64 = (s) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const dirOf = (p) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const CT = { 5120: [Int8Array, 1, 127], 5121: [Uint8Array, 1, 255], 5122: [Int16Array, 2, 32767], 5123: [Uint16Array, 2, 65535], 5125: [Uint32Array, 4, 0], 5126: [Float32Array, 4, 0] };

  /** Читает accessor glTF в «плоский» типизированный массив (без шага). asFloat — привести к float с учётом normalized. */
  function readAccessor(g, bufs, idx, asFloat) {
    const a = g.accessors[idx], n = NC[a.type], [T, bytes, norm] = CT[a.componentType];
    const out = asFloat ? new Float32Array(a.count * n) : new T(a.count * n);
    if (a.bufferView !== undefined) {
      const v = g.bufferViews[a.bufferView], buf = bufs[v.buffer];
      const off = (buf.byteOffset || 0) + (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || bytes * n;
      const dv = new DataView(buf.buffer);
      const rd = a.componentType === 5126 ? (o) => dv.getFloat32(o, true) : a.componentType === 5125 ? (o) => dv.getUint32(o, true)
        : a.componentType === 5123 ? (o) => dv.getUint16(o, true) : a.componentType === 5122 ? (o) => dv.getInt16(o, true)
          : a.componentType === 5121 ? (o) => dv.getUint8(o) : (o) => dv.getInt8(o);
      const k = asFloat && a.normalized && norm ? 1 / norm : 1;
      const direct = stride === bytes * n && !(off % bytes) && (!asFloat || a.componentType === 5126);
      if (direct) out.set(new T(buf.buffer, off, a.count * n));
      else {
        for (let i = 0; i < a.count; i++) for (let j = 0; j < n; j++) {
          let x = rd(off + i * stride + j * bytes) * k;
          if (k !== 1 && x < -1) x = -1;
          out[i * n + j] = x;
        }
      }
    }
    return out;
  }

  /* ---------- нормали ---------- */
  function genNormals(pos, idx) {
    const nrm = new Float32Array(pos.length), cnt = idx ? idx.length : pos.length / 3;
    for (let i = 0; i < cnt; i += 3) {
      const a = idx ? idx[i] : i, b = idx ? idx[i + 1] : i + 1, c = idx ? idx[i + 2] : i + 2;
      const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) { nrm[k * 3] += nx; nrm[k * 3 + 1] += ny; nrm[k * 3 + 2] += nz; }
    }
    for (let i = 0; i < nrm.length; i += 3) {
      const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
      nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
    }
    return nrm;
  }
  const srgb2lin = (c) => [Math.pow(c[0], 2.2), Math.pow(c[1], 2.2), Math.pow(c[2], 2.2)];
  const defMat = () => ({ color: [0.78, 0.8, 0.86, 1], bitmap: null, emissive: [0, 0, 0], metal: 0, rough: 0.7, mode: 0, cutoff: 0.5, wrapS: 10497, wrapT: 10497 });

  /* ---------- glTF / GLB ---------- */
  async function parseGltf(json, bin, readExternal) {
    const g = json;
    if ((g.extensionsRequired || []).includes('KHR_draco_mesh_compression') || (g.extensionsUsed || []).includes('KHR_draco_mesh_compression')) {
      throw new Error('Модель сжата алгоритмом Draco — такие файлы не поддерживаются. Пересохраните модель без сжатия (экспорт в GLB).');
    }
    if ((g.extensionsRequired || []).includes('EXT_meshopt_compression')) throw new Error('Модель сжата Meshopt — не поддерживается. Пересохраните без сжатия.');
    const bufs = [];
    for (const b of g.buffers || []) {
      if (b.uri === undefined) bufs.push(bin || new Uint8Array(b.byteLength));
      else if (b.uri.startsWith('data:')) bufs.push(b64(b.uri.slice(b.uri.indexOf(',') + 1)));
      else bufs.push(await readExternal(b.uri));
    }
    const mime = (u) => (/\.jpe?g$/i.test(u) ? 'image/jpeg' : /\.webp$/i.test(u) ? 'image/webp' : 'image/png');
    const bitmaps = await Promise.all((g.images || []).map(async (im) => {
      try {
        let bytes, type = im.mimeType;
        if (im.uri === undefined) { const v = g.bufferViews[im.bufferView], bf = bufs[v.buffer]; bytes = bf.subarray((v.byteOffset || 0), (v.byteOffset || 0) + v.byteLength); }
        else if (im.uri.startsWith('data:')) { bytes = b64(im.uri.slice(im.uri.indexOf(',') + 1)); type = type || im.uri.slice(5, im.uri.indexOf(';')); }
        else { bytes = await readExternal(im.uri); type = type || mime(im.uri); }
        return await createImageBitmap(new Blob([bytes], { type: type || 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      } catch (e) { return null; }
    }));
    const mats = (g.materials || []).map((m) => {
      const o = defMat(), p = m.pbrMetallicRoughness || {};
      const sg = m.extensions && m.extensions.KHR_materials_pbrSpecularGlossiness;
      o.color = (p.baseColorFactor || (sg && sg.diffuseFactor) || [1, 1, 1, 1]).slice();
      o.metal = p.metallicFactor === undefined ? (sg ? 0 : 1) : p.metallicFactor;
      o.rough = p.roughnessFactor === undefined ? 1 : p.roughnessFactor;
      const ti = (p.baseColorTexture || (sg && sg.diffuseTexture) || {}).index;
      if (ti !== undefined && g.textures && g.textures[ti]) {
        const t = g.textures[ti], sm = t.sampler !== undefined && g.samplers ? g.samplers[t.sampler] : null;
        o.bitmap = bitmaps[t.source] || null;
        if (sm) { o.wrapS = sm.wrapS || 10497; o.wrapT = sm.wrapT || 10497; }
      }
      o.emissive = (m.emissiveFactor || [0, 0, 0]).slice();
      if (m.extensions && m.extensions.KHR_materials_emissive_strength) o.emissive = o.emissive.map((v) => v * (m.extensions.KHR_materials_emissive_strength.emissiveStrength || 1));
      o.mode = m.alphaMode === 'BLEND' ? 2 : m.alphaMode === 'MASK' ? 1 : 0;
      if (m.alphaCutoff !== undefined) o.cutoff = m.alphaCutoff;
      return o;
    });
    const meshes = (g.meshes || []).map((m) => ({
      prims: (m.primitives || []).filter((p) => (p.mode === undefined || p.mode === 4 || p.mode === 5 || p.mode === 6) && p.attributes && p.attributes.POSITION !== undefined).map((p) => {
        const pos = readAccessor(g, bufs, p.attributes.POSITION, true);
        let idx = p.indices !== undefined ? readAccessor(g, bufs, p.indices, false) : null;
        if (!idx) { idx = new Uint32Array(pos.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i; }
        if (p.mode === 5 || p.mode === 6) { // полоса / веер → треугольники
          const t = [];
          for (let i = 2; i < idx.length; i++) {
            if (p.mode === 5) t.push(i % 2 ? idx[i - 1] : idx[i - 2], i % 2 ? idx[i - 2] : idx[i - 1], idx[i]);
            else t.push(idx[0], idx[i - 1], idx[i]);
          }
          idx = new Uint32Array(t);
        }
        if (idx instanceof Uint8Array) idx = Uint16Array.from(idx);
        const A = p.attributes;
        const nrm = A.NORMAL !== undefined ? readAccessor(g, bufs, A.NORMAL, true) : genNormals(pos, idx);
        const uv = A.TEXCOORD_0 !== undefined ? readAccessor(g, bufs, A.TEXCOORD_0, true) : null;
        let col = null;
        if (A.COLOR_0 !== undefined) {
          const n = NC[g.accessors[A.COLOR_0].type], c0 = readAccessor(g, bufs, A.COLOR_0, true);
          col = new Float32Array((c0.length / n) * 4);
          for (let i = 0; i < c0.length / n; i++) { col[i * 4] = c0[i * n]; col[i * 4 + 1] = c0[i * n + 1]; col[i * 4 + 2] = c0[i * n + 2]; col[i * 4 + 3] = n === 4 ? c0[i * n + 3] : 1; }
        }
        const joints = A.JOINTS_0 !== undefined ? Uint16Array.from(readAccessor(g, bufs, A.JOINTS_0, false)) : null;
        const weights = A.WEIGHTS_0 !== undefined ? readAccessor(g, bufs, A.WEIGHTS_0, true) : null;
        return { pos, nrm, uv, col, idx, joints, weights, mat: p.material !== undefined && mats[p.material] ? mats[p.material] : defMat() };
      }),
    }));
    const nodes = (g.nodes || []).map((n, i) => {
      const o = { name: n.name || 'Узел ' + i, children: n.children || [], mesh: n.mesh, skin: n.skin, parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] };
      if (n.matrix) {
        const m = n.matrix;
        o.t = [m[12], m[13], m[14]];
        const sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
        o.s = [sx, sy, sz];
        const r = [m[0] / sx, m[1] / sx, m[2] / sx, m[4] / sy, m[5] / sy, m[6] / sy, m[8] / sz, m[9] / sz, m[10] / sz];
        const tr = r[0] + r[4] + r[8];
        let q;
        if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(r[5] - r[7]) / s, (r[6] - r[2]) / s, (r[1] - r[3]) / s, s / 4]; }
        else if (r[0] > r[4] && r[0] > r[8]) { const s = Math.sqrt(1 + r[0] - r[4] - r[8]) * 2; q = [s / 4, (r[3] + r[1]) / s, (r[6] + r[2]) / s, (r[5] - r[7]) / s]; }
        else if (r[4] > r[8]) { const s = Math.sqrt(1 + r[4] - r[0] - r[8]) * 2; q = [(r[3] + r[1]) / s, s / 4, (r[7] + r[5]) / s, (r[6] - r[2]) / s]; }
        else { const s = Math.sqrt(1 + r[8] - r[0] - r[4]) * 2; q = [(r[6] + r[2]) / s, (r[7] + r[5]) / s, s / 4, (r[1] - r[3]) / s]; }
        o.r = q;
      } else {
        if (n.translation) o.t = n.translation.slice();
        if (n.rotation) o.r = n.rotation.slice();
        if (n.scale) o.s = n.scale.slice();
      }
      return o;
    });
    nodes.forEach((n, i) => n.children.forEach((c) => { if (nodes[c]) nodes[c].parent = i; }));
    const sc = (g.scenes || [])[g.scene || 0];
    const roots = sc && sc.nodes ? sc.nodes : nodes.map((n, i) => i).filter((i) => nodes[i].parent < 0);
    const skins = (g.skins || []).map((s) => {
      const ibm = s.inverseBindMatrices !== undefined ? readAccessor(g, bufs, s.inverseBindMatrices, true) : null;
      const m = new Float32Array(s.joints.length * 16);
      for (let i = 0; i < s.joints.length; i++) m.set(ibm ? ibm.subarray(i * 16, i * 16 + 16) : m4.id(), i * 16);
      return { joints: s.joints, ibm: m };
    });
    const anims = (g.animations || []).map((a, i) => {
      const channels = [];
      let dur = 0;
      for (const ch of a.channels || []) {
        if (!ch.target || ch.target.node === undefined || !['translation', 'rotation', 'scale'].includes(ch.target.path)) continue;
        const s = a.samplers[ch.sampler];
        const times = readAccessor(g, bufs, s.input, true), values = readAccessor(g, bufs, s.output, true);
        if (times.length) dur = Math.max(dur, times[times.length - 1]);
        channels.push({ node: ch.target.node, path: ch.target.path, interp: s.interpolation || 'LINEAR', times, values });
      }
      return { name: a.name || 'Анимация ' + (i + 1), dur, channels };
    });
    return finish({ nodes, roots, meshes, skins, anims });
  }

  /* ---------- поза: анимация узлов и кости ---------- */
  function sampleChannel(ch, t, out) {
    const T = ch.times, n = T.length, w = ch.path === 'rotation' ? 4 : 3, V = ch.values, cubic = ch.interp === 'CUBICSPLINE';
    const val = (k, part) => (cubic ? (k * 3 + part) * w : k * w); // part: 0 in-tangent, 1 value, 2 out-tangent
    if (n === 1 || t <= T[0]) { const o = val(0, 1); for (let j = 0; j < w; j++) out[j] = V[o + j]; return; }
    if (t >= T[n - 1]) { const o = val(n - 1, 1); for (let j = 0; j < w; j++) out[j] = V[o + j]; return; }
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
    const dt = T[hi] - T[lo], u = (t - T[lo]) / dt;
    if (ch.interp === 'STEP') { const o = val(lo, 1); for (let j = 0; j < w; j++) out[j] = V[o + j]; return; }
    if (cubic) {
      const u2 = u * u, u3 = u2 * u, a = val(lo, 1), b = val(hi, 1), mo = val(lo, 2), mi = val(hi, 0);
      for (let j = 0; j < w; j++) out[j] = (2 * u3 - 3 * u2 + 1) * V[a + j] + (u3 - 2 * u2 + u) * dt * V[mo + j] + (-2 * u3 + 3 * u2) * V[b + j] + (u3 - u2) * dt * V[mi + j];
    } else {
      const a = val(lo, 1), b = val(hi, 1);
      if (w === 4) { // кватернион: кратчайший путь
        let dot = 0;
        for (let j = 0; j < 4; j++) dot += V[a + j] * V[b + j];
        const sg = dot < 0 ? -1 : 1;
        for (let j = 0; j < 4; j++) out[j] = V[a + j] * (1 - u) + V[b + j] * sg * u;
      } else for (let j = 0; j < w; j++) out[j] = V[a + j] + (V[b + j] - V[a + j]) * u;
    }
    if (w === 4) { const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1; for (let j = 0; j < 4; j++) out[j] /= l; }
  }
  /** Мировые матрицы всех узлов в момент time секунд анимации animIdx (−1 — исходная поза). */
  function evalPose(model, animIdx, time) {
    const nodes = model.nodes, n = nodes.length;
    const T = nodes.map((x) => x.t.slice()), R = nodes.map((x) => x.r.slice()), Sc = nodes.map((x) => x.s.slice());
    const a = animIdx >= 0 ? model.anims[animIdx] : null;
    if (a) {
      const tmp = [0, 0, 0, 0];
      for (const ch of a.channels) {
        if (!nodes[ch.node]) continue;
        sampleChannel(ch, time, tmp);
        const dst = ch.path === 'translation' ? T[ch.node] : ch.path === 'rotation' ? R[ch.node] : Sc[ch.node];
        for (let j = 0; j < dst.length; j++) dst[j] = tmp[j];
      }
    }
    const world = new Float32Array(n * 16), local = new Float32Array(16);
    const done = new Uint8Array(n);
    const calc = (i) => {
      if (done[i]) return;
      m4.trs(T[i], R[i], Sc[i], local);
      const p = nodes[i].parent;
      if (p >= 0) { calc(p); m4.mul(world.subarray(p * 16, p * 16 + 16), local, world.subarray(i * 16, i * 16 + 16)); }
      else world.set(local, i * 16);
      done[i] = 1;
    };
    for (let i = 0; i < n; i++) calc(i);
    return world;
  }
  function jointMatrices(model, skinIdx, world) {
    const s = model.skins[skinIdx], out = new Float32Array(s.joints.length * 16);
    for (let i = 0; i < s.joints.length; i++) m4.mul(world.subarray(s.joints[i] * 16, s.joints[i] * 16 + 16), s.ibm.subarray(i * 16, i * 16 + 16), out.subarray(i * 16, i * 16 + 16));
    return out;
  }

  /** Габариты (центр и радиус описанной сферы) в исходной позе + сводка для интерфейса. */
  function finish(model) {
    let tris = 0, skinned = false;
    for (const m of model.meshes) for (const p of m.prims) { tris += p.idx.length / 3; if (p.joints && p.weights) skinned = true; }
    const world = evalPose(model, model.anims.length ? 0 : -1, 0);
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    const pts = []; // выборка вершин в мировых координатах
    const grow = (x, y, z) => {
      pts.push(x, y, z);
      if (x < mn[0]) mn[0] = x; if (x > mx[0]) mx[0] = x; if (y < mn[1]) mn[1] = y; if (y > mx[1]) mx[1] = y; if (z < mn[2]) mn[2] = z; if (z > mx[2]) mx[2] = z;
    };
    const meshNodes = model.nodes.map((n, i) => i).filter((i) => model.nodes[i].mesh !== undefined && model.meshes[model.nodes[i].mesh]);
    for (const ni of meshNodes) {
      const nd = model.nodes[ni], W = world.subarray(ni * 16, ni * 16 + 16);
      const jm = nd.skin !== undefined && model.skins[nd.skin] ? jointMatrices(model, nd.skin, world) : null;
      for (const p of model.meshes[nd.mesh].prims) {
        const cnt = p.pos.length / 3, step = Math.max(1, Math.floor(cnt / 25000));
        for (let v = 0; v < cnt; v += step) {
          const x = p.pos[v * 3], y = p.pos[v * 3 + 1], z = p.pos[v * 3 + 2];
          if (jm && p.joints && p.weights) {
            let X = 0, Y = 0, Z = 0;
            for (let k = 0; k < 4; k++) {
              const w = p.weights[v * 4 + k];
              if (!w) continue;
              const J = jm.subarray(p.joints[v * 4 + k] * 16, p.joints[v * 4 + k] * 16 + 16);
              X += w * (J[0] * x + J[4] * y + J[8] * z + J[12]); Y += w * (J[1] * x + J[5] * y + J[9] * z + J[13]); Z += w * (J[2] * x + J[6] * y + J[10] * z + J[14]);
            }
            grow(X, Y, Z);
          } else grow(W[0] * x + W[4] * y + W[8] * z + W[12], W[1] * x + W[5] * y + W[9] * z + W[13], W[2] * x + W[6] * y + W[10] * z + W[14]);
        }
      }
    }
    if (!isFinite(mn[0])) throw new Error('В модели нет геометрии.');
    const center = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    let r2 = 0;
    for (let i = 0; i < pts.length; i += 3) r2 = Math.max(r2, (pts[i] - center[0]) ** 2 + (pts[i + 1] - center[1]) ** 2 + (pts[i + 2] - center[2]) ** 2);
    const radius = Math.max(1e-6, Math.sqrt(r2));
    model.center = center; model.radius = radius;
    model.info = { tris: Math.round(tris), skinned, anims: model.anims.map((a) => ({ name: a.name, dur: a.dur })) };
    return model;
  }

  /* ---------- OBJ (+ MTL) ---------- */
  async function parseObj(text, readExternal) {
    const P = [], UV = [], N = [];
    const groups = new Map(); // материал → {map, pos, nrm, uv, idx}
    let mtl = {}, cur = '';
    const getG = (name) => {
      if (!groups.has(name)) groups.set(name, { map: new Map(), pos: [], nrm: [], uv: [], idx: [], hasN: true, hasUV: true });
      return groups.get(name);
    };
    const mtlFiles = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === '#') continue;
      const t = line.split(/\s+/), k = t[0];
      if (k === 'v') P.push(+t[1], +t[2], +t[3]);
      else if (k === 'vt') UV.push(+t[1], +t[2]);
      else if (k === 'vn') N.push(+t[1], +t[2], +t[3]);
      else if (k === 'mtllib') mtlFiles.push(line.slice(7).trim());
      else if (k === 'usemtl') cur = line.slice(7).trim();
      else if (k === 'f') {
        const g = getG(cur), ids = [];
        for (let i = 1; i < t.length; i++) {
          let id = g.map.get(t[i]);
          if (id === undefined) {
            const [vi, ti, ni] = t[i].split('/');
            const fix = (s, len) => { const n = parseInt(s, 10); return n < 0 ? len + n : n - 1; };
            const v = fix(vi, P.length / 3);
            id = g.pos.length / 3;
            g.pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
            if (ti) { const u = fix(ti, UV.length / 2); g.uv.push(UV[u * 2], 1 - UV[u * 2 + 1]); } else { g.uv.push(0, 0); g.hasUV = false; }
            if (ni) { const n = fix(ni, N.length / 3); g.nrm.push(N[n * 3], N[n * 3 + 1], N[n * 3 + 2]); } else { g.nrm.push(0, 0, 0); g.hasN = false; }
            g.map.set(t[i], id);
          }
          ids.push(id);
        }
        for (let i = 2; i < ids.length; i++) g.idx.push(ids[0], ids[i - 1], ids[i]);
      }
    }
    for (const f of mtlFiles) { // материалы из .mtl (если файл рядом)
      try {
        const bytes = await readExternal(f), cur2 = { name: null };
        for (const raw of new TextDecoder().decode(bytes).split(/\r?\n/)) {
          const l = raw.trim(), t = l.split(/\s+/);
          if (t[0] === 'newmtl') { cur2.name = l.slice(7).trim(); mtl[cur2.name] = defMat(); mtl[cur2.name].color = [0.8, 0.8, 0.8, 1]; }
          else if (!cur2.name) continue;
          else if (t[0] === 'Kd') mtl[cur2.name].color = [...srgb2lin([+t[1], +t[2], +t[3]]), mtl[cur2.name].color[3]];
          else if (t[0] === 'd') { mtl[cur2.name].color[3] = +t[1]; if (+t[1] < 1) mtl[cur2.name].mode = 2; }
          else if (t[0] === 'Tr') { mtl[cur2.name].color[3] = 1 - +t[1]; if (+t[1] > 0) mtl[cur2.name].mode = 2; }
          else if (t[0] === 'Ke') mtl[cur2.name].emissive = srgb2lin([+t[1], +t[2], +t[3]]);
          else if (t[0] === 'map_Kd') {
            try {
              const file = l.replace(/^map_Kd\s+/, '').replace(/^(-\S+\s+\S+\s+)+/, '').trim();
              const bytes2 = await readExternal(file);
              mtl[cur2.name].bitmap = await createImageBitmap(new Blob([bytes2]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
              mtl[cur2.name].color = [1, 1, 1, mtl[cur2.name].color[3]];
            } catch (e) { /* текстуры может не быть */ }
          }
        }
      } catch (e) { /* .mtl не найден — используем серый */ }
    }
    const prims = [];
    for (const [name, g] of groups) {
      if (!g.idx.length) continue;
      const pos = Float32Array.from(g.pos), idx = g.pos.length / 3 > 65535 ? Uint32Array.from(g.idx) : Uint16Array.from(g.idx);
      prims.push({ pos, nrm: g.hasN ? Float32Array.from(g.nrm) : genNormals(pos, idx), uv: g.hasUV ? Float32Array.from(g.uv) : null, col: null, idx, joints: null, weights: null, mat: mtl[name] || defMat() });
    }
    if (!prims.length) throw new Error('В OBJ-файле нет граней.');
    return finish({ nodes: [{ name: 'Модель', children: [], mesh: 0, skin: undefined, parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }], roots: [0], meshes: [{ prims }], skins: [], anims: [] });
  }

  /* ---------- STL ---------- */
  function parseStl(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos;
    const binary = bytes.byteLength >= 84 && 84 + dv.getUint32(80, true) * 50 === bytes.byteLength;
    if (binary) {
      const n = dv.getUint32(80, true);
      pos = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
    } else {
      const text = new TextDecoder().decode(bytes), a = [], re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
      let m;
      while ((m = re.exec(text))) a.push(+m[1], +m[2], +m[3]);
      pos = Float32Array.from(a);
    }
    if (!pos.length) throw new Error('В STL-файле нет треугольников.');
    const idx = new Uint32Array(pos.length / 3);
    for (let i = 0; i < idx.length; i++) idx[i] = i;
    const mat = defMat();
    mat.color = [0.72, 0.74, 0.8, 1]; mat.metal = 0.1; mat.rough = 0.5;
    // STL обычно «Z вверх» — поворачиваем в «Y вверх»
    const q = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    return finish({ nodes: [{ name: 'Модель', children: [], mesh: 0, skin: undefined, parent: -1, t: [0, 0, 0], r: q, s: [1, 1, 1] }], roots: [0], meshes: [{ prims: [{ pos, nrm: genNormals(pos, idx), uv: null, col: null, idx, joints: null, weights: null, mat }] }], skins: [], anims: [] });
  }

  /* ---------- загрузка файла ---------- */
  const cache = new Map(); // путь → { model, promise, error }
  const readFile = (p) => window.ff.readFile(p).then((b) => (b instanceof Uint8Array ? b : new Uint8Array(b)));
  async function loadFile(path) {
    const ext = path.split('.').pop().toLowerCase(), base = dirOf(path);
    const rel = (uri) => readFile(base + decodeURIComponent(uri));
    const bytes = await readFile(path);
    if (ext === 'glb') {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('Это не GLB-файл.');
      let off = 12, json = null, bin = null;
      while (off + 8 <= bytes.byteLength) {
        const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
        const chunk = bytes.subarray(off + 8, off + 8 + len);
        if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
        else if (type === 0x004e4942 && !bin) bin = chunk;
        off += 8 + len + ((4 - (len % 4)) % 4);
      }
      if (!json) throw new Error('В GLB-файле нет данных сцены.');
      return parseGltf(json, bin, rel);
    }
    if (ext === 'gltf') return parseGltf(JSON.parse(new TextDecoder().decode(bytes)), null, rel);
    if (ext === 'obj') return parseObj(new TextDecoder().decode(bytes), rel);
    if (ext === 'stl') return parseStl(bytes);
    throw new Error('Формат .' + ext + ' не поддерживается (нужен GLB, glTF, OBJ или STL).');
  }
  /** Загружает модель (один раз на файл). */
  function load(path) {
    let e = cache.get(path);
    if (!e) {
      e = { model: null, error: null };
      e.promise = loadFile(path).then((m) => { e.model = m; return m; }, (err) => { e.error = err; throw err; });
      e.promise.catch(() => {});
      cache.set(path, e);
    }
    return e.promise;
  }
  /** Уже загруженная модель или null (при первом обращении запускает загрузку и по готовности зовёт onReady). */
  function get(path, onReady) {
    const e = cache.get(path);
    if (e && e.model) return e.model;
    if (!e) load(path).then(() => onReady && onReady(), () => {});
    return null;
  }
  const errorOf = (path) => { const e = cache.get(path); return e && e.error; };

  /* ---------- WebGL2 ---------- */
  const VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV; layout(location=3) in vec4 aCol;
layout(location=4) in uvec4 aJoints; layout(location=5) in vec4 aWeights;
uniform mat4 uProj, uView, uModel; uniform mat3 uNrm; uniform bool uSkin; uniform highp sampler2D uJoints;
out vec3 vN; out vec2 vUV; out vec4 vCol; out vec3 vV;
mat4 jm(uint j) { int r = int(j); return mat4(texelFetch(uJoints, ivec2(0, r), 0), texelFetch(uJoints, ivec2(1, r), 0), texelFetch(uJoints, ivec2(2, r), 0), texelFetch(uJoints, ivec2(3, r), 0)); }
void main() {
  vec4 p = vec4(aPos, 1.0); vec3 n = aNrm;
  if (uSkin) {
    mat4 s = aWeights.x * jm(aJoints.x) + aWeights.y * jm(aJoints.y) + aWeights.z * jm(aJoints.z) + aWeights.w * jm(aJoints.w);
    p = s * p; n = mat3(s) * n;
  }
  vec4 vp = uView * uModel * p;
  vV = vp.xyz; vN = uNrm * n; vUV = aUV; vCol = aCol;
  gl_Position = uProj * vp;
}`;
  const FS = `#version 300 es
precision highp float;
in vec3 vN; in vec2 vUV; in vec4 vCol; in vec3 vV;
uniform sampler2D uTex; uniform bool uHasTex; uniform vec4 uBase; uniform vec3 uEmis; uniform float uMetal, uRough, uLight, uCutoff; uniform int uMode;
out vec4 o;
void main() {
  vec4 b = uBase * vCol;
  if (uHasTex) { vec4 t = texture(uTex, vUV); t.rgb = pow(t.rgb, vec3(2.2)); b *= t; }
  if (uMode == 1 && b.a < uCutoff) discard;
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(-vV);
  vec3 l1 = normalize(vec3(-0.45, 0.65, 0.62)), l2 = normalize(vec3(0.7, -0.2, 0.3));
  float d1 = max(dot(n, l1), 0.0), d2 = max(dot(n, l2), 0.0), hemi = 0.5 + 0.5 * n.y;
  vec3 diff = b.rgb * (1.0 - uMetal * 0.6);
  vec3 col = diff * (0.34 * hemi + 0.95 * d1 + 0.3 * d2) * uLight;
  float gloss = 1.0 - uRough;
  float sp = pow(max(dot(n, normalize(l1 + v)), 0.0), mix(10.0, 110.0, gloss)) * (0.12 + 0.5 * gloss + 0.4 * uMetal);
  col += sp * uLight * mix(vec3(1.0), b.rgb, uMetal) * step(0.0, d1);
  col += uEmis;
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  float a = uMode == 2 ? b.a : 1.0;
  o = vec4(col * a, a);
}`;

  class Gl3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.gpu = new Map();
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.gpu = new Map(); this.init(); });
      this.init();
    }
    init() {
      const gl = this.gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false });
      if (!gl) throw new Error('В этой системе не работает WebGL 2 — 3D-модели показать нельзя.');
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Шейдер: ' + gl.getShaderInfoLog(s));
        return s;
      };
      const pr = this.prog = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('Шейдер: ' + gl.getProgramInfoLog(pr));
      this.u = {};
      for (const n of ['uProj', 'uView', 'uModel', 'uNrm', 'uSkin', 'uJoints', 'uTex', 'uHasTex', 'uBase', 'uEmis', 'uMetal', 'uRough', 'uLight', 'uCutoff', 'uMode']) this.u[n] = gl.getUniformLocation(pr, n);
      this.jointTex = gl.createTexture();
      this.white = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    }
    resize(w, h) { if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; } }
    upload(model) {
      const gl = this.gl;
      let g = this.gpu.get(model);
      if (g) return g;
      const buf = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
      const texs = new Map();
      g = { meshes: model.meshes.map((m) => m.prims.map((p) => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        buf(p.pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        buf(p.nrm); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
        if (p.uv) { buf(p.uv); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0); } else { gl.disableVertexAttribArray(2); gl.vertexAttrib2f(2, 0, 0); }
        if (p.col) { buf(p.col); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0); } else { gl.disableVertexAttribArray(3); gl.vertexAttrib4f(3, 1, 1, 1, 1); }
        if (p.joints && p.weights) {
          buf(p.joints); gl.enableVertexAttribArray(4); gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_SHORT, 0, 0);
          buf(p.weights); gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0);
        } else { gl.disableVertexAttribArray(4); gl.vertexAttribI4ui(4, 0, 0, 0, 0); gl.disableVertexAttribArray(5); gl.vertexAttrib4f(5, 1, 0, 0, 0); }
        buf(p.idx, gl.ELEMENT_ARRAY_BUFFER);
        let tex = null;
        const bm = p.mat.bitmap;
        if (bm) {
          tex = texs.get(bm);
          if (!tex) {
            tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bm);
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, p.mat.wrapS);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, p.mat.wrapT);
            texs.set(bm, tex);
          }
        }
        return { vao, count: p.idx.length, type: p.idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mat: p.mat, tex, skinned: !!(p.joints && p.weights) };
      })) };
      gl.bindVertexArray(null);
      this.gpu.set(model, g);
      return g;
    }
    /**
     * Рисует модель в холст (прозрачный фон, альфа с предумножением).
     * o: x, y (% кадра), dx, dy (доли кадра), z (%), scale (1 = 100%), rotX, rotY, rotZ (°), fov (°), light (0..2), anim (индекс или −1), time (сек)
     * Возвращает { cx, cy, r } — центр и радиус охвата модели на экране в пикселях.
     */
    render(model, o) {
      const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
      if (this.lost) return null;
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const gpu = this.upload(model);
      const fov = ((o.fov || 30) * Math.PI) / 180, D0 = 1 / (0.55 * Math.tan(fov / 2)), D = D0 / Math.max(0.1, 1 + (o.z || 0) / 100);
      const proj = m4.mul(m4.translate(((o.x || 0) / 100 + (o.dx || 0)) * 2, -((o.y || 0) / 100 + (o.dy || 0)) * 2, 0), m4.perspective(fov, W / H, Math.max(0.02, D * 0.02), D * 40 + 50));
      // нормировка модели: центр в начало координат, радиус 1
      const k = 1 / model.radius, s = o.scale === undefined ? 1 : o.scale;
      let M = m4.mul(m4.scale(k, k, k), m4.translate(-model.center[0], -model.center[1], -model.center[2]));
      const rot = m4.mul(m4.rotZ(((o.rotZ || 0) * Math.PI) / 180), m4.mul(m4.rotX(((o.rotX || 0) * Math.PI) / 180), m4.rotY(((o.rotY || 0) * Math.PI) / 180)));
      const base = m4.mul(rot, m4.mul(m4.scale(s, s, s), M));
      const view = m4.translate(0, 0, -D);
      const world = evalPose(model, o.anim === undefined ? -1 : o.anim, o.time || 0);
      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(this.u.uProj, false, proj); gl.uniformMatrix4fv(this.u.uView, false, view);
      gl.uniform1f(this.u.uLight, o.light === undefined ? 1 : o.light);
      gl.uniform1i(this.u.uTex, 0); gl.uniform1i(this.u.uJoints, 1);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
      const draws = [];
      model.nodes.forEach((nd, ni) => {
        if (nd.mesh === undefined || !gpu.meshes[nd.mesh]) return;
        const skin = nd.skin !== undefined && model.skins[nd.skin] ? nd.skin : -1;
        for (const p of gpu.meshes[nd.mesh]) draws.push({ p, ni, skin });
      });
      // сначала непрозрачное, потом полупрозрачное
      draws.sort((a, b) => (a.p.mat.mode === 2) - (b.p.mat.mode === 2));
      let jmCache = new Map();
      for (const d of draws) {
        const mat = d.p.mat, skinned = d.p.skinned && d.skin >= 0;
        const Mm = skinned ? base : m4.mul(base, world.subarray(d.ni * 16, d.ni * 16 + 16));
        gl.uniformMatrix4fv(this.u.uModel, false, Mm);
        gl.uniformMatrix3fv(this.u.uNrm, false, m4.normal3(m4.mul(view, Mm)));
        gl.uniform1i(this.u.uSkin, skinned ? 1 : 0);
        if (skinned) {
          let jm = jmCache.get(d.skin);
          if (!jm) { jm = jointMatrices(model, d.skin, world); jmCache.set(d.skin, jm); }
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.jointTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, jm.length / 16, 0, gl.RGBA, gl.FLOAT, jm);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, d.p.tex || this.white);
        gl.uniform1i(this.u.uHasTex, d.p.tex ? 1 : 0);
        gl.uniform4fv(this.u.uBase, mat.color);
        gl.uniform3fv(this.u.uEmis, mat.emissive);
        gl.uniform1f(this.u.uMetal, Math.min(1, mat.metal)); gl.uniform1f(this.u.uRough, mat.rough);
        gl.uniform1f(this.u.uCutoff, mat.cutoff); gl.uniform1i(this.u.uMode, mat.mode);
        if (mat.mode === 2) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
        gl.bindVertexArray(d.p.vao);
        gl.drawElements(gl.TRIANGLES, d.p.count, d.p.type, 0);
      }
      gl.bindVertexArray(null); gl.depthMask(true); gl.disable(gl.BLEND);
      const r = (H / 2) * (s / (D * Math.tan(fov / 2)));
      return { cx: W / 2 + ((o.x || 0) / 100 + (o.dx || 0)) * W, cy: H / 2 + ((o.y || 0) / 100 + (o.dy || 0)) * H, r };
    }
    dispose() { try { const e = this.gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); } catch (err) { /* ignore */ } }
  }

  /* ---------- удобные обёртки для клипов ---------- */
  /** Параметры 3D-клипа в момент tl (сек от начала клипа) → параметры render(). st — результат clipState(). */
  function paramsFor(model, c, st, tl) {
    const mc = c.model || {};
    let anim = mc.anim === undefined ? (model.anims.length ? 0 : -1) : mc.anim, time = 0;
    if (anim >= model.anims.length) anim = -1;
    if (anim >= 0) {
      const d = model.anims[anim].dur || 1, tm = tl * (mc.animSpeed ?? 1);
      time = mc.loop === false ? Math.min(tm, d) : d > 0 ? tm % d : 0;
    }
    return { x: st.x, y: st.y, dx: st.dx, dy: st.dy, z: st.z, scale: st.scale, rotX: st.rotX, rotY: st.rotY + (mc.spin || 0) * tl, rotZ: st.rot, fov: mc.fov || 30, light: (mc.light ?? 100) / 100, anim, time };
  }
  let sharedPreview = null, sharedThumb = null;
  /** Общий холст для окна предпросмотра. */
  function previewGl(W, H) {
    if (!sharedPreview) sharedPreview = new Gl3D(document.createElement('canvas'));
    sharedPreview.resize(W, H);
    return sharedPreview;
  }
  /** Миниатюра модели (PNG data URL) для списка файлов. */
  function thumb(model, w = 168, h = 112) {
    if (!sharedThumb) sharedThumb = new Gl3D(document.createElement('canvas'));
    sharedThumb.resize(w, h);
    sharedThumb.render(model, { rotY: -35, rotX: 14, scale: 1.05, anim: model.anims.length ? 0 : -1, time: 0 });
    return sharedThumb.canvas.toDataURL('image/png');
  }

  return { load, get, errorOf, Gl3D, paramsFor, previewGl, thumb, m4, evalPose, cache };
})();
