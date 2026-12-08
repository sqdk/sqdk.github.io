// Tiny flat-shaded WebGL renderer for the quadcopter scene: orthographic isometric camera,
// low-poly meshes in flat colours with stepped (cel) shading, and straight-down shadows so the
// drone's shadow always sits directly beneath it.

import { ROTORS, REST_Z, FIELD } from './sim.js';

const VERT = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aCol;
uniform mat4 uVP;
uniform mat4 uModel;
uniform float uFlat;
varying vec3 vNor;
varying vec3 vCol;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  if (uFlat > 0.5) w.z = 0.0;
  vNor = mat3(uModel) * aNor;
  vCol = aCol;
  gl_Position = uVP * w;
}`;

const FRAG = `
precision mediump float;
uniform vec3 uLight;
uniform vec4 uSolid;
uniform float uAlpha;
varying vec3 vNor;
varying vec3 vCol;
void main() {
  if (uSolid.a > 0.0) { gl_FragColor = uSolid; return; }
  float ndl = dot(normalize(vNor), uLight);
  float tone = ndl > 0.7 ? 1.0 : ndl > 0.3 ? 0.89 : ndl > -0.15 ? 0.78 : 0.69;
  gl_FragColor = vec4(vCol * tone, uAlpha);
}`;

const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

const C = {
	sky: hex(0xdcebf0),
	grassA: hex(0xa9d17c),
	grassB: hex(0x9dc870),
	gap: hex(0x84ae5e),
	soil: hex(0xb08a60),
	furrow: hex(0x9c7850),
	earth: hex(0x8f6e4c),
	earthLow: hex(0x7c5e41),
	stone: hex(0xe2ddd0),
	stoneMark: hex(0xc6c0b0),
	trunk: hex(0x8b6b4a),
	leaf: hex(0x5fa862),
	leafDark: hex(0x4f9858),
	bush: hex(0x72b86c),
	pumpkin: hex(0xf2913d),
	stem: hex(0x5f9450),
	petal: hex(0xf7cc48),
	seed: hex(0x7a5230),
	hay: hex(0xe9c96e),
	poleWhite: hex(0xf5f2ea),
	poleRed: hex(0xe4594d),
	body: hex(0xf8f5ef),
	accent: hex(0xff7a3d),
	arm: hex(0x4b5563),
	pod: hex(0x9aa3ad),
	prop: hex(0x2f3640),
	skid: hex(0x6b7280),
	parcel: hex(0xc79a62),
	tape: hex(0xe9dcc0),
};

// ---------- mesh building ----------

function mesh() {
	const v = [];
	const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const norm = (a) => {
		const l = Math.hypot(a[0], a[1], a[2]) || 1;
		return [a[0] / l, a[1] / l, a[2] / l];
	};
	const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const m = {
		v,
		tri(a, b, c, col) {
			const n = norm(cross(sub(b, a), sub(c, a)));
			for (const p of [a, b, c]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2]);
		},
		quad(a, b, c, d, col) {
			m.tri(a, b, c, col);
			m.tri(a, c, d, col);
		},
		/** Flat rectangle facing up. */
		rect(x0, y0, x1, y1, z, col) {
			m.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], col);
		},
		/** Box centred on c with size s, turned by yaw about the vertical axis. */
		box(c, s, col, yaw = 0) {
			const cs = Math.cos(yaw), sn = Math.sin(yaw);
			const P = (x, y, z) => {
				const px = (x * s[0]) / 2, py = (y * s[1]) / 2;
				return [c[0] + px * cs - py * sn, c[1] + px * sn + py * cs, c[2] + (z * s[2]) / 2];
			};
			m.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), col); // top
			m.quad(P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1), P(-1, -1, -1), col); // bottom
			m.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), col);
			m.quad(P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1), col);
			m.quad(P(1, 1, -1), P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), col);
			m.quad(P(-1, 1, -1), P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), col);
		},
		/** Upright prism or cone: base centre c, bottom radius r0, top radius r1, height h. */
		cyl(c, r0, r1, h, seg, col, capCol = col) {
			for (let i = 0; i < seg; i++) {
				const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
				const b0 = [c[0] + Math.cos(a0) * r0, c[1] + Math.sin(a0) * r0, c[2]];
				const b1 = [c[0] + Math.cos(a1) * r0, c[1] + Math.sin(a1) * r0, c[2]];
				const t0 = [c[0] + Math.cos(a0) * r1, c[1] + Math.sin(a0) * r1, c[2] + h];
				const t1 = [c[0] + Math.cos(a1) * r1, c[1] + Math.sin(a1) * r1, c[2] + h];
				if (r1 > 0) {
					m.quad(b0, b1, t1, t0, col);
					m.tri([c[0], c[1], c[2] + h], t0, t1, capCol);
				} else m.tri(b0, b1, [c[0], c[1], c[2] + h], col);
			}
		},
		/** Faceted ball centred on c. sz squashes it vertically. */
		ball(c, r, col, seg = 7, rings = 4, sz = 1) {
			const P = (i, j) => {
				const th = (j / rings) * Math.PI, ph = (i / seg) * Math.PI * 2;
				return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * sz * Math.cos(th)];
			};
			for (let j = 0; j < rings; j++)
				for (let i = 0; i < seg; i++) {
					if (j > 0) m.tri(P(i, j), P(i, j + 1), P(i + 1, j), col);
					if (j < rings - 1) m.tri(P(i + 1, j), P(i, j + 1), P(i + 1, j + 1), col);
				}
		},
		/** Flat disc or ring facing up. */
		ring(c, r0, r1, col, seg = 28) {
			for (let i = 0; i < seg; i++) {
				const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
				const p = (a, r) => [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, c[2]];
				if (r0 > 0) m.quad(p(a0, r0), p(a0, r1), p(a1, r1), p(a1, r0), col);
				else m.tri(c, p(a0, r1), p(a1, r1), col);
			}
		},
	};
	return m;
}

// ---------- the scene ----------

const N = 4; // tiles run from -N to N in each direction
const SOIL = new Set(['3,0', '3,1', '4,0', '4,1', '-3,-2', '-3,-3', '-4,-2', '-4,-3', '-2,4', '-1,4', '0,4', '1,4', '1,-4', '2,-4']);

function buildGround() {
	const g = mesh();
	g.rect(-FIELD, -FIELD, FIELD, FIELD, 0, C.gap);
	for (let i = -N; i <= N; i++)
		for (let j = -N; j <= N; j++) {
			const soil = SOIL.has(`${i},${j}`);
			const pad = i === 0 && j === 0;
			const col = pad ? C.stone : soil ? C.soil : (i + j) & 1 ? C.grassA : C.grassB;
			g.rect(i - 0.47, j - 0.47, i + 0.47, j + 0.47, 0, col);
			if (soil) for (let k = -1; k <= 1; k++) g.rect(i - 0.38, j + k * 0.28 - 0.035, i + 0.38, j + k * 0.28 + 0.035, 0, C.furrow);
		}
	g.ring([0, 0, 0], 0.3, 0.36, C.stoneMark, 32);
	g.ring([0, 0, 0], 0, 0.07, C.stoneMark, 16);
	return g;
}

function buildProps() {
	const p = mesh();
	const tree = (x, y, s = 1) => {
		p.cyl([x, y, 0], 0.1 * s, 0.08 * s, 0.75 * s, 6, C.trunk);
		p.ball([x, y, 1.25 * s], 0.62 * s, C.leaf, 7, 4, 0.95);
		p.ball([x + 0.22 * s, y - 0.18 * s, 1.75 * s], 0.4 * s, C.leafDark, 6, 4, 0.95);
	};
	tree(4, 4, 1.15);
	tree(4, 2.9, 0.85);
	tree(2.9, 4, 0.9);
	tree(-4, 4, 1);
	tree(4, -4, 0.9);

	const bush = (x, y, s = 1) => {
		p.ball([x, y, 0.2 * s], 0.34 * s, C.bush, 7, 4, 0.8);
		p.ball([x + 0.2 * s, y + 0.12 * s, 0.16 * s], 0.24 * s, C.leaf, 6, 4, 0.8);
	};
	bush(-4, 2);
	bush(-4, 3, 0.85);
	bush(-3, 4.05, 0.9);
	bush(2, 4.1, 0.8);

	const pumpkin = (x, y, s = 1) => {
		p.ball([x, y, 0.19 * s], 0.27 * s, C.pumpkin, 8, 4, 0.72);
		p.cyl([x, y, 0.36 * s], 0.035, 0.025, 0.1, 5, C.stem);
	};
	pumpkin(3, 0.05, 1.05);
	pumpkin(3.05, 1, 0.9);
	pumpkin(4, 0, 0.85);
	pumpkin(3.95, 1.05, 1.1);

	const sunflower = (x, y, h) => {
		p.cyl([x, y, 0], 0.03, 0.025, h, 5, C.stem);
		p.ball([x, y, h + 0.02], 0.2, C.petal, 8, 3, 0.35);
		p.ball([x, y, h + 0.07], 0.1, C.seed, 6, 3, 0.4);
	};
	for (let i = -2; i <= 1; i++) {
		sunflower(i - 0.2, 4.12, 1.0 + ((i + 2) % 2) * 0.15);
		sunflower(i + 0.22, 3.85, 0.85 + ((i + 3) % 2) * 0.15);
	}

	// young crops in the front soil beds
	for (const [tx, ty] of [[-3, -2], [-3, -3], [-4, -2], [-4, -3]])
		for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) p.cyl([tx + a * 0.26, ty + b * 0.28, 0], 0.07, 0, 0.2, 5, C.stem);

	p.box([1, -4, 0.19], [0.7, 0.42, 0.38], C.hay, 0.2);
	p.box([2.02, -3.95, 0.19], [0.7, 0.42, 0.38], C.hay, -0.25);
	p.box([1.5, -4.02, 0.57], [0.7, 0.42, 0.38], C.hay, 0.05);

	// measuring pole: one band every half metre
	const px = -1.6, py = 1.6;
	p.cyl([px, py, 0], 0.13, 0.11, 0.06, 8, C.stoneMark);
	for (let k = 0; k < 8; k++) p.cyl([px, py, 0.06 + k * 0.5], 0.04, 0.04, 0.5, 6, k & 1 ? C.poleWhite : C.poleRed);
	return p;
}

/** The sides of the block of earth the field sits on (only the two faces the camera can see). */
function buildCliff() {
	const c = mesh();
	const F = FIELD;
	const band = (z0, z1, col) => {
		c.quad([-F, -F, z0], [F, -F, z0], [F, -F, z1], [-F, -F, z1], col);
		c.quad([-F, F, z0], [-F, -F, z0], [-F, -F, z1], [-F, F, z1], col);
	};
	band(-0.14, 0, C.gap);
	band(-0.6, -0.14, C.earth);
	band(-0.95, -0.6, C.earthLow);
	return c;
}

function buildDrone() {
	const d = mesh();
	d.box([0, 0, 0], [0.19, 0.13, 0.06], C.body);
	d.box([-0.01, 0, 0.04], [0.1, 0.09, 0.03], C.body);
	d.box([0.085, 0, 0.012], [0.05, 0.09, 0.05], C.accent); // nose
	ROTORS.forEach((r, i) => {
		const yaw = Math.atan2(r.y, r.x);
		d.box([r.x / 2, r.y / 2, 0], [Math.hypot(r.x, r.y), 0.026, 0.02], C.arm, yaw);
		d.cyl([r.x, r.y, -0.012], 0.028, 0.026, 0.06, 8, i < 2 ? C.accent : C.pod);
	});
	for (const side of [-1, 1]) {
		d.box([0, side * 0.075, -0.075], [0.22, 0.014, 0.014], C.skid);
		for (const fx of [-0.06, 0.06]) d.box([fx, side * 0.066, -0.05], [0.012, 0.012, 0.05], C.skid, 0);
	}
	return d;
}

function buildBlades() {
	const b = mesh();
	b.box([0, 0, 0], [0.2, 0.022, 0.006], C.prop);
	b.cyl([0, 0, -0.004], 0.014, 0.012, 0.014, 6, C.prop);
	return b;
}

// ---------- matrices (column-major) ----------

function modelMatrix(out, pos, q, s) {
	const [w, x, y, z] = q;
	out[0] = (1 - 2 * (y * y + z * z)) * s; out[1] = 2 * (x * y + w * z) * s; out[2] = 2 * (x * z - w * y) * s; out[3] = 0;
	out[4] = 2 * (x * y - w * z) * s; out[5] = (1 - 2 * (x * x + z * z)) * s; out[6] = 2 * (y * z + w * x) * s; out[7] = 0;
	out[8] = 2 * (x * z + w * y) * s; out[9] = 2 * (y * z - w * x) * s; out[10] = (1 - 2 * (x * x + y * y)) * s; out[11] = 0;
	out[12] = pos[0]; out[13] = pos[1]; out[14] = pos[2]; out[15] = 1;
	return out;
}

/** out = a * (translate(t) * rotateZ(angle)) */
function childMatrix(out, a, t, angle) {
	const c = Math.cos(angle), s = Math.sin(angle);
	for (let r = 0; r < 4; r++) {
		const a0 = a[r], a1 = a[4 + r], a2 = a[8 + r], a3 = a[12 + r];
		out[r] = a0 * c + a1 * s;
		out[4 + r] = -a0 * s + a1 * c;
		out[8 + r] = a2;
		out[12 + r] = a0 * t[0] + a1 * t[1] + a2 * t[2] + a3;
	}
	return out;
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const NO_TURN = [1, 0, 0, 0];
export const DRONE_SCALE = 1.9; // drawn larger than its physical size so it reads on small screens

export function createRenderer(canvas) {
	const gl = canvas.getContext('webgl', { antialias: true, alpha: false, stencil: true, depth: true });
	if (!gl) return null;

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
	const loc = {};
	for (const n of ['uVP', 'uModel', 'uFlat', 'uLight', 'uSolid', 'uAlpha']) loc[n] = gl.getUniformLocation(prog, n);
	const attr = ['aPos', 'aNor', 'aCol'].map((n) => gl.getAttribLocation(prog, n));
	attr.forEach((a) => gl.enableVertexAttribArray(a));

	const upload = (m) => {
		const buf = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buf);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
		return { buf, count: m.v.length / 9 };
	};
	const disc = mesh();
	disc.ring([0, 0, 0], 0, 0.105, C.prop, 20);
	const ring = mesh();
	ring.ring([0, 0, 0], 0.66, 0.72, C.accent, 44);
	ring.tri([0.71, -0.1, 0], [0.92, 0, 0], [0.71, 0.1, 0], C.accent); // points the way the nose should face
	const spot = mesh();
	spot.ring([0, 0, 0], 0.55, 0.72, C.accent, 32);
	spot.ring([0, 0, 0], 0, 0.2, C.accent, 16);
	const unit = mesh();
	unit.box([0, 0, 0.5], [1, 1, 1], C.prop);
	const parcel = mesh();
	parcel.box([0, 0, -0.19], [0.15, 0.15, 0.13], C.parcel);
	parcel.box([0, 0, -0.19], [0.155, 0.04, 0.135], C.tape);
	parcel.box([0, 0, -0.1], [0.012, 0.012, 0.06], C.skid);
	const flag = mesh();
	flag.box([0.13, 0, 0], [0.2, 0.03, 0.09], C.accent);


	const M = {
		ground: upload(buildGround()),
		props: upload(buildProps()),
		cliff: upload(buildCliff()),
		drone: upload(buildDrone()),
		blades: upload(buildBlades()),
		disc: upload(disc),
		ring: upload(ring),
		unit: upload(unit),
		disc2: upload(spot),
		parcel: upload(parcel),
		flag: upload(flag),
	};

	const drawMesh = (m, model) => {
		gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
		gl.vertexAttribPointer(attr[0], 3, gl.FLOAT, false, 36, 0);
		gl.vertexAttribPointer(attr[1], 3, gl.FLOAT, false, 36, 12);
		gl.vertexAttribPointer(attr[2], 3, gl.FLOAT, false, 36, 24);
		gl.uniformMatrix4fv(loc.uModel, false, model);
		gl.drawArrays(gl.TRIANGLES, 0, m.count);
	};

	// Isometric camera: looks down from the (-x, -y) corner, 33 degrees above the horizon.
	const k = Math.tan((33 * Math.PI) / 180) * Math.SQRT2;
	const dl = Math.hypot(1, 1, k);
	const D = [-1 / dl, -1 / dl, k / dl]; // from the scene towards the camera
	const R = [Math.SQRT1_2, -Math.SQRT1_2, 0]; // screen right
	const U = [D[1] * R[2] - D[2] * R[1], D[2] * R[0] - D[0] * R[2], D[0] * R[1] - D[1] * R[0]]; // screen up
	const vp = new Float32Array(16);
	const light = [-0.22, -0.62, 0.75];
	const ll = Math.hypot(...light);
	gl.uniform3f(loc.uLight, light[0] / ll, light[1] / ll, light[2] / ll);

	let pxPerM = 50;
	const resize = () => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = Math.max(2, Math.round(canvas.clientWidth * dpr));
		const h = Math.max(2, Math.round(canvas.clientHeight * dpr));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		gl.viewport(0, 0, w, h);
		// Show about 5.8 m of height; on narrow screens keep at least 5.4 m of width in view.
		pxPerM = Math.min(h / 5.8, w / 5.4);
	};
	resize();

	const centre = [0, 0, 1.65];
	const body = new Float32Array(16), child = new Float32Array(16), tmp = new Float32Array(16), tmp2 = new Float32Array(16);
	const SHADOW = [0.16, 0.28, 0.2];

	/**
	 * @param s    the simulation
	 * @param view { cam: [x, y] ground point the camera is centred over, blade: [4 angles], locked: bool,
	 *               ring: { pos, q } where and at what attitude the drone is being asked to be,
	 *               target: [x, y] ground point to mark, or null, streaks: [[x, y, z]] wind marks }
	 */
	const draw = (s, view) => {
		const w = canvas.width, h = canvas.height;
		const cx = view.cam[0], cy = view.cam[1], cz = 1.65;
		centre[0] = cx; centre[1] = cy; centre[2] = cz;
		const sx = (2 * pxPerM) / w, sy = (2 * pxPerM) / h, sz = -1 / 60;
		const rows = [[R, sx], [U, sy], [D, sz]];
		for (let r = 0; r < 3; r++) {
			const [a, sc] = rows[r];
			vp[r] = a[0] * sc; vp[4 + r] = a[1] * sc; vp[8 + r] = a[2] * sc;
			vp[12 + r] = -(a[0] * cx + a[1] * cy + a[2] * cz) * sc;
		}
		vp[3] = vp[7] = vp[11] = 0; vp[15] = 1;
		gl.uniformMatrix4fv(loc.uVP, false, vp);

		gl.clearColor(C.sky[0], C.sky[1], C.sky[2], 1);
		gl.clearStencil(0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		gl.uniform1f(loc.uFlat, 0);
		gl.uniform4f(loc.uSolid, 0, 0, 0, 0);
		gl.uniform1f(loc.uAlpha, 1);

		modelMatrix(body, s.pos, s.q, DRONE_SCALE);

		// 1. The field itself. It marks the stencil, so shadows only land on it.
		gl.disable(gl.DEPTH_TEST);
		gl.depthMask(false);
		gl.disable(gl.BLEND);
		gl.enable(gl.STENCIL_TEST);
		gl.stencilFunc(gl.ALWAYS, 1, 0xff);
		gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
		drawMesh(M.ground, IDENTITY);

		// 2. Shadows, cast straight down. The stencil stops overlapping shadows darkening twice.
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.stencilFunc(gl.EQUAL, 1, 0xff);
		gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
		gl.uniform1f(loc.uFlat, 1);
		gl.uniform4f(loc.uSolid, SHADOW[0], SHADOW[1], SHADOW[2], 0.26);
		drawMesh(M.props, IDENTITY);
		const lift = Math.max(0, s.pos[2] - REST_Z);
		gl.uniform4f(loc.uSolid, SHADOW[0], SHADOW[1], SHADOW[2], 0.36 - Math.min(lift, 4) * 0.035);
		drawMesh(M.drone, body);
		for (let i = 0; i < 4; i++) drawMesh(M.disc, childMatrix(child, body, [ROTORS[i].x, ROTORS[i].y, 0.05], 0));
		const parcelAt = s.payload > 0 ? childMatrix(tmp2, body, [s.payloadAt[0], s.payloadAt[1], 0], 0) : null;
		if (parcelAt) drawMesh(M.parcel, parcelAt);
		gl.disable(gl.STENCIL_TEST);
		gl.disable(gl.BLEND);
		gl.uniform1f(loc.uFlat, 0);
		gl.uniform4f(loc.uSolid, 0, 0, 0, 0);

		// 3. Solid things
		gl.enable(gl.DEPTH_TEST);
		gl.depthMask(true);
		drawMesh(M.cliff, IDENTITY);
		drawMesh(M.props, IDENTITY);
		modelMatrix(tmp, [-1.6, 1.6, s.set.height], NO_TURN, 1);
		drawMesh(M.flag, tmp); // set-point marker on the measuring pole
		drawMesh(M.drone, body);
		if (parcelAt) drawMesh(M.parcel, parcelAt);
		for (let i = 0; i < 4; i++) drawMesh(M.blades, childMatrix(child, body, [ROTORS[i].x, ROTORS[i].y, 0.052], view.blade[i]));

		// 4. Guides: a plumb line down to the shadow and a ring at the set-point height
		gl.enable(gl.BLEND);
		gl.depthMask(false);
		if (lift > 0.02) {
			modelMatrix(tmp, [s.pos[0], s.pos[1], 0], NO_TURN, 1);
			tmp[0] = 0.012; tmp[5] = 0.012; tmp[10] = s.pos[2] - 0.1 * DRONE_SCALE;
			gl.uniform4f(loc.uSolid, 0.15, 0.2, 0.25, 0.35);
			drawMesh(M.unit, tmp);
		}
		// Wind marks: short streaks that drift across the field
		if (view.streaks.length) {
			const wl = Math.hypot(s.wind[0], s.wind[1]) || 1;
			const dx = s.wind[0] / wl, dy = s.wind[1] / wl;
			gl.uniform4f(loc.uSolid, 1, 1, 1, 0.6);
			for (const p of view.streaks) {
				tmp.set(IDENTITY);
				tmp[0] = dx * 0.55; tmp[1] = dy * 0.55;
				tmp[4] = -dy * 0.02; tmp[5] = dx * 0.02;
				tmp[10] = 0.02;
				tmp[12] = p[0]; tmp[13] = p[1]; tmp[14] = p[2];
				drawMesh(M.unit, tmp);
			}
		}
		if (view.target) {
			// Where the drone is being sent: a mark on the ground and a post up to the ring
			gl.uniform4f(loc.uSolid, C.accent[0], C.accent[1], C.accent[2], 0.9);
			modelMatrix(tmp, [view.target[0], view.target[1], 0.012], NO_TURN, 0.42);
			drawMesh(M.disc2, tmp);
			modelMatrix(tmp, [view.target[0], view.target[1], 0], NO_TURN, 1);
			tmp[0] = 0.012; tmp[5] = 0.012; tmp[10] = view.ring.pos[2];
			gl.uniform4f(loc.uSolid, C.accent[0], C.accent[1], C.accent[2], 0.5);
			drawMesh(M.unit, tmp);
		}
		modelMatrix(tmp, view.ring.pos, view.ring.q, 1);
		if (view.locked) gl.uniform4f(loc.uSolid, 1, 1, 1, 0.95);
		else gl.uniform4f(loc.uSolid, C.accent[0], C.accent[1], C.accent[2], 0.9);
		drawMesh(M.ring, tmp);
		for (let i = 0; i < 4; i++) {
			gl.uniform4f(loc.uSolid, C.prop[0], C.prop[1], C.prop[2], 0.05 + 0.28 * Math.min(s.rotor[i] * 1.4, 1));
			drawMesh(M.disc, childMatrix(child, body, [ROTORS[i].x, ROTORS[i].y, 0.053], 0));
		}
		gl.uniform4f(loc.uSolid, 0, 0, 0, 0);
		gl.depthMask(true);
		gl.disable(gl.BLEND);
	};

	/** The point on the ground under a place on the screen (client coordinates). */
	const pick = (clientX, clientY) => {
		const rect = canvas.getBoundingClientRect();
		const scale = canvas.width / rect.width / pxPerM;
		const xv = (clientX - rect.left - rect.width / 2) * scale;
		const yv = (rect.height / 2 - (clientY - rect.top)) * scale;
		const t = -(centre[2] + yv * U[2]) / D[2];
		return [centre[0] + xv * R[0] + yv * U[0] + t * D[0], centre[1] + xv * R[1] + yv * U[1] + t * D[1]];
	};

	return { draw, resize, pick };
}
