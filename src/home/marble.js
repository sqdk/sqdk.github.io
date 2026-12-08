// Splash backdrop: a lattice of polished stone beads carved by a slowly morphing gyroid surface,
// raymarched in one WebGL fragment shader. White marble with a soft fake of light scattering inside the stone.
// A light palette (tangerine room) and a dark one (royal blue room).
//

const VERT = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

const FRAG = `
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform float uCell;    // lattice pitch
uniform float uGrow;    // 0..1 bead radius (intro)
uniform float uK;       // gyroid frequency
uniform float uTh;      // carve threshold: higher = more empty space
uniform vec3 uOff;      // gyroid phase at the camera
uniform mat3 uRot;      // gyroid orientation
uniform mat3 uCam;      // camera orientation
uniform vec3 uVoid;     // colour of empty space
uniform vec3 uStoneA, uStoneB, uStoneC; // stone tones, from the commonest to the rarest
uniform vec3 uEnvTop, uEnvMid, uEnvLow, uKey; // the room the stone sits in
uniform float uGloss;   // 0 = chalky, 1 = mirror polish
uniform float uSss;     // how much light bleeds through the stone
uniform vec3 uGlow;     // the colour light takes on inside the stone

const int STEPS = 80;
const float REACH = 44.0;
const float BOUNCE_REACH = 10.0;
const vec3 KEY_DIR = vec3(-0.44, 0.78, 0.34);

float field(vec3 p) {
  vec3 q = uRot * p * uK + uOff;
  return dot(sin(q), cos(q.zxy)) - uTh;
}
vec3 fieldGrad(vec3 p) {
  vec3 q = uRot * p * uK + uOff;
  vec3 s = sin(q), c = cos(q);
  vec3 g = vec3(c.x * c.z - s.y * s.x, c.y * c.x - s.z * s.y, c.z * c.y - s.x * s.z);
  return g * uRot;
}

bool trace(vec3 ro, vec3 rd, float reach, out float tHit, out vec3 n, out vec3 cell, out float cut) {
  float S = uCell;
  float R = 0.5 * S * uGrow;
  float margin = uK * S * 1.1;
  vec3 sg = sign(rd);
  vec3 inv = 1.0 / rd;
  vec3 tD = abs(S * inv);
  cell = floor(ro / S);
  vec3 tM = ((cell + step(0.0, rd)) * S - ro) * inv;
  float t = 0.0;
  for (int i = 0; i < STEPS; i++) {
    if (t > reach) break;
    vec3 c = (cell + 0.5) * S;
    float g = field(c);
    if (g > -margin) {
      vec3 oc = ro - c;
      float b = dot(oc, rd);
      float h = b * b - dot(oc, oc) + R * R;
      if (h > 0.0) {
        h = sqrt(h);
        float t0 = max(-b - h, 0.0);
        float t1 = -b + h;
        if (t1 > t0) {
          float g0 = field(ro + rd * t0);
          if (g0 > 0.0) { tHit = t0; n = normalize(ro + rd * t0 - c); cut = 0.0; return true; }
          float ta = t0, ga = g0, tb = t0, gb = g0;
          for (int j = 0; j < 6; j++) {
            tb = min(ta + max(-ga / (uK * 1.6), S * 0.03), t1);
            gb = field(ro + rd * tb);
            if (gb > 0.0 || tb >= t1) break;
            ta = tb; ga = gb;
          }
          if (gb > 0.0) {
            tHit = mix(ta, tb, ga / (ga - gb));
            n = -normalize(fieldGrad(ro + rd * tHit));
            cut = 1.0;
            return true;
          }
        }
      }
    }
    if (tM.x < tM.y && tM.x < tM.z) { t = tM.x; tM.x += tD.x; cell.x += sg.x; }
    else if (tM.y < tM.z) { t = tM.y; tM.y += tD.y; cell.y += sg.y; }
    else { t = tM.z; tM.z += tD.z; cell.z += sg.z; }
  }
  tHit = t;
  return false;
}

// A soft, evenly lit room: bright overhead, warm shade below, one broad key light.
vec3 env(vec3 d) {
  float up = d.y * 0.5 + 0.5;
  vec3 col = mix(uEnvLow, uEnvMid, smoothstep(0.0, 0.5, up));
  col = mix(col, uEnvTop, smoothstep(0.45, 1.0, up));
  float key = max(dot(d, KEY_DIR), 0.0);
  return col + uKey * (pow(key, 6.0) * 0.5 + pow(key, 48.0) * 1.2);
}

float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }

// Stone tone per bead: broad, slow bands like the figure in a block of marble.
vec3 stone(vec3 cell) {
  vec3 p = (cell + 0.5) * uCell * 0.2;
  float m = sin(p.x * 1.3 + p.z * 0.7 + uTime * 0.02) * sin(p.y * 1.5 - p.x * 0.6 - uTime * 0.015)
          + 0.6 * sin(p.x * 0.9 + p.y * 1.1 - p.z * 1.4 + uTime * 0.017);
  vec3 col = mix(uStoneA, uStoneB, smoothstep(-0.5, 0.9, m));
  col = mix(col, uStoneC, smoothstep(0.7, 1.5, m));
  return col * (0.95 + 0.07 * hash13(cell));
}

// Marble is slightly translucent: light enters, scatters and comes back out tinted warm. That is
// faked here with three cheap terms: light that wraps past the shadow line, a warm band along that
// line, and light shining through the thin rim of a bead that is lit from behind.
vec3 shade(vec3 base, vec3 n, vec3 refl, float fres, float cut) {
  float ndl = dot(n, KEY_DIR);
  float wrap = mix(0.0, 0.45, uSss);
  float lit = max((ndl + wrap) / (1.0 + wrap), 0.0);
  vec3 amb = mix(uEnvLow, uEnvTop, smoothstep(-0.6, 1.0, n.y)) * 0.7;
  amb = mix(amb, amb * 0.8 + uGlow * 0.08, uSss);
  vec3 diffuse = base * (amb + uKey * lit * 0.62);
  float band = exp(-ndl * ndl * 9.0);                       // strongest where light turns to shade
  float through = (1.0 - cut) * exp(-max(-ndl, 0.0) * 5.0) * step(ndl, 0.0); // thin rim, lit from behind
  diffuse += uGlow * uKey * uSss * (0.13 * band + 0.26 * through);
  float polish = uGloss * mix(1.0, 0.6, cut);
  return mix(diffuse, refl * mix(vec3(1.0), base, 0.6), polish * mix(0.45, 1.0, fres));
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.y, uRes.x * 1.6);
  vec3 ro = vec3(0.37, 0.41, 0.29) * uCell;
  vec3 rd = uCam * normalize(vec3(uv, -1.25));
  rd += step(abs(rd), vec3(1e-4)) * 1e-4;

  float t, cut, t2, cut2;
  vec3 n, cell, n2, cell2;
  vec3 col = uVoid;

  if (trace(ro, rd, REACH * uCell, t, n, cell, cut)) {
    vec3 p = ro + rd * t;
    vec3 base = stone(cell);
    vec3 r = reflect(rd, n);
    r += step(abs(r), vec3(1e-4)) * 1e-4;
    float fres = pow(1.0 - max(dot(-rd, n), 0.0), 4.0);

    // One bounce, so beads pick up their neighbours and the crevices between them read as depth.
    vec3 refl;
    if (trace(p + n * uCell * 0.02, r, BOUNCE_REACH * uCell, t2, n2, cell2, cut2)) {
      vec3 b2 = stone(cell2);
      refl = shade(b2, n2, env(reflect(r, n2)), 0.0, cut2);
      refl *= exp(-t2 / (uCell * 6.0)) * 0.75 + 0.25;
    } else {
      refl = env(r);
    }
    col = shade(base, n, refl, fres, cut);
    col = mix(col, uVoid, smoothstep(0.3, 1.0, t / (uCell * REACH)));
  }
  gl_FragColor = vec4(pow(col, vec3(0.4545)), 1.0);
}
`;

// Column-major mat3 = Ry * Rx * Rz
function rotationYXZ(yaw, pitch, roll) {
	const cy = Math.cos(yaw), sy = Math.sin(yaw);
	const cp = Math.cos(pitch), sp = Math.sin(pitch);
	const cr = Math.cos(roll), sr = Math.sin(roll);
	return [
		cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr,
		-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr,
		sy * cp, -sp, cy * cp,
	];
}

// Colours are written in sRGB and converted to linear light for the shader.
const lin = (hex, gain = 1) => [0, 2, 4].map((i) => Math.pow(parseInt(hex.slice(1 + i, 3 + i), 16) / 255, 2.2) * gain);
const PALETTES = {
	// White marble in a tangerine room
	light: {
		void: lin('#EC7A1C'),
		stoneA: lin('#F8F4EC'),
		stoneB: lin('#F1E7D8'),
		stoneC: lin('#E8CFB4'),
		envTop: lin('#FFFCF5', 1.18),
		envMid: lin('#F3E8D6'),
		envLow: lin('#B8561A'),
		key: lin('#FFF6E6', 0.85),
		glow: lin('#F0A868'),
	},
	// The same marble against royal blue
	dark: {
		void: lin('#17338F'),
		stoneA: lin('#F1EEE8'),
		stoneB: lin('#E6E1D8'),
		stoneC: lin('#D8CDBD'),
		envTop: lin('#F4F6FF', 1.05),
		envMid: lin('#8C9CC8'),
		envLow: lin('#162C7A'),
		key: lin('#FFF4E2', 0.75),
		glow: lin('#F0B080'),
	},
};

// The finishes offered in the hidden tuning bar (press x).
const SCENES = {
	marble: { name: 'Marble', gloss: 0.26, sss: 1 },
	polished: { name: 'Polished', gloss: 0.5, sss: 1 },
	plain: { name: 'No scatter', gloss: 0.26, sss: 0 },
};

function create(canvas, initialMaxPixels) {
	const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
	if (!gl) return null;
	let maxPixels = initialMaxPixels;

	const compile = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
			console.warn(gl.getShaderInfoLog(s));
			return null;
		}
		return s;
	};
	const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
	if (!vs || !fs) return null;
	const prog = gl.createProgram();
	gl.attachShader(prog, vs);
	gl.attachShader(prog, fs);
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		console.warn(gl.getProgramInfoLog(prog));
		return null;
	}
	gl.useProgram(prog);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const aPos = gl.getAttribLocation(prog, 'aPos');
	gl.enableVertexAttribArray(aPos);
	gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
	const u = (name) => gl.getUniformLocation(prog, name);
	const loc = {};
	for (const n of ['uRes', 'uTime', 'uCell', 'uGrow', 'uK', 'uTh', 'uOff', 'uRot', 'uCam', 'uVoid', 'uStoneA', 'uStoneB', 'uStoneC', 'uEnvTop', 'uEnvMid', 'uEnvLow', 'uKey', 'uGloss', 'uSss', 'uGlow']) loc[n] = u(n);

	const resize = () => {
		const cssW = canvas.clientWidth || window.innerWidth;
		const cssH = canvas.clientHeight || window.innerHeight;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const scale = Math.min(dpr, Math.sqrt(maxPixels / (cssW * cssH)));
		const w = Math.max(2, Math.round(cssW * scale));
		const h = Math.max(2, Math.round(cssH * scale));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		gl.viewport(0, 0, w, h);
	};
	resize();

	/**
	 * Draw one frame.
	 * @param finish key of SCENES   @param theme 'light' | 'dark'
	 * @param T seconds on the clock  @param k 0..1 progress of the intro sweep  @param grow 0..1 bead size
	 */
	const render = (finish, theme, T, k, grow) => {
		const pal = PALETTES[theme];
		const time = T + 10 * k; // the surface sweeps fast during the intro, then drifts
		gl.uniform2f(loc.uRes, canvas.width, canvas.height);
		gl.uniform1f(loc.uTime, time);
		gl.uniform1f(loc.uCell, 0.13);
		gl.uniform1f(loc.uGrow, grow);
		gl.uniform1f(loc.uK, 1.0 + 0.16 * Math.sin(time * 0.21));
		gl.uniform1f(loc.uTh, 0.12 + 0.1 * Math.sin(time * 0.17 + 1.0));
		const q = -Math.PI / 4;
		gl.uniform3f(loc.uOff, q + 0.12 * Math.sin(time * 0.13), q + 0.12 * Math.sin(time * 0.11 + 2.0), q);
		gl.uniformMatrix3fv(loc.uRot, false, rotationYXZ(0.5 + time * 0.045, 0.35 + 0.2 * Math.sin(time * 0.06), time * 0.03));
		gl.uniformMatrix3fv(loc.uCam, false, rotationYXZ(0.32 + 0.05 * Math.sin(time * 0.1), -0.22 + 0.04 * Math.sin(time * 0.083), 0.06));
		gl.uniform3fv(loc.uVoid, pal.void);
		gl.uniform3fv(loc.uStoneA, pal.stoneA);
		gl.uniform3fv(loc.uStoneB, pal.stoneB);
		gl.uniform3fv(loc.uStoneC, pal.stoneC);
		gl.uniform3fv(loc.uEnvTop, pal.envTop);
		gl.uniform3fv(loc.uEnvMid, pal.envMid);
		gl.uniform3fv(loc.uEnvLow, pal.envLow);
		gl.uniform3fv(loc.uKey, pal.key);
		gl.uniform1f(loc.uGloss, SCENES[finish].gloss);
		gl.uniform1f(loc.uSss, SCENES[finish].sss);
		gl.uniform3fv(loc.uGlow, pal.glow);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		return true;
	};

	return {
		gl,
		render,
		resize,
		setBudget(px) {
			maxPixels = px;
			resize();
		},
	};
}

export { create, SCENES, PALETTES };
