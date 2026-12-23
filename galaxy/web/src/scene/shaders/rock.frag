// Rocky world (mockup kind "rock"): oceans and continents from one fbm height, polar caps with a
// ragged edge, and clouds that drift slowly over the surface. Colours 0..255.
vec3 surface(vec3 p, out float emissive) {
  emissive = 0.0;
  float h = fbm(p * 1.8 + vec3(uOff, 0.0, 0.0), 6);
  vec3 col = h < 0.52
    ? mix(uPal[0], uPal[1], clamp(h / 0.52, 0.0, 0.999))
    : ramp3(uPal[2], uPal[3], vec3(235.0, 235.0, 230.0), (h - 0.52) / 0.4);
  if (abs(p.y) > 0.86 - fbm(p * 4.0, 3) * 0.15) col = vec3(235.0, 242.0, 250.0);
  float a = uTime * 0.015, c = cos(a), s = sin(a);
  vec3 q = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
  float cloud = fbm(vec3(q.x * 3.0 + 9.0, q.y * 5.0, q.z * 3.0), 5);
  if (cloud > 0.58) col = mix(col, vec3(255.0), clamp((cloud - 0.58) * 3.5, 0.0, 0.999));
  return col;
}
