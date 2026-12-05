precision highp float;

#pragma glslify: outOfRange = require(glsl-out-of-range)

// One pass of the order independent transparency of gl-plot3d, selected with OIT_PASS:
//   0  the depth of the fragment, for the anchor (the nearest transparent depth of a pixel)
//   1  the optical depth of the fragment, split between the two depth nodes next to it
//   2  the color, weighted by the transmittance of the nodes in front of the fragment
// A pixel has 16 depth nodes in 4 RGBA textures. With OIT_ANCHORED the nodes start at the anchor.
// With OIT_MRT pass 1 writes the 4 textures in one draw, else the texture oitGroup.

uniform vec3 fragClipBounds[2];
uniform float opacity;
uniform vec2 oitMap;

varying vec4 interpColor;
varying vec3 dataCoordinate;
varying float oitZ;

#if OIT_PASS > 0

uniform vec2 oitInvSize;

#ifdef OIT_ANCHORED
uniform sampler2D oitAnchor;
#endif

// Position of a depth among the nodes, in 0 to 15: logarithmic next to the anchor and linear behind it,
// or linear in the depth range of the transparent objects
float nodeCoordinate(float f) {
#ifdef OIT_ANCHORED
  float u = max(f - texture2D(oitAnchor, gl_FragCoord.xy * oitInvSize).r, 0.0);
  float x = 8.0 * log(1.0 + u * 8192.0) / 9.011035 + 7.0 * u;
#else
  float x = clamp(f, 0.0, 1.0) * 15.0;
#endif
  return clamp(x, 0.0, 15.0);
}

#endif

#if OIT_PASS == 1

#ifndef OIT_MRT
uniform float oitGroup;
#endif

// The share of the 4 nodes of one texture in a fragment between the nodes k and k + 1
vec4 tent(vec4 node, float k, float fr, float tau) {
  return tau * ((1.0 - fr) * (1.0 - step(0.5, abs(node - k))) + fr * (1.0 - step(0.5, abs(node - k - 1.0))));
}

#endif

#if OIT_PASS == 2

uniform sampler2D oitOpticalDepth0, oitOpticalDepth1, oitOpticalDepth2, oitOpticalDepth3;

// Mean transmittance within a node of optical depth n
float phi(float n) {
  return n < 0.01 ? 1.0 - n * (0.5 - n * (0.16666667 - n * 0.041666668)) : (1.0 - exp(-n)) / n;
}

// Steps through node j: keeps its weight if it is node k or k + 1, then adds it to what lies in front
void node(float n, float j, float k, inout float front, inout float wk, inout float wk1) {
  float w = front * phi(n);
  if(abs(k - j) < 0.5) wk = w;
  if(abs(k + 1.0 - j) < 0.5) wk1 = w;
  front *= exp(-n);
}

void nodes(vec4 t, float j, float k, inout float front, inout float wk, inout float wk1) {
  node(t.x, j, k, front, wk, wk1);
  node(t.y, j + 1.0, k, front, wk, wk1);
  node(t.z, j + 2.0, k, front, wk, wk1);
  node(t.w, j + 3.0, k, front, wk, wk1);
}

#endif

void main() {
  if (
    outOfRange(fragClipBounds[0], fragClipBounds[1], dataCoordinate) ||
    interpColor.a * opacity == 0.
  ) discard;

  float f = (-oitZ - oitMap.x) * oitMap.y;

#if OIT_PASS == 0
  gl_FragColor = vec4(f, f, f, f);
#else
  float a = min(interpColor.a * opacity, 0.99609375);
  float tau = -log(1.0 - a);
  float x = nodeCoordinate(f);
  float k = min(floor(x), 14.0);
  float fr = x - k;
#endif

#if OIT_PASS == 1
  vec4 first = vec4(0.0, 1.0, 2.0, 3.0);
#ifdef OIT_MRT
  gl_FragData[0] = tent(first, k, fr, tau);
  gl_FragData[1] = tent(first + 4.0, k, fr, tau);
  gl_FragData[2] = tent(first + 8.0, k, fr, tau);
  gl_FragData[3] = tent(first + 12.0, k, fr, tau);
#else
  gl_FragColor = tent(first + 4.0 * oitGroup, k, fr, tau);
#endif
#endif

#if OIT_PASS == 2
  vec2 uv = gl_FragCoord.xy * oitInvSize;
  float front = 1.0;
  float wk = 0.0;
  float wk1 = 0.0;
  nodes(texture2D(oitOpticalDepth0, uv), 0.0, k, front, wk, wk1);
  nodes(texture2D(oitOpticalDepth1, uv), 4.0, k, front, wk, wk1);
  nodes(texture2D(oitOpticalDepth2, uv), 8.0, k, front, wk, wk1);
  nodes(texture2D(oitOpticalDepth3, uv), 12.0, k, front, wk, wk1);
  float w = tau * ((1.0 - fr) * wk + fr * wk1);
  gl_FragColor = vec4(interpColor.rgb * w, w);
#endif
}
