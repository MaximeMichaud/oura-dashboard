// All geometry is in a 640-unit circle. The landing illustration has no readings.
export const YearArt = (() => {
  const tau = Math.PI * 2;
  const { cos, sin } = Math;

  function setup(canvas, width, height = width) {
    const scale = Math.min(3, Math.max(1.5, window.devicePixelRatio || 1));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    return ctx;
  }
  function circle(ctx, radius, line, width = 1) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, tau);
    ctx.strokeStyle = line;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function line(ctx, a, r, end, width, color) {
    const x = sin(a),
      y = -cos(a);
    ctx.beginPath();
    ctx.moveTo(x * r, y * r);
    ctx.lineTo(x * end, y * end);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function glow(ctx, x, y, r, color) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, color);
    light.addColorStop(1, "transparent");
    ctx.fillStyle = light;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Two continuous families of curves wrapped around a distorted annulus.
  function print(ctx, amplitude = 1) {
    ctx.save();
    ctx.rotate(-0.29);
    ctx.scale(1, 0.94);
    glow(ctx, 110, 120, 240, "#5b61ee27");
    glow(ctx, -116, -127, 245, "#1dbaa923");
    glow(ctx, 146, -105, 214, "#ff99601b");
    const color = ctx.createLinearGradient(-228, -150, 193, 170);
    for (const [t, c] of [
      [0, "#b6fff1"],
      [0.21, "#60e9d9"],
      [0.42, "#65aff2"],
      [0.63, "#9689ff"],
      [0.82, "#ffc9ab"],
      [1, "#ff826b"],
    ])
      color.addColorStop(t, c);
    function point(a, b) {
      const twist = b + 2 * a + 0.65 * sin(a * 3 + 1.17) * amplitude;
      const offset = 0.95 * cos(twist) * sin(2 * a + 0.48) + 0.35 * sin(twist);
      const r = 196 + 55 * cos(twist) + 13 * sin(4 * a + 0.6) * amplitude + 19 * sin(2 * a) * amplitude;
      return [cos(a) * r + 17 * sin(twist) * amplitude, sin(a) * r + 39 * sin(twist) * amplitude + 15 * offset];
    }
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = color;
    for (let row = 0; row < 124; row++) {
      ctx.globalAlpha = 0.34 + 0.3 * cos(row * 0.055) ** 2;
      ctx.lineWidth = row % 8 === 0 ? 0.98 : 0.62;
      ctx.beginPath();
      const b = (row * tau) / 124;
      for (let j = 0; j <= 540; j++) ctx.lineTo(...point((j * tau) / 540, b));
      ctx.closePath();
      ctx.stroke();
    }
    ctx.lineWidth = 0.55;
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    for (let i = 0; i < 246; i++) {
      const a = (i / 246) * tau;
      ctx.moveTo(...point(a, 0));
      for (let j = 1; j <= 75; j++) ctx.lineTo(...point(a + 0.18 * sin((j * tau) / 75), (j * tau) / 75));
    }
    ctx.stroke();
    ctx.restore();
  }

  function hero(canvas) {
    const ctx = setup(canvas, 640);
    ctx.translate(320, 320);
    print(ctx);
  }

  const tones = [
    [156, 149, 255],
    [104, 178, 253],
    [81, 220, 210],
    [153, 239, 191],
    [255, 213, 144],
  ];
  function tone(f) {
    const position = f * (tones.length - 1);
    const i = Math.min(tones.length - 2, Math.floor(position));
    const rgb = tones[i].map((n, c) => Math.round(n + (tones[i + 1][c] - n) * (position - i)));
    return "rgb(" + rgb.join(",") + ")";
  }

  // A fixed radius for missing data keeps February in the right place in leap years.
  function wheel(ctx, data, labels, selected = -1, month = -1, labelSize = 15) {
    const zoom = month >= 0;
    const dates = zoom ? data.months[month].days : data.days;
    const offset = dates[0].index;
    const step = tau / dates.length;
    ctx.save();
    glow(ctx, 0, 0, 274, "#21445d40");
    for (const r of [139, 172, 205, 238, 271]) circle(ctx, r, "#B7E7FA15", 0.85);
    ctx.lineCap = "round";
    for (const d of dates) {
      const a = (d.index - offset + 0.5) * step;
      const fraction = d.value == null ? 0 : data.fraction(d.value);
      const active = selected === d.index;
      const color = active ? "#fff" : d.value == null ? "#49606b" : tone(fraction);
      const end = d.value == null ? 146 : 171 + 100 * fraction;
      line(ctx, a, 145, end, zoom ? (d.value == null ? 4 : 10) : d.value == null ? 1.5 : 2, color);
      if (d.value != null) {
        if (!zoom) line(ctx, a, 138, 142, 1.85, color);
        line(ctx, a, end + (zoom ? 11 : 3), end + (zoom ? 12 : 4), zoom ? 4 : 2.1, color);
      }
    }
    ctx.globalAlpha = 1;
    const divisions = zoom ? dates.map((d, start) => ({ start, days: [d], count: d.value != null })) : data.months;
    for (const group of divisions) {
      const a = group.start * step;
      const middle = (group.start + group.days.length / 2) * step;
      if (!zoom) line(ctx, a, 277, 285, 1.4, "#b1cdcd94");
      ctx.beginPath();
      ctx.arc(0, 0, 281, a - Math.PI / 2 + 0.015, a - Math.PI / 2 + step * group.days.length - 0.015);
      ctx.strokeStyle = "#afd2db3f";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.save();
      ctx.rotate(middle);
      ctx.translate(0, -304);
      if (cos(middle) < 0) ctx.rotate(Math.PI);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "600 " + labelSize + "px system-ui,sans-serif";
      ctx.fillStyle = group.count ? "#d0e1e7" : "#758995";
      ctx.fillText(zoom ? String(group.start + 1) : labels[group.month], 0, 0);
      ctx.restore();
    }
    if (selected >= offset && selected < offset + dates.length) {
      const a = (selected - offset + 0.5) * step;
      line(ctx, a, 129, 282, 1.5, "#fff");
      ctx.beginPath();
      ctx.arc(sin(a) * 281, -cos(a) * 281, 5, 0, tau);
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
    ctx.restore();
  }

  function chart(canvas, data, labels, selected, month) {
    const ctx = setup(canvas, 640);
    ctx.translate(320, 320);
    wheel(ctx, data, labels, selected, month);
  }

  function dayAt(x, y, length) {
    const r = Math.hypot(x, y);
    if (r < 120 || r > 320) return -1;
    const pos = (Math.atan2(x, -y) + tau) % tau;
    return Math.min(length - 1, Math.floor((pos / tau) * length));
  }

  // Without calendar labels the print is a distribution. Each measured night makes one stroke.
  // Alternate low and high ranks across the ring so no position corresponds to a date.
  function imprint(ctx, data) {
    const values = data.valid.map((d) => d.value).sort((a, b) => a - b);
    const ordered = values.filter((_, i) => i % 2 === 0).concat(values.filter((_, i) => i % 2 === 1).reverse());
    ctx.save();
    // The landing illustration could look like a full year even with just one night.
    glow(ctx, -104, -129, 225, "#36d9c021");
    glow(ctx, 105, 117, 240, "#8281ff29");
    circle(ctx, 105, "#3b636e");
    circle(ctx, 324, "#284653");
    ctx.lineCap = "round";
    const step = tau / values.length;
    for (const [i, n] of ordered.entries()) {
      const f = data.fraction(n);
      const a = (i + 0.5) * step - 0.69;
      const wave = 18 * sin(3 * a) + 12 * cos(2 * a);
      const end = 207 + wave + f * 64;
      const color = tone(f);
      line(ctx, a, 142 + wave, end, Math.min(7, step * 125), color);
      line(ctx, a, end + 7, end + 8, 2.4, color);
    }
    ctx.restore();
  }

  function paper(canvas) {
    // Fixed PNG size, independent of device density or browser zoom.
    canvas.width = 1600;
    canvas.height = 2000;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.scale(2, 2);
    ctx.fillStyle = "#09141d";
    ctx.fillRect(0, 0, 800, 1000);
    glow(ctx, 35, 130, 660, "#10354064");
    glow(ctx, 675, 995, 560, "#3e306737");
    // Keep titles, readings and the public link inside the central square.
    // The two hairlines can fall outside a messaging app’s preview.
    ctx.fillStyle = "#35505e";
    for (const y of [73, 926]) ctx.fillRect(54, y, 692, 1);
    function text(str, y, size, color = "#eff7f7", serif = false, max = 710) {
      ctx.textAlign = "center";
      ctx.fillStyle = color;
      // Canvas compresses letters horizontally when fillText gets a maximum
      // width. Fit the actual browser font while keeping its proportions.
      const font = (px) => serif ? "italic " + px + "px Georgia, serif" : "500 " + px + "px system-ui, sans-serif";
      ctx.font = font(size);
      const width = ctx.measureText(str).width;
      if (width > max) ctx.font = font(Math.floor((size * max) / width));
      ctx.fillText(str, 400, y);
    }
    return { ctx, text };
  }

  function credit(text, label) {
    text(label, 881, 26, "#bad3dc");
  }

  // Fit the same address beside the QR code without shrinking a long path.
  function besideCode(text, link, y) {
    const start = link.indexOf("/") + 1;
    text(link.slice(0, start), y, 24, "#bad3dc", false, 410);
    text(link.slice(start), y + 30, 24, "#bad3dc", false, 410);
  }

  // Two complete turns each represent 24 h. Use the same rounded minutes as the table.
  function comparisonPoster(canvas, { source, title, groups, change, caption, scale, link }) {
    const { ctx, text } = paper(canvas);
    text(source, 136, 25, "#aacfd4");
    text(title, 212, 58, "#f4fffd", true);
    groups.forEach(({ label, value, count, minutes }, i) => {
      const color = i ? "#84f3d0" : "#c8bdff";
      ctx.save();
      ctx.translate(i ? 181 : -181, 0);
      text(label, 296, 32, color, false, 336);
      text(value, 491, 48, "#f5fcff", false, 215);
      text(count, 681, 29, "#c6dce6", false, 328);
      ctx.translate(400, 474);
      ctx.lineCap = "round";
      glow(ctx, 0, 0, 211, i ? "#30847738" : "#6045bc30");
      for (let h = 0; h < 24; h++)
        line(ctx, tau * h / 24, 152, h % 6 ? 155 : 161, h % 6 ? 2 : 3.5, h % 6 ? "#547180" : color);
      const arc = (fraction, paint) => {
        ctx.beginPath();
        ctx.arc(0, 0, 134, -tau / 4, tau * (fraction - .25));
        ctx.lineWidth = 14;
        ctx.strokeStyle = paint;
        ctx.stroke();
      };
      arc(1, "#203848");
      const gradient = ctx.createLinearGradient(0, -134, 0, 134);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, i ? "#2caba3" : "#8274db");
      if (minutes) arc(minutes / 1440, gradient);
      ctx.restore();
    });
    text(caption, 748, 28, "#bcd6e0");
    text(change, 800, 46, "#f4fffd");
    text(scale, 842, 25, "#aacfd4");
    credit(text, link);
  }

  // Draw only from the annual aggregates. No mark encodes a particular night.
  function gapPoster(canvas, { heading, measure, nights, value, label, bands, total, footer, link, invite, code }) {
    const { ctx, text } = paper(canvas);
    text(heading, 133, 24, "#aacfd4");
    text(measure, 209, 63, "#f4fffd", true);
    text(nights, 259, 31, "#c6dce6");
    text(value, code ? 364 : 397, code ? 88 : 101, "#84f3d0");
    text(label, code ? 405 : 445, 31, "#d4e5ec");
    bands.forEach(({ name, count }, i) => {
      const y = code ? 461 + i * 73 : 535 + i * 97;
      const color = ["#84f3d0", "#87d8f2", "#c8bdff"][i];
      ctx.font = "500 30px system-ui, sans-serif";
      ctx.fillStyle = "#eff7f7";
      ctx.textAlign = "left";
      ctx.fillText(name, 68, y);
      ctx.textAlign = "right";
      ctx.fillStyle = color;
      ctx.fillText(count + " / " + total, 732, y);
      ctx.fillStyle = "#223b4a";
      ctx.fillRect(68, y + 16, 664, 14);
      ctx.fillStyle = color;
      ctx.fillRect(68, y + 16, 664 * count / total, 14);
    });
    if (code) {
      ctx.save();
      ctx.translate(492, 651);
      code(ctx);
      ctx.restore();
      ctx.translate(-144, 0);
      footer.forEach((line, i) => text(line, 700 + i * 33, 26, "#c6dce6", false, 410));
      text(invite, 794, 37, "#84f3d0", true, 410);
      besideCode(text, link, 837);
    } else {
      text(footer.join(" "), 824, 27, "#c6dce6");
      credit(text, link);
    }
  }

  function totalsPoster(canvas, { top, title, clock, count, average, mean, caption, total, link }) {
    const { ctx, text } = paper(canvas);
    text(top, 133, 25, "#aacfd4");
    text(title, 196, 56, "#f4fffd", true);
    ctx.save();
    ctx.translate(400, 455);
    ctx.scale(.91, .91);
    const accent = ctx.createLinearGradient(0, -244, 224, 176);
    accent.addColorStop(0, "#93f6dc");
    accent.addColorStop(0.53, "#7ed5ef");
    accent.addColorStop(1, "#b2a8ff");
    const end = tau * (mean / 86400);
    // The arc covers a fraction of a day, starting at the top.
    circle(ctx, 222, "#213644", 1);
    for (let i = 0; i < 288; i++) {
      const a = tau * i / 288;
      const h = i % 12 === 0;
      const length = h ? 34 : i % 3 === 0 ? 22 : 15;
      line(ctx, a, 226, 226 + length, h ? 2.4 : 1.65, a < end ? accent : "#435967");
    }
    ctx.beginPath();
    ctx.arc(0, 0, 210, -Math.PI / 2, end - Math.PI / 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = accent;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(210 * sin(end), -210 * cos(end), 8, 0, tau);
    ctx.fillStyle = "#f6eee0";
    ctx.fill();
    ctx.restore();
    text(average, 399, 25, "#b9ccd2", false, 347);
    text(clock, 481, 58, "#f9fcfe", false, 351);
    text(count, 537, 26, "#97f4df", false, 340);
    text(caption, 737, 25, "#c0d2da");
    text(total, 803, 51);
    credit(text, link);
  }

  // Decorative crown. Its shape never encodes scores, dates or missing days.
  // Each arc shows the fraction of selected dates with a reading. The
  // renderer receives formatted totals and counts, never the daily rows.
  function dailyPoster(canvas, { title, dates, rows, link, invite, code }) {
    const { ctx, text } = paper(canvas);
    text(title, 172, 64, "#f4fffd", true);
    text(dates, 220, 31, "#bcd6e0");
    const colors = { sleep: "#bdb4ff", steps: "#84f3d0", burn: "#ffae87", triple: "#ffdb8c" };
    const icons = {
      sleep: "M10 -23 A24 24 0 1 0 23 10 A21 21 0 0 1 10 -23Z",
      steps: "M-4 7 Q-19 3 -20 -2 C-23 -9 -12 -15 -8 -11 Q-4 -8 -4 7Z M-16 7 L-4 12 C-3 22 -17 25 -16 7Z M6 -4 Q3 -14 8 -21 C14 -28 25 -17 20 -11 Q16 -6 6 -4Z M6 1 L18 -5 C21 10 7 12 6 1Z",
      burn: "M-2 -25 C0 -10 -30 -3 -14 16 Q-9 22 -4 22 Q-10 14 2 1 Q12 15 6 22 C22 17 24 2 14 -10 Q14 -4 9 -3 Q9 -17 -2 -25Z",
      triple: "M-25 -12 L-11 -4 L0 -20 L11 -4 L25 -12 L20 10 H-20Z M-19 15 H19 V20 H-19Z",
    };
    const top = 249, bottom = code ? 645 : 806;
    const pitch = (bottom - top) / rows.length;
    const radius = Math.min(61, pitch * .37);
    rows.forEach(({ key, value, label, coverage, ratio }, i) => {
      const color = colors[key];
      const y = top + (i + .5) * pitch;
      ctx.save();
      ctx.translate(127, y);
      glow(ctx, 0, 0, radius * 2, color + "21");
      circle(ctx, radius, "#284252", 6);
      ctx.beginPath();
      ctx.arc(0, 0, radius, -tau / 4, (ratio - .25) * tau);
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.scale(radius / 47, radius / 47);
      ctx.fillStyle = color;
      ctx.fill(new Path2D(icons[key]));
      ctx.restore();
      const size = Math.min(51, Math.floor(pitch * .4));
      ctx.save();
      ctx.translate(66, 0);
      text(value, y - 2, size, color, false, 520);
      text(label + " · " + coverage, y + Math.round(size * .8), 27, "#edf7fc", false, 520);
      ctx.restore();
      if (i) {
        ctx.fillStyle = "#28404f";
        ctx.fillRect(201, y - pitch / 2, 538, 1);
      }
    });
    if (code) {
      ctx.save();
      ctx.translate(506, 664);
      code(ctx);
      ctx.restore();
      ctx.translate(-130, 0);
      text(invite, 772, 43, "#84f3d0", true, 416);
      besideCode(text, link, 820);
    } else credit(text, link);
  }

  function crownPoster(canvas, { year, total, label, dates, breakdown, triple, caption, link }) {
    const { ctx, text } = paper(canvas);
    text("OURA DASHBOARD", 133, 25, "#aacfd4");
    text(year, 196, 47, "#f4fffd");
    ctx.save();
    ctx.translate(400, 303);
    ctx.scale(.73, .73);
    glow(ctx, 0, 0, 260, "#feb66127");
    glow(ctx, -60, 80, 220, "#60f5cb1c");
    // Folded facets alternate in front of a narrow satin band.
    const gold = ctx.createLinearGradient(-128, -97, 102, 113);
    gold.addColorStop(0, "#ffe5a3");
    gold.addColorStop(.57, "#ffcd7c");
    gold.addColorStop(1, "#cb835c");
    ctx.fillStyle = gold;
    ctx.fill(new Path2D("M-154 -59 L-63 -5 L0 -92 L63 -5 L154 -59 L119 66 Q0 44 -119 66Z"));
    ctx.fillStyle = "#ad634d";
    ctx.fill(new Path2D("M-154 -59 L-63 -5 L-98 61Z M154 -59 L63 -5 L98 61Z"));
    ctx.fillStyle = "#fff1b6";
    ctx.fill(new Path2D("M-98 61 L0 -92 L-25 55Z M154 -59 L119 66 L98 61Z"));
    ctx.fillStyle = gold;
    ctx.fill(new Path2D("M-116 78 Q0 57 116 78 L111 97 Q0 78 -111 97Z"));
    for (const [x, y, r] of [[-158, -77, 9], [0, -112, 10], [158, -77, 9]]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, tau);
      ctx.fillStyle = "#ffe6a0";
      ctx.fill();
    }
    for (const [x, y, r] of [[-74, -83, 12], [97, -100, 16], [190, 45, 9], [-213, -7, 17], [228, -43, 6], [-160, 85, 6]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(r, r);
      ctx.fillStyle = "#fff1c9";
      ctx.fill(new Path2D("M0 -1 Q.08 -.08 .75 0 Q.08 .08 0 1 Q-.08 .08 -.75 0 Q-.08 -.08 0 -1"));
      ctx.restore();
    }
    ctx.restore();
    text(total, 490, 119, "#fff5da", false, 660);
    text(label, 546, 46, "#ffe2ab", true);
    text(dates, 589, 29, "#c0d2da");
    for (const x of [282, 518]) {
      ctx.fillStyle = "#35505e";
      ctx.fillRect(x, 626, 1, 82);
    }
    breakdown.forEach(([name, value], i) => {
      ctx.save();
      ctx.translate((i - 1) * 236, 0);
      text(name, 652, 29, "#c0d2da", false, 222);
      text(value, 703, 37, "#fff5da", false, 222);
      ctx.restore();
    });
    if (triple) text(triple, 778, 38, "#9cf5df");
    text(caption, triple ? 819 : 787, 26, "#c0d2da");
    credit(text, link);
  }

  // Only the year and count reach the canvas. The sky is decorative, so
  // two histories with the same count in a year produce the same image.
  function napPoster(canvas, { year, count, label, link }) {
    const { ctx, text } = paper(canvas);
    text("OURA DASHBOARD", 133, 25, "#aacfd4");
    text(year, 198, 48, "#e2f9f4");
    ctx.save();
    ctx.translate(400, 413);
    glow(ctx, 14, 0, 300, "#6182cd3d");
    glow(ctx, -35, 28, 182, "#52dcc138");

    for (let i = 0; i < 113; i++) {
      const a = i * 2.4, r = Math.sqrt((i + 1) / 113);
      const x = r * 334 * cos(a), y = r * 218 * sin(a);
      if (Math.hypot(x, y) < 150) continue;
      ctx.beginPath();
      ctx.arc(x, y, 1 + (i % 4) / 3, 0, tau);
      ctx.fillStyle = i % 5 ? "#9cc1df83" : "#e6faed";
      ctx.fill();
    }
    const sky = ctx.createLinearGradient(-95, -108, 65, 126);
    sky.addColorStop(0, "#bffff0");
    sky.addColorStop(.55, "#87e5ee");
    sky.addColorStop(1, "#a69efa");
    ctx.fillStyle = sky;
    ctx.fill(new Path2D("M-30 -128 A132 132 0 1 0 132 8 A113 113 0 0 1 -30 -128Z"));
    for (const [x, y, size] of [[68, -72, 29], [15, -24, 10], [137, -122, 9], [-197, 38, 16], [223, 56, 12]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(size, size);
      ctx.fillStyle = "#fff1c9";
      ctx.fill(new Path2D("M0 -1 Q.08 -.08 .75 0 Q.08 .08 0 1 Q-.08 .08 -.75 0 Q-.08 -.08 0 -1"));
      ctx.restore();
    }
    ctx.restore();
    text(count, 726, 154, "#e8fffb", false, 660);
    text(label, 800, 48, "#b2f8e9", true);
    credit(text, link);
  }

  // The arc represents a count, with no indication of which dates were
  // measured. Nothing in the footprints comes from the wearer's movements.
  function stepsPoster(canvas, { title, total, average, count, fraction, link }) {
    const { ctx, text } = paper(canvas);
    text("OURA DASHBOARD", 133, 25, "#aacfd4");
    text(title, 196, 56, "#f4fffd", true);
    ctx.save();
    ctx.translate(400, 430);
    ctx.scale(.8, .8);
    const ink = ctx.createLinearGradient(-194, -214, 200, 217);
    ink.addColorStop(0, "#a0f8de");
    ink.addColorStop(.55, "#87dcfc");
    ink.addColorStop(1, "#b5a5fd");
    const end = tau * fraction;
    circle(ctx, 221, "#253f4a", 9);
    ctx.beginPath();
    ctx.arc(0, 0, 221, -Math.PI / 2, end - Math.PI / 2);
    ctx.strokeStyle = ink;
    ctx.stroke();
    for (let i = 0; i < 120; i++)
      line(ctx, tau * i / 120, 239, i % 10 ? 245 : 255, i % 10 ? 1.5 : 3, i / 120 < fraction ? ink : "#425867");
    ctx.beginPath();
    ctx.arc(221 * sin(end), -221 * cos(end), 8, 0, tau);
    ctx.fillStyle = "#f4fffd";
    ctx.fill();

    const sole = new Path2D("M -7 -126 C 24 -128 53 -92 52 -57 C 50 -19 21 6 24 48 C 26 70 40 91 30 110 C 16 138 -33 130 -38 97 C -44 61 -27 35 -41 -14 C -63 -83 -42 -123 -7 -126 Z");
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * 68, -side * 33);
      ctx.rotate(side * .18);
      ctx.scale(-side, 1);
      ctx.clip(sole);
      const color = ctx.createLinearGradient(0, -125, 0, 132);
      color.addColorStop(0, side > 0 ? "#adffe4" : "#89e5f1");
      color.addColorStop(1, side > 0 ? "#76c9ff" : "#bba2ff");
      ctx.fillStyle = color;
      ctx.fill(sole);
      ctx.strokeStyle = "#0e2530";
      ctx.lineWidth = 6;
      for (let y = -127; y < 149; y += 19) {
        ctx.beginPath();
        ctx.moveTo(-64, y);
        ctx.lineTo(-5, y + 21);
        ctx.lineTo(59, y - 7);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
    text(count, 684, 26, "#b9ccd2");
    text(total, 756, 62);
    text(average, 805, 28, "#97f4df");
    credit(text, link);
  }

  function calendarPoster(canvas, labels, calendar, content) {
    const { ctx, text } = paper(canvas);
    const mint = "#91f2d8";
    const muted = "#a9c3d1";
    const x = (day) => 126 + (day - 1) * 20.3;
    text(content.top, 133, 25, "#a8ddda");
    text(content.title, 196, 56, "#ffffff", true);
    text(content.result, 242, 30, mint);
    function mark(cx, cy, met) {
      if (met == null) {
        ctx.strokeStyle = "#647988";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - 5.5, cy - 5.5, 11, 11);
      } else if (met) {
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, 2 * Math.PI);
        ctx.fillStyle = mint;
        ctx.fill();
      } else {
        ctx.fillStyle = "#b5a7ff";
        ctx.fillRect(cx - 6, cy - 2.5, 12, 5);
      }
    }
    ctx.font = "500 25px system-ui, sans-serif";
    const width = content.key.reduce((sum, s) => sum + ctx.measureText(s).width, 0);
    const gap = 26;
    const room = 710 - 3 * 24 - 2 * gap;
    if (width > room) ctx.font = "500 " + Math.floor(25 * room / width) + "px system-ui, sans-serif";
    const widths = content.key.map((s) => ctx.measureText(s).width);
    const space = widths.reduce((a, b) => a + b + 24, gap * 2);
    let left = (800 - space) / 2;
    ctx.textAlign = "left";
    content.key.forEach((label, i) => {
      mark(left + 7, 281, [true, false, null][i]);
      ctx.fillStyle = "#dbe5ea";
      ctx.fillText(label, left + 24, 289);
      left += widths[i] + 24 + gap;
    });
    ctx.textAlign = "center";
    ctx.font = "500 25px system-ui, sans-serif";
    for (const day of [1, 5, 10, 15, 20, 25, 31]) {
      ctx.fillStyle = muted;
      ctx.fillText(String(day), x(day), 333);
    }
    for (const [month, group] of calendar.months.entries()) {
      const y = 366 + month * 35;
      if (month % 2 === 0) {
        ctx.fillStyle = "#afd5f008";
        ctx.fillRect(38, y - 17, 724, 34);
      }
      ctx.font = "600 23px system-ui, sans-serif";
      ctx.fillStyle = muted;
      ctx.textAlign = "left";
      ctx.fillText(labels[month], 40, y + 8);
      group.days.forEach(({ day, met }, index) => {
        if (day >= calendar.first && day <= calendar.last) mark(x(index + 1), y, met);
      });
    }
    text(content.run, 810, 26, "#d8e6ea");
    credit(text, content.credit);
  }

  function poster(canvas, data, labels, content, detailed) {
    const { ctx, text } = paper(canvas);
    text(content.top, 133, 25, "#a8ddda");
    text(content.title, 196, 56, "#ffffff", true);
    ctx.save();
    if (detailed) {
      ctx.translate(400, 484);
      ctx.scale(.8, .8);
      wheel(ctx, data, labels, -1, -1, 31);
    } else {
      ctx.translate(400, 496);
      ctx.scale(.875, .875);
      imprint(ctx, data);
    }
    ctx.restore();
    if (detailed) {
      text(content.label, 443, 23, "#c0cfd9", false, 196);
      text(content.value, 497, 45, "#fff", false, 192);
      text(content.count, 531, 21, "#94e6d5", false, 194);
      if (content.caption) text(content.caption, 781, 24, "#bbced1");
      text(content.detail, content.caption ? 818 : 804, 26);
    } else {
      text(content.label, 506, 28, "#e0eeee", false, 190);
      text(content.distribution, 804, 24, "#bbced1");
    }
    credit(text, content.credit);
  }

  const clockColors = { bed: "#bcadff", wake: "#83f0d3" };

  // Midnight is at the top. Keep the same radial scale for both series.
  function dial(ctx, counts, labelSize = 24) {
    const r = 126, step = tau / 48;
    const overlap = counts.bed.bins.some((n, i) => n && counts.wake.bins[i]);
    ctx.save();
    for (const radius of [r, 178, 230, 282]) circle(ctx, radius, "#314958", 1);
    for (let i = 0; i < 48; i++) {
      const a = i * step;
      if (i % 6 === 0) line(ctx, a, r, 282, 1, "#354856");
      line(ctx, a, 287, 287 + (i % 6 === 0 ? 13 : i % 2 ? 3 : 7), 2, "#6f8b99");
      if (i % 6 === 0) {
        ctx.fillStyle = "#d6e5ec";
        ctx.textAlign = "center";
        ctx.font = "500 " + labelSize + "px system-ui, sans-serif";
        ctx.fillText(String(i / 2).padStart(2, "0"), 322 * sin(a), -322 * cos(a) + 8);
      }
      for (const key of ["bed", "wake"]) {
        const n = counts[key].bins[i];
        if (!n) continue;
        const length = 156 * n / counts.max;
        ctx.save();
        ctx.rotate(a + step / 2);
        const width = overlap ? 6.5 : 12;
        const x = !overlap ? -6 : key === "bed" ? -7.5 : 1;
        const tone = ctx.createLinearGradient(0, -r, 0, -282);
        tone.addColorStop(0, key === "bed" ? "#8088eb" : "#4ac7d0");
        tone.addColorStop(1, clockColors[key]);
        ctx.fillStyle = tone;
        ctx.beginPath();
        ctx.roundRect(x, -r - length, width, length, Math.min(2.5, length / 2));
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function sleepClockPoster(canvas, counts, content) {
    const { ctx, text } = paper(canvas);
    text(content.top, 133, 25, "#9dbfca");
    text(content.title, 196, 56, "#f0f8fa", true);
    ctx.save();
    ctx.translate(400, 447);
    ctx.scale(.68, .68);
    dial(ctx, counts, 35);
    ctx.restore();
    text(String(content.year), 456, 43);
    text(content.unit, 489, 24, "#b6c9d1", false, 137);
    ctx.save();
    text(content.caption, 708, 24, "#c5d4de");
    ctx.translate(-183, 0);
    for (const key of ["bed", "wake"]) {
      const label = content[key];
      text(label.title, 746, 25, clockColors[key], false, 330);
      text(label.focus, 786, 36, "#f4f9ff", false, 343);
      text(label.count, 822, 25, "#b5c8d2", false, 338);
      ctx.translate(366, 0);
    }
    ctx.restore();
    credit(text, content.credit);
  }

  function clockChart(canvas, counts, year, slot) {
    const ctx = setup(canvas, 704);
    ctx.translate(352, 352);
    const step = tau / 48;
    ctx.beginPath();
    ctx.arc(0, 0, 285, slot * step - tau / 4, (slot + 1) * step - tau / 4);
    ctx.arc(0, 0, 125, (slot + 1) * step - tau / 4, slot * step - tau / 4, true);
    ctx.fillStyle = "#2b4556";
    ctx.fill();
    dial(ctx, counts);
    line(ctx, step * (slot + 0.5), 108, 121, 5, "#f4faff");
    ctx.fillStyle = "#f4faff";
    ctx.font = "500 53px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(year), 0, 18);
  }

  return { hero, chart, clockChart, sleepClockPoster, poster, totalsPoster, dailyPoster, gapPoster, comparisonPoster, stepsPoster, napPoster, crownPoster, calendarPoster, dayAt, tone };
})();
