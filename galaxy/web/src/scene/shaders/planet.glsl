// The planet's light, after its kind's `surface()`: lit only by its own sun (the mockup's
// max(.05, n·l)). On top of that:
// - relief: the surface's height tilts the normal (bump mapping from screen-space derivatives, no
//   extra noise lookups), so mountains, crust and fractures catch the light near the terminator;
// - a glint of the sun on seas and ice, a satin sheen on gas;
// - a warm band along the terminator and a haze of the atmosphere's colour towards the limb,
//   brighter on the day side; the sun-coloured rim stays, fainter;
// - glowing cracks stay bright on the night side, and city lights show only there;
// - sky events: aurora round the poles when a solar storm hits, and the glow of a meteor's impact.
uniform vec3 uLight;
uniform vec3 uGlow;
uniform float uHeat;
uniform vec3 uAtmo;
uniform float uAtmoStrength;
/** 0..1: a solar storm's aurora. */
uniform float uAurora;
/** Where a meteor hit, in the surface's frame (vObj), and how hot the spot still is (0..1). */
uniform vec4 uImpact;

varying vec3 vNormalW;
varying vec3 vWorld;
varying float vScale;

/** The normal tilted by `height` (in body radii) over the surface at `pos` (in body radii). */
vec3 bumped(vec3 pos, vec3 n, float height) {
  vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
  float dhdx = dFdx(height), dhdy = dFdy(height);
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
  return normalize(abs(det) * n - grad);
}

void main() {
  Surface s = Surface(vec3(0.0), 0.0, 0.0, 0.0, 1.0, vec3(0.0), 0.0);
  surface(normalize(vObj), s);
  vec3 col = s.col / 255.0;

  vec3 n0 = normalize(vNormalW);
  vec3 n = bumped(vWorld / vScale, n0, s.height);
  vec3 l = normalize(uLight - vWorld);
  vec3 v = normalize(cameraPosition - vWorld);
  float sunward = dot(n0, l);
  // Relief cannot light what faces away from the sun.
  float daylight = smoothstep(-0.06, 0.12, sunward);
  float diffuse = max(0.0, dot(n, l)) * daylight;
  float lit = max(0.05, diffuse);
  vec3 colour = col * max(lit, s.emissive);

  // A warmer band where the light comes in low, through more air.
  float low = exp(-pow((sunward - 0.06) / 0.14, 2.0)) * daylight;
  colour *= mix(vec3(1.0), vec3(1.0, 0.66, 0.45), low * 0.55 * uAtmoStrength);

  // The sun on wet or icy ground: Blinn-Phong, stronger at grazing angles.
  vec3 halfway = normalize(l + v);
  float facing = max(0.0, dot(n0, v));
  float fresnel = 0.35 + 0.65 * pow(1.0 - facing, 5.0);
  float spec = pow(max(0.0, dot(n, halfway)), s.shine) * s.gloss * fresnel * daylight;
  colour += mix(uGlow, vec3(1.0), 0.65) * spec * (s.shine > 50.0 ? 1.6 : 0.6);

  // City lights fade in past the terminator.
  colour += s.night * (1.0 - smoothstep(-0.12, 0.08, sunward));

  // The atmosphere seen edge-on, lit on the day side.
  float limb = pow(1.0 - facing, 2.5);
  float airLight = smoothstep(-0.3, 0.6, sunward);
  colour = mix(colour, uAtmo * (0.12 + 1.1 * airLight), limb * 0.65 * uAtmoStrength);
  // The thin rim of the sun's colour.
  float rim = pow(1.0 - facing, 3.0);
  colour += uGlow * rim * (0.06 + 0.22 * max(0.0, sunward));

  // Aurora: flickering curtains in an oval round each pole, strongest on the night side.
  if (uAurora > 0.0) {
    vec3 p = normalize(vObj);
    float oval = exp(-pow((abs(p.y) - 0.82) / 0.07, 2.0));
    float curtains = fbm(vec3(p.x * 7.0, p.z * 7.0, uTime * 0.6), 3);
    float glow = oval * smoothstep(0.4, 0.75, curtains) * uAurora * (0.5 + 0.9 * (1.0 - daylight));
    colour += mix(vec3(0.25, 1.0, 0.5), vec3(0.7, 0.35, 1.0), smoothstep(0.82, 0.95, abs(p.y))) * glow * 1.4;
  }
  // A meteor's impact: a white-hot spot cooling to orange, with a glowing ring of thrown-out rock.
  if (uImpact.w > 0.0) {
    float d = distance(normalize(vObj), uImpact.xyz);
    float spot = smoothstep(0.09, 0.0, d);
    float ring = exp(-pow((d - 0.12 * (1.6 - uImpact.w)) / 0.025, 2.0)) * 0.6;
    vec3 hot = mix(vec3(1.0, 0.35, 0.08), vec3(1.0, 0.95, 0.8), uImpact.w * uImpact.w);
    colour += hot * (spot + ring) * uImpact.w * 2.0;
  }

  // Falling into the star: the surface heats up.
  colour = mix(colour, uGlow * 1.2 + vec3(0.25), uHeat * 0.6);
  gl_FragColor = vec4(colour, 1.0);
}
