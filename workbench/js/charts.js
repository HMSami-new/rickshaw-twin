// Real-time Telemetry Strip Charts (Voltage, Current, Temperature, SOC) + CSV Export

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
    this.labels.v.textContent = `${sample.v.toFixed(2)} V`;
    this.labels.i.textContent = `${sample.i >= 0 ? "+" : ""}${sample.i.toFixed(0)} mA`;
    this.labels.t.textContent = `${sample.t.toFixed(1)} °C`;
    this.labels.soc.textContent = `${sample.soc.toFixed(1)} %`;
    this.drawAll();
  }

  clear() {
    this.history = [];
    Object.values(this.labels).forEach((el) => (el.textContent = "--"));
    this.drawAll();
  }

  drawAll() {
    this.drawSeries(this.canvases.v, (p) => p.v, 2.8, 4.35, "#2563eb", [
      { y: 3.98, color: "#16a34a", label: "80%" },
      { y: 4.2, color: "#0ea5e9", label: "4.2V" },
    ]);
    this.drawSeries(this.canvases.i, (p) => p.i, -600, 1200, "#ea580c", [
      { y: 0, color: "#94a3b8", label: "0" },
    ]);
    this.drawSeries(this.canvases.t, (p) => p.t, 15, 75, "#dc2626", [
      { y: 50, color: "#f59e0b", label: "50°" },
      { y: 60, color: "#dc2626", label: "60°" },
    ]);
    this.drawSeries(this.canvases.soc, (p) => p.soc, 0, 100, "#16a34a", [
      { y: 80, color: "#2563eb", label: "80%" },
    ]);
  }

  drawSeries(canvas, getter, minY, maxY, strokeColor, guides = []) {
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

    const padL = 6;
    const padR = 26;
    const padT = 6;
    const padB = 6;
    const plotW = cw - padL - padR;
    const plotH = ch - padT - padB;

    const toY = (val) => {
      const frac = (val - minY) / (maxY - minY);
      return padT + plotH * (1 - Math.max(0, Math.min(1, frac)));
    };

    // Horizontal threshold guide lines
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

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    this.history.forEach((pt, idx) => {
      const x = padL + (idx / (this.maxPoints - 1)) * plotW;
      const y = toY(getter(pt));
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Soft area fill
    const lastX = padL + ((this.history.length - 1) / (this.maxPoints - 1)) * plotW;
    ctx.lineTo(lastX, padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = strokeColor;
    ctx.globalAlpha = 0.1;
    ctx.fill();
    ctx.restore();
  }

  exportCsv() {
    if (!this.history.length) return;
    const rows = ["time_s,voltage_V,current_mA,temp_C,soc_pct,mode"];
    for (const p of this.history) {
      rows.push(`${p.tSec.toFixed(1)},${p.v.toFixed(3)},${p.i.toFixed(1)},${p.t.toFixed(2)},${p.soc.toFixed(1)},${p.mode}`);
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "rickshaw-hub-telemetry.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
}
