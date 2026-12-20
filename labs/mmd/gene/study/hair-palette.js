// Midtones measured on the lit cards at 175-unit intervals below the crown.
// Use one blue ramp for all sources, keeping original ink, alpha and highlights.
const midtones = {
  crown: [86, 86, 86, 86, 86, 86],
  tuft: [92, 92, 92, 92, 92, 92],
  bangs: [77, 93, 100, 100, 100, 100],
  sides: [71, 72, 108, 111, 111, 111],
  waves: [85, 85, 85, 83, 91, 111],
  wisps: [95, 95, 91, 96, 102, 110],
};
// The flat atlas has its own value gradient baked into the long strokes.
// Estimate the paper colour by UV, so the omitted highlight band survives.
const flatProfile = `
      float v=vMapUv.y*887.;
      float slot=floor(vMapUv.x*6.);
      float lift=slot<3.?0.:30.+9.*(slot-3.);
      mid=55.+25.*smoothstep(25.,118.,v)+20.*smoothstep(155.,655.,v)
          +lift*smoothstep(412.,757.,v);
`;
export function hairPalette(groups, flat) {
  const enabled = { value: true };
  const seen = new Set();
  for (const [name, values] of Object.entries({ ...midtones, flat: midtones.bangs })) {
    const paints = name === "flat" ? [flat] : groups[name].children.map((m) => m.userData.paint);
    for (const material of paints) {
      if (seen.has(material)) continue;
      seen.add(material);
      material.customProgramCacheKey = () => "whale-hair-" + name;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.matchBlue = enabled;
        shader.uniforms.lightProfile = { value: values };
        shader.vertexShader =
          "varying float hairDrop;\n" +
          shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\n hairDrop=226.-position.y;"
          );
        shader.fragmentShader =
          "varying float hairDrop; uniform bool matchBlue; uniform float lightProfile[6];\n" +
          shader.fragmentShader.replace(
            "#include <color_fragment>",
            `
    #include <color_fragment>
    if(matchBlue){
      float t=clamp(hairDrop/175.-.5,0.,4.999);
      int n=int(t);
      float mid=mix(lightProfile[n],lightProfile[n+1],smoothstep(0.,1.,fract(t)));
      vec3 rgb=sRGBTransferOETF(vec4(diffuseColor.rgb,1.)).rgb;
      float light=dot(rgb,vec3(.2126,.7152,.0722))*255.;
      ${name === "flat" ? flatProfile : ""}
      float delta=light-mid;
      ${name === "flat" ? "delta*=mix(.66,1.,smoothstep(0.,18.,delta));" : ""}
      ${name === "crown" ? "delta=min(delta,0.)+.42*max(delta,0.);" : ""}
      vec3 base=mix(vec3(67.,83.,158.),vec3(88.,128.,211.),smoothstep(315.,1000.,hairDrop));
      vec3 ink=vec3(20.,24.,62.);
      vec3 shade=mix(ink,base,clamp(1.+delta/59.,0.,1.));
      vec3 tint=shade+vec3(1.08,1.12,.99)*max(0.,delta);
      diffuseColor.rgb=pow((clamp(tint/255.,0.,1.)+.055)/1.055,vec3(2.4));
    }
    `
          );
      };
    }
  }
  return (on) => {
    enabled.value = on;
  };
}
