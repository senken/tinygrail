import * as T from "three";
export const yaw = { value: new T.Vector2() },
  referencePaint = { value: 1 };
export function applySkin(material, face, cap = false) {
  if (cap) material.defines = { ...material.defines, SPHERICAL_EYE: 1 };
  material.customProgramCacheKey = () => (cap ? "eye-cap" : face ? "face" : "skin");
  material.onBeforeCompile = (s) => {
    if (face) {
      s.uniforms.yaw = yaw;
      s.uniforms.referencePaint = referencePaint;
      if (s.defines?.SPHERICAL_EYE) {
        s.vertexShader =
          "attribute float toRim; varying float interior;\n" +
          s.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\ninterior=toRim;"
          );
        s.fragmentShader = "varying float interior;\n" + s.fragmentShader;
      }
      s.fragmentShader =
        "uniform vec2 yaw; uniform float referencePaint;\n" +
        s.fragmentShader.replace(
          "#include <map_fragment>",
          `
    vec2 loc=vMapUv*512.-vec2(256.,0.);
    float eye=smoothstep(115.,166.,loc.y)*(1.-smoothstep(292.,296.,loc.y));
    float nearEye=smoothstep(-30.,30.,loc.x*yaw.x);
    float edge=smoothstep(mix(51.,101.,nearEye),mix(140.,156.,nearEye),abs(loc.x));
    float shift=yaw.x*mix(31.,26.,nearEye)*(1.-edge*.83)+yaw.y*7.;
    #ifdef SPHERICAL_EYE
    // Keep the eyelids fixed. Fade the optional gaze bias out before the rim.
    shift=(yaw.x*10.+yaw.y*3.)*smoothstep(.03,.91,interior);
    #endif
    vec2 coord=vMapUv+vec2(-shift,5.*(1.-referencePaint))/512.;
    // Fade samples outside the eye instead of bending the lower iris toward the nose.
    coord.y=min(coord.y,296./512.);
    vec4 paint=mix(texture2D(map,vMapUv),texture2D(map,coord),eye);
    // Lift blue midtones without brightening the ink or the blush.
    float iris=smoothstep(.07,.33,paint.b-paint.r)*eye;
    paint.rgb=mix(paint.rgb,min(vec3(1.),paint.rgb*vec3(1.05,1.22,1.4)),iris*(1.-referencePaint));
    diffuseColor*=paint;
  `
        );
    }
    s.vertexShader =
      "varying vec3 shadeNormal;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nshadeNormal=normalMatrix*normal;"
      );
    s.fragmentShader =
      "varying vec3 shadeNormal;\n" +
      s.fragmentShader.replace(
        "#include <color_fragment>",
        `
 #include <color_fragment>
 vec3 n=normalize(shadeNormal);
 float grazing=1.-smoothstep(.0,.55,abs(n.z));
 float shadow=smoothstep(.14,.81,-n.y);
 diffuseColor.rgb*=mix(vec3(1.),vec3(.94,.77,.75),clamp(.72*grazing+.47*shadow,0.,1.));
 `
      );
  };
}
