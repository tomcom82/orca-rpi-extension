// The flickering corona streamers around a star (the mockup's 14 lines from the centre). Angles and
// lengths come from the CPU each frame; everything per pixel happens here. Additive.
#define STREAMERS 14
uniform vec3 uGlow;
uniform float uExtent;
uniform float uAng[STREAMERS];
uniform float uLen[STREAMERS];
uniform float uOpacity;

varying vec2 vUv;

const float TAU = 6.2831853;

void main() {
  vec2 p = vUv * uExtent;          // in sun radii
  float r = length(p);
  float a = atan(p.y, p.x);
  float sum = 0.0;
  for (int i = 0; i < STREAMERS; i++) {
    float da = mod(a - uAng[i] + TAU * 0.5, TAU) - TAU * 0.5;
    float d = abs(da) * r;
    float along = 1.0 - r / uLen[i];
    sum += 0.18 * max(0.0, along) * smoothstep(0.175, 0.0, d);
  }
  float edge = smoothstep(1.0, 0.85, length(vUv));
  gl_FragColor = vec4(uGlow * sum * edge * uOpacity, 1.0);
}
