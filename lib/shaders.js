var createShaderWrapper = require('gl-shader')
var glslify = require('glslify')

var perspectiveVertSrc = glslify('./perspective.glsl')
var orthographicVertSrc = glslify('./orthographic.glsl')
var projectionVertSrc = glslify('./projection.glsl')
var drawFragSrc = glslify('./draw-fragment.glsl')
var pickFragSrc = glslify('./pick-fragment.glsl')

var ATTRIBUTES = [
  {name: 'position', type: 'vec3'},
  {name: 'color', type: 'vec4'},
  {name: 'glyph', type: 'vec2'},
  {name: 'id', type: 'vec4'}
]

var perspective = {
    vertex: perspectiveVertSrc,
    fragment: drawFragSrc,
    attributes: ATTRIBUTES
  },
  ortho = {
    vertex: orthographicVertSrc,
    fragment: drawFragSrc,
    attributes: ATTRIBUTES
  },
  project = {
    vertex: projectionVertSrc,
    fragment: drawFragSrc,
    attributes: ATTRIBUTES
  },
  pickPerspective = {
    vertex: perspectiveVertSrc,
    fragment: pickFragSrc,
    attributes: ATTRIBUTES
  },
  pickOrtho = {
    vertex: orthographicVertSrc,
    fragment: pickFragSrc,
    attributes: ATTRIBUTES
  },
  pickProject = {
    vertex: projectionVertSrc,
    fragment: pickFragSrc,
    attributes: ATTRIBUTES
  }

function createShader(gl, src) {
  var shader = createShaderWrapper(gl, src)
  var attr = shader.attributes
  attr.position.location = 0
  attr.color.location = 1
  attr.glyph.location = 2
  attr.id.location = 3
  return shader
}

exports.createPerspective = function(gl) {
  return createShader(gl, perspective)
}
exports.createOrtho = function(gl) {
  return createShader(gl, ortho)
}
exports.createProject = function(gl) {
  return createShader(gl, project)
}
exports.createPickPerspective = function(gl) {
  return createShader(gl, pickPerspective)
}
exports.createPickOrtho = function(gl) {
  return createShader(gl, pickOrtho)
}
exports.createPickProject = function(gl) {
  return createShader(gl, pickProject)
}

// ---- order independent transparency shaders ----
// Variants of the three marker vertex shaders that also output the view depth (oitZ),
// plus generated fragment shaders for the anchor (0), optical depth (1) and colour (2) passes.
var OIT_HELPERS = drawFragSrc.split('uniform vec3 fragClipBounds')[0]

function oitPatchVertex(src, assignment, zExpr) {
  if(src.indexOf(assignment) < 0 || src.indexOf('varying vec3 dataCoordinate;') < 0) {
    throw new Error('oit: cannot patch vertex shader')
  }
  return src.replace('varying vec3 dataCoordinate;', 'varying vec3 dataCoordinate;\nvarying float oitZ;')
            .replace(assignment, assignment + '\n    oitZ = ' + zExpr + ';')
}

function oitFragSrc(o) {
  var K = o.K, T = K / 4, i, j, c, s = ''
  var f1 = function(x) { return x.toFixed(6) }
  if(o.pass === 1 && o.mrt) s += '#extension GL_EXT_draw_buffers : require\n'
  s += OIT_HELPERS
  s += 'uniform vec3 fragClipBounds[2];\nuniform float opacity;\nuniform vec2 oitMap;\nuniform vec2 oitInvSize;\nuniform float oitGroup;\n'
  if(o.pass > 0 && o.anchored) s += 'uniform sampler2D oitAnchor;\n'
  if(o.pass === 2) {
    for(i = 0; i < T; ++i) s += 'uniform sampler2D oitTau' + i + ';\n'
  }
  s += 'varying vec4 interpColor;\nvarying vec3 dataCoordinate;\nvarying float oitZ;\n'

  if(o.pass > 0) {
    // node coordinate in [0, K-1]: log-plus-linear warp of the distance to the anchor (D),
    // or linear in the depth extent of the transparent data (D2)
    s += 'float oitX(float f) {\n'
    if(o.anchored) {
      var Klog = K === 8 ? 4 : 8
      var delta = K === 8 ? 1 / 1024 : 1 / 8192
      s += '  float u = max(f - texture2D(oitAnchor, gl_FragCoord.xy * oitInvSize).r, 0.0);\n'
      s += '  float x = ' + f1(Klog) + ' * log(1.0 + u * ' + f1(1 / delta) + ') / ' + f1(Math.log(1 + 1 / delta)) + ' + ' + f1(K - 1 - Klog) + ' * u;\n'
    } else {
      s += '  float x = clamp(f, 0.0, 1.0) * ' + f1(K - 1) + ';\n'
    }
    s += '  return clamp(x, 0.0, ' + f1(K - 1) + ');\n}\n'
  }
  if(o.pass === 2) {
    s += 'float oitPhi(float N) {\n  return N < 0.01 ? 1.0 - N * (0.5 - N * (0.16666667 - N * 0.041666668)) : (1.0 - exp(-N)) / N;\n}\n'
  }

  s += 'void main() {\n'
  s += '  if (outOfRange(fragClipBounds[0], fragClipBounds[1], dataCoordinate) || interpColor.a * opacity == 0.) discard;\n'
  s += '  float f = (-oitZ - oitMap.x) * oitMap.y;\n'
  if(o.pass === 0) {
    s += '  gl_FragColor = vec4(f, f, f, f);\n}\n'
    return s
  }
  s += '  float a = min(interpColor.a * opacity, 0.99609375);\n'
  s += '  float tau = -log(1.0 - a);\n'
  s += '  float x = oitX(f);\n'
  s += '  float k = min(floor(x), ' + f1(K - 2) + ');\n'
  s += '  float fr = x - k;\n'
  if(o.pass === 1) {
    var tent = function(nv) {
      return 'tau * ((1.0 - fr) * (1.0 - step(0.5, abs(' + nv + ' - k))) + fr * (1.0 - step(0.5, abs(' + nv + ' - k - 1.0))))'
    }
    if(o.mrt) {
      for(i = 0; i < T; ++i) {
        s += '  gl_FragData[' + i + '] = ' + tent('(vec4(0.0, 1.0, 2.0, 3.0) + ' + f1(4 * i) + ')') + ';\n'
      }
    } else {
      s += '  gl_FragColor = ' + tent('(vec4(0.0, 1.0, 2.0, 3.0) + 4.0 * oitGroup)') + ';\n'
    }
    s += '}\n'
    return s
  }
  // colour pass: telescoping weights from the optical-depth nodes
  s += '  vec2 uv = gl_FragCoord.xy * oitInvSize;\n'
  s += '  float Tb = 1.0, Wk = 0.0, Wk1 = 0.0, N, W;\n'
  for(i = 0; i < T; ++i) {
    s += '  vec4 t' + i + ' = texture2D(oitTau' + i + ', uv);\n'
    for(c = 0; c < 4; ++c) {
      j = 4 * i + c
      s += '  N = t' + i + '.' + 'xyzw'.charAt(c) + '; W = Tb * oitPhi(N);\n'
      s += '  if(abs(k - ' + f1(j) + ') < 0.5) Wk = W;\n'
      s += '  if(abs(k + 1.0 - ' + f1(j) + ') < 0.5) Wk1 = W;\n'
      s += '  Tb *= exp(-N);\n'
    }
  }
  s += '  float w = tau * ((1.0 - fr) * Wk + fr * Wk1);\n'
  s += '  gl_FragColor = vec4(interpColor.rgb * w, w);\n}\n'
  return s
}

var oitShaderCache = []

// o: {pass: 0|1|2, K, anchored, mrt}
function getOITShaders(gl, o) {
  var entry = null
  for(var i = oitShaderCache.length - 1; i >= 0; --i) {
    if(oitShaderCache[i].gl === gl) entry = oitShaderCache[i]
    else if(oitShaderCache[i].gl.isContextLost()) oitShaderCache.splice(i, 1)
  }
  if(!entry) {
    entry = {gl: gl, map: {}}
    oitShaderCache.push(entry)
  }
  var key = o.pass === 0 ? '0' : [o.pass, o.K, o.anchored ? 1 : 0, o.mrt ? 1 : 0].join('-')
  if(!entry.map[key]) {
    var frag = oitFragSrc(o)
    var mk = function(vert) {
      return createShader(gl, {vertex: vert, fragment: frag, attributes: ATTRIBUTES})
    }
    entry.map[key] = {
      perspective: mk(oitPatchVertex(perspectiveVertSrc, 'dataCoordinate = position;', 'viewPosition.z')),
      ortho: mk(oitPatchVertex(orthographicVertSrc, 'dataCoordinate = position;', 'viewPosition.z')),
      project: mk(oitPatchVertex(projectionVertSrc, 'dataCoordinate = dataPosition;', '(view * (model * vec4(dataPosition, 1))).z'))
    }
  }
  return entry.map[key]
}


exports.getOITShaders = getOITShaders
