import { outfitDepth } from "./outfit-depth.js";
import { flatAtlas } from "./flat-atlas.js";
import { strandStudy } from "./strand-study.js";
import { hairPalette } from "./hair-palette.js";
import { forkEnds, ribbonHair } from "./ribbon-hair.js";
import * as T from "three";
import { splitHair } from "./split-hair.js";
import { hairCards } from "./hair-cards.js";
import { hairStudy } from "../../sheet-uv.js";
import { workshop, $, readControls, setControls } from "./workflow.js";
import { packModel } from "./model-store.js";
import { getHead, getBody, paintHead } from "./character-model.js";

async function startHair(workspace) {
  const { urls, saved, records, dirty } = workspace;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(1024, 1024);
  renderer.clippingPlanes = [new T.Plane(new T.Vector3(0, 1, 0), 239)];
  const scene = new T.Scene();
  let mode = 4;
  const { root: skull, skull: currentSkull } = await getHead(workspace);
  const head = { mesh: skull.getObjectByName("Face") };
  const turnPaint = paintHead(skull, records[3]?.params);
  const clay = new T.MeshStandardMaterial({ color: 0xeae4e1, roughness: 1, side: T.DoubleSide });
  const lights = [
    new T.DirectionalLight(0xfff5ea, 2),
    new T.HemisphereLight(0xffffff, 0xb9c4da, 1.6),
  ];
  lights[0].position.set(-3, 5, 4);
  scene.add(skull, ...lights);
  const panel = $("hairPanel"),
    initial = readControls(panel);
  setControls(panel, saved?.params);
  $("headInfo").textContent = records[3]
    ? "已载入头模 · 形变 " + records[3].params.mix + "%"
    : "使用默认拟合头模";
  $("hairSource").href = urls.hair;
  const painted = skull.children.map((m) => m.material);
  function look(i) {
    mode = i;
    skull.children.forEach((m, k) => (m.material = mode === 1 ? clay : painted[k]));
    Array.from($("modes").children).forEach((b, k) =>
      b.classList.toggle("active", i === (k ? 1 : 4))
    );
    preview();
  }
  Array.from($("modes").children).forEach((b, k) => (b.onclick = () => look(k ? 1 : 4)));
  const { sin, cos, PI } = Math;
  const sheet = new Image();
  sheet.src = urls.sheet;
  const six = new Image();
  six.src = urls.hair;
  const atlas = new Image();
  atlas.src = "gene/study/locks.png";
  const straight = new Image();
  straight.src = "gene/study/locks-flat.png";
  await Promise.all([sheet.decode(), six.decode(), atlas.decode(), straight.decode()]);
  const flat = flatAtlas(straight);
  const { root, groups, resize, conform } = hairStudy(sheet);
  const applyCards = hairCards(six, groups);
  const split = splitHair(atlas, groups);
  const ribbons = ribbonHair(groups);
  const fork = forkEnds(ribbons.cards);
  const palette = hairPalette(groups, flat.material);
  const facePass = new T.FramebufferTexture(renderer.domElement.width, renderer.domElement.height);
  const strands = strandStudy(
    { six, sheet },
    groups,
    ribbons,
    () => skull.children,
    preview,
    captureHair,
    dirty,
    saved?.params.widths
  );
  let body,
    field,
    outfitReady = false;
  let handX = 408;
  async function loadOutfit() {
    const model = await getBody(workspace);
    model.traverse((m) => {
      m.layers.set(1);
      if (m.isMesh) m.userData.paint = m.material;
    });
    $("bodyInfo").textContent = "VRoid 微调素体 · 鲸蓝原稿服装";
    if (records[2])
      $("bodyInfo").textContent = "已载入微调素体 · 身高 " + records[2].params.height + "%";
    body = model;
    root.add(model);
    field = outfitDepth(model);
    if (records[2]) {
      // Match the camera to the saved body, including non-uniform leg
      // length edits. Keep the top of the full shot fixed over the tuft.
      const bounds = (name) => new T.Box3().setFromObject(model.getObjectByName(name), true);
      const feet = 226 - bounds("ShoesAndSocks").min.y;
      const hands = bounds("VRoidHands");
      const hem = 226 - bounds("Skirt").min.y;
      shots.full = [feet + 405, (feet - 135) / 2];
      shots.legs = [feet - hem + 220, (feet + hem) / 2];
      shots.hands = [
        Math.max(270, hands.max.y - hands.min.y + 110),
        226 - (hands.max.y + hands.min.y) / 2,
      ];
      handX = hands.max.x - 55;
    }
  }
  const shots = {
    detail: [465, 180],
    head: [780, 185],
    hair: [1350, 475],
    bust: [1620, 610],
    full: [2700, 1080],
    hands: [270, 1112],
    legs: [1060, 1830],
  };
  const query = new URLSearchParams(location.search);
  const requested = query.get("shot") ?? saved?.params.shot;
  let shot = Object.hasOwn(shots, requested) ? requested : "hair";
  const revision = 0;
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  const hairClay = new T.MeshStandardMaterial({
    color: 0xaaaec2,
    side: T.DoubleSide,
    roughness: 0.87,
  });
  const box = $("hairCanvas"),
    ctx = box.getContext("2d");
  scene.add(root);
  root.visible = false;
  root.traverse((o) => o.layers.set(1));
  cam.layers.set(1);
  const fill = new T.HemisphereLight(0xffffff, 0xe1e2ff, 2.5);
  const key = new T.DirectionalLight(0xffffff, 1.35);
  key.position.set(-3, 6, 3);
  root.add(fill, key);
  fill.layers.set(1);
  key.layers.set(1);
  let session,
    job,
    rounds = [];
  function choose(i) {
    dirty();
    strands.reset();
    const result = rounds[i];
    session.locks.forEach(({ mesh }, l) => {
      const g = mesh.geometry,
        p = g.attributes.position;
      p.array.set(result.p.subarray(l * p.array.length, (l + 1) * p.array.length));
      p.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    });
    $("gpuMask").getContext("2d").putImageData(result.mask, 0, 0);
    $("gpuDetail").textContent =
      "逐视角 IoU · " + result.iou.map((v) => (v * 100).toFixed(1) + "%").join(" / ");
    Array.from($("gpuRounds").children).forEach((el, k) => el.classList.toggle("active", k === i));
    preview();
  }
  function resetGPU(next) {
    job = null;
    session = next;
    rounds = [];
    $("gpuRounds").replaceChildren();
    $("gpuResults").hidden = true;
    $("gpuRun").textContent = "刘海 GPU 弹性拟合 · 两组各 3 轮";
    $("gpuStatus").textContent = "";
  }
  $("gpuRun").onclick = async () => {
    if (job) {
      job = null;
      $("gpuRun").textContent = "重新拟合 · 两组各 3 轮";
      strands.connect(session, false);
      $("gpuStatus").textContent = "已停止";
      return;
    }
    if (!session) return;
    strands.reset();
    strands.connect(session, true);
    if (rounds.length) choose(0);
    resetGPU(session);
    const token = (job = {});
    $("gpuRun").textContent = "停止拟合";
    $("gpuStatus").textContent = "准备五视角遮罩…";
    try {
      const { solve } = await import("./fringe-elastic.js");
      if (job !== token) return;
      const canvas = $("gpuMask");
      for (const splitTips of [false, true]) {
        if (splitTips) choose(0);
        const label = splitTips ? "分束" : "轮廓";
        await solve(
          session,
          canvas,
          (i, v, device) => {
            if (splitTips && i === 0) return;
            const index = rounds.length;
            $("gpuResults").hidden = false;
            $("gpuStatus").title = device;
            $("gpuStatus").textContent = label + " · 第 " + Math.min(3, i + 1) + " 轮…";
            const button = document.createElement("button");
            button.textContent =
              (i ? label + " " + i : "基线") + " " + (100 * v.mean).toFixed(2) + "%";
            button.onclick = () => choose(index);
            $("gpuRounds").append(button);
            rounds.push({
              ...v,
              mask: canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height),
            });
            choose(index);
          },
          () => job === token,
          splitTips
        );
        if (job !== token) return;
      }
      choose(rounds.reduce((best, v, k) => (v.mean > rounds[best].mean ? k : best), 0));
      $("gpuStatus").textContent = "3,648 次试算 · 已选最高 IoU";
    } catch (e) {
      if (job === token) $("gpuStatus").textContent = e.message;
      console.error(e);
    } finally {
      if (job === token) {
        job = null;
        strands.connect(session, false);
        $("gpuRun").textContent = "重新拟合 · 两组各 3 轮";
      }
    }
  };
  // The critic needs the complete hair, independent of the current solo
  // view, camera, clay preview, diagnostic colours and intersection dots.
  let capturing = false;
  function captureHair(index) {
    const old = shot,
      angle = $("hairAngle").value;
    try {
      capturing = true;
      shot = index === 6 ? "hair" : "head";
      $("hairAngle").value = [0, 45, 90, -45, -90, 180, 180][index];
      preview();
      const extra = index === 6 ? Math.max(0, +$("hairLength").value - 100) * 7 : 0;
      const [size, center] = shots[shot];
      return { box, size: size + extra, center: center + extra / 2 };
    } finally {
      capturing = false;
      shot = old;
      $("hairAngle").value = angle;
    }
  }
  function preview() {
    const active = mode === 1 || mode === 4;
    $("hairPanel").hidden = !active;
    if (!capturing && (!active || !$("hairPanel").open)) return;
    const deg = Number($("hairAngle").value),
      a = (deg * PI) / 180;
    $("hairDegrees").value = deg + "°";

    for (const b of document.querySelectorAll("[data-shot]"))
      b.classList.toggle("active", b.dataset.shot === shot);
    for (const b of document.querySelectorAll("#hairPanel [data-yaw]"))
      b.classList.toggle(
        "active",
        deg === +b.dataset.yaw || (deg === -180 && b.dataset.yaw === "180")
      );
    const maxExtra = Math.max(0, +$("hairLength").value - 100) * 7;
    const [size, center] =
      shot === "hair" ? [shots.hair[0] + maxExtra, shots.hair[1] + maxExtra / 2] : shots[shot];
    const y = 226 - center;
    cam.left = cam.bottom = -size / 2;
    cam.right = cam.top = size / 2;
    if (shot === "hands") {
      // Frame the near hand on either side of the turntable.
      const x = (sin(a) < 0 ? -handX : handX) * cos(a) - 16 * sin(a);
      cam.left += x;
      cam.right += x;
    }
    cam.position.set(1500 * sin(a), y, 1500 * cos(a));
    // Keep the relief readable when inspecting the back of the clay model.
    key.position.set(4 * sin(a) - 3 * cos(a), 5, 4 * cos(a) + 3 * sin(a));
    fill.intensity = mode === 1 ? 1.15 : 2.5;
    key.intensity = mode === 1 ? 2.35 : 1.35;
    cam.lookAt(0, y, 0);
    cam.updateProjectionMatrix();
    const length = +$("hairLength").value / 100;
    $("hairValue").value = Math.round(length * 100) + "%";
    for (const [id, g] of Object.entries(groups)) {
      g.visible = capturing || $(id).checked;
    }
    const dressed = body && (capturing || $("outfit").checked);
    if (body) body.visible = !!dressed;
    groups.stand.visible = !capturing && !dressed && $("stand").checked;
    $("stand").disabled = !!dressed;
    const radial = $("hairMethod").value === "radial";
    $("ribbons").parentElement.hidden = radial;
    $("coilControls").hidden = !radial;
    const radius = +$("coilRadius").value / 100;
    $("radiusValue").value = Math.round(radius * 100) + "%";
    $("jointRear").parentElement.hidden =
      $("fitPieces").parentElement.hidden =
      $("bendDirections").parentElement.hidden =
      $("strandSeparation").parentElement.hidden =
        !radial;
    $("alignHair").parentElement.hidden = radial;
    $("fork").closest(".row").hidden = radial;
    const enabled = radial || $("ribbons").checked,
      twist = enabled ? +$("twist").value / 100 : 0,
      turns = +$("turns").value;
    $("insetValue").value = $("templeInset").value;
    $("leafValue").value = $("leafDepth").value + "%";
    $("twistValue").value = "扭转强度 " + Math.round(twist * 100) + "%";
    $("turnValue").value = turns.toFixed(1);
    $("twist").disabled = $("turns").disabled = !enabled;
    strands.prepare(
      [
        revision,
        length,
        $("alignHair").checked,
        twist,
        turns,
        radius,
        enabled,
        $("hairMethod").value,
        $("hairBend").value,
        $("bendDirections").value,
        $("hairGap").value,
        $("templeInset").value,
        $("leafDepth").value,
        $("subdivide").checked,
        $("searchFringe").checked,
        $("jointRear").checked,
      ].join()
    );
    flat.restore();
    resize(length, $("alignHair").checked);
    ribbons(
      enabled,
      radial ? 0 : twist,
      radial ? 0 : turns,
      length,
      $("alignHair").checked,
      radial
    );
    conform(currentSkull, radial);
    // Retain clearance under the narrower sweep at both temples.
    if (radial) groups.crown.scale.x *= 0.94;
    const method = radial ? "split" : $("hairMethod").value;
    $("hairBend").disabled = method === "flat" || method === "solid";
    $("bendValue").value = $("hairBend").disabled ? "—" : $("hairBend").value + "%";
    const bend = +$("hairBend").value / 100;
    applyCards(method, bend);
    $("hairGap").disabled = method !== "split";
    $("gapValue").value = method === "split" ? $("hairGap").value + " px" : "—";
    $("fringeLeaves").hidden = radial || method !== "split";
    const next = split(
      method === "split",
      head.mesh,
      bend,
      +$("hairGap").value,
      revision,
      ["leftLock", "centerLock", "rightLock"].map((id) => radial || $(id).checked),
      !radial && $("searchFringe").checked,
      twist,
      turns,
      !radial && enabled,
      radial,
      $("straightUV").checked
    );
    if (next !== session) resetGPU(next);
    strands.connect(
      enabled && method === "split" ? next : null,
      job || !outfitReady,
      radial
        ? {
            length,
            twist,
            turns,
            radius,
            joint: $("jointRear").checked,
            bend,
            field,
            inset: +$("templeInset").value,
            thickness: +$("leafDepth").value / 100,
            subdivide: $("subdivide").checked,
            directions: +$("bendDirections").value,
            gap: +$("hairGap").value,
          }
        : null
    );
    const fringe = next?.baseline;
    $("fringeScore").textContent = fringe
      ? "扭转前 · 中央三片轮廓采样平均偏差 " +
        fringe.before.toFixed(1) +
        " → " +
        fringe.after.toFixed(1) +
        " px · " +
        fringe.trials +
        " 次试算"
      : "使用原贴额曲线";
    $("fork").disabled = !enabled;
    $("forkValue").value = $("fork").value + "%";
    fork(enabled, radial ? 0 : +$("fork").value / 100);
    $("flatAtlas").disabled = !$("straightUV").checked;
    if (radial && $("straightUV").checked && $("flatAtlas").checked)
      flat.apply([...next.pieces, ...ribbons.radialCards]);
    const atlasOn = radial && $("straightUV").checked && $("flatAtlas").checked && mode !== 1;
    const showVeil = atlasOn && mode === 4;
    $("veilStrength").disabled = !showVeil;
    $("fiberLight").disabled = !atlasOn;
    $("veilValue").value = showVeil ? $("veilStrength").value + "%" : "—";
    $("fiberValue").value = atlasOn ? $("fiberLight").value + "%" : "—";
    const transmission = showVeil
      ? (+$("veilStrength").value / 100) * T.MathUtils.smoothstep(cos(a), -0.08, 0.52)
      : 0;
    palette(
      $("matchHair").checked,
      atlasOn ? +$("fiberLight").value / 100 : 0,
      transmission,
      facePass
    );
    root.traverse((o) => {
      if (o.isMesh) o.material = !capturing && mode === 1 ? hairClay : o.userData.paint;
    });
    const focus = !capturing && strands.inspect();
    if (focus) {
      // Crop the actual isolated mesh around the free coil. Its axis
      // stays centred as the turntable moves, without re-running the fit.
      const x = focus.x * cos(a) - focus.z * sin(a),
        y = focus.y - cam.position.y;
      cam.left = x - focus.size;
      cam.right = x + focus.size;
      cam.top = y + focus.size;
      cam.bottom = y - focus.size;
      cam.updateProjectionMatrix();
      if (body) body.visible = false;
      groups.stand.visible = false;
    }
    const bg = scene.background,
      planes = renderer.clippingPlanes;
    try {
      scene.background = null;
      if (mode === 4) turnPaint({ s: -sin(a), c: cos(a) });
      cam.layers.set(focus ? 31 : 0);
      renderer.render(scene, cam);
      if (transmission > 0) renderer.copyFramebufferToTexture(facePass);
      renderer.autoClear = false;
      renderer.clippingPlanes = [];
      root.visible = true;
      strands.display(capturing);
      cam.layers.set(1);
      renderer.render(scene, cam);
      ctx.fillStyle = "#f1f5fc";
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.drawImage(renderer.domElement, 0, 0);
      if (!capturing) strands.mark(ctx, cam);
    } finally {
      strands.restore();
      root.visible = false;
      renderer.autoClear = true;
      renderer.clippingPlanes = planes;
      scene.background = bg;
    }
    if (capturing) return;
    const ref = $("hairRef").getContext("2d");
    const angles = [0, 45, 90, -45, -90, 180];
    const distance = (angle) => 1 - cos(((deg - angle) * PI) / 180);
    const index = angles.reduce(
      (best, angle, i) => (distance(angle) < distance(angles[best]) ? i : best),
      0
    );
    ref.canvas.dataset.view = index;
    ref.drawImage(six, (index % 3) * 512, Math.floor(index / 3) * 512, 512, 512, 0, 0, 512, 512);
    // Keep the six-view crop for the head. Show the actual lower reference
    // separately on long shots, including the mirrored profile at -90°.
    const tail = $("tailRef"),
      long = ["hair", "bust", "full"].includes(shot);
    tail.hidden = !long;
    const rear = index === 5,
      side = index === 2 || index === 4;
    $("tailInfo").textContent = long
      ? "原三视图 · " +
        (rear ? "背面发尾" : side ? (index === 4 ? "侧面发尾（镜像）" : "侧面发尾") : "正面发尾")
      : "";
    if (long) {
      const lower = tail.getContext("2d");
      lower.save();
      if (index === 4) {
        lower.translate(tail.width, 0);
        lower.scale(-1, 1);
      }
      lower.drawImage(
        sheet,
        (rear ? 1234 : side ? 783 : 300) - 227,
        285,
        454,
        284,
        0,
        0,
        tail.width,
        tail.height
      );
      lower.restore();
    }
    $("hairInfo").textContent = "带发六视图 · " + angles[index] + "° 参考";
  }
  $("hairPanel").oninput = $("hairPanel").ontoggle = preview;
  $("hairPanel").onclick = (e) => {
    if (e.target.dataset.shot) {
      $("coilFocus").checked = false;
      dirty();
      shot = e.target.dataset.shot;
      preview();
    }
    if (e.target.dataset.yaw !== undefined) {
      if (e.target.closest("#tailViews,#rearAudit")) shot = "hair";
      $("hairAngle").value = e.target.dataset.yaw;
      preview();
    }
  };
  let drag;
  box.onpointerdown = (e) => {
    box.setPointerCapture(e.pointerId);
    drag = [e.clientX, +$("hairAngle").value];
  };
  box.onlostpointercapture = () => (drag = null);
  box.onpointermove = (e) => {
    if (!drag) return;
    $("hairAngle").value =
      ((drag[1] + ((drag[0] - e.clientX) * 360) / box.clientWidth + 1980) % 360) - 180;
    preview();
  };
  if (query.get("rig") === "free" || query.get("elastic") === "1") $("hairMethod").value = "split";
  if (query.get("elastic") === "1") {
    $("twist").value = 100;
    $("turns").value = 1.4;
  }
  if (query.has("yaw") && Number.isFinite(+query.get("yaw")))
    $("hairAngle").value = query.get("yaw");
  for (const [id, option] of Object.entries({
    showCuts: "cuts",
    strandHold: "holdStrands",
    jointRear: "joint",
    fitPieces: "pieces",
    zones: "zones",
    sideProfile: "profile",
    fringeOnly: "fringe",
  })) {
    if (query.has(option)) $(id).checked = query.get(option) === "1";
  }
  if (query.has("lock") || query.has("layer")) {
    $("layerSelect").value = "all";
    $("fringeOnly").checked = false;
    $("solo").checked = false;
  }
  preview();
  const layer = query.get("layer");
  if (
    !$("fringeOnly").checked &&
    Array.from($("layerSelect").options).some((o) => o.value === layer)
  ) {
    $("layerSelect").value = layer;
    preview();
  }
  const lock = query.get("lock");
  if (
    lock !== null &&
    $("layerSelect").value === "all" &&
    !$("fringeOnly").checked &&
    $("hairMethod").value === "radial" &&
    Array.from($("lockSelect").options).some((o) => o.value === lock && o.value !== "all")
  ) {
    $("lockSelect").value = lock;
    $("solo").checked = true;
    $("coilFocus").checked = query.get("curl") === "1";
    preview();
  }
  $("reset").addEventListener("click", () => {
    dirty();
    setControls(panel, initial);
    $("lockSelect").value = "all";
    shot = "hair";
    look(4);
  });
  await loadOutfit();
  outfitReady = true;
  strands.reset();
  preview();
  // Camera and inspection links should still render the saved fit.
  const newFit = [
    "elastic",
    "rig",
    "joint",
    "pieces",
    "holdStrands",
    "strands",
    "auto",
    "curls",
    "vision",
  ].some((k) => query.has(k));
  if (saved && !newFit) {
    if (!["lock", "layer", "fringe"].some((k) => query.has(k))) {
      const { lockSelect, solo, coilFocus } = saved.params;
      setControls(panel, { lockSelect, solo, coilFocus });
    }
    if (saved.fringe && session?.locks)
      session.locks.forEach(({ mesh }, i) => {
        const g = mesh.geometry;
        g.attributes.position.array.set(saved.fringe[i]);
        g.attributes.position.needsUpdate = true;
        g.computeVertexNormals();
        g.computeBoundingSphere();
      });
    strands.resume(saved.checkpoint);
    preview();
  }
  if (query.get("elastic") === "1") {
    await $("gpuRun").onclick();
    if (rounds.length !== 7) throw Error("刘海拟合中止");
  }
  if (query.get("critic") === "local") $("criticModel").value = "local";
  if (query.get("curls") === "1") $("strandCurls").click();
  else if (query.get("vision") === "1") $("strandVision").click();
  else if (query.get("auto") === "1") $("strandAuto").click();
  else if (query.get("strands") === "1") $("strandRun").click();

  return async () => {
    if (job) throw Error("请先停止刘海搜索");
    const checkpoint = strands.checkpoint();
    const { coeffs, details, widths, round } = checkpoint;
    const params = { ...readControls(panel), shot, coeffs, details, widths, round };
    const fringe = session?.locks?.map(({ mesh }) =>
      mesh.geometry.attributes.position.array.slice()
    );
    const exportRoot = new T.Group();
    const add = ({ mesh, geometry, name }) => {
      const mat = mesh.userData.paint;
      const copy = new T.Mesh(geometry ?? mesh.geometry, mat);
      mesh.updateWorldMatrix(true, false);
      copy.applyMatrix4(mesh.matrixWorld);
      copy.name = name;
      copy.userData.section = "hair-" + mat.customProgramCacheKey().replace("whale-hair-", "");
      exportRoot.add(copy);
    };
    // Export the whole selected pose independent of diagnostic filters.
    const pieces = strands.painted();
    if (pieces) pieces.forEach(add);
    else
      for (const [group, node] of Object.entries(groups)) {
        if (group === "stand") continue;
        node.children.forEach((mesh, i) => {
          if (mesh.visible) add({ mesh, name: group + "-" + i });
        });
      }
    return { params, model: await packModel(exportRoot), fringe, checkpoint };
  };
}
workshop(4, startHair);
