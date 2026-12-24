import * as T from "three";

// Measure the final render mesh, including its pleats, after contact and
// flutter. A full column can stay the same length despite a local hotspot.
const palette = [0x28bb99, 0xffd25a, 0xff913d, 0xf14159].map((c) => new T.Color(c));
function probe(mesh, { pos, width, columns, edges, across }) {
  const color = new T.BufferAttribute(new Float32Array(3 * pos.count), 3);
  const lengths = new Float64Array(width);
  const point = new T.Vector3(),
    other = new T.Vector3();
  const title = mesh.name === "Skirt" ? "主裙" : "围裙";
  const pct = (x) => (100 * x).toFixed(1) + "%";
  function measure() {
    lengths.fill(0);
    let peak = 0;
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i);
      const vertical = i >= width ? point.distanceTo(other.fromBufferAttribute(pos, i - width)) : 0;
      const horizontal = i % width ? point.distanceTo(other.fromBufferAttribute(pos, i - 1)) : 0;
      lengths[i % width] += vertical;
      const strain = Math.max(vertical / (edges[i] || 1), horizontal / (across[i] || 1)) - 1;
      peak = Math.max(peak, strain);
      const c = palette[strain > 0.1 ? 3 : strain > 0.05 ? 2 : strain > 0.02 ? 1 : 0];
      color.setXYZ(i, c.r, c.g, c.b);
    }
    color.needsUpdate = true;
    let stretch = 0;
    for (let i = 0; i < width; i++) stretch = Math.max(stretch, lengths[i] / columns[i] - 1);
    return title + "　纵向 " + pct(stretch) + " · 局部 " + pct(peak);
  }
  return { mesh, color, measure };
}

export function strainView(cuts) {
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true });
  const pieces = Array.from(cuts, ([mesh, cut]) => probe(mesh, cut));
  return (output, draw) => {
    const text = pieces.map((p) => p.measure()).join("　　 ");
    if (output.textContent !== text) output.textContent = text;
    const restore = [];
    try {
      for (const { mesh, color } of pieces) {
        const g = mesh.geometry,
          prev = g.attributes.color,
          original = mesh.material;
        restore.push(() => {
          mesh.material = original;
          if (prev) g.setAttribute("color", prev);
          else g.deleteAttribute("color");
        });
        mesh.material = material;
        g.setAttribute("color", color);
      }
      return draw();
    } finally {
      for (const undo of restore) undo();
    }
  };
}
