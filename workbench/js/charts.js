// Real-time Multi-Bay (1 to 4 Bays) Telemetry Strip Charts + CSV Export

const BAY_COLORS = ["#2563eb", "#9333ea", "#0d9488", "#d97706"];

export class TelemetryCharts {
  constructor() {
    this.maxPoints = 180;
    this.history = [];
    this.canvases = {
      v: document.getElementById("canvas-v"),
      i: document.getElementById("canvas-i"),
      t: document.getElementById("canvas-t"),
      soc: document.getElementById("canvas-soc"),
    };
    this.labels = {
      v: document.getElementById("chart-v-now"),
      i: document.getElementById("chart-i-now"),
      t: document.getElementById("chart-t-now"),
      soc: document.getElementById("chart-soc-now"),
    };
  }

  push(sample) {
    this.history.push(sample);
    if (this.history.length > this.maxPoints) this.history.shift();

    const bays = sample.bays && sample.bays.length ? sample.bays : [{ v: sample.v, i: sample.i, t: sample.t, soc: sample.soc }];
    if (bays.length === 1) {
      const b = bays[0];
      this.labels.v.textContent = `${b.v.toFixed(2)} V`;
      this.labels.i.textContent = `${b.i >= 0 ? "+" : ""}${b.i.toFixed(0)} mA`;
      this.labels.t.textContent = `${b.t.toFixed(1)} °C`;
      this.labels.soc.textContent = `${b.soc.toFixed(1)} %`;
    } else {
      this.labels.v.textContent = bays.map((b, k) => `B${k + 1}:${b.v.toFixed(2)}V`).join(" ");
      this.labels.i.textContent = bays.map((b, k) => `B${k + 1}:${b.i >= 0 ? "+" : ""}${Math.round(b.i)}`).join(" ");
      this.labels.t.textContent = bays.map((b, k) => `B${k + 1}:${b.t.toFixed(0)}°`).join(" ");
      this.labels.soc.textContent = bays.map((b, k) => `B${k + 1}:${b.soc.toFixed(0)}%`).join(" ");
    }
    this.drawAll();
  }

  clear() {
    this.history = [];
    Object.values(this.labels).forEach((el) => (el.textContent = "--"));
    this.drawAll();
  }

  drawAll() {
    this.drawMultiSeries(this.canvases.v, "v", 2.8, 4.35, "#2563eb", [
      { y: 3.98, color: "#16a34a", label: "80%" },
      { y: 4.2, color: "#0ea5e9", label: "4.2V" },
    ]);
    this.drawMultiSeries(this.canvases.i, "i", -600, 1200, "#ea580c", [
      { y: 0, color: "#94a3b8", label: "0" },
    ]);
    this.drawMultiSeries(this.canvases.t, "t", 15, 75, "#dc2626", [
      { y: 50, color: "#f59e0b", label: "50°" },
      { y: 60, color: "#dc2626", label: "60°" },
    ]);
    this.drawMultiSeries(this.canvases.soc, "soc", 0, 100, "#16a34a", [
      { y: 80, color: "#2563eb", label: "80%" },
    ]);
  }

  drawMultiSeries(canvas, field, minY, maxY, singleColor, guides = []) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);
    const cw = rect.width;
    const ch = rect.height;
    ctx.clearRect(0, 0, cw, ch);

    const padL = 6, padR = 26, padT = 6, padB = 6;
    const plotW = cw - padL - padR;
    const plotH = ch - padT - padB;

    const toY = (val) => {
      const frac = (val - minY) / (maxY - minY);
      return padT + plotH * (1 - Math.max(0, Math.min(1, frac)));
    };

    ctx.font = "9px monospace";
    for (const g of guides) {
      const gy = toY(g.y);
      ctx.strokeStyle = g.color;
      ctx.globalAlpha = 0.45;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = g.color;
      ctx.fillText(g.label, padL + plotW + 3, gy + 3);
    }
    ctx.globalAlpha = 1;

    if (this.history.length < 2) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "10px sans-serif";
      ctx.fillText("Start simulation to record live data", 12, ch / 2 + 3);
      ctx.restore();
      return;
    }

    const maxBays = Math.max(1, ...this.history.map((p) => (p.bays ? p.bays.length : 1)));

    for (let bIdx = 0; bIdx < maxBays; bIdx++) {
      const col = maxBays === 1 ? singleColor : BAY_COLORS[bIdx % BAY_COLORS.length];
      ctx.strokeStyle = col;
      ctx.lineWidth = bIdx === 0 ? 2 : 1.7;
      ctx.beginPath();
      let started = false;
      this.history.forEach((pt, idx) => {
        const bObj = pt.bays ? pt.bays[bIdx] : (bIdx === 0 ? pt : null);
        if (!bObj) return;
        const x = padL + (idx / (this.maxPoints - 1)) * plotW;
        const y = toY(bObj[field]);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      if (started) {
        ctx.stroke();
        if (maxBays === 1) {
          const lastX = padL + ((this.history.length - 1) / (this.maxPoints - 1)) * plotW;
          ctx.lineTo(lastX, padT + plotH);
          ctx.lineTo(padL, padT + plotH);
          ctx.closePath();
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.1;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.restore();
  }

  exportCsv() {
    if (!this.history.length) return;
    const maxBays = Math.max(1, ...this.history.map((p) => (p.bays ? p.bays.length : 1)));
    const header = ["time_s", "mode"];
    for (let b = 1; b <= maxBays; b++) {
      header.push(`bay${b}_V`, `bay${b}_mA`, `bay${b}_C`, `bay${b}_SOC`);
    }
    const rows = [header.join(",")];
    for (const p of this.history) {
      const cols = [p.tSec.toFixed(1), p.mode];
      for (let b = 0; b < maxBays; b++) {
        const bo = p.bays ? p.bays[b] : (b === 0 ? p : null);
        if (bo) cols.push(bo.v.toFixed(3), bo.i.toFixed(1), bo.t.toFixed(2), bo.soc.toFixed(1));
        else cols.push("", "", "", "");
      }
      rows.push(cols.join(","));
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rickshaw-${maxBays}bay-telemetry.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
