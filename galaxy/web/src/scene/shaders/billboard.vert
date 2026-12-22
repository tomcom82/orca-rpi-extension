// A quad that always faces the camera, centred on the object's origin; `vUv` runs -1..1.
// `uSize` is the half width in world units (the object's own scale is ignored).
uniform float uSize;

varying vec2 vUv;

void main() {
  vUv = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * 2.0 * uSize;
  gl_Position = projectionMatrix * mv;
}
