// The halo of air past a planet's edge: brightest at the body's limb, gone at the shell's own edge,
// lit on the sun's side with a sunset glow along the terminator. Additive.
//
// For a back face of a shell `s` body radii across, -n·v runs from 0 at the shell's silhouette to
// uEdge = sqrt(1 - 1/s²) at the body's limb (and beyond that the body hides it).
uniform vec3 uLight;
uniform vec3 uAtmo;
uniform float uStrength;
uniform float uEdge;

varying vec3 vNormalW;
varying vec3 vWorld;

void main() {
  vec3 n = normalize(vNormalW);
  vec3 v = normalize(cameraPosition - vWorld);
  float t = clamp(-dot(n, v) / uEdge, 0.0, 1.0);
  float glow = t * t * (3.0 - 2.0 * t);
  glow *= glow;
  // Light it by the direction of the limb below this point, not the far side of the shell.
  vec3 side = normalize(n - dot(n, v) * v);
  float sunward = dot(side, normalize(uLight - vWorld));
  float day = smoothstep(-0.35, 0.5, sunward);
  float sunset = exp(-pow((sunward + 0.05) / 0.2, 2.0));
  vec3 colour = uAtmo * (0.05 + 0.95 * day) + vec3(1.0, 0.45, 0.2) * sunset * 0.45;
  gl_FragColor = vec4(colour * glow * uStrength * 0.75, 1.0);
}
