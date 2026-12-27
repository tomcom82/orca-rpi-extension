// The atmosphere shell around a planet: a sphere a little larger than the body, drawn from inside
// (back faces), so it shows only as a halo past the body's edge.
varying vec3 vNormalW;
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
