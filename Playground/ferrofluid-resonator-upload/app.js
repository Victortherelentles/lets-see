const MAX_POINTERS = 8;
const POINTER_STRIDE = 4;
const SPECTRUM_RANGES = [
  [20, 60],
  [60, 120],
  [120, 240],
  [240, 480],
  [480, 960],
  [960, 1920],
  [1920, 3840],
  [3840, 7680],
];

const dom = {
  canvas: document.querySelector("[data-stage]"),
  form: document.querySelector("[data-link-form]"),
  input: document.querySelector("#music-link"),
  status: document.querySelector("[data-status]"),
  toggle: document.querySelector("[data-action='toggle-player']"),
  embedShell: document.querySelector("[data-embed-shell]"),
  embedContainer: document.querySelector("[data-embed-container]"),
};

const state = {
  startTime: performance.now(),
  gl: null,
  program: null,
  uniforms: null,
  viewportWidth: 1,
  viewportHeight: 1,
  animationFrame: null,
  pointerMap: new Map(),
  pointerUniforms: new Float32Array(MAX_POINTERS * POINTER_STRIDE),
  audioContext: null,
  analyser: null,
  frequencyData: null,
  waveformData: null,
  smoothedLow: 0,
  smoothedMid: 0,
  smoothedHigh: 0,
  smoothedPulse: 0,
  smoothedBands: new Float32Array(8),
  currentSourceNode: null,
  currentStream: null,
  currentStreamCleanup: null,
  currentProvider: null,
};

init();

function init() {
  bindEvents();
  initRenderer();
}

function bindEvents() {
  dom.form.addEventListener("submit", handleLinkSubmit);
  dom.toggle.addEventListener("click", togglePlayer);

  dom.canvas.addEventListener("pointerdown", handlePointerDown);
  dom.canvas.addEventListener("pointermove", handlePointerMove);
  dom.canvas.addEventListener("pointerleave", handlePointerLeave);
  dom.canvas.addEventListener("pointerup", handlePointerUp);
  dom.canvas.addEventListener("pointercancel", handlePointerUp);

  window.addEventListener("pointerup", handlePointerUp);
  window.addEventListener("pointercancel", handlePointerUp);
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("beforeunload", cleanupResources);
}

function initRenderer() {
  const gl = dom.canvas.getContext("webgl2", {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    setStatus("WebGL2 is required for this scene. Try a recent browser.");
    return;
  }

  try {
    const program = createProgram(gl, vertexShaderSource, fragmentShaderSource);
    const uniforms = {
      resolution: gl.getUniformLocation(program, "uResolution"),
      time: gl.getUniformLocation(program, "uTime"),
      pointers: gl.getUniformLocation(program, "uPointers"),
      audio: gl.getUniformLocation(program, "uAudio"),
      pulse: gl.getUniformLocation(program, "uPulse"),
      bandsA: gl.getUniformLocation(program, "uBandsA"),
      bandsB: gl.getUniformLocation(program, "uBandsB"),
    };

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.useProgram(program);

    state.gl = gl;
    state.program = program;
    state.uniforms = uniforms;

    resizeCanvas();
    renderFrame();
  } catch (error) {
    setStatus(error.message || "The ferrofluid shader failed to start.");
  }
}

async function handleLinkSubmit(event) {
  event.preventDefault();

  const rawValue = dom.input.value.trim();
  if (!rawValue) {
    setStatus("Paste a YouTube or Spotify link into the shimmer slot first.");
    return;
  }

  let parsedLink;
  try {
    parsedLink = parseMusicLink(rawValue);
  } catch (error) {
    setStatus(error.message);
    return;
  }

  renderEmbed(parsedLink);
  state.currentProvider = parsedLink.provider;
  dom.toggle.hidden = false;
  dom.toggle.textContent = "Player";
  dom.toggle.setAttribute("aria-expanded", "false");
  dom.embedShell.hidden = true;

  if (state.currentStream) {
    setStatus(`${parsedLink.provider} linked. The fluid is already listening to this tab.`);
    return;
  }

  try {
    await connectTabAudio();
    setStatus(
      parsedLink.provider === "Spotify"
        ? "Spotify linked. If playback does not start on its own, tap Player once and start it there."
        : "YouTube linked. The fluid is now listening to this tab and will react as the audio plays.",
    );
  } catch (error) {
    setStatus(
      `${parsedLink.provider} linked. Allow tab-audio sharing when prompted so the ferrofluid can hear the track.`,
    );
  }
}

function togglePlayer() {
  const nextHidden = !dom.embedShell.hidden;
  dom.embedShell.hidden = nextHidden;
  dom.toggle.textContent = nextHidden ? "Player" : "Hide";
  dom.toggle.setAttribute("aria-expanded", String(!nextHidden));
}

function renderEmbed(parsedLink) {
  const iframe = document.createElement("iframe");
  iframe.src = parsedLink.embedUrl;
  iframe.allow = "autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share";
  iframe.loading = "lazy";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.title = `${parsedLink.provider} player`;

  dom.embedContainer.replaceChildren(iframe);
}

async function connectTabAudio() {
  await ensureAudioEngine();
  disconnectAudioSource();

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("No audio track was shared. Choose a browser tab and turn on Share tab audio.");
  }

  const sourceNode = state.audioContext.createMediaStreamSource(stream);
  sourceNode.connect(state.analyser);

  state.currentSourceNode = sourceNode;
  state.currentStream = stream;
  state.currentStreamCleanup = () => {
    stream.getTracks().forEach((track) => track.stop());
  };

  stream.getTracks().forEach((track) => {
    track.addEventListener("ended", () => {
      if (state.currentStream === stream) {
        disconnectAudioSource();
        setStatus("Tab audio capture ended. Paste the link again if you want the fluid to listen.");
      }
    });
  });
}

async function ensureAudioEngine() {
  if (!navigator.mediaDevices) {
    throw new Error("This browser does not expose media device access.");
  }

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error("This browser does not support the Web Audio API.");
  }

  if (!state.audioContext) {
    state.audioContext = new AudioContextClass();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 2048;
    state.analyser.smoothingTimeConstant = 0.8;
    state.frequencyData = new Uint8Array(state.analyser.frequencyBinCount);
    state.waveformData = new Uint8Array(state.analyser.fftSize);
  }

  if (state.audioContext.state === "suspended") {
    await state.audioContext.resume();
  }
}

function disconnectAudioSource() {
  if (state.currentSourceNode) {
    safeDisconnectNode(state.currentSourceNode);
  }

  if (state.currentStreamCleanup) {
    state.currentStreamCleanup();
  }

  state.currentSourceNode = null;
  state.currentStream = null;
  state.currentStreamCleanup = null;
}

function cleanupResources() {
  if (state.animationFrame !== null) {
    window.cancelAnimationFrame(state.animationFrame);
  }

  disconnectAudioSource();
}

function handlePointerDown(event) {
  dom.canvas.setPointerCapture?.(event.pointerId);
  updatePointer(event);
}

function handlePointerMove(event) {
  if (event.pointerType === "mouse" || event.pressure > 0 || event.buttons > 0) {
    updatePointer(event);
  }
}

function handlePointerLeave(event) {
  if (event.pointerType === "mouse") {
    state.pointerMap.delete("mouse");
  }
}

function handlePointerUp(event) {
  state.pointerMap.delete(getPointerKey(event));
}

function updatePointer(event) {
  const rect = dom.canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
  const strength = clamp(
    0.35 + (event.pointerType === "mouse" ? 0.4 : Math.max(event.pressure, 0.22)),
    0.35,
    1.35,
  );

  state.pointerMap.set(getPointerKey(event), { x, y, strength });
}

function getPointerKey(event) {
  return event.pointerType === "mouse" ? "mouse" : String(event.pointerId);
}

function resizeCanvas() {
  if (!state.gl) {
    return;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = Math.max(1, Math.floor(dom.canvas.clientWidth * dpr));
  const height = Math.max(1, Math.floor(dom.canvas.clientHeight * dpr));

  if (dom.canvas.width !== width || dom.canvas.height !== height) {
    dom.canvas.width = width;
    dom.canvas.height = height;
  }

  state.viewportWidth = width;
  state.viewportHeight = height;
  state.gl.viewport(0, 0, width, height);
}

function renderFrame() {
  state.animationFrame = window.requestAnimationFrame(renderFrame);

  updatePointerUniforms();
  updateAudioData();

  state.gl.useProgram(state.program);
  state.gl.uniform2f(state.uniforms.resolution, state.viewportWidth, state.viewportHeight);
  state.gl.uniform1f(state.uniforms.time, (performance.now() - state.startTime) * 0.001);
  state.gl.uniform4fv(state.uniforms.pointers, state.pointerUniforms);
  state.gl.uniform3f(state.uniforms.audio, state.smoothedLow, state.smoothedMid, state.smoothedHigh);
  state.gl.uniform1f(state.uniforms.pulse, state.smoothedPulse);
  state.gl.uniform4f(
    state.uniforms.bandsA,
    state.smoothedBands[0],
    state.smoothedBands[1],
    state.smoothedBands[2],
    state.smoothedBands[3],
  );
  state.gl.uniform4f(
    state.uniforms.bandsB,
    state.smoothedBands[4],
    state.smoothedBands[5],
    state.smoothedBands[6],
    state.smoothedBands[7],
  );

  state.gl.drawArrays(state.gl.TRIANGLES, 0, 3);
}

function updatePointerUniforms() {
  state.pointerUniforms.fill(0);

  Array.from(state.pointerMap.values())
    .slice(0, MAX_POINTERS)
    .forEach((pointer, index) => {
      const offset = index * POINTER_STRIDE;
      state.pointerUniforms[offset] = pointer.x;
      state.pointerUniforms[offset + 1] = pointer.y;
      state.pointerUniforms[offset + 2] = pointer.strength;
      state.pointerUniforms[offset + 3] = 1;
    });
}

function updateAudioData() {
  if (!state.analyser || !state.frequencyData || !state.waveformData) {
    state.smoothedLow *= 0.97;
    state.smoothedMid *= 0.97;
    state.smoothedHigh *= 0.97;
    state.smoothedPulse *= 0.95;
    for (let index = 0; index < state.smoothedBands.length; index += 1) {
      state.smoothedBands[index] *= 0.95;
    }
    return;
  }

  state.analyser.getByteFrequencyData(state.frequencyData);
  state.analyser.getByteTimeDomainData(state.waveformData);

  const low = averageFrequencyRange(20, 180);
  const mid = averageFrequencyRange(180, 1800);
  const high = averageFrequencyRange(1800, 8000);
  const pulse = computePulse();

  state.smoothedLow = mix(state.smoothedLow, low, 0.14);
  state.smoothedMid = mix(state.smoothedMid, mid, 0.14);
  state.smoothedHigh = mix(state.smoothedHigh, high, 0.16);
  state.smoothedPulse = mix(state.smoothedPulse, pulse, 0.18);

  SPECTRUM_RANGES.forEach(([minHz, maxHz], index) => {
    state.smoothedBands[index] = mix(state.smoothedBands[index], averageFrequencyRange(minHz, maxHz), 0.18);
  });
}

function averageFrequencyRange(minHz, maxHz) {
  if (!state.audioContext || !state.frequencyData) {
    return 0;
  }

  const nyquist = state.audioContext.sampleRate * 0.5;
  const startIndex = Math.max(0, Math.floor((minHz / nyquist) * state.frequencyData.length));
  const endIndex = Math.min(state.frequencyData.length - 1, Math.ceil((maxHz / nyquist) * state.frequencyData.length));

  if (endIndex < startIndex) {
    return 0;
  }

  let total = 0;
  let count = 0;
  for (let index = startIndex; index <= endIndex; index += 1) {
    total += state.frequencyData[index];
    count += 1;
  }

  return count > 0 ? total / (count * 255) : 0;
}

function computePulse() {
  if (!state.waveformData) {
    return 0;
  }

  let total = 0;
  for (const value of state.waveformData) {
    const normalized = value / 128 - 1;
    total += normalized * normalized;
  }

  return Math.sqrt(total / state.waveformData.length);
}

function parseMusicLink(rawValue) {
  const normalizedValue = /^https?:\/\//i.test(rawValue) ? rawValue : `https://${rawValue}`;

  let url;
  try {
    url = new URL(normalizedValue);
  } catch (error) {
    throw new Error("That link could not be parsed. Paste a full Spotify or YouTube URL.");
  }

  const host = url.hostname.replace(/^www\./i, "").toLowerCase();

  if (host === "youtu.be" || host.endsWith("youtube.com")) {
    const videoId = extractYouTubeId(url);
    if (!videoId) {
      throw new Error("That YouTube link is missing a playable video id.");
    }

    return {
      provider: "YouTube",
      embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0&modestbranding=1`,
    };
  }

  if (host.endsWith("spotify.com")) {
    const segments = url.pathname.split("/").filter(Boolean);
    const itemType = segments[0];
    const itemId = segments[1];

    if (!itemType || !itemId || !["track", "album", "playlist", "artist"].includes(itemType)) {
      throw new Error("Use a Spotify track, album, playlist, or artist link.");
    }

    return {
      provider: "Spotify",
      embedUrl: `https://open.spotify.com/embed/${itemType}/${itemId}?utm_source=generator&theme=0`,
    };
  }

  throw new Error("This version supports YouTube and Spotify links.");
}

function extractYouTubeId(url) {
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();

  if (host === "youtu.be") {
    return url.pathname.split("/").filter(Boolean)[0] ?? null;
  }

  if (url.searchParams.get("v")) {
    return url.searchParams.get("v");
  }

  const segments = url.pathname.split("/").filter(Boolean);
  const embedIndex = segments.findIndex((segment) => segment === "embed" || segment === "shorts" || segment === "live");
  if (embedIndex >= 0) {
    return segments[embedIndex + 1] ?? null;
  }

  return null;
}

function setStatus(message) {
  dom.status.textContent = message;
}

function mix(from, to, amount) {
  return from + (to - from) * amount;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeDisconnectNode(node) {
  try {
    node.disconnect();
  } catch (error) {
    // Ignore stale graph disconnects.
  }
}

function createProgram(gl, vertexSource, fragmentSource) {
  const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    throw new Error(`Shader link failed: ${message}`);
  }

  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  return program;
}

function createShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${message}`);
  }

  return shader;
}

const vertexShaderSource = `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = position * 0.5;
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`;

const fragmentShaderSource = `#version 300 es
precision highp float;

out vec4 outColor;
in vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform vec4 uPointers[8];
uniform vec3 uAudio;
uniform float uPulse;
uniform vec4 uBandsA;
uniform vec4 uBandsB;

const float ISO = 6.0;

mat2 rot(float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return mat2(c, -s, s, c);
}

float bandValue(int index) {
  if (index == 0) return uBandsA.x;
  if (index == 1) return uBandsA.y;
  if (index == 2) return uBandsA.z;
  if (index == 3) return uBandsA.w;
  if (index == 4) return uBandsB.x;
  if (index == 5) return uBandsB.y;
  if (index == 6) return uBandsB.z;
  return uBandsB.w;
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));

  float x00 = mix(n000, n100, f.x);
  float x10 = mix(n010, n110, f.x);
  float x01 = mix(n001, n101, f.x);
  float x11 = mix(n011, n111, f.x);
  float y0 = mix(x00, x10, f.y);
  float y1 = mix(x01, x11, f.y);
  return mix(y0, y1, f.z);
}

float fbm(vec3 p) {
  float value = 0.0;
  float amplitude = 0.5;

  for (int i = 0; i < 4; i++) {
    value += amplitude * noise3(p);
    p *= 2.02;
    amplitude *= 0.5;
  }

  return value;
}

float idleBreath() {
  return 0.48 + 0.16 * sin(uTime * 0.42) + 0.08 * sin(uTime * 1.34);
}

vec3 pointerBlob(int index) {
  vec4 pointer = uPointers[index];
  float active = pointer.w;
  vec3 target = vec3(pointer.x * 1.72, pointer.y * 1.16, 0.42 * sin(uTime * 1.65 + float(index) * 1.18));
  return mix(vec3(5.0), target, active);
}

vec3 blobCenter(int index) {
  float fi = float(index);
  float band = bandValue(index);
  float breath = idleBreath();
  float phase = uTime * (0.18 + band * 0.28 + breath * 0.06);

  vec3 center = vec3(
    sin(fi * 1.79 + phase),
    0.58 * cos(fi * 1.43 - phase * 0.92),
    0.76 * sin(fi * 1.17 + phase * 0.83)
  );

  center *= vec3(0.92, 0.68, 0.86) * (0.8 + breath * 0.18 + uAudio.x * 0.2);
  center += vec3(
    0.18 * sin(uTime * 0.82 + fi * 1.1),
    0.1 * cos(uTime * 1.08 + fi * 0.7),
    0.18 * cos(uTime * 0.74 - fi * 0.9)
  );

  for (int i = 0; i < 8; i++) {
    vec4 pointer = uPointers[i];
    if (pointer.w > 0.5) {
      vec3 magnet = pointerBlob(i);
      float influence = exp(-dot(center.xy - magnet.xy, center.xy - magnet.xy) * 0.85);
      center += (magnet - center) * influence * pointer.z * (0.16 + uAudio.x * 0.24 + breath * 0.05);
    }
  }

  return center;
}

float ferroField(vec3 p) {
  float breath = idleBreath();
  vec3 q = p;

  q += 0.22 * vec3(
    sin(p.y * 3.4 + uTime * 1.3),
    sin(p.z * 3.1 - uTime * 1.1),
    sin(p.x * 3.6 + uTime * 0.9)
  ) * (0.52 + breath * 0.35 + uAudio.x * 0.4 + uPulse * 0.45);

  q += (fbm(p * 1.42 + vec3(0.0, uTime * 0.15, uTime * 0.32)) - 0.5) * 0.36 * (0.7 + breath * 0.4 + uAudio.y * 0.7);

  float density = 1.9 / (dot(q, q) + 0.4);

  for (int i = 0; i < 8; i++) {
    vec3 center = blobCenter(i);
    float radius = 0.31 + idleBreath() * 0.06 + bandValue(i) * 0.3 + uPulse * 0.13;
    vec3 delta = q - center;
    density += (radius * radius) / (dot(delta, delta) + 0.09);
  }

  for (int i = 0; i < 8; i++) {
    vec4 pointer = uPointers[i];
    if (pointer.w > 0.5) {
      vec3 magnet = pointerBlob(i);
      vec3 delta = q - magnet;
      density += pointer.z * (0.85 + uAudio.x * 0.4) / (dot(delta, delta) + 0.14);
    }
  }

  return density;
}

vec3 ferroNormal(vec3 p) {
  vec2 e = vec2(0.01, 0.0);
  return normalize(vec3(
    ferroField(p + e.xyy) - ferroField(p - e.xyy),
    ferroField(p + e.yxy) - ferroField(p - e.yxy),
    ferroField(p + e.yyx) - ferroField(p - e.yyx)
  ));
}

float causticPool(vec2 xz) {
  float pool = 0.0;

  for (int i = 0; i < 5; i++) {
    vec3 center = blobCenter(i);
    vec2 delta = xz - center.xz * 0.8;
    float ripple = 0.5 + 0.5 * sin(delta.x * 12.0 + delta.y * 9.0 - uTime * 2.4 + float(i));
    pool += exp(-dot(delta, delta) * 4.4) * ripple * (0.55 + bandValue(i) * 1.4);
  }

  return pool * (0.12 + idleBreath() * 0.24 + uPulse * 0.28 + uAudio.y * 0.12);
}

vec3 backgroundScene(vec3 ro, vec3 rd) {
  float breath = idleBreath();
  vec3 color = vec3(0.0014, 0.0016, 0.0022);

  float halo = pow(max(0.0, 1.0 - length(rd.xy - vec2(0.0, 0.02)) * 1.25), 7.0);
  color += halo * vec3(0.008, 0.013, 0.02) * (0.38 + breath * 0.4);

  if (rd.y < -0.02) {
    float t = (-1.45 - ro.y) / rd.y;
    if (t > 0.0) {
      vec3 position = ro + rd * t;
      float fade = exp(-0.05 * t * t);
      float pool = causticPool(position.xz);
      color += pool * fade * vec3(0.08, 0.32, 0.74);
    }
  }

  return color;
}

float marchFluid(vec3 ro, vec3 rd, out vec3 hitPosition) {
  float t = 0.0;

  for (int i = 0; i < 92; i++) {
    vec3 position = ro + rd * t;
    float density = ferroField(position);
    if (density > ISO) {
      float back = t - 0.07;
      float front = t;
      for (int j = 0; j < 6; j++) {
        float middle = 0.5 * (back + front);
        float sampleDensity = ferroField(ro + rd * middle);
        if (sampleDensity > ISO) {
          front = middle;
        } else {
          back = middle;
        }
      }
      hitPosition = ro + rd * front;
      return front;
    }

    float stepSize = clamp(0.028 + t * 0.014 - density * 0.01, 0.02, 0.08);
    t += stepSize;
    if (t > 8.2) {
      break;
    }
  }

  hitPosition = ro + rd * t;
  return -1.0;
}

float fluidThickness(vec3 start, vec3 direction) {
  float depth = 0.0;

  for (int i = 0; i < 22; i++) {
    depth += 0.05;
    if (ferroField(start + direction * depth) < ISO) {
      return depth;
    }
  }

  return 1.0;
}

vec3 refractedScene(vec3 position, vec3 rd, vec3 normal) {
  vec3 refractR = refract(rd, normal, 1.0 / 1.04);
  vec3 refractG = refract(rd, normal, 1.0 / 1.07);
  vec3 refractB = refract(rd, normal, 1.0 / 1.1);

  if (length(refractR) < 0.0001) refractR = reflect(rd, normal);
  if (length(refractG) < 0.0001) refractG = reflect(rd, normal);
  if (length(refractB) < 0.0001) refractB = reflect(rd, normal);

  vec3 color;
  color.r = backgroundScene(position + refractR * 0.04, refractR).r;
  color.g = backgroundScene(position + refractG * 0.04, refractG).g;
  color.b = backgroundScene(position + refractB * 0.04, refractB).b;
  return color;
}

void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  uv.x *= uResolution.x / max(uResolution.y, 1.0);

  vec3 ro = vec3(0.0, 0.04, 4.5);
  vec3 rd = normalize(vec3(uv, -2.45));

  float drift = sin(uTime * 0.22) * 0.14;
  ro.xz *= rot(drift);
  rd.xz *= rot(drift);
  ro.yz *= rot(-0.18);
  rd.yz *= rot(-0.18);

  vec3 hitPosition;
  float hitDistance = marchFluid(ro, rd, hitPosition);
  vec3 color = backgroundScene(ro, rd);

  if (hitDistance > 0.0) {
    vec3 normal = ferroNormal(hitPosition);
    vec3 lightDir = normalize(vec3(-0.42, 0.84, 0.44));
    float diffuse = max(dot(normal, lightDir), 0.0);
    float fresnel = pow(1.0 - max(dot(normal, -rd), 0.0), 5.0);
    float rim = pow(1.0 - max(dot(normal, -rd), 0.0), 2.9);
    float thickness = fluidThickness(hitPosition + rd * 0.02, rd);

    vec3 refracted = refractedScene(hitPosition, rd, normal);
    vec3 reflected = backgroundScene(hitPosition + normal * 0.04, reflect(rd, normal));
    vec3 tint = mix(vec3(0.05, 0.09, 0.13), vec3(0.15, 0.84, 1.0), 0.28 + uAudio.y * 0.5 + idleBreath() * 0.08);

    vec3 specular = pow(max(dot(reflect(-lightDir, normal), -rd), 0.0), 48.0) * vec3(0.92, 0.98, 1.0);
    specular *= 0.34 + uAudio.z * 0.75 + uPulse * 0.4 + idleBreath() * 0.08;

    color = mix(refracted, reflected, 0.12 + fresnel * 0.72);
    color += tint * (0.08 + diffuse * 0.16 + thickness * 0.18);
    color += tint * rim * (0.28 + uPulse * 0.45 + idleBreath() * 0.12);
    color += specular;
  }

  color = pow(color, vec3(0.92));
  outColor = vec4(color, 1.0);
}
`;
