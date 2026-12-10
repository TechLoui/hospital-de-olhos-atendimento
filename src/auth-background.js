// GlassFold adapted from GradFlow: https://gradflow.meerbahadin.dev
const VERTEX = `
  attribute vec2 position;
  varying mediump vec2 vUv;
  void main() {
    vUv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;
const FRAGMENT = `
  precision highp float;
  uniform float u_time;
  uniform vec3 u_color1;
  uniform vec3 u_color2;
  uniform vec3 u_color3;
  uniform float u_scale;
  uniform float u_noise;
  uniform vec2 u_resolution;
  varying mediump vec2 vUv;
  float grain(vec2 st) {
    return fract(sin(dot(st, vec2(12.9898, 78.233))) * 43758.5453);
  }
  vec2 centered(vec2 uv) {
    vec2 p = uv - 0.5;
    p.x *= u_resolution.x / max(u_resolution.y, 1.0);
    return p;
  }
  mat2 rot(float a) {
    float s = sin(a);
    float c = cos(a);
    return mat2(c, -s, s, c);
  }
  vec3 shade(vec2 uv, float time) {
    vec2 q = rot(0.6) * centered(uv) * 2.0 * u_scale;
    float t = time * 0.6;
    float pixel = 2.0 * u_scale / max(u_resolution.y, 1.0);
    vec3 color = mix(u_color2, u_color2 * 0.45,
      clamp(length(centered(uv)) * 1.3, 0.0, 1.0));
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float bend = mod(fi, 2.0) * 2.0 - 1.0;
      float crease = (fi - 2.5) * 0.4
        + 0.26 * sin(q.x * (1.05 + 0.12 * fi) + fi * 1.9
          + t * (0.25 + 0.05 * fi))
        + 0.1 * bend * q.x * q.x;
      float s = q.y - crease;
      float pane = smoothstep(-pixel, pixel, s);
      float back = max(s, 0.0);
      float body = exp(-back * 1.7);
      float fresnel = exp(-back * 8.0);
      float rim = exp(-back * 80.0);
      float innerOffset = (back - 0.045) / 0.014;
      float inner = exp(-innerOffset * innerOffset);
      float bloom = exp(-abs(s) * 20.0);
      vec3 tint = mix(u_color1, u_color3,
        clamp(fresnel * 0.6 + 0.08
          + 0.14 * sin(fi * 2.1 + q.x * 0.8 + t * 0.2), 0.0, 1.0));
      vec3 light = tint * pane * (body * 0.42 + fresnel * 0.4)
        + u_color3 * (pane * (rim * 0.6 + inner * 0.12) + bloom * 0.1);
      color += light * (1.0 - color);
    }
    return clamp(color, 0.0, 1.0);
  }
  void main() {
    vec3 color = shade(vUv, u_time);
    if (u_noise > 0.001) {
      float g = grain(vUv * 200.0 + u_time * 0.1);
      color *= 1.0 - u_noise * 0.4 + u_noise * g * 0.4;
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

function color(value, fallback) {
  const hex = /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function setData(element, key, value) {
  if (element.dataset[key] !== value) element.dataset[key] = value;
}

function release(surface) {
  const renderer = surface.renderer;
  surface.renderer = null;
  if (!renderer) return;
  const {gl, buffer, program} = renderer;
  try {
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
  } catch (_) { /* A lost context already released its resources. */ }
}

function createRenderer(surface) {
  const options = {
    alpha: false, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: false, powerPreference: 'low-power'
  };
  const gl = surface.canvas.getContext('webgl', options)
    || surface.canvas.getContext('experimental-webgl', options);
  if (!gl) throw new Error('WebGL unavailable');
  let vertex = null;
  let fragment = null;
  let program = null;
  let buffer = null;
  let complete = false;
  function compile(type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Shader unavailable');
    try {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Shader compilation failed');
    } catch (error) {
      gl.deleteShader(shader);
      throw error;
    }
    return shader;
  }
  try {
    let fragmentSource = FRAGMENT;
    if (typeof gl.getShaderPrecisionFormat === 'function') {
      const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (precision && !precision.precision) {
        fragmentSource = FRAGMENT.replace('precision highp float;', 'precision mediump float;');
      }
    }
    vertex = compile(gl.VERTEX_SHADER, VERTEX);
    fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    if (!program) throw new Error('Program unavailable');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Shader linking failed');
    buffer = gl.createBuffer();
    if (!buffer) throw new Error('Buffer unavailable');
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.useProgram(program);
    const position = gl.getAttribLocation(program, 'position');
    if (position < 0) throw new Error('Shader position unavailable');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uniforms = {};
    ['time', 'color1', 'color2', 'color3', 'scale', 'noise', 'resolution'].forEach(name => {
      uniforms[name] = gl.getUniformLocation(program, 'u_' + name);
    });
    gl.uniform3fv(uniforms.color1, color(surface.element.dataset.glassColor1, '#46688a'));
    gl.uniform3fv(uniforms.color2, color(surface.element.dataset.glassColor2, '#101f2b'));
    gl.uniform3fv(uniforms.color3, color(surface.element.dataset.glassColor3, '#d4c5b0'));
    gl.uniform1f(uniforms.scale, surface.mobile ? 0.8 : 0.95);
    gl.uniform1f(uniforms.noise, surface.mobile ? 0.035 : 0.06);
    complete = true;
    return {gl, program, buffer, uniforms};
  } finally {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    if (!complete) {
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    }
  }
}

export function startGlassFold(document, window) {
  let runtime = null;
  let disposed = false;

  function start() {
    if (disposed || runtime) return;
    const elements = Array.from(document.querySelectorAll('[data-glass-fold]'));
    if (!elements.length) return;
    let active = true;
    let frameId = null;
    let resizeObserver = null;
    let intersectionObserver = null;
    let introObserver = null;
    const cleanups = [];
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)') : {matches: true};
    const canAnimate = typeof window.requestAnimationFrame === 'function';
    let reduced = media.matches || !canAnimate;
    let introVisible = !!document.querySelector('[data-auth-intro]');
    const surfaces = [];

    function listen(target, event, handler) {
      target.addEventListener(event, handler);
      cleanups.push(() => target.removeEventListener(event, handler));
    }

    function fallback(surface) {
      release(surface);
      surface.failed = true;
      surface.ready = false;
      surface.lastTick = null;
      surface.element.classList.remove('glass-fold-ready');
      setData(surface.element, 'glassState', 'fallback');
      setData(surface.element, 'glassMotion', 'paused');
    }

    function eligible(surface) {
      return active && !document.hidden && !introVisible && surface.visible && surface.inView;
    }

    function needsFrame(surface) {
      return eligible(surface) && !surface.failed && !surface.lost && (surface.dirty || !reduced);
    }

    function cancelFrame() {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = null;
    }

    function schedule() {
      if (!active) return;
      if (!surfaces.some(needsFrame)) {
        cancelFrame();
        return;
      }
      if (frameId !== null) return;
      if (canAnimate) frameId = window.requestAnimationFrame(drawFrame);
      else drawFrame(0);
    }

    function drawFrame(now) {
      frameId = null;
      if (!active) return;
      surfaces.forEach(surface => {
        if (!needsFrame(surface)) return;
        if (!surface.dirty && surface.lastDraw !== null && now - surface.lastDraw < surface.interval) return;
        try {
          if (!surface.renderer) surface.renderer = createRenderer(surface);
          const {gl, uniforms, program, buffer} = surface.renderer;
          if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
            fallback(surface);
            return;
          }
          if (!reduced && surface.lastTick !== null) {
            surface.time += Math.min(Math.max(now - surface.lastTick, 0), 100) / 1000 * surface.speed;
          }
          gl.useProgram(program);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.viewport(0, 0, surface.canvas.width, surface.canvas.height);
          gl.uniform2f(uniforms.resolution, surface.canvas.width, surface.canvas.height);
          gl.uniform1f(uniforms.time, surface.time);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          // Do not conceal the CSS fallback until WebGL accepted the first frame.
          if (!surface.ready) {
            if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL draw failed');
            surface.ready = true;
            surface.element.classList.add('glass-fold-ready');
            setData(surface.element, 'glassState', 'ready');
          }
          surface.dirty = false;
          surface.lastDraw = now;
          surface.lastTick = reduced ? null : now;
          setData(surface.element, 'glassMotion', reduced ? 'still' : 'animated');
        } catch (_) {
          fallback(surface);
        }
      });
      schedule();
    }

    function measure(surface) {
      const rect = surface.element.getBoundingClientRect();
      const style = window.getComputedStyle(surface.element);
      surface.visible = rect.width > 0 && rect.height > 0
        && style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse';
      if (!intersectionObserver) {
        surface.inView = rect.bottom > 0 && rect.right > 0
          && rect.top < window.innerHeight && rect.left < window.innerWidth;
      }
      if (!surface.visible) return;
      const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.25);
      const limit = surface.mobile ? 100000 : 900000;
      const ratio = Math.min(dpr, Math.sqrt(limit / (rect.width * rect.height)), 4096 / Math.max(rect.width, rect.height));
      const width = Math.max(1, Math.floor(rect.width * ratio));
      const height = Math.max(1, Math.floor(rect.height * ratio));
      if (surface.canvas.width !== width || surface.canvas.height !== height) {
        surface.canvas.width = width;
        surface.canvas.height = height;
        surface.dirty = true;
      }
    }

    function refresh() {
      if (!active) return;
      introVisible = !!document.querySelector('[data-auth-intro]');
      surfaces.forEach(surface => {
        try { measure(surface); } catch (_) { fallback(surface); }
        if (!eligible(surface) || surface.failed || surface.lost) {
          surface.lastTick = null;
          setData(surface.element, 'glassMotion', 'paused');
        } else if (surface.ready) {
          setData(surface.element, 'glassMotion', reduced ? 'still' : 'animated');
        }
      });
      schedule();
    }

    // Register cleanup before setup so a browser capability failure cannot
    // leave a scheduled frame, listeners or a partially built canvas behind.
    runtime = {
      dispose() {
        if (!active) return;
        active = false;
        cancelFrame();
        if (resizeObserver) resizeObserver.disconnect();
        if (intersectionObserver) intersectionObserver.disconnect();
        if (introObserver) introObserver.disconnect();
        cleanups.forEach(cleanup => cleanup());
        surfaces.forEach(surface => {
            const gl = surface.renderer?.gl;
          release(surface);
            try { gl?.getExtension?.('WEBGL_lose_context')?.loseContext(); } catch (_) { /* The browser may have already released it. */ }
          surface.element.classList.remove('glass-fold-ready');
          setData(surface.element, 'glassMotion', 'paused');
          setData(surface.element, 'glassState', 'pending');
          if (surface.canvas.parentNode) surface.canvas.parentNode.removeChild(surface.canvas);
        });
      }
    };

    elements.forEach(element => {
      const canvas = document.createElement('canvas');
      canvas.className = 'glass-fold-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      const mobile = element.dataset.glassFold === 'mobile';
      const surface = {
        element, canvas, mobile, renderer: null, failed: false, lost: false,
        ready: false, visible: false, inView: true, dirty: true,
        time: 0, lastTick: null, lastDraw: null,
        interval: 1000 / (mobile ? 24 : 30), speed: mobile ? 0.22 : 0.3
      };
      surfaces.push(surface);
      element.appendChild(canvas);
      setData(element, 'glassState', 'pending');
      setData(element, 'glassMotion', 'paused');
      listen(canvas, 'webglcontextlost', event => {
        event.preventDefault();
        surface.lost = true;
        surface.ready = false;
        fallback(surface);
        refresh();
      });
      listen(canvas, 'webglcontextrestored', () => {
        surface.lost = false;
        surface.failed = false;
        surface.ready = false;
        surface.dirty = true;
        surface.lastDraw = null;
        refresh();
      });
    });

    if (typeof window.ResizeObserver === 'function') {
      resizeObserver = new window.ResizeObserver(refresh);
      surfaces.forEach(surface => resizeObserver.observe(surface.element));
    }
    if (typeof window.IntersectionObserver === 'function') {
      intersectionObserver = new window.IntersectionObserver(entries => {
        entries.forEach(entry => {
          const surface = surfaces.find(item => item.element === entry.target);
          if (surface) surface.inView = entry.isIntersecting;
        });
        refresh();
      }, {threshold: 0});
      surfaces.forEach(surface => intersectionObserver.observe(surface.element));
    } else {
      listen(window, 'scroll', refresh);
    }
    if (typeof window.MutationObserver === 'function' && document.body) {
      // Optional intro surfaces pause the decorative renderer while mounted.
      introObserver = new window.MutationObserver(() => {
        if (introVisible !== !!document.querySelector('[data-auth-intro]')) refresh();
      });
      introObserver.observe(document.body, {childList: true});
    }
    listen(window, 'resize', refresh);
    listen(document, 'visibilitychange', refresh);
    const motionChanged = () => {
      reduced = media.matches || !canAnimate;
      surfaces.forEach(surface => {
        surface.lastTick = null;
        surface.dirty = true;
      });
      refresh();
    };
    if (typeof media.addEventListener === 'function') listen(media, 'change', motionChanged);
    else if (typeof media.addListener === 'function') {
      media.addListener(motionChanged);
      cleanups.push(() => media.removeListener(motionChanged));
    }

    refresh();
  }

  function stop() {
    if (runtime) runtime.dispose();
    runtime = null;
  }
  function safeStart() {
    try { start(); } catch (_) {
      stop();
      document.querySelectorAll('[data-glass-fold]').forEach(element => {
        element.classList.remove('glass-fold-ready');
        setData(element, 'glassState', 'fallback');
        setData(element, 'glassMotion', 'paused');
      });
    }
  }
  function restore(event) {
    if (event.persisted) safeStart();
  }
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', restore);
  safeStart();
  return {
    dispose() {
      disposed = true;
      stop();
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', restore);
    }
  };
}
