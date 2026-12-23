// The wake the orb leaves when it jumps: a tube of light along the way it went, from the wake's
// tail (z = 0) to the orb (z = -1); the mesh scales it to width and length. It thins to its tail.
varying vec3 vNormal;
varying vec3 vToEye;
varying vec3 vAxis;
varying float vAlong;

void main() {
  vAlong = -position.z;
  vec4 seen = modelViewMatrix * vec4(position.xy * mix(0.3, 1.0, vAlong), position.z, 1.0);
  vNormal = normalMatrix * normal;
  vToEye = -seen.xyz;
  vAxis = (modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
  gl_Position = projectionMatrix * seen;
}
