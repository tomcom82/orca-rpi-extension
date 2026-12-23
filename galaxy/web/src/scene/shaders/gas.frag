// Gas giant (mockup kind "gas"): turbulent latitude bands and one great storm spot. Colours 0..255.
vec3 surface(vec3 p, out float emissive) {
  emissive = 0.0;
  float band = 0.5 + 0.5 * sin(p.y * 14.0 + fbm(vec3(p.x * 2.5 + uOff, p.y * 2.5, p.z * 2.5 + uTime * 0.01), 4) * 5.0);
  vec3 col = ramp4(uPal[0], uPal[1], uPal[2], uPal[3], band);
  if (length(p - vec3(0.5, -0.35, 0.62)) < 0.16) {
    col = mix(vec3(200.0, 120.0, 140.0), vec3(240.0, 180.0, 170.0), clamp(fbm(p * 9.0, 3), 0.0, 0.999));
  }
  return col;
}
