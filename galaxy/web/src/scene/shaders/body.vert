// Shared by suns and planets. The texture lives in object space (no seam, no UVs): `vObj` is the
// point on the unit sphere turned by the spin angle about the body's own axis. The axial tilt is in
// the model matrix, so lighting uses the true world normal. `vScale` is the body's radius in world
// units, so relief can be given as a share of it.
uniform float uSpin;

varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vScale;

void main() {
  float c = cos(uSpin), s = sin(uSpin);
  vObj = mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c) * normalize(position);
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vScale = length(modelMatrix[0].xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
