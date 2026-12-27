// Ice world (mockup kind "ice"): pale fbm shading with thin dark fractures sunk into the surface,
// and a glassy glint. Colours 0..255.
void surface(vec3 p, inout Surface s) {
  float h = fbm(p * 2.2 + vec3(uOff, 0.0, 0.0), 5);
  float crack = abs(fbm(p * 6.0 + vec3(uOff, 0.0, 0.0), 3) - 0.5);
  float line = 1.0 - smoothstep(0.012, 0.024, crack);
  s.col = mix(ramp3(uPal[0], uPal[1], uPal[2], h), uPal[3], line);
  s.height = h * 0.03 - line * 0.012;
  s.gloss = 0.5 * (1.0 - line);
  s.shine = 40.0;
}
