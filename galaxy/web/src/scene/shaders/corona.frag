// The corona around a star: the mockup's 14 flickering streamers from the centre, over a soft
// inner glow whose filaments flow outwards from the surface. Angles and lengths of the streamers
// come from the CPU each frame; everything per pixel happens here. Additive.
#define STREAMERS 14
uniform vec3 uGlow;
uniform float uExtent;
uniform float uAng[STREAMERS];
uniform float uLen[STREAMERS];
uniform float uOpacity;
uniform float uTime;
uniform float uOff;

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
  // Filaments: noise around the circle (no seam: by direction, not angle), drifting outwards.
  vec2 dir = p / max(r, 1e-4);
  float above = max(r - 1.0, 0.0);
  float flow = fbm(vec3(dir * 2.6 + uOff, above * 1.4 - uTime * 0.18), 3);
  float fine = fbm(vec3(dir * 7.0 - uOff, above * 2.5 - uTime * 0.3), 2);
  float inner = exp(-above * 2.4) * smoothstep(0.92, 1.02, r);
  sum += inner * (0.1 + 0.32 * flow * flow + 0.12 * fine);
  float edge = smoothstep(1.0, 0.85, length(vUv));
  gl_FragColor = vec4(uGlow * sum * edge * uOpacity, 1.0);
}
