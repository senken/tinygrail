import { motionContext } from "./workflow.js";
import { assemble, getBody, fitOutfit, nativeRecord } from "./character-model.js";
import { unpackModel } from "./model-store.js";

export async function captureActor() {
  const ctx = await motionContext(),
    { records: r } = ctx;
  let root,
    hairParams = r[4]?.params;
  if (ctx.ready && nativeRecord(r[5]) && r[4] && r[5].draftId === ctx.draftId)
    root = await unpackModel(r[5].model);
  else {
    const body = await getBody(ctx);
    ({ root, hairParams } = await assemble(ctx, body, true));
    fitOutfit(
      body,
      root
    )(
      r[5]?.params ?? {
        style: "whale",
        apron: true,
        tail: true,
        length: 100,
        flare: 100,
        fit: 100,
        dye: "#ffffff",
      }
    );
  }
  return { root, hairParams, r };
}
