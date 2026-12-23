// The wake's light: a tube of glowing gas, as bright as the view's way through it is long. From the
// side that is its width, soft at the edges. Looked along it is far longer, which makes the wake
// blaze where it runs away into the distance. Additive.
uniform vec3 uColor;
uniform float uLevel;

varying vec3 vNormal;
varying vec3 vToEye;
varying vec3 vAxis;
varying float vAlong;

void main() {
  vec3 toEye = normalize(vToEye);
  // 0 at the tube's edge as seen, 1 through its middle.
  float across = abs(dot(normalize(vNormal), toEye));
  // The way through a tube: its width there, over the squared sine of the angle the view makes
  // with it. Capped: straight along the tube it would have no end.
  float along = dot(toEye, normalize(vAxis));
  float through = across / max(1.0 - along * along, 0.04);
  float tail = smoothstep(0.0, 0.15, vAlong);
  gl_FragColor = vec4(uColor * uLevel * through * tail, 1.0);
}
