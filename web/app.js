(() => {
  "use strict";

  const MAIN_W = 1080;
  const MAIN_H = 860;
  const MARGIN = { top: 24, right: 30, bottom: 64, left: 86 };
  const Z_STOPS = [
    [368, [76, 53, 117]],
    [398, [91, 66, 138]],
    [430, [43, 108, 176]],
    [468, [49, 130, 206]],
    [486, [79, 209, 197]],
    [516, [79, 209, 197]],
    [532, [104, 211, 145]],
    [545, [142, 230, 168]],
  ];

  const canvas = document.getElementById("mainCanvas");
  const ctx = canvas.getContext("2d");
  const miniCanvas = document.getElementById("miniCanvas");
  const miniCtx = miniCanvas.getContext("2d");
  const wrap = document.getElementById("canvasWrap");
  const tooltip = document.getElementById("tooltip");
  const loading = document.getElementById("loading");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  let data = null;
  let bounds = null;
  let cols = 0;
  let rows = 0;
  let grid = 0;
  let cellMap = new Map();
  let layout = null;
  let baseCanvas = null;
  let hover = null;
  const colorCache = new Map();

  init();

  async function init() {
    try {
      const res = await fetch("data/ironforge_navmesh.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
      if (!data.cells || !data.bounds || !data.gridSize) throw new Error("JSON 字段不完整");
      bounds = data.bounds;
      cols = data.cols;
      rows = data.rows;
      grid = data.gridSize;

      for (const cell of data.cells) {
        const layers = cell.zLayers || [];
        if (!layers.length) continue;
        const rec = {
          gx: cell.gx,
          gy: cell.gy,
          layers,
          min: Math.min(...layers),
          max: Math.max(...layers),
          n: layers.length,
        };
        cellMap.set(key(cell.gx, cell.gy), rec);
      }

      setupCanvas();
      updateChrome();
      drawBase();
      drawMini();
      paint();
      animateStats();
      loading.classList.add("is-hidden");
      loading.setAttribute("aria-hidden", "true");
    } catch (err) {
      console.error(err);
      loading.classList.add("error");
      loading.innerHTML = `
        <div class="loading-copy">
          <b>无法加载 ironforge_navmesh.json</b>
          <span>请先运行 <code>python scripts/build_dataset.py</code>，再通过本地 HTTP 服务打开页面。file:// 协议下浏览器会拦截 fetch。</span>
        </div>`;
    }
  }

  function key(gx, gy) {
    return gx * 1000 + gy;
  }

  function setupCanvas() {
    canvas.width = MAIN_W * dpr;
    canvas.height = MAIN_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const availW = MAIN_W - MARGIN.left - MARGIN.right;
    const availH = MAIN_H - MARGIN.top - MARGIN.bottom;
    const cell = Math.min(availW / cols, availH / rows);
    const plotW = cell * cols;
    const plotH = cell * rows;
    layout = {
      left: MARGIN.left + (availW - plotW) / 2,
      top: MARGIN.top + (availH - plotH) / 2,
      width: plotW,
      height: plotH,
      cell,
    };

    baseCanvas = document.createElement("canvas");
    baseCanvas.width = MAIN_W * dpr;
    baseCanvas.height = MAIN_H * dpr;

    miniCanvas.width = cols * 3 * dpr;
    miniCanvas.height = rows * 3 * dpr;
    miniCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function updateChrome() {
    const sourceLink = document.getElementById("sourceLink");
    if (data.source && data.source.url) sourceLink.href = data.source.url;
    const generated = document.getElementById("generatedAt");
    if (data.map && data.mapId !== undefined) {
      generated.textContent = `MAP ${data.mapId} · ${String(data.map).toUpperCase()} · ${formatInt(data.stats.cells)} WALKABLE CELLS`;
    }
  }

  function worldToPoint(x, y) {
    return {
      x: layout.left + ((bounds.yMax - y) / grid) * layout.cell,
      y: layout.top + ((bounds.xMax - x) / grid) * layout.cell,
    };
  }

  function pointToCell(px, py) {
    const gx = Math.floor((px - layout.left) / layout.cell);
    const gy = Math.floor((py - layout.top) / layout.cell);
    return { gx, gy };
  }

  function zColor(z) {
    const k = Math.round(z * 2) / 2;
    if (colorCache.has(k)) return colorCache.get(k);
    let color = "rgb(142,230,168)";
    for (let i = 0; i < Z_STOPS.length - 1; i += 1) {
      const [z0, c0] = Z_STOPS[i];
      const [z1, c1] = Z_STOPS[i + 1];
      if (z <= z1) {
        const t = Math.max(0, Math.min(1, (z - z0) / (z1 - z0)));
        const c = c0.map((v, idx) => Math.round(v + (c1[idx] - v) * t));
        color = `rgb(${c[0]},${c[1]},${c[2]})`;
        break;
      }
    }
    colorCache.set(k, color);
    return color;
  }

  function drawBase() {
    const bctx = baseCanvas.getContext("2d");
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, MAIN_W, MAIN_H);
    bctx.fillStyle = "#131d2b";
    bctx.fillRect(0, 0, MAIN_W, MAIN_H);

    const { left, top, width, height, cell } = layout;
    const forge = worldToPoint(-4805, -1109);

    // Soft ambient light behind the city.
    const halo = bctx.createRadialGradient(
      forge.x, forge.y, 8,
      forge.x, forge.y, Math.max(width, height) * 0.62
    );
    halo.addColorStop(0, "rgba(79, 209, 197, 0.055)");
    halo.addColorStop(0.55, "rgba(49, 130, 206, 0.025)");
    halo.addColorStop(1, "rgba(19, 29, 43, 0)");
    bctx.fillStyle = halo;
    bctx.fillRect(left, top, width, height);

    bctx.save();
    bctx.beginPath();
    bctx.rect(left, top, width, height);
    bctx.clip();

    // Heat cells, each colored by its minimum walkable floor.
    for (const rec of cellMap.values()) {
      const px = left + rec.gx * cell;
      const py = top + rec.gy * cell;
      bctx.fillStyle = zColor(rec.min);
      bctx.fillRect(px, py, cell + 0.4, cell + 0.4);
    }

    // Lava glow from the Great Forge pit.
    bctx.save();
    bctx.globalCompositeOperation = "screen";
    const lava = bctx.createRadialGradient(forge.x, forge.y, 0, forge.x, forge.y, 52);
    lava.addColorStop(0, "rgba(255, 126, 52, 0.16)");
    lava.addColorStop(0.48, "rgba(202, 84, 38, 0.07)");
    lava.addColorStop(1, "rgba(202, 84, 38, 0)");
    bctx.fillStyle = lava;
    bctx.fillRect(forge.x - 60, forge.y - 60, 120, 120);
    bctx.restore();

    // Vignette keeps the eye on the city.
    const vignette = bctx.createRadialGradient(
      forge.x, forge.y, Math.min(width, height) * 0.14,
      forge.x, forge.y, Math.max(width, height) * 0.74
    );
    vignette.addColorStop(0, "rgba(6, 10, 16, 0)");
    vignette.addColorStop(0.62, "rgba(6, 10, 16, 0.09)");
    vignette.addColorStop(1, "rgba(6, 10, 16, 0.55)");
    bctx.fillStyle = vignette;
    bctx.fillRect(left, top, width, height);

    drawGrid(bctx);
    bctx.restore();

    drawAxes(bctx);
    drawCompass(bctx);
    drawLandmarks(bctx);
  }

  function drawGrid(bctx) {
    const { left, top, width, height, cell } = layout;
    const yMax = bounds.yMax;
    const xMax = bounds.xMax;

    const vMajor = [];
    const vMinor = [];
    const startY = Math.ceil(bounds.yMin / 50) * 50;
    for (let y = startY; y <= bounds.yMax; y += 50) {
      const px = left + ((yMax - y) / grid) * cell;
      if (px < left - 1 || px > left + width + 1) continue;
      (y % 100 === 0 ? vMajor : vMinor).push(px);
    }

    const hMajor = [];
    const hMinor = [];
    const startX = Math.ceil(bounds.xMin / 50) * 50;
    for (let x = startX; x <= bounds.xMax; x += 50) {
      const py = top + ((xMax - x) / grid) * cell;
      if (py < top - 1 || py > top + height + 1) continue;
      (x % 100 === 0 ? hMajor : hMinor).push(py);
    }

    bctx.save();
    bctx.lineWidth = 1;

    bctx.strokeStyle = "rgba(30, 45, 64, 0.26)";
    bctx.setLineDash([2, 6]);
    bctx.beginPath();
    for (const px of vMinor) {
      bctx.moveTo(px, top);
      bctx.lineTo(px, top + height);
    }
    for (const py of hMinor) {
      bctx.moveTo(left, py);
      bctx.lineTo(left + width, py);
    }
    bctx.stroke();

    bctx.strokeStyle = "rgba(30, 45, 64, 0.72)";
    bctx.setLineDash([4, 5]);
    bctx.beginPath();
    for (const px of vMajor) {
      bctx.moveTo(px, top);
      bctx.lineTo(px, top + height);
    }
    for (const py of hMajor) {
      bctx.moveTo(left, py);
      bctx.lineTo(left + width, py);
    }
    bctx.stroke();
    bctx.restore();
  }

  function drawAxes(bctx) {
    const { left, top, width, height, cell } = layout;
    bctx.save();
    bctx.font = '500 9.5px "Cascadia Mono", Consolas, monospace';
    bctx.fillStyle = "#94a3b8";
    bctx.strokeStyle = "rgba(43, 61, 85, 0.8)";
    bctx.lineWidth = 1;
    bctx.setLineDash([]);

    // Left axis: world X (north at top).
    const xTicks = [-4600, -4700, -4800, -4900, -5000, -5100];
    for (const x of xTicks) {
      const py = top + ((bounds.xMax - x) / grid) * cell;
      if (py < top - 1 || py > top + height + 1) continue;
      bctx.beginPath();
      bctx.moveTo(left - 5, py + 0.5);
      bctx.lineTo(left, py + 0.5);
      bctx.stroke();
      bctx.textAlign = "right";
      bctx.textBaseline = "middle";
      bctx.fillText(formatAxis(x), left - 11, py + 0.5);
    }

    // Bottom axis: world Y (west at left).
    const yTicks = [-900, -1000, -1100, -1200, -1300, -1400];
    for (const y of yTicks) {
      const px = left + ((bounds.yMax - y) / grid) * cell;
      if (px < left - 1 || px > left + width + 1) continue;
      bctx.beginPath();
      bctx.moveTo(px + 0.5, top + height);
      bctx.lineTo(px + 0.5, top + height + 5);
      bctx.stroke();
      bctx.textAlign = "center";
      bctx.textBaseline = "top";
      bctx.fillText(formatAxis(y), px + 0.5, top + height + 11);
    }

    bctx.fillStyle = "#cbd5e1";
    bctx.font = '500 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    bctx.textAlign = "center";
    bctx.textBaseline = "middle";
    bctx.save();
    bctx.translate(25, top + height / 2);
    bctx.rotate(-Math.PI / 2);
    bctx.fillText("世界 X (码)", 0, 0);
    bctx.restore();
    bctx.fillText("世界 Y (码)", left + width / 2, top + height + 48);

    // Plot border.
    bctx.strokeStyle = "rgba(43, 61, 85, 0.9)";
    bctx.lineWidth = 1;
    bctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);

    // Corner ticks.
    bctx.strokeStyle = "rgba(79, 209, 197, 0.5)";
    bctx.lineWidth = 1.4;
    const corners = [
      [left, top, 1, 1],
      [left + width, top, -1, 1],
      [left, top + height, 1, -1],
      [left + width, top + height, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      bctx.beginPath();
      bctx.moveTo(cx, cy + dy * 9);
      bctx.lineTo(cx, cy);
      bctx.lineTo(cx + dx * 9, cy);
      bctx.stroke();
    }
    bctx.restore();
  }

  function drawCompass(bctx) {
    const { left, top, width } = layout;
    const cx = left + width - 37;
    const cy = top + 38;
    bctx.save();
    bctx.beginPath();
    bctx.arc(cx, cy, 21, 0, Math.PI * 2);
    bctx.fillStyle = "rgba(8, 13, 20, 0.72)";
    bctx.fill();
    bctx.strokeStyle = "rgba(43, 61, 85, 0.9)";
    bctx.lineWidth = 1;
    bctx.setLineDash([2, 3]);
    bctx.stroke();
    bctx.setLineDash([]);

    bctx.fillStyle = "#f8fafc";
    bctx.font = '700 10px "Segoe UI", "Microsoft YaHei", sans-serif';
    bctx.textAlign = "center";
    bctx.textBaseline = "middle";
    bctx.fillText("N", cx, cy - 8);

    bctx.strokeStyle = "#ffffff";
    bctx.lineWidth = 1.4;
    bctx.beginPath();
    bctx.moveTo(cx, cy + 11);
    bctx.lineTo(cx, cy + 1);
    bctx.stroke();
    bctx.beginPath();
    bctx.moveTo(cx, cy - 1);
    bctx.lineTo(cx - 3.5, cy + 4.5);
    bctx.lineTo(cx + 3.5, cy + 4.5);
    bctx.closePath();
    bctx.fillStyle = "#ffffff";
    bctx.fill();
    bctx.restore();
  }

  function drawLandmarks(bctx) {
    const { left, top, width, height } = layout;
    bctx.save();
    bctx.font = '700 12px "Segoe UI", "Microsoft YaHei", sans-serif';
    bctx.textBaseline = "middle";
    bctx.lineJoin = "round";

    for (const lm of data.landmarks || []) {
      const p = worldToPoint(lm.x, lm.y);
      if (p.x < left || p.x > left + width || p.y < top || p.y > top + height) continue;
      const nearRight = p.x > left + width - 145;
      const nearTop = p.y < top + 28;
      const tx = nearRight ? p.x - 9 : p.x + 9;
      const ty = nearTop ? p.y + 16 : p.y - 9;
      const align = nearRight ? "right" : "left";

      bctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.moveTo(p.x, p.y);
      bctx.lineTo(p.x + (nearRight ? -6 : 6), ty);
      bctx.stroke();

      bctx.beginPath();
      bctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      bctx.fillStyle = "#ffffff";
      bctx.fill();
      bctx.strokeStyle = "rgba(5, 9, 14, 0.9)";
      bctx.lineWidth = 1;
      bctx.stroke();

      bctx.textAlign = align;
      bctx.strokeStyle = "rgba(4, 8, 13, 0.94)";
      bctx.lineWidth = 3.5;
      bctx.strokeText(lm.name, tx, ty);
      bctx.fillStyle = "#ffffff";
      bctx.fillText(lm.name, tx, ty);
    }
    bctx.restore();
  }

  function drawMini() {
    const w = cols * 3;
    const h = rows * 3;
    miniCtx.clearRect(0, 0, w, h);
    miniCtx.fillStyle = "#0c141e";
    miniCtx.fillRect(0, 0, w, h);

    for (const rec of cellMap.values()) {
      miniCtx.fillStyle = rec.n === 1 ? "#4a5568" : rec.n === 2 ? "#4fd1c5" : "#f6ad55";
      miniCtx.fillRect(rec.gx * 3, rec.gy * 3, 3, 3);
    }

    // Subtle inner border and corner ticks.
    miniCtx.strokeStyle = "rgba(43, 61, 85, 0.75)";
    miniCtx.lineWidth = 1;
    miniCtx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }

  function paint() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, MAIN_W, MAIN_H);
    ctx.drawImage(baseCanvas, 0, 0, MAIN_W, MAIN_H);
    if (hover) drawHover(ctx);
  }

  function drawHover(c) {
    const { left, top, width, height, cell } = layout;
    const px = left + hover.gx * cell;
    const py = top + hover.gy * cell;

    c.save();
    c.beginPath();
    c.rect(left, top, width, height);
    c.clip();

    c.strokeStyle = "rgba(246, 173, 85, 0.2)";
    c.lineWidth = 1;
    c.setLineDash([3, 4]);
    c.beginPath();
    c.moveTo(px + cell / 2, py + cell / 2);
    c.lineTo(px + cell / 2, top + height);
    c.moveTo(px + cell / 2, py + cell / 2);
    c.lineTo(left, py + cell / 2);
    c.stroke();

    c.setLineDash([]);
    c.strokeStyle = "rgba(246, 173, 85, 0.95)";
    c.lineWidth = 1.4;
    c.strokeRect(px - 1.5, py - 1.5, cell + 3, cell + 3);

    c.fillStyle = "rgba(246, 173, 85, 0.2)";
    c.fillRect(px - 1.5, py - 1.5, cell + 3, cell + 3);

    c.strokeStyle = "#f6ad55";
    c.lineWidth = 1.5;
    const tick = 3;
    const corners = [
      [px - 1.5, py - 1.5, 1, 1],
      [px + cell + 1.5, py - 1.5, -1, 1],
      [px - 1.5, py + cell + 1.5, 1, -1],
      [px + cell + 1.5, py + cell + 1.5, -1, -1],
    ];
    for (const [x, y, dx, dy] of corners) {
      c.beginPath();
      c.moveTo(x, y + dy * tick);
      c.lineTo(x, y);
      c.lineTo(x + dx * tick, y);
      c.stroke();
    }
    c.restore();
  }

  function onPointerMove(event) {
    if (!layout) return;
    const rect = canvas.getBoundingClientRect();
    const sx = MAIN_W / rect.width;
    const sy = MAIN_H / rect.height;
    const px = (event.clientX - rect.left) * sx;
    const py = (event.clientY - rect.top) * sy;
    if (
      px < layout.left || px > layout.left + layout.width ||
      py < layout.top || py > layout.top + layout.height
    ) {
      clearHover();
      return;
    }
    const { gx, gy } = pointToCell(px, py);
    const rec = cellMap.get(key(gx, gy));
    if (!rec) {
      clearHover();
      return;
    }
    if (!hover || hover.gx !== gx || hover.gy !== gy) {
      hover = { gx, gy, rec };
      paint();
    }
    positionTooltip(event, rec);
  }

  function clearHover() {
    if (!hover) return;
    hover = null;
    hideTooltip();
    paint();
  }

  function positionTooltip(event, rec) {
    const wrapRect = wrap.getBoundingClientRect();
    const localX = event.clientX - wrapRect.left;
    const localY = event.clientY - wrapRect.top;
    const x = cellWorldX(rec.gy);
    const y = cellWorldY(rec.gx);
    const dots = Array.from({ length: Math.min(rec.n, 5) }, (_, i) =>
      `<i class="${i < rec.n ? "on" : ""}"></i>`
    ).join("");

    tooltip.innerHTML = `
      <div class="tt-head"><span>GRID ${pad(rec.gx)} · ${pad(rec.gy)}</span><b>${rec.n} FLOOR${rec.n > 1 ? "S" : ""}</b></div>
      <div class="tt-row"><span>世界 X</span><b>${formatCoord(x)}</b></div>
      <div class="tt-row"><span>世界 Y</span><b>${formatCoord(y)}</b></div>
      <div class="tt-row"><span>最低 Z 海拔</span><b class="amber">${rec.min.toFixed(2)}</b></div>
      <div class="tt-row"><span>最高 Z 海拔</span><b>${rec.max.toFixed(2)}</b></div>
      <div class="tt-row"><span>可行楼层</span><b>${rec.n} 层</b></div>
      <div class="tt-bar">${dots}<span>Z-STACK</span></div>
    `;
    tooltip.classList.add("is-visible");

    const ttRect = tooltip.getBoundingClientRect();
    const gap = 12;
    let left = localX + 16;
    let top = localY + 16;
    if (left + ttRect.width > wrapRect.width - gap) left = localX - ttRect.width - 16;
    if (top + ttRect.height > wrapRect.height - gap) top = localY - ttRect.height - 16;
    left = Math.max(gap, left);
    top = Math.max(gap, top);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function hideTooltip() {
    tooltip.classList.remove("is-visible");
  }

  function cellWorldY(gx) {
    return bounds.yMax - (gx + 0.5) * grid;
  }

  function cellWorldX(gy) {
    return bounds.xMax - (gy + 0.5) * grid;
  }

  function pad(v) {
    return String(v).padStart(3, "0");
  }

  function formatAxis(v) {
    return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function formatCoord(v) {
    return v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function formatInt(v) {
    return Number(v).toLocaleString("en-US");
  }

  function animateStats() {
    const stats = data.stats || {};
    const targets = {
      cells: stats.cells ?? cellMap.size,
      records: stats.records ?? Array.from(cellMap.values()).reduce((s, r) => s + r.n, 0),
      multi: stats.multiLayer ?? Array.from(cellMap.values()).filter((r) => r.n >= 2).length,
    };
    document.querySelectorAll("[data-stat]").forEach((el) => {
      const target = targets[el.dataset.stat] || 0;
      animateNumber(el, target);
    });
  }

  function animateNumber(el, target) {
    const duration = 900;
    const start = performance.now();
    const from = 0;
    el.textContent = "0";
    function frame(now) {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = formatInt(Math.round(from + (target - from) * eased));
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = formatInt(target);
    }
    requestAnimationFrame(frame);
  }

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerMove);
  canvas.addEventListener("pointerleave", clearHover);
  window.addEventListener("resize", () => {
    // The canvas uses an intrinsic 1080x1000 coordinate space; CSS scales it.
    // Recalculate the tooltip anchor on the next move.
    if (hover) hideTooltip();
  });
})();
