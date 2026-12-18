// Source of fig-gl.js. Build: npx esbuild fig-gl.src.js --bundle --format=esm --minify --legal-comments=none --outfile=fig-gl.js (three@0.187)
// Natali's glass figure from her Spline scene «3D Concrete Shape», drawn with three.js instead of the Spline runtime.
// Shape, title glyphs, camera, matcap and the glass shader are taken from her scene file (uspet-hero.splinecode):
// material «Glass Roughness 02» = Glass (thickness 60, IOR 1.08, roughness 3) → Fresnel (black, overlay, 60%) → Matcap (screen).
// Event «Follow»: the figure moves to the cursor, 1/10 of the way per frame; when the cursor leaves it goes back home.
import {
  WebGLRenderer, Scene, OrthographicCamera, Mesh, Group, BufferGeometry, BufferAttribute, ShaderMaterial,
  MeshBasicMaterial, WebGLRenderTarget, TextureLoader, Matrix4, Color, LinearMipmapLinearFilter, LinearFilter,
  SRGBColorSpace, Vector2
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const BASE = new URL('.', import.meta.url).href;
const Z0 = 0.1285121565651032;            // her camera zoom; the one-line title is 415 css px wide at it
const TEXT_SCALE = 2.3087424994099237;
const FIG_MATRIX = [1.7818978370121619, 1.4426556495218787, 1.045898933191553, 0, -1.781897837012162, 1.4426556495218785, 1.0458989331915531, 0, 2.0983082670282945e-16, -1.4791244561910455, 2.040223185388008, 0, 3.538590911834063, -6.104404391093299, 9.892362201986277, 1];
const PINK = '#ff99d3';                   // her title colour as it renders in the scene (lit #ff7eb9)

const VERT = /* glsl */`
varying vec3 vN; varying vec3 vViewPos; varying vec3 vWPos; varying vec3 vWN;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vec3 tn = normalMatrix * normal;
  vN = tn;
  vWN = normalize((vec4(tn, 0.0) * viewMatrix).xyz);
  vec4 mv = viewMatrix * wp;
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */`
uniform mat4 modelMatrix; uniform mat4 projectionMatrix;
uniform sampler2D tBack;    // the title behind the glass, rendered once into a mipmapped target
uniform sampler2D tMatcap;
uniform vec2 uRes;          // drawing buffer size, px
uniform float uLod, uSpread, uThick, uIor, uGain;
varying vec3 vN; varying vec3 vViewPos; varying vec3 vWPos; varying vec3 vWN;
const int TAPS = 12;
vec2 vogel(int i, float a){ float r = sqrt(float(i) + 0.5) / sqrt(float(TAPS)); float t = float(i) * 2.399963 + a; return vec2(cos(t), sin(t)) * r; }
void main(){
  vec3 normal = normalize(vN);
  vec3 fn = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
  if (dot(normal, fn) < 0.0) normal *= -1.0;
  vec3 fwd = normalize(vec3(-viewMatrix[0][2], -viewMatrix[1][2], -viewMatrix[2][2]));
  // Glass: ray through the body (thickness x object scale), then the title behind it, blurred by the roughness
  vec3 sc = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  vec3 ray = refract(fwd, normalize(vWN), 1.0 / uIor) * uThick * sc;
  vec4 ndc = projectionMatrix * viewMatrix * vec4(vWPos + ray, 1.0);
  vec2 uv = ndc.xy / ndc.w * 0.5 + 0.5;
  float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  vec3 col = vec3(0.0);
  for (int i = 0; i < TAPS; i++) col += textureLod(tBack, uv + vogel(i, a) * uSpread / uRes, uLod).rgb;
  col /= float(TAPS);
  // Fresnel: black, overlay, 60%
  float f = clamp(0.14 + pow(abs(1.0 + dot(fwd, normalize(vWN))), 2.0), 0.0, 1.0) * 0.6;
  vec3 ov = mix(2.0 * col - 1.0, vec3(0.0), step(col, vec3(0.5)));
  col = clamp(mix(col, ov, f), 0.0, 1.0);
  // Matcap, screen
  vec3 vd = normalize(vViewPos);
  vec3 x = normalize(vec3(vd.z, 0.0, -vd.x));
  vec3 y = cross(vd, x);
  vec3 m = texture2D(tMatcap, vec2(dot(x, normal), dot(y, normal)) * 0.495 + 0.5).rgb;
  col = 1.0 - (1.0 - col) * (1.0 - m);
  gl_FragColor = vec4(col * uGain, 1.0);
  #include <colorspace_fragment>
}`;

async function loadFigure() {
  const buf = await (await fetch(BASE + 'fig.bin')).arrayBuffer();
  const hl = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  let off = 4 + hl; off += (4 - off % 4) % 4;
  await MeshoptDecoder.ready;
  const vb = new Uint8Array(head.nv * 12);
  MeshoptDecoder.decodeVertexBuffer(vb, head.nv, 12, new Uint8Array(buf, off, head.vb));
  const ib = new Uint16Array(head.ni);
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ib.buffer), head.ni, 2, new Uint8Array(buf, off + head.vb, head.ib));
  const q = new Int16Array(vb.buffer), pos = new Float32Array(head.nv * 3), nor = new Float32Array(head.nv * 3);
  for (let i = 0; i < head.nv; i++) for (let k = 0; k < 3; k++) {
    pos[i * 3 + k] = q[i * 6 + k] / 32767 * head.half + head.ctr[k];
    nor[i * 3 + k] = q[i * 6 + 3 + k] / 32767;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setIndex(new BufferAttribute(ib, 1));
  return g;
}

function textGeometry(d) {
  const p = d.p, pos = new Float32Array(p.length / 2 * 3);
  for (let i = 0, j = 0; i < p.length; i += 2, j += 3) { pos[j] = p[i]; pos[j + 1] = p[i + 1]; }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(d.i);
  return g;
}

export async function start(canvas, opt = {}) {
  const lite = matchMedia('(max-width: 900px), (pointer: coarse)').matches;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  const dpr = () => Math.min(devicePixelRatio || 1, lite ? 1.5 : 2);

  const [figGeo, texts, matcap] = await Promise.all([
    loadFigure(),
    fetch(BASE + 'text.json').then(r => r.json()),
    new TextureLoader().loadAsync(BASE + 'matcap.webp')
  ]);
  matcap.colorSpace = SRGBColorSpace;

  const cam = new OrthographicCamera(-1, 1, 1, -1, -100000, 100000);
  cam.position.set(0, 0, 1000);

  // the title: drawn on screen and, once per resize, into the target the glass looks through
  const textMat = new MeshBasicMaterial({ color: new Color(PINK) });
  const geoOne = textGeometry(texts.one), geoTwo = textGeometry(texts.two);
  const title = new Mesh(geoOne, textMat);
  title.scale.setScalar(TEXT_SCALE);
  const back = new Scene(); back.add(title);

  const rt = new WebGLRenderTarget(2, 2, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, samples: 0 });
  const mat = new ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      tBack: { value: rt.texture }, tMatcap: { value: matcap }, uRes: { value: new Vector2(1, 1) },
      uLod: { value: 1.0 }, uSpread: { value: 3 }, uThick: { value: 60 }, uIor: { value: 1.08 }, uGain: { value: 1 }
    }
  });
  const fig = new Mesh(figGeo, mat);
  fig.matrixAutoUpdate = false;
  fig.matrix.fromArray(FIG_MATRIX);
  // on an upright phone the figure is drawn larger, so the first screen is filled top to bottom
  const big = new Group(); big.add(fig);
  const follow = new Group(); follow.add(big);
  const figH = 1577;   // the figure's height on screen in world units (measured from its vertices)
  const front = new Scene(); front.add(follow);

  // size: the same rules the page used for her Spline scene
  // opt.room() → {dy, h}: on a phone the figure and title sit in the free space between the numbers and the caption,
  // dy px below the canvas centre and h px tall; the canvas itself covers the whole first screen, so nothing is cut off
  let W = 0, H = 0, Hf = 0, offY = 0, upright = false, dirtyBack = true, cL = 0, cT = 0;
  function resize() {
    W = canvas.clientWidth; H = canvas.clientHeight; if (!W || !H) return;
    // where the canvas sits on the page, kept so scrolling never has to measure it
    const cr = canvas.getBoundingClientRect(); cL = cr.left + scrollX; cT = cr.top + scrollY;
    upright = innerWidth <= 900 && innerHeight > innerWidth * 1.15;
    const rm = upright && opt.room ? opt.room() : null;
    Hf = rm && rm.h > 0 ? rm.h : H; offY = rm ? rm.dy : 0;
    title.geometry = upright ? geoTwo : geoOne;
    cam.left = -W / 2; cam.right = W / 2; cam.top = H / 2; cam.bottom = -H / 2;
    cam.zoom = opt.zoom ? opt.zoom : upright ? Z0 * Math.min(W * .88 / 260, Hf * .5 / 178) : Z0 * Math.min(W * (W <= 900 ? .88 : .57), H * 1.1) / 415;
    cam.updateProjectionMatrix();
    // larger on screen, not deeper: the title keeps cutting through the glass the same way
    // opt.scale (phone variants page): the figure smaller or larger than that, the title stays as it is
    const k = upright && !opt.zoom ? Math.max(1, Math.min(1.35, Hf * .5 / (figH * cam.zoom))) * (opt.scale || 1) : 1;
    cam.position.y = offY / cam.zoom;
    big.scale.set(k, k, 1);
    const r = dpr();
    renderer.setPixelRatio(r); renderer.setSize(W, H, false);
    // her scene renders what is behind the glass at half size; the blur below is in those pixels
    rt.setSize(Math.max(2, Math.round(W * r / 2)), Math.max(2, Math.round(H * r / 2)));
    mat.uniforms.uRes.value.set(W * r, H * r);
    mat.uniforms.uSpread.value = 3 * r;
    dirtyBack = true; want();
  }

  // Follow: target = cursor on the screen plane; 1/10 of the way per 60 Hz frame, back home at 1/9.9 when the cursor leaves
  const tgt = [0, 0]; let damp = 10, home = true, last = 0, raf = 0, running = true, cur = null;
  // the cursor counts only while it is over the first screen: once the page scrolls the hero away under a cursor
  // that stands still, the figure goes home instead of chasing a point below the hero (where it was cut off)
  function aim(cx, cy) {
    const x = cx - (cL - scrollX), y = cy - (cT - scrollY);
    if (x < 0 || y < 0 || x > W || y > H) { if (!home) leave(); return; }
    tgt[0] = (x - W / 2) / cam.zoom; tgt[1] = -(y - H / 2 - offY) / cam.zoom;
    damp = 10; home = false; want();
  }
  function leave() { tgt[0] = tgt[1] = 0; damp = 80 / 9 + 1; home = true; want(); }
  // opt.touch: behave as on a phone (the variants page shows phones in frames on a computer)
  const coarse = !!opt.touch || matchMedia('(hover: none), (pointer: coarse)').matches;
  addEventListener('pointermove', e => { if (!opt.touch && (e.pointerType === 'mouse' || !coarse)) { cur = [e.clientX, e.clientY]; aim(e.clientX, e.clientY); } }, { passive: true });
  // scrolling with the wheel moves the page under a resting cursor and sends no pointermove: aim again from where it stands
  addEventListener('scroll', () => { if (cur && !coarse) aim(cur[0], cur[1]); }, { passive: true });
  // her scene returns the figure when the cursor leaves the canvas (not when it passes over the captions on top of it)
  canvas.addEventListener('pointerleave', e => { const r = canvas.getBoundingClientRect();
    if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) leave(); });
  document.documentElement.addEventListener('pointerleave', () => { cur = null; leave(); });
  let touched = -1e9;
  addEventListener('pointerdown', e => { if (coarse && motion !== 'tilt') { touched = performance.now(); aim(e.clientX, e.clientY); } }, { passive: true });
  // no cursor on a phone: a slow invisible one circles the screen (as before), a touch takes over for 4 s.
  // opt.motion picks another way for phones (variants page): 'tilt' follows how the phone is tilted (gyroscope),
  // 'finger' follows the finger while it is on the screen, also during scrolling, 'scroll' turns and lifts the figure
  // as the first screen scrolls away; opt.amp is how far the invisible cursor goes (1 = as before)
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motion = opt.still || calm ? 'none' : coarse ? (opt.motion || 'wander') : 'mouse';
  const amp = opt.amp || 1;
  let wander = motion === 'wander' || motion === 'tilt' || (motion === 'finger' && opt.drift !== false) || motion === 'scroll';
  const wx = motion === 'wander' ? .26 * amp : .1 * amp, wy = motion === 'wander' ? .22 * amp : .08 * amp;
  let tiltOn = false, tb = null, tx = 0, ty = 0, sp = 0;
  function onTilt(e) {
    if (e.gamma == null) return;
    if (!tiltOn) { tiltOn = true; touched = -1e9; }
    // her Follow at the cursor, with the phone as the cursor: 20 degrees of tilt reach the edge of the screen;
    // the rest angle is where the phone was held at first and drifts slowly to how it is held now
    const b = Math.max(-80, Math.min(80, e.beta)), g = Math.max(-60, Math.min(60, e.gamma));
    if (tb == null) tb = [b, g]; tb[0] += (b - tb[0]) * .01; tb[1] += (g - tb[1]) * .01;
    tx = Math.max(-1, Math.min(1, (g - tb[1]) / 20)); ty = Math.max(-1, Math.min(1, (b - tb[0]) / 20));
    want();
  }
  function tilt() {
    const D = window.DeviceOrientationEvent; if (!D) return Promise.resolve(false);
    // a fresh listener after the permission: Safari does not start sending to one that was added before it
    const go = () => { removeEventListener('deviceorientation', tiltL); tiltL = e => onTilt(e); addEventListener('deviceorientation', tiltL, { passive: true }); return true; };
    // iPhone asks once, and only from a tap
    if (typeof D.requestPermission === 'function') return D.requestPermission().then(r => r === 'granted' && go()).catch(() => false);
    return Promise.resolve(go());
  }
  // Android gives the gyroscope at once; an iPhone sends nothing until tilt() is called from a tap
  let tiltL = null;
  if (motion === 'tilt' && typeof (window.DeviceOrientationEvent || {}).requestPermission !== 'function') tilt();
  if (motion === 'finger') {
    const fin = e => { const t = e.touches[0]; if (t) { touched = performance.now() + 6e4; aim(t.clientX, t.clientY); } };
    addEventListener('touchstart', fin, { passive: true }); addEventListener('touchmove', fin, { passive: true });
    addEventListener('touchend', e => { if (!e.touches.length) { touched = performance.now() - 2500; leave(); } }, { passive: true });
    if (opt.touch) {   // a mouse held down stands for the finger
      addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && e.buttons) { touched = performance.now() + 6e4; aim(e.clientX, e.clientY); } }, { passive: true });
      addEventListener('pointerup', e => { if (e.pointerType === 'mouse') { touched = performance.now() - 2500; leave(); } });
    }
  }
  if (motion === 'scroll') addEventListener('scroll', () => { sp = Math.min(1, scrollY / Math.max(1, H)); want(); }, { passive: true });

  function frame(now) {
    raf = 0; if (!running) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60; last = now;
    if (tiltOn && now - touched > 4000) {
      tgt[0] = W * .34 * tx / cam.zoom; tgt[1] = -Hf * .3 * ty / cam.zoom; damp = 10;
    } else if (wander && now - touched > 4000) {
      const t = now / 1000;
      tgt[0] = W * wx * Math.sin(t * .45) / cam.zoom; tgt[1] = -Hf * wy * Math.sin(t * .7 + 1) / cam.zoom; damp = 10;
      if (motion === 'scroll') { tgt[0] *= 1 - sp; tgt[1] = tgt[1] * (1 - sp) + H * .35 * sp / cam.zoom; }
    }
    if (opt.room && upright) {
      // phone page: the figure stays inside the free space between the numbers and the caption, never under them;
      // at the sides it may leave the screen by a third of its width at most
      const half = figH * big.scale.x / 2, mx = Math.max(0, W / 2 / cam.zoom - half * .67), my = Math.max(0, (Hf / 2 - 16) / cam.zoom - half);
      tgt[0] = Math.max(-mx, Math.min(mx, tgt[0])); tgt[1] = Math.max(-my, Math.min(my, tgt[1]));
    } else if (!opt.zoom) {
      // computer: the figure follows the cursor but stays whole inside the first screen (the hero clips anything past
      // its bottom edge, which looked like the figure sliding under the next block); sideways it may leave by a third
      const half = figH * big.scale.x / 2, mx = Math.max(0, W / 2 / cam.zoom - half * .67), my = Math.max(0, (H / 2 - 12) / cam.zoom - half);
      tgt[0] = Math.max(-mx, Math.min(mx, tgt[0])); tgt[1] = Math.max(-my, Math.min(my, tgt[1]));
    }
    const k = 1 - Math.pow(1 - 1 / damp, dt * 60);
    const p = follow.position;
    p.x += (tgt[0] - p.x) * k; p.y += (tgt[1] - p.y) * k;
    let moving = Math.abs(tgt[0] - p.x) + Math.abs(tgt[1] - p.y) > 0.5 / cam.zoom;
    if (motion === 'scroll') {
      // the figure turns a quarter as the first screen leaves
      const r = sp * Math.PI / 2; follow.rotation.z += (r - follow.rotation.z) * k;
      if (Math.abs(r - follow.rotation.z) > 1e-3) moving = true;
    }
    if (!moving) { p.x = tgt[0]; p.y = tgt[1]; }
    draw();
    if (moving || wander || tiltOn) want(); else last = 0;
  }
  function want() { if (!raf && running) raf = requestAnimationFrame(frame); }
  function draw() {
    if (dirtyBack) { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(back, cam); renderer.setRenderTarget(null); dirtyBack = false; }
    renderer.autoClear = false; renderer.clear();
    renderer.render(back, cam); renderer.render(front, cam);
    renderer.autoClear = true;
  }

  new ResizeObserver(resize).observe(canvas);
  resize();
  draw();
  return {
    shift: () => [follow.position.x * cam.zoom, -follow.position.y * cam.zoom],
    play() { if (!running) { running = true; last = 0; want(); } },
    stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
    set(k, v) { if (k in mat.uniforms) { mat.uniforms[k].value = v; want(); } },
    aim, leave, renderer, draw, tilt, resize, motion, tilting: () => tiltOn
  };
}
