// A project's star (the mockup's sunTexture): coarse and fine turbulence that slowly boils, a mesh
// of convection granules (bright cells, dark lanes) that churn, sunspots near the equator, bright
// faculae towards the limb, limb darkening that reddens towards the edge, and a white-hot flash
// when it flares.
uniform vec3 uPal[4];
uniform float uOff;
uniform float uTime;
uniform float uFlash;

varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;

/** Distance to the nearest and second-nearest of a lattice of jittered cell centres that wander
 *  slowly about their cells. */
vec2 cells(vec3 p) {
  vec3 i = floor(p), f = p - i;
  float d1 = 8.0, d2 = 8.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(x, y, z);
    ivec3 c = ivec3(i + o);
    vec3 seed = vec3(hash3(c), hash3(c + ivec3(17, 0, 0)), hash3(c + ivec3(0, 31, 0)));
    vec3 centre = 0.5 + 0.4 * sin(uTime * 0.25 + 6.2831853 * seed);
    float d = length(o + centre - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return vec2(d1, d2);
}

void main() {
  vec3 p = normalize(vObj);
  vec3 off = vec3(uOff, 0.0, 0.0);
  vec3 boil = vec3(0.0, 0.0, uTime * 0.04);
  float v = 0.35 * fbm(p * 3.0 + off, 4) + 0.65 * fbm(p * 14.0 + off + boil, 3);

  // Granules: computed everywhere, faded out where they would be smaller than a couple of pixels.
  vec3 gp = p * 48.0 + off;
  vec2 d = cells(gp);
  float lanes = smoothstep(0.0, 0.22, d.y - d.x);
  float seen = keep(length(fwidth(gp)), 1.0);
  v *= mix(1.0, 0.9 + 0.13 * lanes, seen);

  float spots = fbm(p * 4.0 + vec3(20.0 + uOff, 0.0, 0.0), 3);
  float umbra = smoothstep(0.68, 0.72, spots) * step(abs(p.y), 0.5);
  v *= 1.0 - 0.65 * umbra;
  vec3 col = ramp4(uPal[0], uPal[1], uPal[2], uPal[3], v) / 255.0;

  float facing = max(0.0, dot(normalize(vNormalW), normalize(cameraPosition - vWorld)));
  float edge = 1.0 - sqrt(facing);
  // Faculae: bright patches that show only near the limb.
  float faculae = smoothstep(0.6, 0.75, fbm(p * 7.0 + off + vec3(0.0, 9.0, 0.0), 3)) * edge;
  col *= 1.0 + 0.45 * faculae;
  // Limb darkening: dimmer towards the edge, a little hotter in the middle, and deeper in the
  // star's own colour there (its palette's darkest), so a blue star's rim turns deep blue, not grey.
  float limb = 1.0 - 0.5 * edge - 0.1 * edge * edge;
  col *= limb * (1.0 + 0.08 * facing);
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  vec3 deep = uPal[0] / 255.0;
  vec3 deepAsBright = min(deep * dot(col, LUMA) / max(dot(deep, LUMA), 1e-3), vec3(1.0));
  col = mix(col, deepAsBright, 0.45 * edge);
  col += vec3(1.0, 0.94, 0.78) * uFlash * 0.5;
  gl_FragColor = vec4(col, 1.0);
}
