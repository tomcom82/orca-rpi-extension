// A radial gradient like the mockup's: full alpha in the middle, `uMid` of it at 60 % of the radius,
// nothing at the edge. Additive for light, normal blending with dark tints for dust.
uniform float uMid;
uniform float uOpacity;

varying vec2 vUv;
varying vec4 vTint;

void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float a = r < 0.6 ? mix(1.0, uMid, r / 0.6) : mix(uMid, 0.0, (r - 0.6) / 0.4);
  gl_FragColor = vec4(vTint.rgb, vTint.a * a * uOpacity);
}
