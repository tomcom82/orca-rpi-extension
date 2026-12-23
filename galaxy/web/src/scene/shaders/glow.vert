// Many soft round blobs in one draw call: an instanced camera-facing quad per blob (arm glow, dust,
// nebulae). Sizes are world units, so blobs grow as the camera nears them, like the mockup's.
// On page load (uForm 0 → 1) each blob blooms once the forming front reaches it, swirling the
// last stretch into place like the stars.
attribute vec3 aCenter;
attribute float aSize;
attribute vec4 aTint;
attribute float aPhase;

uniform float uTime;
uniform float uPulse;
uniform float uForm;

varying vec2 vUv;
varying vec4 vTint;

void main() {
  vUv = position.xy * 2.0;
  vTint = aTint;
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
  vec4 mv = modelViewMatrix * vec4(center, 1.0);
  mv.xy += position.xy * 2.0 * size;
  gl_Position = projectionMatrix * mv;
}
