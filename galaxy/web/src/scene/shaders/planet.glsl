// The planet's light, after its kind's `surface()`: lit only by its own sun (the mockup's
// max(.05, n·l)), glowing cracks stay bright on the night side, and a thin rim of the sun's colour.
uniform vec3 uLight;
uniform vec3 uGlow;
uniform float uHeat;

varying vec3 vNormalW;
varying vec3 vWorld;

void main() {
  float emissive = 0.0;
  vec3 col = surface(normalize(vObj), emissive) / 255.0;
  vec3 n = normalize(vNormalW);
  vec3 l = normalize(uLight - vWorld);
  vec3 v = normalize(cameraPosition - vWorld);
  float lit = max(0.05, dot(n, l));
  vec3 colour = col * max(lit, emissive);
  float rim = pow(1.0 - max(0.0, dot(n, v)), 3.0);
  colour += uGlow * rim * (0.12 + 0.35 * max(0.0, dot(n, l)));
  // Falling into the star: the surface heats up.
  colour = mix(colour, uGlow * 1.2 + vec3(0.25), uHeat * 0.6);
  gl_FragColor = vec4(colour, 1.0);
}
