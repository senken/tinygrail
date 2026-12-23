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
// Separate the colour of the lining from the exposed folds. Profile
// follows strand distance, so a curled-up tip keeps the same lighter dye.
const layerLight = `
      int role=int(card.z+.5);
      float edge=abs(card.x), along=card.y;
      float rim=smoothstep(.84,1.,edge);
      float inkEdge=smoothstep(.958,.994,edge);
      if(role==1 || role==2){
        delta-= (role==1?14.:24.)*(1.-smoothstep(.18,.41,along));
        if(role==2) delta-=12.*smoothstep(.05,.8,card.x);
      }
      if(role==3){
        delta+=5.*smoothstep(.05,.25,along);
        delta-=17.*(1.-smoothstep(.08,.21,along));
        delta-=15.*(1.-smoothstep(-1.,-.64,card.x));
      }
      if(role==4)delta-=13.;
      if(role==5||role==6)delta+=3.;
      if(role==6)delta-=16.*smoothstep(.81,.98,along);
      if(role==7)base+=vec3(13.,29.,41.)*smoothstep(.21,.9,along);
      if(role>=4&&role!=6&&role!=7){
        base+=vec3(14.,22.,26.)*smoothstep(.55,.94,along);
        delta+=3.*sin(9.*along+card.x);
      }
      // Blend root joins into the cap, retaining the ink near the tips.
      float seam=smoothstep(.09,.43,along);
      delta*=mix(.52,1.,seam);
      delta-=(5.*rim+13.*inkEdge)*seam + 13.*innerShade;
`;
// Light the twisted leaf along its painted columns. Keep the highlight
// broad and suppress it on the inked edges and the unlit side.
const lighting = `
  vec3 tangent=normalize(hairTangent);
  vec3 normalV=normalize(hairNormal);
  normalV=normalV.z<0.?-normalV:normalV;
  vec3 key=normalize(vec3(-.48,.68,.61));
  vec3 halfV=normalize(key+vec3(0.,0.,1.));
  float band=1.-smoothstep(.06,.38,abs(dot(tangent,halfV)));
  float ndl=dot(normalV,key)*smoothstep(0.,.19,normalV.z);
  float lit=smoothstep(-.15,.78,ndl);
  float core=1.-smoothstep(.55,1.,abs(card.x));
  float glint=band*(.3+.7*core)*smoothstep(.02,.63,ndl);
  float shadeAmount=mix(-.18,.06,lit)-.10*(1.-core);
  // At the roots the ribbons emerge through a painted dome.
  float fade=smoothstep(13.,87.,hairDrop);
  float strength=fiberLight*(card.z<.5?1.:fade);
  diffuseColor.rgb*=1.+strength*shadeAmount;
  diffuseColor.rgb+=strength*glint*vec3(.044,.058,.10)*smoothstep(.02,.15,diffuseColor.b);
`;
// Sample the current head pass before any hair is drawn. Each front
// pixel composites exactly once even with stacked or double-sided leaves.
// Keep the linework stronger than the skin so the fringe stays saturated.
const veil = `
  if(transmission>0. && card.z>.5 && card.z<3.5){
    float eyeZone=smoothstep(118.,159.,hairDrop)*(1.-smoothstep(255.,282.,hairDrop));
    vec4 face=texelFetch(facePass,ivec2(gl_FragCoord.xy),0);
    float ink=1.-smoothstep(.28,.87,dot(face.rgb,vec3(.30,.58,.12)));
    float w=transmission*eyeZone*smoothstep(.9,1.,face.a);
    float belowBrow=smoothstep(180.,214.,hairDrop);
    w*=1.-belowBrow*(.35+.38*smoothstep(.04,.24,face.b-face.r));
    if(card.z>2.5)w*=.60*(1.-smoothstep(-.75,.10,card.x));
    if(w>0.){
      vec3 dye=sRGBTransferOETF(vec4(diffuseColor.rgb,1.)).rgb;
      vec3 trace=mix(face.rgb,face.rgb*vec3(.52,.56,.76),ink);
      dye=mix(dye,trace,w*mix(.105,1.,ink));
      diffuseColor.rgb=mix(dye/12.92,pow((max(dye,vec3(0.))+.055)/1.055,vec3(2.4)),step(vec3(.04045),dye));
    }
  }
`;
export function hairPalette(groups, flat) {
  const fiberLight = { value: 0 },
    transmission = { value: 0 },
    facePass = { value: null };
  const enabled = { value: true };
  const seen = new Set();
  for (const [name, values] of Object.entries({ ...midtones, flat: midtones.bangs })) {
    const paints =
      name === "flat"
        ? flat
          ? [flat]
          : []
        : (groups[name]?.children.map((m) => m.userData.paint) ?? []);
    for (const material of paints) {
      if (seen.has(material)) continue;
      seen.add(material);
      material.customProgramCacheKey = () => "whale-hair-" + name;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.matchBlue = enabled;
        shader.uniforms.lightProfile = { value: values };
        const flatCard = name === "flat";
        if (flatCard) Object.assign(shader.uniforms, { fiberLight, transmission, facePass });
        shader.vertexShader =
          (flatCard
            ? "attribute vec3 hairFlow; varying vec3 hairNormal,hairTangent; attribute vec3 cardCoord; attribute float leafShade; varying float innerShade; varying vec3 card;\n"
            : "") +
          "varying float hairDrop;\n" +
          shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\n hairDrop=226.-position.y;" +
              (flatCard
                ? "card=cardCoord;innerShade=leafShade;hairNormal=normalMatrix*normal;hairTangent=mat3(modelViewMatrix)*hairFlow;"
                : "")
          );
        shader.fragmentShader =
          (flatCard
            ? "uniform float fiberLight,transmission; uniform sampler2D facePass; varying vec3 hairNormal,hairTangent; varying float innerShade; varying vec3 card;\n"
            : "") +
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
      ${flatCard ? layerLight : ""}
      vec3 ink=vec3(20.,24.,62.);
      vec3 shade=mix(ink,base,clamp(1.+delta/59.,0.,1.));
      vec3 tint=shade+vec3(1.08,1.12,.99)*max(0.,delta);
      diffuseColor.rgb=pow((clamp(tint/255.,0.,1.)+.055)/1.055,vec3(2.4));
    }
    ${flatCard ? lighting + veil : ""}
    `
          );
      };
    }
  }
  return (on, light, veilStrength, frame) => {
    enabled.value = on;
    fiberLight.value = light;
    transmission.value = veilStrength;
    facePass.value = frame;
  };
}
