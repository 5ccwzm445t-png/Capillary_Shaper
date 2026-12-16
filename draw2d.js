// Flatten replicad 2D drawings into polylines (paper-independent, model units)
export function drawingToPolylines(drawing, segPerCurve = 24) {
  const out = [];
  const visit = (o) => {
    if (!o) return;
    if (o.curves) {
      for (const c of o.curves) {
        const t0 = c.firstParameter, t1 = c.lastParameter;
        if (c.geomType === "LINE") { out.push([c.firstPoint, c.lastPoint]); continue; }
        const n = Math.max(4, Math.min(96, Math.ceil(segPerCurve * Math.min(4, Math.abs(t1 - t0)))));
        const pts = [];
        for (let i = 0; i <= n; i++) pts.push(c.value(t0 + ((t1 - t0) * i) / n));
        out.push(pts);
      }
      return;
    }
    for (const k of ["blueprints", "outline", "holes", "innerShape"]) {
      const v = o[k];
      if (Array.isArray(v)) v.forEach(visit); else if (v) visit(v);
    }
  };
  visit(drawing.innerShape ?? drawing);
  return out;
}
