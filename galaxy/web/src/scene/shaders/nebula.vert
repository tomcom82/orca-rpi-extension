// Nebulae: instanced camera-facing quads like glow.vert (same sizes, pulse and forming), which
// also hand the fragment its point on the galaxy disc (`vDisc`, in the disc's own frame), so the
// clouds' shapes stay put on the disc and turn with it instead of sliding with the camera.
attribute vec3 aCenter;
attribute float aSize;
attribute vec4 aTint;
attribute float aPhase;

uniform float uTime;
uniform float uPulse;
uniform float uForm;

varying vec2 vUv;
varying vec4 vTint;
varying vec3 vDisc;
/** Which way the quad faces, in the disc's frame: from above, from the side. */
varying vec3 vFacing;
varying float vSeed;

void main() {
  vUv = position.xy * 2.0;
  vTint = aTint;
  vSeed = aPhase;
  float size = aSize * (1.0 + sin(uTime * 0.2 + aPhase) * uPulse);
  vec3 center = aCenter;
  if (uForm < 1.0) {
    float h = fract(sin(dot(aCenter.xz, vec2(39.3468, 11.135))) * 43758.5453);
    float r = length(aCenter.xz);
    float x = clamp((uForm - (0.12 + 0.6 * clamp(r / 700.0, 0.0, 1.0) + h * 0.04)) / 0.24, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - x, 3.0);
    float back = (1.0 - e) * 1.2;
    float c = cos(back), s = sin(back);
    center.xz = mat2(c, s, -s, c) * aCenter.xz * mix(0.5, 1.0, e);
    size *= mix(0.25, 1.0, e);
    vTint.a *= e;
  }
  vec2 offset = position.xy * 2.0 * size;
  vec4 mv = modelViewMatrix * vec4(center, 1.0);
  mv.xy += offset;
  // The view-space offset back into the disc's frame (the disc only turns, it is not scaled).
  mat3 toDisc = transpose(mat3(modelViewMatrix));
  vDisc = center + toDisc * vec3(offset, 0.0);
  vFacing = toDisc * vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * mv;
}
