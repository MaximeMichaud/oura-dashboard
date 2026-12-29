// Each point keeps the original date. Arrow keys move in date order, even in a scatter plot.
export const PairedPlot = (container) => {
  const canvas = container.querySelector("canvas");
  const readout = container.querySelector("output");
  const ctx = canvas.getContext("2d");
  let plot = null,
    selected = 0,
    positions = [];

  function draw() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (!plot || !width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.scale(ratio, ratio);
    ctx.font = "12px system-ui, sans-serif";
    const { points, difference, labelX, labelY } = plot;
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    let lo = Math.min(...ys),
      hi = Math.max(...ys);
    if (difference) {
      hi = Math.max(Math.abs(lo), Math.abs(hi));
      lo = -hi;
    }
    const yTicks = ticks(lo, hi, 5, labelY);
    const left = 15 + Math.max(...yTicks.map(([_, text]) => ctx.measureText(text).width));
    const right = width - 12;
    const top = 17,
      bottom = height - 34;
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs);
    const x = (n) => (x1 === x0 ? (left + right) / 2 : left + ((right - left) * (n - x0)) / (x1 - x0));
    const y = (n) => (hi === lo ? (top + bottom) / 2 : bottom - ((bottom - top) * (n - lo)) / (hi - lo));
    const line = (a, b, c, d, color) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(a, b);
      ctx.lineTo(c, d);
      ctx.stroke();
    };
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = "#b0c1cc";
    for (const [n, label] of yTicks) {
      ctx.fillText(label, left - 9, y(n));
      line(left, y(n), right, y(n), difference && n === 0 ? "#72919e" : "#2b404e");
    }
    let count = Math.max(2, Math.min(6, Math.floor((right - left) / 86)));
    let labels = ticks(x0, x1, count, labelX, plot.snapX);
    // Rounding to a date can put two ticks closer together than their text.
    while (labels.length > 2) {
      let end = -Infinity;
      const fits = labels.every(([n, label]) => {
        const width = ctx.measureText(label).width;
        const start = x(n) - (n === x0 ? 0 : n === x1 ? width : width / 2);
        if (start < end + 6) return false;
        end = start + width;
        return true;
      });
      if (fits) break;
      labels = ticks(x0, x1, --count, labelX, plot.snapX);
    }
    // On a narrow screen two full dates can extend into each other.
    // Use the space below the y-axis for the first label when needed.
    const needed = labels.reduce((w, [, label]) => w + ctx.measureText(label).width, 8);
    const end = labels.length === 2 ? Math.min(width - 4, Math.max(right, left + needed)) : right;
    const start = labels.length === 2 ? Math.max(4, Math.min(left, end - needed)) : left;
    for (const [n, label] of labels) {
      ctx.textAlign = x0 === x1 ? "center" : n === x0 ? "left" : n === x1 ? "right" : "center";
      const position = ctx.textAlign === "left" ? start : ctx.textAlign === "right" ? end : x(n);
      ctx.fillText(label, position, bottom + 21);
    }
    positions = points.map((point) => [x(point.x), y(point.y)]);
    for (const [i, [u, v]] of positions.entries()) {
      let color = "#91f2d8";
      if (difference && points[i].y < 0) color = "#b4a9ff";
      if (difference && points[i].y === 0) color = "#b0c1cc";
      if (difference) line(u, y(0), u, v, color + "77");
      ctx.beginPath();
      ctx.arc(u, v, difference ? 2.6 : 4, 0, 2 * Math.PI);
      ctx.fillStyle = color + (difference ? "df" : "a8");
      ctx.fill();
    }
    const [u, v] = positions[selected];
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffce9e";
    ctx.beginPath();
    ctx.arc(u, v, 7, 0, 2 * Math.PI);
    ctx.stroke();
  }

  function showSelection() {
    draw();
    const label = plot.describe(plot.points[selected]);
    canvas.setAttribute("aria-valuenow", String(selected + 1));
    canvas.setAttribute("aria-valuetext", label);
    readout.replaceChildren(
      ...label.split(" · ").map((field) => {
        const span = document.createElement("span");
        span.textContent = field;
        return span;
      }),
    );
  }

  function ticks(min, max, count, format, snap = (n) => n) {
    if (min === max) return [[min, format(min)]];
    const labels = new Map();
    for (let i = 0; i < count; i++) {
      const n = i === count - 1 ? max : snap(min + ((max - min) * i) / (count - 1));
      labels.set(format(n), n);
    }
    return [...labels].map(([text, n]) => [n, text]);
  }

  function move(index) {
    if (index === selected) return;
    selected = index;
    plot.onSelect?.(plot.points[index]);
    showSelection();
  }
  canvas.onkeydown = (event) => {
    const end = positions.length - 1;
    if (end < 0) return;
    const next = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (event.key === "Home") move(0);
    else if (event.key === "End") move(end);
    else if (next) move(Math.min(end, Math.max(0, selected + next)));
    else return;
    event.preventDefault();
  };
  function pick(event) {
    if (!positions.length) return;
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left,
      y = event.clientY - box.top;
    const distances = positions.map(([u, v]) => (plot.difference ? Math.abs(x - u) : Math.hypot(x - u, y - v)));
    move(distances.indexOf(Math.min(...distances)));
  }
  canvas.onclick = pick;
  canvas.onpointermove = (event) => {
    // Focusing the plot can scroll it under a stationary mouse in WebKit.
    // Only a real move or a click should replace a keyboard selection.
    if (event.pointerType === "mouse" && (event.movementX || event.movementY)) pick(event);
  };
  // Resizing changes the bitmap, not the selected night. Keep layout writes
  // out of ResizeObserver delivery and leave the live readout alone.
  let resizeFrame;
  new ResizeObserver(() => {
    if (plot && !resizeFrame) {
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        draw();
      });
    }
  }).observe(canvas);
  return (next) => {
    plot = next?.points.length ? next : null;
    container.hidden = !plot;
    positions = [];
    selected = 0;
    readout.textContent = "";
    canvas.width = canvas.width;
    for (const name of ["aria-valuemax", "aria-valuenow", "aria-valuetext"]) canvas.removeAttribute(name);
    if (!plot) return;
    canvas.setAttribute("aria-valuemax", String(plot.points.length));
    const previous = plot.selectedDay ? plot.points.findIndex((p) => p.day === plot.selectedDay) : -1;
    selected = previous >= 0 ? previous : plot.points.length - 1;
    showSelection();
  };
};
