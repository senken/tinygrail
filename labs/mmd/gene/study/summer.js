import * as T from "three";

// Cut a separate puff sleeve on the fitted shoulder. Reuse the first
// stations of the long pattern, replacing its forearm with a turned cuff.
export function summerSleeves(source) {
  const p = source.attributes.position;
  const geom = new T.BufferGeometry(),
    positions = [],
    colors = [],
    ids = [];
  const rings = [
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1.02],
    [4, 1.05],
    [5, 1.06],
    [6, 1.04],
    [7, 1.02],
    [8, 1],
    [9, 0.97],
    [9, 0.99],
    [10, 1.09],
    [10, 1.1],
    [11, 1.19],
    [11, 1.2],
    [12, 1.23],
    [12, 1.15],
  ];
  const size = 24;
  for (let side = 0; side < 2; side++) {
    for (const [j, [level, scale]] of rings.entries()) {
      const start = (side * p.count) / 2 + level * size,
        center = new T.Vector3();
      for (let k = 0; k < size; k++) center.add(new T.Vector3().fromBufferAttribute(p, start + k));
      center.multiplyScalar(1 / size);
      const first = positions.length / 3;
      for (let k = 0; k < size; k++) {
        const f = Math.cos(((k * 2 * Math.PI) / size) * 8);
        const puff = j < 10 ? Math.sin((j * Math.PI) / 10) : 0;
        const v = new T.Vector3()
          .fromBufferAttribute(p, start + k)
          .sub(center)
          .multiplyScalar(scale * (1 + 0.052 * f * puff))
          .add(center);
        positions.push(...v.toArray());
        const color = new T.Color(j < 10 ? 0xfffaf6 : j < 12 || j >= 14 ? 0x274883 : 0x60c5ce);
        const light = 0.86 + 0.14 * Math.cos((k * Math.PI) / 12) ** 2 + 0.09 * f * puff;
        colors.push(...color.multiplyScalar(light).toArray());
        if (j) {
          const a = first + k,
            b = first + ((k + 1) % size);
          ids.push(a - size, a, b, b, b - size, a - size);
        }
      }
    }
  }
  geom.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geom.setIndex(ids);
  geom.userData.rings = rings.length;
  geom.computeVertexNormals();
  return geom;
}

// A continuous repeating textile in the skirt's existing cylindrical UVs.
export function summerPrint() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 512;
  const c = canvas.getContext("2d");
  const blue = c.createLinearGradient(0, 0, 0, 512);
  blue.addColorStop(0, "#204579");
  blue.addColorStop(0.58, "#2b82aa");
  blue.addColorStop(1, "#62c4ce");
  c.fillStyle = blue;
  c.fillRect(0, 0, 2048, 512);
  for (const [y, h, color] of [
    [0, 19, "#193360"],
    [19, 4, "#f8d899"],
    [379, 4, "#bdf3f4"],
    [433, 7, "#fff7df"],
    [443, 32, "#213c72"],
    [457, 4, "#fcd795"],
    [477, 35, "#fff9ed"],
  ]) {
    c.fillStyle = color;
    c.fillRect(0, y, 2048, h);
  }
  c.lineWidth = 3;
  c.strokeStyle = "#e7fbff";
  c.beginPath();
  for (let x = 0; x <= 2048; x++) c.lineTo(x, 422 + 3 * Math.sin((x * Math.PI) / 32));
  c.stroke();
  for (let x = 0; x < 2048; x += 128) {
    c.fillStyle = "#fffaf0";
    c.beginPath();
    c.moveTo(x + 51, 411);
    c.lineTo(x + 62, 389);
    c.lineTo(x + 62, 411);
    c.fill();
    c.beginPath();
    c.moveTo(x + 66, 411);
    c.lineTo(x + 66, 393);
    c.lineTo(x + 77, 411);
    c.fill();
    c.beginPath();
    c.moveTo(x + 45, 413);
    c.lineTo(x + 82, 413);
    c.lineTo(x + 76, 418);
    c.lineTo(x + 51, 418);
    c.fill();
    c.fillStyle = "#ffe0a4";
    c.beginPath();
    c.moveTo(x, 391);
    c.lineTo(x + 7, 402);
    c.lineTo(x, 413);
    c.lineTo(x - 7, 402);
    c.fill();
  }
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
