// Inverse light: three shapes that only glow on the sides that face a wandering dark shape.
// One WebGL fragment shader, no dependencies.
//
// A circle, a triangle and a square sit around the middle of a black canvas. A fourth shape drifts
// among them and gives off no light at all. Each side of the three shapes lights up only while it
// faces the drifter, and the light from those sides spreads across the canvas, with every shape,
// the drifter included, casting shadows. Each pixel traces rays back to spots along the lit sides
// through a 2D distance field of the four shapes.

const VERT = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec4 uCircle;   // x, y, radius, unused
uniform vec4 uTri;      // x, y, radius to a corner, rotation
uniform vec4 uSquare;   // x, y, half-width, rotation
uniform vec3 uMover;    // x, y, radius
uniform vec3 uBg, uInk, uColA, uColB, uColC;

const float TAU = 6.2831853;
const float OUT = 0.008;  // lit spots sit just off the surface, so a shape does not shadow its own light

vec2 dirOf(float a) { return vec2(cos(a), sin(a)); }
vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, -s * p.x + c * p.y); }

float sdTri(vec2 p, float r) {
  // equilateral triangle, corner radius r, one corner pointing along +y
  const float k = 1.7320508;
  float s = r * 0.8660254;
  p.x = abs(p.x) - s;
  p.y = p.y + r * 0.5;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
  p.x -= clamp(p.x, -2.0 * s, 0.0);
  return -length(p) * sign(p.y);
}
float sdBox(vec2 p, float h) { vec2 q = abs(p) - h; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }

float shapes(vec2 p) {
  float d = length(p - uCircle.xy) - uCircle.z;
  d = min(d, sdTri(turn(p - uTri.xy, uTri.w), uTri.z));
  return min(d, sdBox(turn(p - uSquare.xy, uSquare.w), uSquare.z));
}
float solid(vec2 p) { return min(shapes(p), length(p - uMover.xy) - uMover.z); }

// Can p see the spot q? 1 yes, 0 no, in between when the ray grazes something.
float sees(vec2 p, vec2 q) {
  vec2 d = q - p;
  float dist = length(d);
  d /= dist;
  float res = 1.0, t = 0.012;
  for (int i = 0; i < 70; i++) {
    float h = solid(p + d * t);
    if (h < 0.0005) return 0.0;
    res = min(res, 400.0 * h / t);   // near enough a yes or no: soft edges come from the many spots, not from this
    t += max(h, 0.01);
    if (t >= dist) return clamp(res, 0.0, 1.0);
  }
  return 0.0;
}

// How strongly a spot with outward direction n is switched on. It has to face the drifter, with a
// short fade as it turns away, and it burns brighter the closer the drifter is.
float facing(vec2 q, vec2 n) {
  vec2 d = uMover.xy - q;
  float dist = length(d);
  float near = 2.2 / (1.0 + 14.0 * dist * dist);
  return smoothstep(0.0, 0.3, dot(n, d / dist)) * near;
}

// Light reaching p from one lit spot.
float spot(vec2 p, vec2 q, vec2 n) {
  float on = facing(q, n);
  vec2 d = p - q;
  float dist = length(d);
  float out_ = dot(n, d) / dist;       // a side only shines outwards
  if (on <= 0.0 || out_ <= 0.0) return 0.0;
  return on * out_ * sees(p, q) / (1.0 + 6.0 * dist * dist);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 light(vec2 p, float jitter) {
  vec3 sum = vec3(0.0);
  // circle: spots all the way round
  float c = 0.0;
  for (int i = 0; i < 12; i++) {
    vec2 n = dirOf((float(i) + jitter) / 12.0 * TAU);
    c += spot(p, uCircle.xy + n * (uCircle.z + OUT), n);
  }
  sum += uColA * c * (TAU * uCircle.z / 12.0);
  // triangle: three sides
  float t = 0.0;
  for (int k = 0; k < 3; k++) {
    float a0 = uTri.w + 1.5707963 + float(k) * TAU / 3.0;
    vec2 a = uTri.xy + dirOf(a0) * uTri.z, b = uTri.xy + dirOf(a0 + TAU / 3.0) * uTri.z;
    vec2 n = dirOf(a0 + TAU / 6.0);
    float j = fract(jitter + float(k) * 0.618034);   // each side gets its own shift of the noise
    for (int i = 0; i < 5; i++) t += spot(p, mix(a, b, (float(i) + j) / 5.0) + n * OUT, n);
  }
  sum += uColB * t * (uTri.z * 1.7320508 / 5.0);
  // square: four sides
  float s = 0.0;
  for (int k = 0; k < 4; k++) {
    float a0 = uSquare.w + float(k) * TAU / 4.0;
    vec2 n = dirOf(a0);
    vec2 mid = uSquare.xy + n * uSquare.z, along = vec2(-n.y, n.x) * uSquare.z;
    float j = fract(jitter + float(k) * 0.618034 + 0.31);
    for (int i = 0; i < 5; i++) s += spot(p, mid + along * ((float(i) + j) / 5.0 * 2.0 - 1.0) + n * OUT, n);
  }
  sum += uColC * s * (uSquare.z * 2.0 / 5.0);
  return sum * 6.0;
}

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.x, uRes.y) * 1.25;
  float jitter = hash(gl_FragCoord.xy);   // plain random grain, on purpose: it gives the light a film-like texture
  float d = solid(p);
  vec3 col = uBg;
  if (d > 0.0) {
    col += light(p, jitter);
  } else {
    col = uInk;
    // the three shapes show a bright edge exactly where they are switched on
    float ds = shapes(p);
    if (ds <= 0.0) {
      vec2 e = vec2(0.002, 0.0);
      vec2 n = normalize(vec2(shapes(p + e.xy) - shapes(p - e.xy), shapes(p + e.yx) - shapes(p - e.yx)));
      vec3 tint = length(p - uCircle.xy) - uCircle.z < 0.001 ? uColA : (sdTri(turn(p - uTri.xy, uTri.w), uTri.z) < 0.001 ? uColB : uColC);
      float edge = smoothstep(-0.014, -0.002, ds);
      col += mix(tint, vec3(1.0), 0.45) * edge * facing(p, n) * 1.6;
    }
  }
  col = col / (1.0 + col * 0.35);
  col = pow(col, vec3(0.4545)) + (hash(gl_FragCoord.xy + 7.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const lin = (hex) => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2));
const COLOURS = { bg: '#000000', ink: '#0B0D14', a: '#FF7A1A', b: '#2F6BFF', c: '#F4E6C8' };

const canvas = document.getElementById('shapes');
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
	const prog = gl.createProgram();
	gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
	gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
	gl.useProgram(prog);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const aPos = gl.getAttribLocation(prog, 'aPos');
	gl.enableVertexAttribArray(aPos);
	gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
	const u = {};
	for (const n of ['uRes', 'uCircle', 'uTri', 'uSquare', 'uMover', 'uBg', 'uInk', 'uColA', 'uColB', 'uColC']) u[n] = gl.getUniformLocation(prog, n);
	gl.uniform3fv(u.uBg, lin(COLOURS.bg));
	gl.uniform3fv(u.uInk, lin(COLOURS.ink));
	gl.uniform3fv(u.uColA, lin(COLOURS.a));
	gl.uniform3fv(u.uColB, lin(COLOURS.b));
	gl.uniform3fv(u.uColC, lin(COLOURS.c));

	let budget = 1400000; // rendered pixels; lowered if the GPU cannot keep up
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

	// ---- the three shapes: scattered around the middle, a new arrangement on every tap ----
	let shapes = [];
	const scatter = () => {
		const base = Math.random() * Math.PI * 2;
		shapes = [0, 1, 2].map((k) => {
			const a = base + (k * Math.PI * 2) / 3 + (Math.random() - 0.5) * 0.9;
			const r = 0.36 + Math.random() * 0.3;
			return { x: Math.cos(a) * r, y: Math.sin(a) * r, size: 0.15 + Math.random() * 0.07, rot: Math.random() * Math.PI * 2 };
		});
		// shuffle which of circle, triangle and square goes where
		shapes.sort(() => Math.random() - 0.5);
		gl.uniform4f(u.uCircle, shapes[0].x, shapes[0].y, shapes[0].size, 0);
		gl.uniform4f(u.uTri, shapes[1].x, shapes[1].y, shapes[1].size * 1.25, shapes[1].rot);
		gl.uniform4f(u.uSquare, shapes[2].x, shapes[2].y, shapes[2].size * 0.9, shapes[2].rot);
	};
	scatter();
	canvas.addEventListener('click', scatter);

	// ---- the drifter: wanders on a slowly turning heading, steers away from the shapes and
	// is drawn gently back towards the middle so it keeps weaving among them ----
	const R = 0.075;
	const mover = { x: 0, y: 0, heading: Math.random() * Math.PI * 2, t: Math.random() * 100 };
	const stepMover = (dt) => {
		mover.t += dt;
		const wander = Math.sin(mover.t * 0.7) * 0.9 + Math.sin(mover.t * 1.31 + 2.0) * 0.7 + Math.sin(mover.t * 0.23 + 4.0) * 0.5;
		let vx = Math.cos(mover.heading), vy = Math.sin(mover.heading);
		for (const s of shapes) {
			const dx = mover.x - s.x, dy = mover.y - s.y;
			const d = Math.hypot(dx, dy) - s.size * 1.3 - R;
			const push = Math.max(0, 1 - d / 0.22);
			vx += (dx / (d + s.size + R)) * push * 2.2;
			vy += (dy / (d + s.size + R)) * push * 2.2;
		}
		const out = Math.hypot(mover.x, mover.y);
		const pull = Math.max(0, out - 0.75) * 3;
		vx -= (mover.x / (out || 1)) * pull;
		vy -= (mover.y / (out || 1)) * pull;
		const target = Math.atan2(vy, vx);
		let diff = target - mover.heading;
		diff = Math.atan2(Math.sin(diff), Math.cos(diff));
		mover.heading += (diff * 2.5 + wander) * dt;
		const speed = 0.3 + 0.1 * Math.sin(mover.t * 0.5);
		mover.x += Math.cos(mover.heading) * speed * dt;
		mover.y += Math.sin(mover.heading) * speed * dt;
	};

	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	let last = 0, slow = 0, drawn = false;
	const frame = (now) => {
		requestAnimationFrame(frame);
		if (!canvas.clientWidth) { last = 0; return; } // this view is not the one showing
		resize();
		const gap = now - last;
		if (last && gap < 250) {
			slow = gap > 40 ? slow + 1 : Math.max(slow - 1, 0);
			if (slow > 20 && budget > 250000) {
				budget *= 0.75;
				resize();
				slow = 0;
			}
		}
		// With reduced motion the drifter stays put; a tap still rearranges the shapes.
		if (!still && last) stepMover(Math.min(gap, 50) / 1000);
		else if (!drawn) {
			mover.x = 0.05;
			mover.y = -0.02;
		}
		last = now;
		drawn = true;
		gl.uniform2f(u.uRes, canvas.width, canvas.height);
		gl.uniform3f(u.uMover, mover.x, mover.y, R);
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
