// Hero: interactive 3D rollout. The point cloud lifted from WAMderer's own predicted depth and camera grows along the
// predicted camera path (one colour per goal) while the generated video plays; a chase camera follows, then pulls up to
// an overview. Drag to orbit. Data = the 3D demo's (demo/data/<id>.bin, demo/media/<id>.mp4, <id>_in.jpg).
(function () {
  const root = document.getElementById("hv"); if (!root) return;
  const ID = root.dataset.id, FPS = 16, RATE = 1.5, num = (k, v) => (root.dataset[k] ? +root.dataset[k] : v);
  const BACK = num("back", 5), HIGH = num("high", 3.6), AHEAD = num("ahead", 6);     // chase rig, in camera heights
  const SEG = [[230, 90, 70], [226, 84, 150], [150, 90, 220], [84, 110, 230]];
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = s => root.querySelector(s);
  const vid = $(".hv-vid"), host = $(".hv-3d"), bar = $(".hv-prog i"), btn = $(".hv-play"), reset = $(".hv-reset"),
        goalN = $(".hv-goaln"), tiles = [...root.querySelectorAll(".hv-g")];

  function script(src) {
    return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }
  function parse(buf) {
    const L = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, L)));
    const n = head.n; let o = 4 + L;
    const pos = new Int16Array(buf, o, n * 3); o += n * 6 + ((4 - (n * 6) % 4) % 4);
    const col = new Uint8Array(buf, o, n * 3); o += n * 3 + ((4 - (n * 3) % 4) % 4);
    return { head, pos, col, key: new Uint8Array(buf, o, n) };
  }
  const segOf = (f, T) => f < 77 ? 0 : Math.min(3, 1 + Math.floor((f - 77) / Math.max((T - 77) / 3, 1)));
  const smooth = (A, r) => A.map((_, i) => { const s = [0, 0, 0]; let n = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(A.length - 1, i + r); j++) { s[0] += A[j][0]; s[1] += A[j][1]; s[2] += A[j][2]; n++; }
    return [s[0] / n, s[1] / n, s[2] / n]; });

  async function start() {
    await script("https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js");
    await script("https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js");
    const r = await fetch(root.dataset.bin); if (!r.ok) throw new Error("HTTP " + r.status);
    const d = parse(await r.arrayBuffer()), H = d.head, T = H.frames, path = H.path;
    // ---- scene scale: camera height above the ground under the path
    const pv = smooth(path, 3).map(p => new THREE.Vector3(...p)), ys = path.map(p => p[1]).sort((a, b) => a - b), ycam = ys[ys.length >> 1];
    const near = [];
    for (let i = 0; i < d.head.n; i += 7) {
      const x = d.pos[3 * i] / 100, z = d.pos[3 * i + 2] / 100;
      for (let k = 0; k < T; k += 8) { const dx = x - path[k][0], dz = z - path[k][2]; if (dx * dx + dz * dz < 9) { near.push(d.pos[3 * i + 1] / 100); break; } }
    }
    near.sort((a, b) => a - b); const yg = near.length > 50 ? near[Math.floor(near.length * .05)] : ycam - 1.5, hc = Math.max(.3, ycam - yg);
    // ---- points: drop the sky and far clutter (high above the ground or far from the route)
    const keep = [], P = [], C = [], K = [];
    for (let i = 0; i < H.n; i++) {
      const x = d.pos[3 * i] / 100, y = d.pos[3 * i + 1] / 100, z = d.pos[3 * i + 2] / 100;
      if (!H.vox && y > yg + 4.2 * hc) continue;                     // the hero .bin is already filtered (make_hero_bin.py)
      let ok = !!H.vox; if (!ok) for (let k = 0; k < T; k += 6) { const dx = x - path[k][0], dz = z - path[k][2]; if (dx * dx + dz * dz < 81 * hc * hc / 1.6) { ok = true; break; } }
      if (!ok) continue;
      P.push(x, y, z); C.push(d.col[3 * i] / 255, d.col[3 * i + 1] / 255, d.col[3 * i + 2] / 255); K.push(d.key[i]);
    }
    const cum = []; { let j = 0; for (let k = 0; k < H.counts.length; k++) { while (j < K.length && K[j] <= k) j++; cum.push(j); } }

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75)); host.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, .05, 600);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
    const dot = document.createElement("canvas"); dot.width = dot.height = 64; const dc = dot.getContext("2d");
    dc.beginPath(); dc.arc(32, 32, 30, 0, 2 * Math.PI); dc.fillStyle = "#fff"; dc.fill();            // round points
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: (H.vox ? 1.75 * H.vox : .11 * hc), vertexColors: true, sizeAttenuation: true,
                                                                map: new THREE.CanvasTexture(dot), alphaTest: .5 }));
    scene.add(pts);
    // ---- path: a tube coloured per goal segment (white halo underneath), revealed with the video
    const curve = new THREE.CatmullRomCurve3(pv), NS = T - 1, RS = 6;
    const arc = [0]; for (let i = 1; i < T; i++) arc.push(arc[i - 1] + pv[i].distanceTo(pv[i - 1]));
    const ringOf = f => Math.round(arc[f] / arc[T - 1] * NS), frameOfRing = j => { const a = j / NS * arc[T - 1]; let f = 0; while (f < T - 1 && arc[f + 1] <= a) f++; return f; };
    function tube(rad, colorFn, opts) {
      const tg = new THREE.TubeGeometry(curve, NS, rad, RS, false), n = tg.attributes.position.count, cc = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) { const c = colorFn(frameOfRing(Math.floor(v / (RS + 1)))); cc[3 * v] = c[0] / 255; cc[3 * v + 1] = c[1] / 255; cc[3 * v + 2] = c[2] / 255; }
      tg.setAttribute("color", new THREE.BufferAttribute(cc, 3));
      const m = new THREE.Mesh(tg, new THREE.MeshBasicMaterial(Object.assign({ vertexColors: true }, opts))); scene.add(m); return m;
    }
    const halo = tube(.075 * hc, () => [255, 255, 255], { side: THREE.BackSide });     // white outline around the coloured tube
    const line = tube(.045 * hc, f => SEG[segOf(f, T)], {});
    const gidx = [76, 152, 228, T - 1].filter(i => i < T), marks = gidx.map((f, k) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(.16 * hc, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(...SEG[k].map(c => c / 255)) }));
      m.position.copy(pv[f]); m.visible = false; scene.add(m); return m; });
    // ---- current camera: a small frustum
    const fr = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false }));
    fr.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
    const frl = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
    frl.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 3), 3)); scene.add(fr); scene.add(frl);
    // ---- chase rig on a smoothed path, then an overview of the whole route
    const sp = smooth(path, 10).map(p => new THREE.Vector3(...p)), hd = [];
    for (let i = 0; i < T; i++) { const a = sp[Math.max(0, i - 8)], b = sp[Math.min(T - 1, i + 8)]; hd.push(new THREE.Vector3(b.x - a.x, 0, b.z - a.z)); }
    const hs = smooth(hd.map(v => [v.x, 0, v.z]), 20).map(v => new THREE.Vector3(...v).normalize());
    const UP = new THREE.Vector3(0, 1, 0);
    const chase = f => ({ eye: sp[f].clone().addScaledVector(hs[f], -BACK * hc).addScaledVector(UP, HIGH * hc),
                          tgt: sp[f].clone().addScaledVector(hs[f], AHEAD * hc).addScaledVector(UP, -.5 * hc) });
    // overview: route long axis horizontal, seen from the open side (fewer tall points) at ~50 deg
    let mx = 0, mz = 0; pv.forEach(p => { mx += p.x; mz += p.z; }); mx /= T; mz /= T;
    let sxx = 0, sxz = 0, szz = 0; pv.forEach(p => { const a = p.x - mx, b = p.z - mz; sxx += a * a; sxz += a * b; szz += b * b; });
    const th = .5 * Math.atan2(2 * sxz, sxx - szz), ax = new THREE.Vector3(Math.cos(th), 0, Math.sin(th)), perp = new THREE.Vector3(-ax.z, 0, ax.x);
    let side = 0; for (let i = 0; i < K.length; i += 11) if (P[3 * i + 1] > yg + 1.5 * hc) side += (P[3 * i] - mx) * perp.x + (P[3 * i + 2] - mz) * perp.z;
    if (side > 0) perp.negate();
    let ext = 0, ext2 = 0; pv.forEach(p => { ext = Math.max(ext, Math.abs((p.x - mx) * ax.x + (p.z - mz) * ax.z));
                                             ext2 = Math.max(ext2, Math.abs((p.x - mx) * perp.x + (p.z - mz) * perp.z)); });
    const otgt = new THREE.Vector3(mx, yg + .5 * hc, mz), el = THREE.MathUtils.degToRad(46);
    function oeyeNow() {                                                  // fit the route's long axis to the current aspect
      const th = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(camera.aspect, 1.9);
      const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));            // and the route's width + walls vertically
      const od = Math.max(6 * hc, (ext + 2.2 * hc) / th, (ext2 + 3 * hc) * Math.sin(el) / tv + 2.2 * hc);
      return otgt.clone().addScaledVector(perp, od * Math.cos(el)).addScaledVector(UP, od * Math.sin(el));
    }

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = .08; controls.enablePan = false; controls.enableZoom = false;
    let auto = true;
    controls.addEventListener("start", () => { auto = false; reset.hidden = false; root.classList.add("hv-free"); });
    reset.addEventListener("click", () => { auto = true; reset.hidden = true; root.classList.remove("hv-free"); });

    function resize() { const w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    new ResizeObserver(resize).observe(host); resize();

    // ---- tiles: the four goals, cropped from the inputs strip (start + 4 goals, 192 px tiles, 6 px gaps)
    tiles.forEach((t, k) => { t.style.backgroundImage = `url(demo/media/${ID}_in.jpg)`; t.style.backgroundSize = `${996 / 192 * 100}% 100%`;
                              t.style.backgroundPosition = `${198 * (k + 1) / (996 - 192) * 100}% 0`; });

    // ---- clock: the generated video; after the last frame the camera cranes up, holds, and the loop restarts
    const CRANE = 2.6, HOLD = 2.2; let endT = null, visible = true, lastF = -1;
    const ease = x => x * x * (3 - 2 * x);
    function setFrame(f) {
      if (f === lastF) return; lastF = f;
      const k = Math.min(cum.length - 1, Math.floor(f / 4)); g.setDrawRange(0, cum[k]);
      const cnt = ringOf(f) * RS * 6; halo.geometry.setDrawRange(0, cnt); line.geometry.setDrawRange(0, cnt);
      marks.forEach((m, i) => { m.visible = f >= gidx[i]; });
      const sg = segOf(f, T), c = new THREE.Color(...SEG[sg].map(x => x / 255));
      fr.material.color = c; frl.material.color = c;
      const p = pv[f], fw = new THREE.Vector3(...H.fwd[f]).normalize(), rt = new THREE.Vector3().crossVectors(fw, UP).normalize(), up = new THREE.Vector3().crossVectors(rt, fw);
      const L = .55 * hc, q = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => p.clone().addScaledVector(fw, L).addScaledVector(rt, a * .62 * L).addScaledVector(up, b * .42 * L));
      const tri = [p, q[0], q[1], p, q[1], q[2], p, q[2], q[3], p, q[3], q[0]], seg = [p, q[0], p, q[1], p, q[2], p, q[3], q[0], q[1], q[1], q[2], q[2], q[3], q[3], q[0]];
      const A = fr.geometry.attributes.position.array, B = frl.geometry.attributes.position.array;
      tri.forEach((v, i) => { A[3 * i] = v.x; A[3 * i + 1] = v.y; A[3 * i + 2] = v.z; }); seg.forEach((v, i) => { B[3 * i] = v.x; B[3 * i + 1] = v.y; B[3 * i + 2] = v.z; });
      fr.geometry.attributes.position.needsUpdate = true; frl.geometry.attributes.position.needsUpdate = true;
      fr.geometry.computeBoundingSphere(); frl.geometry.computeBoundingSphere();
      goalN.textContent = sg + 1; goalN.style.color = `rgb(${SEG[sg]})`;
      tiles.forEach((t, i) => { t.classList.toggle("on", i === sg); t.classList.toggle("done", i < sg); t.style.borderColor = i <= sg ? `rgb(${SEG[i]})` : ""; });
      bar.style.width = `${(f + 1) / T * 100}%`; bar.style.background = `rgb(${SEG[sg]})`;
    }
    function placeCam(eye, tgt) { camera.position.copy(eye); controls.target.copy(tgt); camera.lookAt(tgt); }
    // own clock (frames, fractional) drives the 3D; the video follows it, so the 3D still plays if the video cannot
    let tf = 0, playing = false, prevNow = null;
    function syncVid(force) {
      const want = Math.min(tf, T - 1) / FPS;
      if (force || Math.abs(vid.currentTime - want) > .3) { try { vid.currentTime = want; } catch (e) {} }
      if (playing && endT === null && vid.paused) { vid.playbackRate = RATE; const p = vid.play(); if (p) p.catch(() => {}); }
      if ((!playing || endT !== null) && !vid.paused) vid.pause();
    }
    function play() { playing = true; btn.classList.remove("paused"); if (endT !== null && tf >= T - 1) { endT = null; tf = 0; } syncVid(true); }
    function pause() { playing = false; btn.classList.add("paused"); syncVid(); }
    btn.addEventListener("click", () => { playing ? pause() : play(); });
    $(".hv-prog").addEventListener("click", e => { const r = e.currentTarget.getBoundingClientRect();
      tf = Math.max(0, Math.min(.999, (e.clientX - r.left) / r.width)) * (T - 1); endT = null; syncVid(true); });
    new IntersectionObserver(es => { visible = es[0].isIntersecting; if (!visible) vid.pause(); else syncVid(); }).observe(root);
    function chaseF(x) {
      const i = Math.floor(x), j = Math.min(T - 1, i + 1), w = x - i, a = chase(i), b = chase(j);
      return { eye: a.eye.lerp(b.eye, w), tgt: a.tgt.lerp(b.tgt, w) };
    }
    function tick(now) {
      requestAnimationFrame(tick);
      const dt = prevNow === null ? 0 : Math.min(.1, (now - prevNow) / 1000); prevNow = now;
      if (!visible) return;
      if (playing && endT === null) {
        tf += dt * FPS * RATE;
        if (tf >= T - 1) { tf = T - 1; endT = now; }
        syncVid();
      }
      setFrame(Math.min(T - 1, Math.floor(tf)));
      if (auto) {
        const c = chaseF(Math.min(tf, T - 1)); let eye = c.eye, tgt = c.tgt;
        if (endT !== null) {
          const s = root.hvCraneS != null ? root.hvCraneS : (now - endT) / 1000, w = ease(Math.min(1, s / CRANE));   // hvCraneS: stills
          eye = eye.lerp(oeyeNow(), w); tgt = tgt.lerp(otgt, w);
          if (s > CRANE + HOLD && playing && !reduce) { endT = null; tf = 0; syncVid(true); }
        }
        placeCam(eye, tgt);
      }
      controls.update(); renderer.render(scene, camera);
    }
    root.hvSeek = (f, end) => { pause(); auto = true; tf = Math.min(T - 1, f); endT = end ? performance.now() - 1e5 : null; };   // stills / tests
    root.classList.add("hv-ready");
    if (reduce) { tf = T - 1; endT = performance.now() - 1e5; pause(); } else play();
    requestAnimationFrame(tick);
  }
  const go = () => start().catch(e => { console.error("hero3d", e); root.classList.add("hv-fail"); });
  if (document.readyState === "complete") go(); else window.addEventListener("load", go);
})();
