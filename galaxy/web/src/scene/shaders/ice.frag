// Ice world (mockup kind "ice"): pale fbm shading with thin dark fractures. Colours 0..255.
vec3 surface(vec3 p, out float emissive) {
  emissive = 0.0;
  float h = fbm(p * 2.2 + vec3(uOff, 0.0, 0.0), 5);
  float crack = abs(fbm(p * 6.0 + vec3(uOff, 0.0, 0.0), 3) - 0.5);
  return crack < 0.02 ? uPal[3] : ramp3(uPal[0], uPal[1], uPal[2], h);
}
