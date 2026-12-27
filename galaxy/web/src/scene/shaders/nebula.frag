// A nebula blob: glow.frag's soft round falloff, torn into clouds by the nebula texture (nebula.ts):
// the edge frays into wisps where the cloud body is thin, bright filaments run along its folds,
// dust cuts dark lanes through it, and the densest parts burn whiter. The shapes come from the
// blob's point on the disc, so overlapping blobs share one cloud and it stays put as the camera
// moves. Additive for glowing gas; with normal blending and a dark tint, a dark cloud.
uniform float uMid;
uniform float uOpacity;
uniform sampler2D uNoise;
/** World units per repeat of the texture. */
uniform float uTile;
/** 1 for glowing gas (filaments, white-hot cores), 0 for a dark cloud (shape only). */
uniform float uGlowing;
/** A nebula storm (sky event): centre x, z and radius on the disc, and strength (0: none); the
 *  shockwave's front, as a share of that radius. */
uniform vec4 uStorm;
uniform float uStormFront;

varying vec2 vUv;
varying vec4 vTint;
varying vec3 vDisc;
varying vec3 vFacing;
varying float vSeed;

/** body, strands, dust from the texture over one plane through the disc. */
vec3 clouds(vec2 q) {
  vec4 broad = texture2D(uNoise, q);
  vec4 fine = texture2D(uNoise, q * 3.1 + vec2(0.37, 0.61) + vSeed * 0.13);
  return vec3(broad.r * 0.7 + fine.r * 0.3, broad.g * 0.55 + fine.g * 0.45, broad.b * 0.75 + fine.b * 0.25);
}

void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float fall = r < 0.6 ? mix(1.0, uMid, r / 0.6) : mix(uMid, 0.0, (r - 0.6) / 0.4);

  // Seen from above, the clouds come from the disc's plane; seen edge-on (the flyby), from the
  // vertical planes, so they never smear into streaks. Blended by which way the quad faces.
  vec3 p = vDisc / uTile;
  vec3 w = pow(abs(vFacing), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 c = clouds(p.xz) * w.y;
  if (w.x > 0.01) c += clouds(p.zy + 0.5) * w.x;
  if (w.z > 0.01) c += clouds(p.xy + 0.25) * w.z;
  float body = c.x, strands = c.y, dust = c.z;

  // Thin cloud frays first, so the round edge breaks up into wisps; the middle stays filled.
  float density = fall * smoothstep(0.32, 0.72, body + fall * 0.25);
  // Strands brighten the gas along its folds.
  density *= mix(1.0, 0.45 + 1.5 * strands, uGlowing);
  // Dust lanes.
  density *= 1.0 - 0.8 * smoothstep(0.56, 0.74, dust) * uGlowing;

  // A storm: the cloud round its centre lights up, and a shockwave front runs out through it,
  // brightest along the strands it passes.
  float storm = 0.0, front = 0.0;
  if (uStorm.w > 0.0) {
    float sd = distance(vDisc.xz, uStorm.xy) / uStorm.z;
    storm = uStorm.w * exp(-sd * sd * 1.5) * uGlowing;
    front = uStorm.w * exp(-pow((sd - uStormFront) / 0.07, 2.0)) * uGlowing;
    density *= 1.0 + storm * (0.6 + 1.4 * strands) + front * (0.8 + 3.0 * strands);
  }

  vec3 colour = vTint.rgb;
  // Where the gas is densest it glows hotter, towards white; so does a storm's front.
  colour = mix(colour, vec3(1.0), smoothstep(0.35, 0.9, density) * 0.35 * uGlowing + front * 0.35);
  // Glowing gas gives as much light overall as the round blobs did.
  float gain = mix(1.0, 1.6, uGlowing);
  gl_FragColor = vec4(colour, clamp(vTint.a * density * gain, 0.0, 1.0) * uOpacity);
}
