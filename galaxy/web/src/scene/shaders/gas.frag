// Gas giant (mockup kind "gas"): turbulent latitude bands and one great storm spot, with a soft
// satin sheen. Colours 0..255.
void surface(vec3 p, inout Surface s) {
  float turb = fbm(vec3(p.x * 2.5 + uOff, p.y * 2.5, p.z * 2.5 + uTime * 0.01), 4);
  float band = 0.5 + 0.5 * sin(p.y * 14.0 + turb * 5.0);
  s.col = ramp4(uPal[0], uPal[1], uPal[2], uPal[3], band);
  // Fine streaks along the bands.
  float streak = fbm(vec3(p.x * 6.0 + uOff, p.y * 40.0, p.z * 6.0 + uTime * 0.02), 3);
  s.col *= 0.92 + 0.16 * streak;
  // The storm: computed everywhere (fbm needs neighbouring pixels), shown inside the spot.
  float storm = fbm(p * 9.0, 3);
  float spot = smoothstep(0.16, 0.14, length(p - vec3(0.5, -0.35, 0.62)));
  s.col = mix(s.col, mix(vec3(200.0, 120.0, 140.0), vec3(240.0, 180.0, 170.0), clamp(storm, 0.0, 0.999)), spot);
  s.height = band * 0.004 + spot * storm * 0.01;
  s.gloss = 0.12;
  s.shine = 10.0;
}
