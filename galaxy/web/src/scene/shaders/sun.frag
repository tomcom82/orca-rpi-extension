// A project's star (the mockup's sunTexture): coarse and fine granulation that slowly boils,
// sunspots near the equator, limb darkening, and a white-hot flash when it flares.
uniform vec3 uPal[4];
uniform float uOff;
uniform float uTime;
uniform float uFlash;

varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;

void main() {
  vec3 p = normalize(vObj);
  vec3 boil = vec3(0.0, 0.0, uTime * 0.04);
  float v = 0.35 * fbm(p * 3.0 + vec3(uOff, 0.0, 0.0), 4) + 0.65 * fbm(p * 14.0 + vec3(uOff, 0.0, 0.0) + boil, 3);
  if (fbm(p * 4.0 + vec3(20.0 + uOff, 0.0, 0.0), 3) > 0.7 && abs(p.y) < 0.5) v *= 0.35;
  vec3 col = ramp4(uPal[0], uPal[1], uPal[2], uPal[3], v) / 255.0;
  float facing = max(0.0, dot(normalize(vNormalW), normalize(cameraPosition - vWorld)));
  col *= 0.55 + 0.45 * sqrt(facing);
  col += vec3(1.0, 0.94, 0.78) * uFlash * 0.5;
  gl_FragColor = vec4(col, 1.0);
}
