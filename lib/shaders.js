var createShaderWrapper = require('gl-shader')
var glslify = require('glslify')

var perspectiveVertSrc = glslify('./perspective.glsl')
var orthographicVertSrc = glslify('./orthographic.glsl')
var projectionVertSrc = glslify('./projection.glsl')
var drawFragSrc = glslify('./draw-fragment.glsl')
var pickFragSrc = glslify('./pick-fragment.glsl')
var oitFragSrc = glslify('./oit-fragment.glsl')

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

//The shaders of the order independent transparency of gl-plot3d, shared by the point clouds of a context.
//lib/oit-fragment.glsl describes the switches.
var oitCache = new WeakMap()

function createOIT(gl, pass, anchored, mrt) {
  var fragment = '#define OIT_PASS ' + pass + '\n' + oitFragSrc
  if(anchored) {
    fragment = '#define OIT_ANCHORED\n' + fragment
  }
  if(mrt) {
    fragment = '#extension GL_EXT_draw_buffers : require\n#define OIT_MRT\n' + fragment
  }
  function create(vertex) {
    return createShader(gl, {
      vertex: '#define OIT\n' + vertex,
      fragment: fragment,
      attributes: ATTRIBUTES
    })
  }
  return {
    perspective: create(perspectiveVertSrc),
    ortho: create(orthographicVertSrc),
    project: create(projectionVertSrc)
  }
}

//Call once for each user of the shaders of a context, and releaseOIT when the user is done
exports.acquireOIT = function(gl) {
  var entry = oitCache.get(gl)
  if(!entry) {
    entry = {count: 0, sets: {}}
    oitCache.set(gl, entry)
  }
  entry.count += 1
}

//Frees the shaders of a context with its last user
exports.releaseOIT = function(gl) {
  var entry = oitCache.get(gl)
  if(!entry) {
    return
  }
  entry.count -= 1
  if(entry.count > 0) {
    return
  }
  for(var key in entry.sets) {
    var set = entry.sets[key]
    set.perspective.dispose()
    set.ortho.dispose()
    set.project.dispose()
  }
  oitCache.delete(gl)
}

//The shaders of one pass: pass is 0, 1 or 2. Call acquireOIT first.
exports.getOIT = function(gl, pass, anchored, mrt) {
  var entry = oitCache.get(gl)
  mrt = mrt && pass === 1
  var key = pass + (anchored ? 'a' : '') + (mrt ? 'm' : '')
  if(!entry.sets[key]) {
    entry.sets[key] = createOIT(gl, pass, anchored, mrt)
  }
  return entry.sets[key]
}
