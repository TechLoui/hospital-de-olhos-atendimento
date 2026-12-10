import assert from 'node:assert/strict';
import test from 'node:test';

import { startGlassFold } from '../src/auth-background.js';

class Events {
  listeners = new Map();
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); }
  emit(type, event = {}) { [...(this.listeners.get(type) || [])].forEach(handler => handler(event)); }
  get listenerCount() { return [...this.listeners.values()].reduce((total, handlers) => total + handlers.size, 0); }
}

function fixture(options = {}) {
  const stats = {contexts: 0, draws: 0, reads: 0, deletedShaders: 0, deletedPrograms: 0, deletedBuffers: 0, programs: 0, dataWrites: 0, uniformColors: []};
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, HIGH_FLOAT: 3, COMPILE_STATUS: 4, LINK_STATUS: 5,
    ARRAY_BUFFER: 6, STATIC_DRAW: 7, FLOAT: 8, TRIANGLES: 9, NO_ERROR: 0,
    createShader: type => ({type}), shaderSource() {}, compileShader() {},
    getShaderParameter: shader => !(options.compileFail && shader.type === 2),
    deleteShader() { stats.deletedShaders++; },
    getShaderPrecisionFormat: () => ({precision: 23}),
    createProgram() { stats.programs++; return {}; }, attachShader() {}, linkProgram() {},
    getProgramParameter: () => !options.linkFail,
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, useProgram() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    getUniformLocation: (_program, name) => name,
    uniform3fv(name, value) { stats.uniformColors.push([name, value]); }, uniform1f() {}, uniform2f() {},
    viewport() {}, drawArrays() { stats.draws++; }, getError: () => options.drawFail ? 1282 : 0,
    isContextLost: () => false,
    deleteBuffer() { stats.deletedBuffers++; }, deleteProgram() { stats.deletedPrograms++; }
  };
  class Element extends Events {
    constructor(kind, width = 0, height = 0) {
      super();
      this.kind = kind;
      this.dataset = new Proxy(kind === 'canvas' ? {} : {glassFold: kind}, {
        set(target, key, value) { stats.dataWrites++; target[key] = value; return true; }
      });
      this.style = {display: 'block', visibility: 'visible'};
      this.children = [];
      const classes = new Set();
      this.classList = {add: item => classes.add(item), remove: item => classes.delete(item), contains: item => classes.has(item)};
      this.rect = {width, height, top: 0, left: 0, right: width, bottom: height};
      this.width = 300;
      this.height = 150;
    }
    setAttribute(name, value) { this[name] = value; }
    getBoundingClientRect() { stats.reads++; return this.rect; }
    appendChild(child) { this.children.push(child); child.parentNode = this; }
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; }
    getContext() { stats.contexts++; return options.noWebgl ? null : gl; }
  }
  const desktop = new Element('desktop', options.mobile ? 0 : 1600, options.mobile ? 0 : 900);
  const mobile = new Element('mobile', options.mobile ? 400 : 0, options.mobile ? 500 : 0);
  if (options.color) desktop.dataset.glassColor1 = options.color;
  const document = new Events();
  document.hidden = false;
  document.body = new Element('body');
  document.intro = !!options.intro;
  document.querySelectorAll = () => [desktop, mobile];
  document.querySelector = () => document.intro ? {} : null;
  document.createElement = () => new Element('canvas');
  const window = new Events();
  window.devicePixelRatio = 4;
  window.innerWidth = 1920;
  window.innerHeight = 1080;
  window.getComputedStyle = element => element.style;
  const media = new Events();
  media.matches = !!options.reduced;
  window.matchMedia = () => media;
  let nextFrame = 0;
  const frames = new Map();
  window.requestAnimationFrame = handler => { frames.set(++nextFrame, handler); return nextFrame; };
  window.cancelAnimationFrame = id => frames.delete(id);
  function makeObserver(name) {
    return class {
      constructor(callback) { this.callback = callback; this.disconnected = false; observers[name] = this; }
      observe() {}
      disconnect() { this.disconnected = true; }
    };
  }
  const observers = {};
  window.ResizeObserver = makeObserver('resize');
  window.IntersectionObserver = makeObserver('intersection');
  window.MutationObserver = makeObserver('mutation');
  const controller = startGlassFold(document, window);
  return {
    stats, gl, desktop, mobile, document, window, media, observers, controller,
    get pendingFrames() { return frames.size; },
    frame(time = 0) {
      const batch = [...frames.values()];
      frames.clear();
      batch.forEach(callback => callback(time));
    }
  };
}

test('missing WebGL keeps the fallback and never initializes the hidden surface', () => {
  const f = fixture({noWebgl: true});
  f.frame();
  assert.equal(f.desktop.dataset.glassState, 'fallback');
  assert.equal(f.desktop.classList.contains('glass-fold-ready'), false);
  assert.equal(f.mobile.dataset.glassState, 'pending');
  assert.equal(f.stats.contexts, 2); // WebGL plus its legacy alias, only for desktop.
  assert.equal(f.pendingFrames, 0);
  f.controller.dispose();
});

for (const failure of ['compileFail', 'linkFail', 'drawFail']) {
  test(`${failure} releases resources and leaves the login decoration optional`, () => {
    const f = fixture({[failure]: true});
    f.frame();
    assert.equal(f.desktop.dataset.glassState, 'fallback');
    assert.equal(f.desktop.classList.contains('glass-fold-ready'), false);
    assert.equal(f.pendingFrames, 0);
    assert.equal(f.stats.deletedShaders, 2);
    if (failure !== 'compileFail') assert.equal(f.stats.deletedPrograms, 1);
    if (failure === 'drawFail') assert.equal(f.stats.deletedBuffers, 1);
    f.controller.dispose();
  });
}

test('reduced motion draws once, respects the mobile pixel budget and redraws on resize', () => {
  const f = fixture({reduced: true, mobile: true});
  assert.equal(f.stats.contexts, 0);
  f.frame();
  assert.equal(f.stats.draws, 1);
  assert.equal(f.mobile.dataset.glassState, 'ready');
  assert.equal(f.mobile.dataset.glassMotion, 'still');
  assert.equal(f.pendingFrames, 0);
  const canvas = f.mobile.children[0];
  assert.ok(canvas.width * canvas.height <= 100000);
  assert.equal(canvas['aria-hidden'], 'true');
  f.mobile.rect.width = 200;
  f.mobile.rect.height = 200;
  f.observers.resize.callback();
  f.frame(40);
  assert.equal(canvas.width, 250);
  assert.equal(f.stats.draws, 2);
  assert.equal(f.pendingFrames, 0);
  f.controller.dispose();
});

test('animation is throttled without layout reads or DOM state writes each frame', () => {
  const f = fixture({color: '#123456'});
  f.frame(0);
  const reads = f.stats.reads;
  const writes = f.stats.dataWrites;
  f.frame(16);
  assert.equal(f.stats.draws, 1);
  f.frame(34);
  assert.equal(f.stats.draws, 2);
  assert.equal(f.stats.reads, reads);
  assert.equal(f.stats.dataWrites, writes);
  assert.ok(f.desktop.children[0].width * f.desktop.children[0].height <= 900000);
  assert.deepEqual(f.stats.uniformColors[0], ['u_color1', [0x12 / 255, 0x34 / 255, 0x56 / 255]]);
  f.document.hidden = true;
  f.document.emit('visibilitychange');
  assert.equal(f.pendingFrames, 0);
  assert.equal(f.desktop.dataset.glassMotion, 'paused');
  f.document.hidden = false;
  f.document.emit('visibilitychange');
  assert.equal(f.pendingFrames, 1);
  f.controller.dispose();
});

test('intro and offscreen surfaces pause, and dynamic motion preferences stop the loop', () => {
  const f = fixture({intro: true});
  assert.equal(f.pendingFrames, 0);
  assert.equal(f.stats.contexts, 0);
  f.document.intro = false;
  f.observers.mutation.callback();
  f.frame();
  assert.equal(f.desktop.dataset.glassMotion, 'animated');
  f.observers.intersection.callback([{target: f.desktop, isIntersecting: false}]);
  assert.equal(f.pendingFrames, 0);
  assert.equal(f.desktop.dataset.glassMotion, 'paused');
  f.observers.intersection.callback([{target: f.desktop, isIntersecting: true}]);
  f.media.matches = true;
  f.media.emit('change');
  f.frame(40);
  assert.equal(f.desktop.dataset.glassMotion, 'still');
  assert.equal(f.pendingFrames, 0);
  f.media.matches = false;
  f.media.emit('change');
  assert.equal(f.pendingFrames, 1);
  f.controller.dispose();
});

test('context loss exposes fallback and restoration rebuilds GPU resources', () => {
  const f = fixture({reduced: true});
  f.frame();
  let prevented = false;
  const canvas = f.desktop.children[0];
  canvas.emit('webglcontextlost', {preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(f.desktop.dataset.glassState, 'fallback');
  assert.equal(f.desktop.classList.contains('glass-fold-ready'), false);
  assert.equal(f.pendingFrames, 0);
  canvas.emit('webglcontextrestored');
  f.frame(40);
  assert.equal(f.stats.programs, 2);
  assert.equal(f.desktop.dataset.glassState, 'ready');
  f.controller.dispose();
});

test('pagehide disposes resources and BFCache pageshow resumes with no duplicate canvases', () => {
  const f = fixture();
  f.frame();
  const originalObservers = {...f.observers};
  f.window.emit('pagehide', {persisted: true});
  assert.equal(f.desktop.children.length, 0);
  assert.equal(f.stats.deletedPrograms, 1);
  assert.equal(f.stats.deletedBuffers, 1);
  assert.equal(f.pendingFrames, 0);
  assert.ok(Object.values(originalObservers).every(observer => observer.disconnected));
  f.window.emit('pageshow', {persisted: true});
  assert.equal(f.desktop.children.length, 1);
  f.frame(80);
  assert.equal(f.desktop.dataset.glassState, 'ready');
  f.controller.dispose();
  assert.equal(f.window.listenerCount, 0);
  assert.equal(f.document.listenerCount, 0);
  assert.equal(f.media.listenerCount, 0);
  f.window.emit('pageshow', {persisted: true});
  assert.equal(f.desktop.children.length, 0);
});
