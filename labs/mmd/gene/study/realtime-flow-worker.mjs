import { createFlow } from "./realtime-flow.mjs";
import { matchHands } from "./mocap-detect.js";
const flow = createFlow(matchHands);
self.onmessage = ({ data }) => {
  if (data.seed) {
    flow.seed(data);
    return;
  }
  const { image, body, ...tag } = data;
  try {
    const start = performance.now();
    const states = flow.observe(image, body, tag);
    postMessage({ ...tag, states, ms: performance.now() - start });
  } finally {
    image.close();
  }
};
