// 3D value noise and fbm, ported from the mockup's noise3/fbm: the same integer hash, smoothstep
// interpolation and 2.03 lacunarity, so the textures look like the approved ones. WebGL2 (GLSL ES 3).

float hash3(ivec3 c) {
  uint h = uint(c.x) * 374761393u ^ uint(c.y) * 668265263u ^ uint(c.z) * 1274126177u;
  h = (h ^ (h >> 13u)) * 1103515245u;
  return float(h ^ (h >> 16u)) / 4294967295.0;
}

float noise3(vec3 p) {
  vec3 f = floor(p);
  ivec3 i = ivec3(f);
  vec3 u = p - f;
  u = u * u * (3.0 - 2.0 * u);
  float c000 = hash3(i);
  float c100 = hash3(i + ivec3(1, 0, 0));
  float c010 = hash3(i + ivec3(0, 1, 0));
  float c110 = hash3(i + ivec3(1, 1, 0));
  float c001 = hash3(i + ivec3(0, 0, 1));
  float c101 = hash3(i + ivec3(1, 0, 1));
  float c011 = hash3(i + ivec3(0, 1, 1));
  float c111 = hash3(i + ivec3(1, 1, 1));
  return mix(
    mix(mix(c000, c100, u.x), mix(c010, c110, u.x), u.y),
    mix(mix(c001, c101, u.x), mix(c011, c111, u.x), u.y),
    u.z);
}

/** Normalised to 0..1 like the mockup's fbm(x, y, z, octaves). */
float fbm(vec3 p, int octaves) {
  float sum = 0.0, amp = 0.5, freq = 1.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += amp * noise3(p * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / (1.0 - pow(0.5, float(octaves)));
}

/** The mockup's mix(palette, t) for three and four colours (t clamped to 0..0.999). */
vec3 ramp3(vec3 a, vec3 b, vec3 c, float t) {
  t = clamp(t, 0.0, 0.999) * 2.0;
  return t < 1.0 ? mix(a, b, t) : mix(b, c, t - 1.0);
}

vec3 ramp4(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
  t = clamp(t, 0.0, 0.999) * 3.0;
  return t < 1.0 ? mix(a, b, t) : t < 2.0 ? mix(b, c, t - 1.0) : mix(c, d, t - 2.0);
}
