// WebGL2 renderer. Two passes:
//   1. the website: textured polygons, crisp, at full resolution
//   2. the magic: particles splatted into a tiny buffer, then thresholded into
//      a pixel-art palette and scaled up without filtering
export const PX = 3; // size of a magic pixel in CSS pixels
const STRIDE = 10, UNITS = 7;

const VS = `#version 300 es
layout(location=0) in vec2 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aMisc;
layout(location=3) in float aHeat; layout(location=4) in vec4 aCol;
uniform vec2 uView, uOff; uniform vec4 uShock[4];
out vec2 vUV; flat out int vTex; out float vE; out float vCrack; out float vBurn; out float vHeat; out vec4 vCol;
void main(){
  vec2 p = aPos;
  for (int i=0;i<4;i++){ vec4 s=uShock[i]; if(s.w==0.) continue; vec2 d=p-s.xy; float l=length(d)+.001; float q=(l-s.z)/44.; p += d/l*exp(-q*q)*s.w; }
  p = (p-uOff)/uView*2.-1.;
  gl_Position = vec4(p.x,-p.y,0.,1.);
  vUV=aUV; vTex=int(aMisc.x); vE=aMisc.y; vCrack=aMisc.z; vBurn=aMisc.w; vHeat=aHeat; vCol=aCol;
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vUV; flat in int vTex; in float vE; in float vCrack; in float vBurn; in float vHeat; in vec4 vCol;
uniform sampler2D uT0,uT1,uT2,uT3,uT4,uT5,uT6; uniform float uTime;
out vec4 o;
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec4 t = vec4(1.);
  if(vTex==0) t=texture(uT0,vUV); else if(vTex==1) t=texture(uT1,vUV); else if(vTex==2) t=texture(uT2,vUV);
  else if(vTex==3) t=texture(uT3,vUV); else if(vTex==4) t=texture(uT4,vUV); else if(vTex==5) t=texture(uT5,vUV); else if(vTex==6) t=texture(uT6,vUV);
  else if(vTex==-2){ float r=clamp(1.-length(vUV),0.,1.); o=vCol*r*r; return; }
  vec4 c = t*vCol;
  float d = vE/max(fwidth(vE),1e-5);
  float edge = vCrack*(1.-smoothstep(.4,1.8,d));
  c.rgb = mix(c.rgb, c.rgb*.52, edge*.85);
  if(vBurn>.01){
    vec2 q=vUV*2048.;
    float k=n(q*.045)*.55+n(q*.13)*.3+n(q*.4)*.15;
    float b=smoothstep(.25,.75,vBurn*1.35-k*.62);
    float age=max(uTime-vHeat,0.);
    float glow=exp(-age*.75)*(.82+.18*sin(uTime*17.+q.x*.05+q.y*.07));
    vec3 ch=mix(vec3(.13,.085,.10),vec3(.055,.04,.06),b);
    c.rgb=mix(c.rgb,ch*c.a,b*.93);
    float rim=4.*b*(1.-b)+(vCrack>.05?1.-smoothstep(1.,9.,d):0.)*b;
    c.rgb+=vec3(1.,.36,.06)*clamp(rim,0.,1.)*glow*c.a;
    c.rgb+=vec3(1.,.72,.25)*pow(clamp(rim,0.,1.),4.)*glow*c.a*.7;
    c.rgb=min(c.rgb,vec3(c.a));
  }
  o=c;
}`;

const BVS = `#version 300 es
layout(location=0) in vec2 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec4 aCh;
uniform vec2 uOrg, uSize; out vec2 vUV; out vec4 vCh;
void main(){ vec2 p=(aPos-uOrg)/uSize*2.-1.; gl_Position=vec4(p,0.,1.); vUV=aUV; vCh=aCh; }`;
const BFS = `#version 300 es
precision highp float; in vec2 vUV; in vec4 vCh; out vec4 o;
void main(){ float f=max(0.,1.-dot(vUV,vUV)); o=vCh*f; }`;

const CVS = `#version 300 es
uniform vec2 uView,uOff,uOrg,uSize; out vec2 vP;
void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1); vP=q*uSize; vec2 p=(uOrg+q*uSize-uOff)/uView*2.-1.; gl_Position=vec4(p.x,-p.y,0.,1.); }`;
const CFS = `#version 300 es
precision highp float; in vec2 vP; uniform sampler2D uFx; uniform float uPx; uniform vec2 uOrg; out vec4 o;
float bayer(ivec2 p){ int x=p.x&3,y=p.y&3; int m[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[y*4+x])+.5)/16.; }
void main(){
  ivec2 t=ivec2(vP/uPx); vec4 f=texelFetch(uFx,t,0);
  float d=(bayer(t+ivec2(uOrg/uPx))-.5);
  float heat=f.r+d*.09, smoke=f.g+d*.20, magic=f.b+d*.10, dust=f.a+d*.26;
  vec3 c; float a=0.;
  if(dust>.30){ c=dust>.62?vec3(.80,.82,.80):vec3(.72,.75,.74); a=dust>.62?.92:.62; }
  if(smoke>.24){ c=smoke>.72?vec3(.17,.13,.20):smoke>.46?vec3(.27,.22,.30):vec3(.42,.37,.44); a=smoke>.46?.94:.66; }
  if(magic>.16){ c=magic>.68?vec3(1.,.97,1.):magic>.40?vec3(.79,.62,1.):vec3(.49,.27,.93); a=1.; }
  if(heat>.13){ c=heat>.86?vec3(1.,.98,.86):heat>.62?vec3(1.,.86,.34):heat>.40?vec3(1.,.60,.13):heat>.23?vec3(.94,.30,.10):vec3(.62,.12,.16); a=1.; }
  if(a==0.) discard;
  o=vec4(c*a,a);
}`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const prog = (v, f) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
        const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        gl.attachShader(p, sh);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace('[0]', '')] = gl.getUniformLocation(p, a.name); }
      return { p, u };
    };
    this.site = prog(VS, FS); this.blob = prog(BVS, BFS); this.comp = prog(CVS, CFS);
    gl.useProgram(this.site.p);
    for (let i = 0; i < UNITS; i++) gl.uniform1i(this.site.u['uT' + i], i);

    this.buf = new ArrayBuffer(1 << 22); this.f = new Float32Array(this.buf); this.u = new Uint32Array(this.buf); this.n = 0;
    this.vao = gl.createVertexArray(); this.vbo = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const B = STRIDE * 4;
    [[0, 2, 0], [1, 2, 8], [2, 4, 16], [3, 1, 32]].forEach(([l, s, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, B, o); });
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, B, 36);

    this.fb = new Float32Array(1 << 17); this.fn = 0;
    this.fvao = gl.createVertexArray(); this.fvbo = gl.createBuffer();
    gl.bindVertexArray(this.fvao); gl.bindBuffer(gl.ARRAY_BUFFER, this.fvbo);
    [[0, 2, 0], [1, 2, 8], [2, 4, 16]].forEach(([l, s, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, 32, o); });
    this.evao = gl.createVertexArray();

    this.fxTex = this.texture(gl.NEAREST); this.fbo = gl.createFramebuffer();
    this.wizTex = this.texture(gl.NEAREST);
    this.blank = this.texture(gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.atlas = [];
    this.shocks = [];
    gl.enable(gl.BLEND);
  }
  texture(filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  setAtlas(pages) {
    const gl = this.gl;
    this.atlas.forEach(t => gl.deleteTexture(t));
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.atlas = pages.slice(0, UNITS - 1).map(c => {
      const t = this.texture(gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      return t;
    });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
  setWizard(pixels, w, h) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.wizTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }
  resize(w, h, dpr) {
    const gl = this.gl;
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.fw = Math.ceil(w / PX) + 2; this.fh = Math.ceil(h / PX) + 2;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fxTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.fw, this.fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fxTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  shock(x, y, amp, speed) { this.shocks.push({ x, y, r: 10, amp, v: speed }); if (this.shocks.length > 4) this.shocks.shift(); }
  tick(dt) {
    for (const s of this.shocks) { s.r += s.v * dt; s.amp *= Math.exp(-dt * 5.5); }
    this.shocks = this.shocks.filter(s => s.amp > .25);
  }

  begin(ox, oy, time) { this.ox = ox; this.oy = oy; this.time = time; this.n = 0; this.fn = 0; this.stat = 0; }

  room(verts) {
    const need = (this.n + verts) * STRIDE * 4;
    if (need <= this.buf.byteLength) return;
    const nb = new ArrayBuffer(Math.max(this.buf.byteLength * 2, need));
    new Uint8Array(nb).set(new Uint8Array(this.buf, 0, this.n * STRIDE * 4));
    this.buf = nb; this.f = new Float32Array(nb); this.u = new Uint32Array(nb);
  }
  v(x, y, u, v, tex, e, crack, burn, heat, col) {
    const f = this.f, i = this.n * STRIDE;
    f[i] = x; f[i + 1] = y; f[i + 2] = u; f[i + 3] = v; f[i + 4] = tex; f[i + 5] = e; f[i + 6] = crack; f[i + 7] = burn; f[i + 8] = heat; this.u[i + 9] = col;
    this.n++;
  }
  // Appends a prebuilt chunk (static geometry of one section).
  append(chunk) { this.room(chunk.n); this.f.set(chunk.f, this.n * STRIDE); this.n += chunk.n; }
  capture(from) { return { n: this.n - from, f: this.f.slice(from * STRIDE, this.n * STRIDE) }; }

  // One fragment. (X, Y) is where rest point (rx, ry) ends up; k scales it.
  cell(c, X, Y, cs, sn, rx, ry, k, col, bare, crackMin) {
    const p = c.poly, P = c.panel, nv = p.length / 3;
    this.room(nv * 3);
    const tex = P.flat ? -1 : P.tex, us = P.us, uo = P.flat ? 0 : P.uo, vo = P.flat ? 0 : P.vo;
    const bu = bare ? null : c.burn;
    cs *= k; sn *= k;
    const mx = c.cx, my = c.cy;
    const gx = X + (mx - rx) * cs - (my - ry) * sn, gy = Y + (mx - rx) * sn + (my - ry) * cs;
    const gu = mx * us + uo, gv = my * us + vo, gb = bu ? bu[0] : 0, gh = bu ? bu[1] : -99;
    let j = nv - 1;
    let ax = X + (p[j * 3] - rx) * cs - (p[j * 3 + 1] - ry) * sn, ay = Y + (p[j * 3] - rx) * sn + (p[j * 3 + 1] - ry) * cs;
    let au = p[j * 3] * us + uo, av = p[j * 3 + 1] * us + vo, ab = bu ? bu[2 + j * 2] : 0, ah = bu ? bu[3 + j * 2] : -99;
    for (let i = 0; i < nv; i++) {
      const x = p[i * 3], y = p[i * 3 + 1];
      const bx = X + (x - rx) * cs - (y - ry) * sn, by = Y + (x - rx) * sn + (y - ry) * cs;
      const buv = x * us + uo, bv = y * us + vo, bb = bu ? bu[2 + i * 2] : 0, bh = bu ? bu[3 + i * 2] : -99;
      let t = bare ? 0 : p[j * 3 + 2];
      if (t > 0 && crackMin) t = Math.max(t, crackMin);
      this.v(gx, gy, gu, gv, tex, 1, t, gb, gh, col);
      this.v(ax, ay, au, av, tex, 0, t, ab, ah, col);
      this.v(bx, by, buv, bv, tex, 0, t, bb, bh, col);
      ax = bx; ay = by; au = buv; av = bv; ab = bb; ah = bh; j = i;
    }
  }
  glyph(g, X, Y, cs, sn, rx, ry, k, col) {
    this.room(6);
    cs *= k; sn *= k;
    const a = g.qx0 - rx, b = g.qy0 - ry, c = g.qx1 - rx, d = g.qy1 - ry;
    const u0 = g.qx0 * g.us + g.uo, v0 = g.qy0 * g.us + g.vo, u1 = g.qx1 * g.us + g.uo, v1 = g.qy1 * g.us + g.vo, t = g.tex;
    const x0 = X + a * cs - b * sn, y0 = Y + a * sn + b * cs, x1 = X + c * cs - b * sn, y1 = Y + c * sn + b * cs;
    const x2 = X + c * cs - d * sn, y2 = Y + c * sn + d * cs, x3 = X + a * cs - d * sn, y3 = Y + a * sn + d * cs;
    this.v(x0, y0, u0, v0, t, 1, 0, 0, 0, col); this.v(x1, y1, u1, v0, t, 1, 0, 0, 0, col); this.v(x2, y2, u1, v1, t, 1, 0, 0, 0, col);
    this.v(x0, y0, u0, v0, t, 1, 0, 0, 0, col); this.v(x2, y2, u1, v1, t, 1, 0, 0, 0, col); this.v(x3, y3, u0, v1, t, 1, 0, 0, 0, col);
  }
  quad(x0, y0, x1, y1, tex, u0, v0, u1, v1, col) {
    this.room(6);
    this.v(x0, y0, u0, v0, tex, 1, 0, 0, 0, col); this.v(x1, y0, u1, v0, tex, 1, 0, 0, 0, col); this.v(x1, y1, u1, v1, tex, 1, 0, 0, 0, col);
    this.v(x0, y0, u0, v0, tex, 1, 0, 0, 0, col); this.v(x1, y1, u1, v1, tex, 1, 0, 0, 0, col); this.v(x0, y1, u0, v1, tex, 1, 0, 0, 0, col);
  }
  chip(x, y, s, a, col) {
    this.room(6);
    const c = Math.cos(a) * s, n = Math.sin(a) * s;
    const p = [x - c + n * .6, y - n - c * .6, x + c + n * .6, y + n - c * .6, x + c - n * .6, y + n + c * .6, x - c - n * .6, y - n + c * .6];
    for (const i of [0, 1, 2, 0, 2, 3]) this.v(p[i * 2], p[i * 2 + 1], 0, 0, -1, 1, 0, 0, 0, col);
  }
  glow(x, y, r, col) { this.quad(x - r, y - r, x + r, y + r, -2, -1, -1, 1, 1, col); }

  // Low-res particle. ch = [fire, smoke, magic, dust]
  splat(x, y, r, R, G, B, A, solid) {
    if (this.fn * 8 + 48 > this.fb.length) { const n = new Float32Array(this.fb.length * 2); n.set(this.fb); this.fb = n; }
    const f = this.fb; let i = this.fn * 8;
    if (solid) { x = Math.floor(x / PX) * PX + PX / 2; y = Math.floor(y / PX) * PX + PX / 2; r = Math.max(1, Math.round(r * 2 / PX)) * PX / 2; if (Math.round(r * 2 / PX) % 2 === 0) { x -= PX / 2; y -= PX / 2; } }
    const q = solid ? 0 : 1, x0 = x - r, x1 = x + r, y0 = y - r, y1 = y + r;
    const put = (a, b, u, v) => { f[i++] = a; f[i++] = b; f[i++] = u; f[i++] = v; f[i++] = R; f[i++] = G; f[i++] = B; f[i++] = A; };
    put(x0, y0, -q, -q); put(x1, y0, q, -q); put(x1, y1, q, q); put(x0, y0, -q, -q); put(x1, y1, q, q); put(x0, y1, -q, q);
    this.fn += 6;
  }

  siteUniforms() {
    const gl = this.gl, u = this.site.u;
    gl.useProgram(this.site.p);
    gl.uniform2f(u.uView, this.w, this.h); gl.uniform2f(u.uOff, this.ox, this.oy); gl.uniform1f(u.uTime, this.time);
    const s = new Float32Array(16);
    this.shocks.forEach((k, i) => { s[i * 4] = k.x; s[i * 4 + 1] = k.y; s[i * 4 + 2] = k.r; s[i * 4 + 3] = k.amp; });
    gl.uniform4fv(u.uShock, s);
    for (let i = 0; i < UNITS; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, i === UNITS - 1 ? this.wizTex : this.atlas[i] || this.blank); }
  }
  end() {
    const gl = this.gl;
    // magic buffer
    const org = [Math.floor(this.ox / PX) * PX, Math.floor(this.oy / PX) * PX], size = [this.fw * PX, this.fh * PX];
    const magic = this.fn > 0;
    if (magic) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, this.fw, this.fh);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.blob.p); gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform2f(this.blob.u.uOrg, org[0], org[1]); gl.uniform2f(this.blob.u.uSize, size[0], size[1]);
      gl.bindVertexArray(this.fvao); gl.bindBuffer(gl.ARRAY_BUFFER, this.fvbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.fb.subarray(0, this.fn * 8), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, this.fn);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (this.n) {
      this.siteUniforms();
      gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.f.subarray(0, this.n * STRIDE), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, this.n);
    }
    if (magic) {
      gl.useProgram(this.comp.p); gl.bindVertexArray(this.evao);
      const u = this.comp.u;
      gl.uniform2f(u.uView, this.w, this.h); gl.uniform2f(u.uOff, this.ox, this.oy);
      gl.uniform2f(u.uOrg, org[0], org[1]); gl.uniform2f(u.uSize, size[0], size[1]); gl.uniform1f(u.uPx, PX);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fxTex); gl.uniform1i(u.uFx, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}

export const pack = (r, g, b, a) => ((a * 255 & 255) << 24 | (b * a * 255 & 255) << 16 | (g * a * 255 & 255) << 8 | (r * a * 255 & 255)) >>> 0;
