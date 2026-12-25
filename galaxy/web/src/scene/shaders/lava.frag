// Lava world (mockup kind "lava"): dark crust with bright cracks along the zero line of a second
// fbm. The cracks glow, so they stay visible on the night side, and sit below the crust.
// Colours 0..255.
void surface(vec3 p, inout Surface s) {
  float h = fbm(p * 3.0 + vec3(uOff, 0.0, 0.0), 5);
  float crack = abs(fbm(p * 5.0 + vec3(uOff, 0.0, 0.0), 4) - 0.5);
  float flicker = 0.85 + 0.15 * sin(uTime * 2.0 + h * 20.0);
  float molten = 1.0 - smoothstep(0.03, 0.04, crack);
  s.emissive = max(0.0, 1.0 - crack / 0.035) * flicker * molten;
  s.col = mix(mix(uPal[0], uPal[1], clamp(h, 0.0, 0.999)), mix(uPal[3], uPal[2], clamp(crack / 0.035, 0.0, 1.0)), molten);
  s.height = h * 0.05 - molten * 0.02;
  s.gloss = 0.15 * (1.0 - molten);
  s.shine = 25.0;
}
