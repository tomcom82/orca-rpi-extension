// 3D gradient noise and fbm. WebGL2 (GLSL ES 3).
//
// The mockup used value noise, which shows its grid as square blobs up close. This is gradient
// noise (one of 12 edge gradients per lattice corner, quintic fade), remapped per octave to
// 0.5 + 0.686·g: measured over 200k samples that matches the value noise's spread to within 0.002
// at every quantile for 3 to 6 octaves, so every threshold the surfaces were tuned with (sea level,
// cloud cover, crack width) still holds. Same hash and 2.03 lacunarity as before.
//
// fbm is antialiased and adds detail as you come closer: an octave finer than about two pixels
// fades to its mean instead of shimmering, and up to three extra octaves (`uDetail`, the quality
// setting) fade in once the surface is large enough on screen to show them. fbm takes screen-space
// derivatives, so call it outside branches that differ between neighbouring pixels.
uniform float uDetail;

float hash3(ivec3 c) {
  uint h = uint(c.x) * 374761393u ^ uint(c.y) * 668265263u ^ uint(c.z) * 1274126177u;
  h = (h ^ (h >> 13u)) * 1103515245u;
  return float(h ^ (h >> 16u)) / 4294967295.0;
}

const vec3 GRADIENTS[12] = vec3[12](
  vec3(1, 1, 0), vec3(-1, 1, 0), vec3(1, -1, 0), vec3(-1, -1, 0),
  vec3(1, 0, 1), vec3(-1, 0, 1), vec3(1, 0, -1), vec3(-1, 0, -1),
  vec3(0, 1, 1), vec3(0, -1, 1), vec3(0, 1, -1), vec3(0, -1, -1));

float corner(ivec3 i, vec3 r, ivec3 o) {
  int k = min(11, int(hash3(i + o) * 12.0));
  return dot(GRADIENTS[k], r - vec3(o));
}

/** 0..1, mean 0.5, spread like the mockup's value noise. */
float noise3(vec3 p) {
  vec3 f = floor(p);
  ivec3 i = ivec3(f);
  vec3 r = p - f;
  vec3 u = r * r * r * (r * (r * 6.0 - 15.0) + 10.0);
  float g = mix(
    mix(mix(corner(i, r, ivec3(0, 0, 0)), corner(i, r, ivec3(1, 0, 0)), u.x),
        mix(corner(i, r, ivec3(0, 1, 0)), corner(i, r, ivec3(1, 1, 0)), u.x), u.y),
    mix(mix(corner(i, r, ivec3(0, 0, 1)), corner(i, r, ivec3(1, 0, 1)), u.x),
        mix(corner(i, r, ivec3(0, 1, 1)), corner(i, r, ivec3(1, 1, 1)), u.x), u.y),
    u.z);
  return 0.5 + 0.686 * g;
}

/** How much of an octave of frequency `freq` to keep where one pixel spans `pixel` of p. */
float keep(float pixel, float freq) {
  return 1.0 - smoothstep(0.25, 0.5, pixel * freq);
}

/** Normalised to 0..1 like the mockup's fbm(x, y, z, octaves), plus finer detail up close. */
float fbm(vec3 p, int octaves) {
  float pixel = length(fwidth(p));
  float sum = 0.0, amp = 0.5, freq = 1.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += amp * mix(0.5, noise3(p * freq), keep(pixel, freq));
    freq *= 2.03;
    amp *= 0.5;
  }
  // The extra octaves add around zero, so the overall spread (and every threshold) stays put.
  int extra = int(uDetail * 3.0 + 0.5);
  for (int i = 0; i < 3; i++) {
    float k = keep(pixel, freq);
    if (i >= extra || k <= 0.0) break;
    sum += amp * (noise3(p * freq) - 0.5) * k;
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
