(function () {
  'use strict';

  const VERTEX_SHADER = `
    attribute vec2 aPosition;
    varying vec2 vUv;
    void main() {
      vUv = aPosition * 0.5 + 0.5;
      vUv.y = 1.0 - vUv.y;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;

  // Hyper-clean multi-layer 2.5D parallax shader:
  // - Continuous subtle organic breathing + smooth spring-damped mouse tilt (uMouse)
  // - Foreground RGBA cutout (assets/bg-removed.png) + grayscale depthmap (assets/tmp6ehrbdxa.png)
  // - Clean obsidian studio backdrop with gentle golden rim glow
  const FRAGMENT_SHADER = `
    precision mediump float;

    uniform sampler2D uColorMap;
    uniform sampler2D uDepthMap;
    uniform vec2 uResolution;
    uniform vec2 uImageSize;
    uniform vec2 uMouse;
    uniform float uTime;

    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 3; i++) {
        v += a * noise(p);
        p *= 2.02;
        a *= 0.5;
      }
      return v;
    }

    float sampleDepth(vec2 uv) {
      float raw = texture2D(uDepthMap, clamp(uv, 0.002, 0.998)).r;
      return clamp((raw - 0.18) / 0.76, 0.0, 1.0);
    }

    vec2 containUv(vec2 uv, vec2 viewSize, vec2 texSize) {
      float viewAspect = viewSize.x / max(viewSize.y, 1.0);
      float texAspect = texSize.x / max(texSize.y, 1.0);
      vec2 scale = vec2(1.0);
      if (viewAspect > texAspect) {
        scale.x = viewAspect / texAspect;
      } else {
        scale.y = texAspect / viewAspect;
      }
      return (uv - 0.5) * scale * 1.05 + vec2(0.5, 0.49);
    }

    bool inBounds(vec2 uv) {
      return uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998;
    }

    void main() {
      float t = uTime;

      // Ambient idle float combined with responsive mouse pointer displacement
      vec2 ambient = vec2(
        sin(t * 0.75) * 0.008,
        cos(t * 0.58) * 0.005
      );
      vec2 pointer = uMouse * vec2(0.036, 0.022);
      vec2 drift = ambient + pointer;
      float breathe = sin(t * 0.9) * 0.004;

      // Layer 1: Minimal dark obsidian studio gradient + soft drifting mist
      vec2 bgUv = vUv + drift * 0.45;
      vec3 bgTop = vec3(0.039, 0.043, 0.059);
      vec3 bgBot = vec3(0.055, 0.063, 0.086);
      vec3 bg = mix(bgTop, bgBot, vUv.y);

      float halo = exp(-pow((vUv.y - 0.40) * 2.3, 2.0)) * exp(-pow((vUv.x - 0.5 + pointer.x * 2.0) * 1.8, 2.0));
      float mist = fbm(bgUv * vec2(2.4, 3.2) + vec2(t * 0.025, 0.0));
      bg += vec3(0.99, 0.82, 0.33) * halo * 0.14;
      bg += vec3(0.20, 0.24, 0.34) * smoothstep(0.42, 0.88, mist) * 0.14;

      // Layer 2: Soft back-rim aura behind Luffy silhouette
      vec2 baseUv = containUv(vUv, uResolution, uImageSize);
      vec2 auraUv = baseUv - drift * 0.22;
      float auraAlpha = inBounds(auraUv) ? texture2D(uColorMap, auraUv).a : 0.0;
      bg += vec3(0.99, 0.78, 0.30) * smoothstep(0.08, 0.85, auraAlpha) * 0.10;

      // Layer 3: Foreground Luffy cutout with 5-step grayscale depth parallax
      vec2 fgUv = baseUv;
      float depth = inBounds(fgUv) ? sampleDepth(fgUv) : 0.0;
      for (int i = 0; i < 5; i++) {
        float pivot = depth - 0.24;
        fgUv = baseUv - drift * pivot - (baseUv - 0.5) * (breathe * depth);
        if (inBounds(fgUv)) {
          depth = mix(depth, sampleDepth(fgUv), 0.6);
        }
      }

      vec4 fg = inBounds(fgUv) ? texture2D(uColorMap, fgUv) : vec4(0.0);

      // Subtle warm edge accent on foreground hat/face depth planes
      float rim = smoothstep(0.62, 0.96, depth) * 0.045;
      fg.rgb += vec3(0.99, 0.82, 0.33) * rim * fg.a;

      gl_FragColor = vec4(mix(bg, fg.rgb, fg.a), 1.0);
    }
  `;

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function createTexture(gl, image) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    return tex;
  }

  async function initLuffyParallax() {
    const canvas = document.getElementById('luffy-parallax');
    if (!canvas) return;

    const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

    let colorImg;
    let depthImg;
    try {
      [colorImg, depthImg] = await Promise.all([
        loadImage('../assets/bg-removed.png'),
        loadImage('../assets/tmp6ehrbdxa.png')
      ]);
    } catch (_) {
      return;
    }

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    gl.useProgram(program);
    const aPos = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const colorTex = createTexture(gl, colorImg);
    const depthTex = createTexture(gl, depthImg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.uniform1i(gl.getUniformLocation(program, 'uColorMap'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.uniform1i(gl.getUniformLocation(program, 'uDepthMap'), 1);

    const uRes = gl.getUniformLocation(program, 'uResolution');
    const uImg = gl.getUniformLocation(program, 'uImageSize');
    const uMouse = gl.getUniformLocation(program, 'uMouse');
    const uTime = gl.getUniformLocation(program, 'uTime');

    gl.uniform2f(uImg, colorImg.naturalWidth || 860, colorImg.naturalHeight || 1529);

    // Smooth spring-damped mouse parallax across the entire popup window
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;

    window.addEventListener('pointermove', (e) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = Math.max(-1, Math.min(1, (e.clientX / w) * 2 - 1));
      targetY = Math.max(-1, Math.min(1, (e.clientY / h) * 2 - 1));
    });

    document.addEventListener('mouseleave', () => {
      targetX = 0;
      targetY = 0;
    });

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uRes, canvas.width, canvas.height);
    }

    const start = performance.now();
    function frame(now) {
      resize();
      currentX += (targetX - currentX) * 0.085;
      currentY += (targetY - currentY) * 0.085;

      gl.uniform2f(uMouse, currentX, currentY);
      gl.uniform1f(uTime, (now - start) * 0.001);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  document.addEventListener('DOMContentLoaded', initLuffyParallax);
})();
