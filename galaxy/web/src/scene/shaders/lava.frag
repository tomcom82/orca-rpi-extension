// Lava world (mockup kind "lava"): dark crust with bright cracks along the zero line of a second
// fbm. The cracks glow, so they stay visible on the night side. Colours 0..255.
vec3 surface(vec3 p, out float emissive) {
  float h = fbm(p * 3.0 + vec3(uOff, 0.0, 0.0), 5);
  float crack = abs(fbm(p * 5.0 + vec3(uOff, 0.0, 0.0), 4) - 0.5);
  if (crack < 0.035) {
    float flicker = 0.85 + 0.15 * sin(uTime * 2.0 + h * 20.0);
    emissive = (1.0 - crack / 0.035) * flicker;
    return mix(uPal[3], uPal[2], crack / 0.035);
  }
  emissive = 0.0;
  return mix(uPal[0], uPal[1], clamp(h, 0.0, 0.999));
}
