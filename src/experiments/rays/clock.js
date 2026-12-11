// A full-screen clock drawn with light, in one WebGL fragment shader. No dependencies.
//
// Some parts of the clock give off light and the rest are solid and cast shadows across the whole
// screen. Each pixel traces rays back to spots on the light through a 2D distance field of the
// solid shapes. Three variations share the shader, chosen with MODE:
//   0  the hour and minute hands glow along their inner edges, the edges that face each other
//      across the smaller angle; the second hand is solid and sweeps a shadow through the light
//   1  the second hand is one long line of light; the other hands cast the shadows
//   2  a lamp rides on the tip of the second hand

const VERT = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec3 uHands;   // hour, minute, second hand angles, clockwise from 12, in radians
uniform vec3 uBg, uWarm, uCool, uInk;

const float TAU = 6.2831853;
const float HUB = 0.085;        // light starts just outside the hub
const float HOUR_LEN = 0.5;
const float MIN_LEN = 0.76;
const float SEC_LEN = 0.9;
const float HOUR_W = 0.036;
const float MIN_W = 0.025;

vec2 dirOf(float a) { return vec2(sin(a), cos(a)); }
float capsule(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}

// Distance to the nearest solid shape.
float solid(vec2 p) {
  float d = capsule(p, vec2(0.0), dirOf(uHands.x) * HOUR_LEN, HOUR_W);
  d = min(d, capsule(p, vec2(0.0), dirOf(uHands.y) * MIN_LEN, MIN_W));
  d = min(d, length(p) - 0.06);
  float a = atan(p.x, p.y);
  float k = floor(a / (TAU / 12.0) + 0.5);
  float quarter = step(abs(mod(k + 1.5, 3.0) - 1.5), 0.1);
  d = min(d, length(p - dirOf(k * TAU / 12.0)) - mix(0.022, 0.036, quarter));
#if MODE == 0
  vec2 s = dirOf(uHands.z);
  d = min(d, capsule(p, -s * 0.2, s * SEC_LEN, 0.009));
#endif
  return d;
}

// Can a point see a given spot on the light? 1 yes, 0 no, in between when the ray grazes a shape.
float lit(vec2 p, vec2 lamp, float soft) {
  vec2 d = lamp - p;
  float dist = length(d);
  d /= dist;
  float res = 1.0, t = 0.012;
  // A ray that runs alongside a thin shape takes many small steps. It must reach the light before
  // it counts as lit: giving up early used to let light leak along the second hand.
  for (int i = 0; i < 90; i++) {
    float h = solid(p + d * t);
    if (h < 0.0005) return 0.0;
    res = min(res, soft * h / t);
    t += max(h, 0.01);
    if (t >= dist) return clamp(res, 0.0, 1.0);
  }
  return 0.0;
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// Light from a glowing line between a and b, in one colour. The line is sampled at a few spots,
// shifted a little differently for every pixel so the steps between samples turn into fine grain.
vec3 lineLight(vec2 p, vec2 a, vec2 b, vec3 tint, float jitter) {
  // Each spot is either seen or not. The softness of the shadows comes from how many of the spots
  // along the line a point can see, not from a per-ray softness estimate: that estimate changes in
  // steps around every shape, and the steps showed up as rings in the light.
  float sum = 0.0;
  for (int i = 0; i < 10; i++) {
    vec2 lamp = mix(a, b, (float(i) + jitter) / 10.0);
    float dist = length(p - lamp);
    sum += lit(p, lamp, 400.0) / (1.0 + 2.2 * dist * dist);
  }
  return tint * sum / 10.0;
}

// All the light arriving at p.
vec3 light(vec2 p, float jitter) {
#if MODE == 0
  // Each hand glows along the edge that faces the other hand. The glowing edge sits just outside
  // the hand's own body, so the body itself keeps the light off its far side.
  vec2 h = dirOf(uHands.x), m = dirOf(uHands.y);
  float turnTo = sign(h.x * m.y - h.y * m.x);        // which side of the hour hand the minute hand is on
  vec2 hIn = vec2(-h.y, h.x) * turnTo, mIn = vec2(m.y, -m.x) * turnTo;
  vec3 sum = lineLight(p, h * HUB + hIn * (HOUR_W + 0.006), h * HOUR_LEN + hIn * (HOUR_W + 0.006), uWarm, jitter);
  // (the second line uses a shifted copy of the noise, so the two lines' grain does not line up)
  sum += lineLight(p, m * HUB + mIn * (MIN_W + 0.006), m * MIN_LEN + mIn * (MIN_W + 0.006), uCool, fract(jitter + 0.618034));
  return sum * 1.9;
#elif MODE == 1
  // The second hand is the light: warm on one side of it, cool on the other.
  vec2 s = dirOf(uHands.z);
  float side = smoothstep(-0.25, 0.25, dot(p, vec2(s.y, -s.x)));
  return lineLight(p, s * HUB, s * SEC_LEN, mix(uCool, uWarm, side), jitter) * 3.4;
#else
  // A single lamp on the tip of the second hand.
  vec2 s = dirOf(uHands.z);
  vec2 lamp = s * 0.86;
  vec2 d = p - lamp;
  float dist = length(d);
  vec3 tint = mix(uCool, uWarm, smoothstep(-0.75, 0.75, dot(d / dist, vec2(s.y, -s.x))));
  tint = mix(tint, vec3(1.0, 0.96, 0.9), exp(-dist * 4.0));
  return tint * lit(p, lamp, 22.0) * 1.5 / (1.0 + 1.6 * dist * dist);
#endif
}

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.x, uRes.y) * 1.3;
  float jitter = hash(gl_FragCoord.xy);   // plain random grain, on purpose: it gives the light a film-like texture
  float s = solid(p);
  vec3 col = uBg;
  if (s > 0.0) {
    col += light(p, jitter);
  } else {
    // A solid shape: dark, a touch lighter than the shadows so it still reads when it lies in one,
    // with a lit rim where its edge faces the light
    vec2 e = vec2(0.002, 0.0);
    vec2 n = normalize(vec2(solid(p + e.xy) - solid(p - e.xy), solid(p + e.yx) - solid(p - e.yx)));
    float rim = smoothstep(-0.02, 0.0, s);
    col = uInk * (0.55 + 0.45 * smoothstep(-0.03, 0.0, s)) + light(p + n * (0.012 - s), jitter) * rim * 1.5;
  }

  // The glowing parts themselves
  vec3 white = vec3(1.0, 0.96, 0.9);
#if MODE == 0
  vec2 h = dirOf(uHands.x), m = dirOf(uHands.y);
  float turnTo = sign(h.x * m.y - h.y * m.x);
  vec2 hIn = vec2(-h.y, h.x) * turnTo, mIn = vec2(m.y, -m.x) * turnTo;
  float eh = capsule(p, h * HUB + hIn * (HOUR_W + 0.002), h * HOUR_LEN + hIn * (HOUR_W + 0.002), 0.0);
  float em = capsule(p, m * HUB + mIn * (MIN_W + 0.002), m * MIN_LEN + mIn * (MIN_W + 0.002), 0.0);
  col += mix(uWarm, white, 0.6) * (smoothstep(0.007, 0.002, eh) + 0.0004 / (eh * eh + 0.0008));
  col += mix(uCool, white, 0.6) * (smoothstep(0.007, 0.002, em) + 0.0004 / (em * em + 0.0008));
#elif MODE == 1
  vec2 sd = dirOf(uHands.z);
  float line = capsule(p, sd * HUB, sd * SEC_LEN, 0.0);
  col += white * (smoothstep(0.006, 0.002, line) + 0.0006 / (line * line + 0.0008));
#else
  vec2 sd = dirOf(uHands.z);
  float line = capsule(p, vec2(0.0), sd * 0.86, 0.0);
  float d2 = dot(p - sd * 0.86, p - sd * 0.86);
  col += white * (smoothstep(0.0045, 0.001, line) * 0.7 + 0.0009 / (d2 + 0.0006));
#endif

  col = col / (1.0 + col * 0.35);
  col = pow(col, vec3(0.4545)) + (hash(gl_FragCoord.xy + 7.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const MODES = [
	{ id: 'hands', name: 'Hands glow' },
	{ id: 'second', name: 'Second hand glows' },
	{ id: 'lamp', name: 'Lamp on the tip' },
];

// Colours in sRGB hex, converted to linear light for the shader.
const lin = (hex) => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2));
const THEMES = {
	light: { bg: '#170C05', warm: '#FF7A1A', cool: '#FFD9A0', ink: '#3A2413' },
	dark: { bg: '#04060F', warm: '#FF7A1A', cool: '#2F6BFF', ink: '#1C2742' },
};

const canvas = document.getElementById('clock');
const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
const note = document.getElementById('note');

function start() {
	const compile = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		return s;
	};
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const vs = compile(gl.VERTEX_SHADER, VERT);
	// One compiled shader per variation, built the first time it is chosen.
	const programs = [];
	let u = null;
	const use = (mode) => {
		if (!programs[mode]) {
			const prog = gl.createProgram();
			gl.attachShader(prog, vs);
			gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, `#define MODE ${mode}\n` + FRAG));
			gl.linkProgram(prog);
			if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
			const loc = {};
			for (const n of ['uRes', 'uHands', 'uBg', 'uWarm', 'uCool', 'uInk']) loc[n] = gl.getUniformLocation(prog, n);
			programs[mode] = { prog, loc, aPos: gl.getAttribLocation(prog, 'aPos') };
		}
		const p = programs[mode];
		gl.useProgram(p.prog);
		gl.enableVertexAttribArray(p.aPos);
		gl.vertexAttribPointer(p.aPos, 2, gl.FLOAT, false, 0, 0);
		u = p.loc;
		applyTheme();
	};

	let budget = 2000000; // rendered pixels; lowered if the GPU cannot keep up
	const resize = () => {
		const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
		const scale = Math.min(Math.min(window.devicePixelRatio || 1, 2), Math.sqrt(budget / (cssW * cssH)));
		const w = Math.max(2, Math.round(cssW * scale)), h = Math.max(2, Math.round(cssH * scale));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		gl.viewport(0, 0, w, h);
	};
	resize();
	addEventListener('resize', resize);

	const dark = matchMedia('(prefers-color-scheme: dark)');
	function applyTheme() {
		const t = THEMES[dark.matches ? 'dark' : 'light'];
		document.documentElement.style.setProperty('--bg', t.bg);
		gl.uniform3fv(u.uBg, lin(t.bg));
		gl.uniform3fv(u.uWarm, lin(t.warm));
		gl.uniform3fv(u.uCool, lin(t.cool));
		gl.uniform3fv(u.uInk, lin(t.ink));
	}
	dark.addEventListener('change', applyTheme);

	// The variation switch at the bottom of the screen. The choice is remembered in this browser.
	const read = () => { try { return localStorage.getItem('sqdk.clock.mode'); } catch (e) { return null; } };
	let mode = Math.max(0, MODES.findIndex((m) => m.id === read()));
	const bar = document.getElementById('modes');
	const mark = () => bar.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', i === mode));
	MODES.forEach((m, i) => {
		const b = document.createElement('button');
		b.type = 'button';
		b.textContent = m.name;
		b.addEventListener('click', () => {
			mode = i;
			try { localStorage.setItem('sqdk.clock.mode', m.id); } catch (e) {}
			use(mode);
			mark();
		});
		bar.appendChild(b);
	});
	use(mode);
	mark();

	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	let last = 0, slow = 0;
	const frame = (now) => {
		requestAnimationFrame(frame);
		if (!canvas.clientWidth) { last = 0; return; } // this view is not the one showing
		resize();
		const gap = now - last;
		// With reduced motion the hand steps once a second instead of sweeping.
		if (still && gap < 1000) return;
		if (last && gap < 250) {
			slow = gap > 40 ? slow + 1 : Math.max(slow - 1, 0);
			if (slow > 20 && budget > 300000) {
				budget *= 0.75;
				resize();
				slow = 0;
			}
		}
		last = now;
		const d = new Date();
		const s = d.getSeconds() + (still ? 0 : d.getMilliseconds() / 1000);
		const m = d.getMinutes() + s / 60;
		const h = (d.getHours() % 12) + m / 60;
		gl.uniform2f(u.uRes, canvas.width, canvas.height);
		gl.uniform3f(u.uHands, (h / 12) * Math.PI * 2, (m / 60) * Math.PI * 2, (s / 60) * Math.PI * 2);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	};
	requestAnimationFrame(frame);
}

if (!gl) note.hidden = false;
else
	try {
		start();
	} catch (e) {
		console.warn(e);
		note.hidden = false;
	}
