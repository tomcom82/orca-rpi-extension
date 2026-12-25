// Rocky world (mockup kind "rock"): oceans and continents from one fbm height, polar caps with a
// ragged edge, and clouds that drift slowly over the surface and shade the ground beneath them.
// A wet world (uWet) has glinting seas and city lights on the night side. Colours 0..255.
void surface(vec3 p, inout Surface s) {
  float h = fbm(p * 1.8 + vec3(uOff, 0.0, 0.0), 6);
  bool sea = h < 0.52;
  s.col = sea
    ? mix(uPal[0], uPal[1], clamp(h / 0.52, 0.0, 0.999))
    : ramp3(uPal[2], uPal[3], vec3(235.0, 235.0, 230.0), (h - 0.52) / 0.4);
  float capEdge = 0.86 - fbm(p * 4.0, 3) * 0.15;
  bool cap = abs(p.y) > capEdge;
  if (cap) s.col = vec3(235.0, 242.0, 250.0);
  // Mountains rise from the coast; the sea is flat, with a faint swell from the finer octaves.
  s.height = sea ? h * 0.004 : 0.002 + (h - 0.52) * 0.09;
  s.gloss = sea && !cap ? uWet * 0.9 : 0.0;
  s.shine = 90.0;
  // City lights: fine specks, gathered in a few settled regions on land, away from the poles.
  float regions = smoothstep(0.52, 0.62, fbm(p * 5.0 + vec3(uOff * 2.0, 4.0, 0.0), 3));
  float specks = smoothstep(0.64, 0.76, fbm(p * 60.0 + vec3(uOff * 3.0, 0.0, 0.0), 2));
  float inland = smoothstep(0.53, 0.57, h) * (1.0 - smoothstep(0.55, 0.75, abs(p.y)));
  s.night = vec3(1.0, 0.75, 0.42) * specks * regions * inland * uWet * (cap ? 0.0 : 0.7);

  float a = uTime * 0.015, c = cos(a), sn = sin(a);
  mat3 drift = mat3(c, 0.0, sn, 0.0, 1.0, 0.0, -sn, 0.0, c);
  vec3 q = drift * p;
  float cloud = fbm(vec3(q.x * 3.0 + 9.0, q.y * 5.0, q.z * 3.0), 5);
  // The cloud a little towards the sun casts its shadow here.
  vec3 qs = drift * normalize(p + uLightObj * 0.025);
  float over = fbm(vec3(qs.x * 3.0 + 9.0, qs.y * 5.0, qs.z * 3.0), 5);
  s.col *= 1.0 - 0.45 * clamp((over - 0.58) * 3.5, 0.0, 1.0);
  s.cloud = clamp((cloud - 0.58) * 3.5, 0.0, 0.999);
  s.col = mix(s.col, vec3(255.0), s.cloud);
  s.height += s.cloud * 0.012;
  s.gloss *= 1.0 - s.cloud;
  s.night *= 1.0 - s.cloud;
}
