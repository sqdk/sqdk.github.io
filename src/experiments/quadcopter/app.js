// Page logic for the quadcopter experiment: runs the simulation, draws the scene, and builds the
// controls for each stage. The stage in view decides which control loops are flying the drone.

import { Sim, SCENARIOS, LOOPS, ROTORS, DT, FIELD, attitude } from './sim.js';
import { createRenderer } from './render.js';

const $ = (id) => document.getElementById(id);
const CYAN = '#00f2ea', WARM = '#ff9d5c';
const WINDOW_S = 12; // seconds of history in the plot
const SAMPLE_HZ = 30;
const pct = (v) => (v >= 0 ? '+' : '−') + Math.abs(Math.round(v * 100));
const deg = (v) => (Math.abs(v) < 0.05 ? '0.0' : v.toFixed(1)) + '°';
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const metres = (v) => (Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2)) + ' m';

const sim = new Sim();
const view = $('view');
let renderer = null;
try {
	renderer = createRenderer(view);
} catch (e) {
	console.warn(e);
}

// ---------- the stages ----------
// gain sliders show round numbers; `scale` converts a slider value to the controller's own units.

const STAGES = [
	{
		id: 'height',
		loop: 'height',
		prior: [],
		setpoints: [{ key: 'height', label: 'Height', min: 0.3, max: 4, step: 0.05, show: (v) => v.toFixed(2) + ' m' }],
		gains: { kp: { max: 150, scale: 0.01 }, ki: { max: 150, scale: 0.01 }, kd: { max: 80, scale: 0.01 } },
		axes: [{ pid: 'height', color: CYAN }],
		barScale: 1,
		past: (v) => `${Math.round(v * 100)} cm`,
		minPast: 0.005,
		hud: () => [['height', sim.pos[2].toFixed(2) + ' m', sim.set.height.toFixed(2) + ' m']],
		sum: () => {
			const h = sim.pid.height;
			return `P ${pct(h.p)} · I ${pct(h.i)} · D ${pct(h.d)} = <b>${Math.round(sim.throttle * 100)}%</b> rotor speed`;
		},
		plot: { label: 'height', min: 0, max: 4.5, grid: 1, traces: [{ color: CYAN, value: () => sim.pos[2], target: () => sim.set.height }] },
		locked: () => Math.abs(sim.pos[2] - sim.set.height) <= 0.05,
	},
	{
		id: 'tilt',
		loop: 'tilt',
		prior: ['height'],
		setpoints: [
			{ key: 'pitch', label: 'Forward', min: -25, max: 25, step: 1, show: (v) => v + '°', color: CYAN },
			{ key: 'roll', label: 'Right', min: -25, max: 25, step: 1, show: (v) => v + '°', color: WARM },
		],
		level: 'Level',
		gains: { kp: { max: 150, scale: 0.0002 }, ki: { max: 150, scale: 0.0005 }, kd: { max: 120, scale: 0.00004 } },
		axes: [{ pid: 'pitch', color: CYAN }, { pid: 'roll', color: WARM }],
		barScale: 0.25,
		past: (v) => `${v.toFixed(1)}°`,
		minPast: 0.05,
		hud: () => [
			['forward', deg(sim.pitch), deg(sim.set.pitch)],
			['right', deg(sim.roll), deg(sim.set.roll)],
		],
		sum: () => {
			const fb = Math.round(sim.bias.pitch * 100), lr = Math.round(sim.bias.roll * 100);
			const pair = (v, plus, minus) => `${v >= 0 ? plus : minus} <b>+${Math.abs(v)}%</b> / ${v >= 0 ? minus : plus} <b>−${Math.abs(v)}%</b>`;
			return `${pair(fb, 'rear', 'front')} · ${pair(lr, 'left', 'right')}`;
		},
		plot: {
			label: 'tilt',
			min: -35,
			max: 35,
			grid: 10,
			traces: [
				{ color: CYAN, value: () => sim.pitch, target: () => sim.set.pitch },
				{ color: WARM, value: () => sim.roll, target: () => sim.set.roll },
			],
		},
		locked: () => Math.hypot(sim.pitch - sim.set.pitch, sim.roll - sim.set.roll) <= 1,
	},
	{
		id: 'yaw',
		loop: 'yaw',
		prior: ['height', 'tilt'],
		setpoints: [{ key: 'heading', label: 'Heading', min: -180, max: 180, step: 5, show: (v) => v + '°' }],
		gains: { kp: { max: 150, scale: 0.0002 }, ki: { max: 150, scale: 0.0002 }, kd: { max: 150, scale: 0.0001 } },
		axes: [{ pid: 'yaw', color: CYAN }],
		barScale: 0.3,
		past: (v) => `${Math.round(v)}°`,
		minPast: 0.5,
		hud: () => [['heading', deg(sim.heading), deg(sim.set.heading)]],
		sum: () => {
			const v = Math.round(sim.bias.yaw * 100);
			return `${v >= 0 ? 'clockwise' : 'counter-clockwise'} pair <b>+${Math.abs(v)}%</b> / ${v >= 0 ? 'counter-clockwise' : 'clockwise'} pair <b>−${Math.abs(v)}%</b>`;
		},
		plot: { label: 'heading', min: -180, max: 180, grid: 90, wraps: true, traces: [{ color: CYAN, value: () => sim.heading, target: () => sim.set.heading }] },
		locked: () => Math.abs(wrap(sim.set.heading - sim.heading)) <= 2,
	},
	{
		id: 'position',
		loop: 'position',
		prior: ['height', 'tilt', 'yaw'],
		setpoints: [
			{ key: 'x', label: 'Along', min: -4, max: 4, step: 0.25, show: (v) => v.toFixed(2) + ' m', color: CYAN },
			{ key: 'y', label: 'Across', min: -4, max: 4, step: 0.25, show: (v) => v.toFixed(2) + ' m', color: WARM },
			{ key: 'height', label: 'Height', min: 0.5, max: 4, step: 0.05, show: (v) => v.toFixed(2) + ' m' },
		],
		gains: { kp: { max: 150, scale: 0.5 }, ki: { max: 150, scale: 0.1 }, kd: { max: 150, scale: 0.5 } },
		axes: [{ pid: 'x', color: CYAN }, { pid: 'y', color: WARM }],
		barScale: 25,
		past: (v) => `${Math.round(v * 100)} cm`,
		minPast: 0.005,
		hud: () => [
			['along', metres(sim.pos[0]), metres(sim.set.x)],
			['across', metres(sim.pos[1]), metres(sim.set.y)],
			['height', metres(sim.pos[2]), metres(sim.set.height)],
		],
		sum: () => {
			const p = Math.round(sim.set.pitch), r = Math.round(sim.set.roll);
			return `Asking the tilt loops for <b>${Math.abs(p)}°</b> ${p >= 0 ? 'forward' : 'back'} · <b>${Math.abs(r)}°</b> ${r >= 0 ? 'right' : 'left'}`;
		},
		plot: {
			label: 'position',
			min: -4.5,
			max: 4.5,
			grid: 1.5,
			traces: [
				{ color: CYAN, value: () => sim.pos[0], target: () => sim.set.x },
				{ color: WARM, value: () => sim.pos[1], target: () => sim.set.y },
			],
		},
		locked: () => Math.hypot(sim.set.x - sim.pos[0], sim.set.y - sim.pos[1], sim.set.height - sim.pos[2]) <= 0.1,
	},
];
// ---------- the control path ----------
// One row per loop: what it measures, what its PID puts out, and which rotors that reaches.
// pattern is the sign each rotor gets for a positive output: front left, front right, rear right, rear left.
const signed = (v, unit, digits = 0) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(digits) + unit;
const PATH = {
	height: {
		name: 'Height', measured: () => metres(sim.pos[2]), target: () => metres(sim.set.height),
		out: () => sim.throttle, show: (v) => Math.round(v * 100) + '%', reach: 'all four', pattern: [1, 1, 1, 1], level: true,
	},
	pitch: {
		name: 'Tilt, front to back', measured: () => deg(sim.pitch), target: () => deg(sim.set.pitch),
		out: () => sim.bias.pitch, show: (v) => signed(v * 100, '%'), reach: 'rear vs front', pattern: [-1, -1, 1, 1],
	},
	roll: {
		name: 'Tilt, left to right', measured: () => deg(sim.roll), target: () => deg(sim.set.roll),
		out: () => sim.bias.roll, show: (v) => signed(v * 100, '%'), reach: 'left vs right', pattern: [1, -1, -1, 1],
	},
	yaw: {
		name: 'Heading', measured: () => deg(sim.heading), target: () => deg(sim.set.heading),
		out: () => sim.bias.yaw, show: (v) => signed(v * 100, '%'), reach: 'diagonal pairs', pattern: [1, -1, 1, -1],
	},
	x: {
		name: 'Position, along', measured: () => metres(sim.pos[0]), target: () => metres(sim.set.x),
		out: () => sim.pid.x.p + sim.pid.x.i + sim.pid.x.d, show: (v) => signed(Math.max(-25, Math.min(25, v)), '°'), feeds: 'tilt set points',
	},
	y: {
		name: 'Position, across', measured: () => metres(sim.pos[1]), target: () => metres(sim.set.y),
		out: () => sim.pid.y.p + sim.pid.y.i + sim.pid.y.d, show: (v) => signed(Math.max(-25, Math.min(25, v)), '°'), feeds: 'tilt set points',
	},
};
// Row order per stage. In the last stage the position loops sit above the tilt loops they feed.
const PATH_ROWS = { height: ['height'], tilt: ['height', 'pitch', 'roll'], yaw: ['height', 'pitch', 'roll', 'yaw'], position: ['x', 'y', 'pitch', 'roll', 'height', 'yaw'] };
const PATH_NEW = { height: ['height'], tilt: ['pitch', 'roll'], yaw: ['yaw'], position: ['x', 'y'] };
const FEEDS = { x: 'pitch', y: 'roll' }; // which tilt loop each position loop mainly drives
const ROTOR_TAGS = ['FL', 'FR', 'RR', 'RL'];
const ROTOR_ORDER = [0, 1, 3, 2]; // top to bottom in the diagram: front left, front right, rear left, rear right

// A wiring diagram: measurements on the left, PID blocks in the middle, the four rotors on the right.
// The height loop's output is the signal that runs to every rotor. From the tilt stage on, each
// rotor's line passes through a bias node that scales it by a percentage, and the tilt and rotation
// loops wire into those nodes: warm and solid where a loop adds to a rotor's bias, cool and dashed
// where it takes away, thicker the harder it pushes.
function buildPath(st) {
	const box = st.section.querySelector('.path');
	if (!box) return;
	const rows = PATH_ROWS[st.id];
	const GAP = 46, TOP = 30;
	const H = TOP + rows.length * GAP - 6;
	const y = (i) => TOP + i * GAP;
	const hasBias = rows.length > 1;
	const OUT_X = [100, 152], PID_X = [186, 246], NODE_X = [282, 318], ROTOR_X = hasBias ? 366 : 352;
	const rotorY = (k) => (rows.length === 1 ? 14 + k * 16 : 22 + (k * (H - 44)) / 3);
	let wires = '', nodes = '';
	const fedBy = Object.fromEntries(Object.entries(FEEDS).map(([from, to]) => [to, from]));
	rows.forEach((id, i) => {
		const r = PATH[id];
		const outer = !!r.feeds;
		const fed = st.id === 'position' && fedBy[id];
		const [x0, x1] = outer ? OUT_X : PID_X;
		const cls = PATH_NEW[st.id].includes(id) ? ' new' : '';
		// measurement in, on the left
		nodes += `<text class="w-name" x="2" y="${y(i) - 5}">${r.name}</text><text class="w-val" x="2" y="${y(i) + 8}" data-m="${id}"></text>`;
		nodes += `<text class="w-set" x="2" y="${y(i) + 19}">${fed ? '' : 'set '}<tspan data-t="${id}"></tspan></text>`;
		wires += `<path class="w-in" d="M92 ${y(i)} H${x0}"/>`;
		// the PID block
		nodes += `<g class="w-pid${cls}"><rect x="${x0}" y="${y(i) - 15}" width="${x1 - x0}" height="30" rx="6"/><text x="${(x0 + x1) / 2}" y="${y(i) - 3}" class="w-tag">PID</text><text x="${(x0 + x1) / 2}" y="${y(i) + 10}" class="w-out" data-o="${id}"></text></g>`;
		if (outer) {
			// a position loop's output becomes a tilt loop's set point
			const j = rows.indexOf(FEEDS[id]);
			wires += `<path class="w-feed" data-f="${id}" d="M${x1} ${y(i)} C${x1 + 22} ${y(i)}, ${PID_X[0] - 26} ${y(j) - 9}, ${PID_X[0]} ${y(j) - 9}"/>`;
		} else {
			for (let k = 0; k < 4; k++) {
				const rot = ROTOR_ORDER[k];
				const endX = hasBias ? NODE_X[0] : ROTOR_X - 13;
				wires += `<path class="w-wire" data-w="${id}:${rot}" d="M${x1} ${y(i)} C${x1 + 24} ${y(i)}, ${endX - 30} ${rotorY(k)}, ${endX} ${rotorY(k)}"/>`;
			}
		}
	});
	if (st.id === 'position') nodes += `<text class="w-note" x="${PID_X[0] - 4}" y="${y(rows.indexOf('pitch')) - 21}">set points</text>`;
	for (let k = 0; k < 4; k++) {
		const rot = ROTOR_ORDER[k];
		const ry = rotorY(k);
		if (hasBias) {
			// bias node: scales the height loop's output for this one rotor
			wires += `<path class="w-link" d="M${NODE_X[1]} ${ry} H${ROTOR_X - 11}"/>`;
			nodes += `<g class="w-node" data-n="${rot}"><rect x="${NODE_X[0]}" y="${ry - 9}" width="${NODE_X[1] - NODE_X[0]}" height="18" rx="9"/><text x="${(NODE_X[0] + NODE_X[1]) / 2}" y="${ry + 3.5}" data-b="${rot}"></text></g>`;
			nodes += `<g class="w-rotor"><circle cx="${ROTOR_X}" cy="${ry}" r="11"/><text x="${ROTOR_X}" y="${ry + 3}">${ROTOR_TAGS[rot]}</text></g>`;
		} else {
			nodes += `<g class="w-rotor"><circle cx="${ROTOR_X}" cy="${ry}" r="7"/><text class="w-tag" x="${ROTOR_X + 12}" y="${ry + 3}" style="text-anchor:start">${ROTOR_TAGS[rot]}</text></g>`;
		}
	}
	box.innerHTML = `<svg viewBox="0 0 400 ${H}" role="img" aria-label="Wiring from each measurement through its PID to the rotors">${wires}${nodes}</svg>
		<p class="w-key">${
			hasBias
				? 'Each rotor runs at the height output, scaled by its bias. <i class="k-up"></i>adds to the bias <i class="k-down"></i>takes away'
				: 'One output, sent to all four rotors'
		} · FL front left, FR front right, RL rear left, RR rear right</p>`;
	const q = (sel) => box.querySelector(sel);
	st.path = rows.map((id) => ({
		id,
		r: PATH[id],
		m: q(`[data-m="${id}"]`),
		t: q(`[data-t="${id}"]`),
		o: q(`[data-o="${id}"]`),
		feed: q(`[data-f="${id}"]`),
		wires: [0, 1, 2, 3].map((rot) => q(`[data-w="${id}:${rot}"]`)),
	}));
	st.pathBias = [0, 1, 2, 3].map((rot) => ({ text: q(`[data-b="${rot}"]`), node: q(`[data-n="${rot}"]`) }));
}

function showPath(st) {
	if (!st.path) return;
	for (const p of st.path) {
		const v = p.r.out();
		p.m.textContent = p.r.measured();
		p.t.textContent = p.r.target();
		p.o.textContent = p.r.show(v);
		if (p.feed) p.feed.style.strokeWidth = (1 + 2.5 * Math.min(Math.abs(v) / 25, 1)).toFixed(2);
		p.wires.forEach((wire, rot) => {
			if (!wire) return;
			const push = p.r.level ? v : p.r.pattern[rot] * v * 4;
			const a = Math.min(Math.abs(push), 1);
			wire.setAttribute('class', 'w-wire ' + (push >= 0 ? 'up' : 'down'));
			wire.style.strokeWidth = (0.8 + 3 * a).toFixed(2);
			wire.style.opacity = (0.22 + 0.78 * a).toFixed(2);
		});
	}
	st.pathBias.forEach((b, rot) => {
		if (!b.text) return;
		const r = ROTORS[rot];
		const bias = Math.round((-sim.bias.pitch * r.fwd + sim.bias.roll * r.left - sim.bias.yaw * r.spin) * 100);
		b.text.textContent = (bias > 0 ? '+' : bias < 0 ? '−' : '±') + Math.abs(bias) + '%';
		b.node.setAttribute('class', 'w-node' + (bias > 0 ? ' up' : bias < 0 ? ' down' : ''));
	});
}

const TERMS = ['kp', 'ki', 'kd'];
const TERM_LETTER = { kp: 'P', ki: 'I', kd: 'D' };

// ---------- storage (per-viewer conveniences only) ----------

const store = {
	read(key) {
		try {
			return JSON.parse(localStorage.getItem('sqdk.quad.' + key));
		} catch (e) {
			return null;
		}
	},
	write(key, value) {
		try {
			localStorage.setItem('sqdk.quad.' + key, JSON.stringify(value));
			return true;
		} catch (e) {
			return false;
		}
	},
};
const mine = (loop) => {
	const g = store.read(loop + '.v1');
	return g && TERMS.every((k) => typeof g[k] === 'number') ? g : null;
};
const same = (a, b) => !!b && TERMS.every((k) => Math.abs(a[k] - b[k]) <= Math.abs(b[k]) * 1e-6 + 1e-9);

// ---------- build each stage's panel ----------

const savedResults = store.read('results.v1') || {};

for (const st of STAGES) {
	st.section = $(st.id);
	buildPath(st);
	st.panel = st.section.querySelector('.panel');
	st.work = { ...LOOPS[st.loop].example }; // the gains on this stage's sliders
	st.scenario = SCENARIOS[st.id][0];
	st.priorMine = false;
	st.results = Array.isArray(savedResults[st.id]) ? savedResults[st.id] : [];
	const id = (name) => `${st.id}-${name}`;

	st.panel.innerHTML = `
		<div class="group">
			<div class="label">Starting condition</div>
			<div class="seg" data-role="scenarios">
				${SCENARIOS[st.id].map((sc, i) => `<button type="button" data-sc="${sc.id}"><small>${['easy', 'medium', 'hard'][i]}</small>${sc.name}</button>`).join('')}
			</div>
			<p class="blurb" data-role="blurb"></p>
		</div>
		<div class="group">
			<div class="label">Set point${st.level ? `<button type="button" class="mini" data-role="level">${st.level}</button>` : ''}</div>
			${st.setpoints
				.map(
					(sp) => `<div class="row"><label for="${id(sp.key)}">${sp.color ? `<i class="dot" style="background:${sp.color}"></i>` : ''}${sp.label}</label>
				<input id="${id(sp.key)}" type="range" min="${sp.min}" max="${sp.max}" step="${sp.step}" data-sp="${sp.key}"><output for="${id(sp.key)}" data-out="${sp.key}"></output></div>`,
				)
				.join('')}
		</div>
		<div class="group">
			<div class="label">Gains <span class="units">· bars show what each term adds</span></div>
			${TERMS.map(
				(k) => `<div class="row term"><label for="${id(k)}">${TERM_LETTER[k]}</label><input id="${id(k)}" type="range" min="0" max="${st.gains[k].max}" step="1" data-gain="${k}">
				<output for="${id(k)}" data-out="${k}"></output><div class="bars" data-bars="${k}">${st.axes.map((a) => `<div class="bar"><i style="background:${a.color}"></i></div>`).join('')}</div></div>`,
			).join('')}
			<div class="sum" data-role="sum"></div>
		</div>
		<div class="group">
			<div class="label">Tuning</div>
			<div class="seg">
				<button type="button" data-use="example">Example</button>
				<button type="button" data-use="mine" disabled>Mine</button>
				<button type="button" data-use="zero">Zero</button>
			</div>
			<div class="tools">
				<button type="button" data-role="save">Save as mine</button>
				<button type="button" data-role="again">Run again</button>
			</div>
			${
				st.prior.length
					? `<div class="row prior"><span>Earlier loops</span><div class="seg two"><button type="button" data-prior="example">Example</button><button type="button" data-prior="mine">Mine</button></div></div>`
					: ''
			}
		</div>
		<div class="group">
			<div class="label">This run</div>
			<div class="result" data-role="result"></div>
			<details class="results">
				<summary>Earlier runs <span data-role="count"></span></summary>
				<ol data-role="results"></ol>
				<button type="button" class="mini" data-role="clear">Clear list</button>
			</details>
		</div>`;

	const q = (sel) => st.panel.querySelector(sel);
	st.el = {
		blurb: q('[data-role="blurb"]'),
		sum: q('[data-role="sum"]'),
		result: q('[data-role="result"]'),
		results: q('[data-role="results"]'),
		count: q('[data-role="count"]'),
		scenarios: [...st.panel.querySelectorAll('[data-sc]')],
		bars: TERMS.map((k) => [...q(`[data-bars="${k}"]`).querySelectorAll('i')]),
	};

	// Touching anything in a panel makes its stage the one being flown.
	const claim = () => activate(st, true);
	st.panel.addEventListener('pointerdown', claim);
	st.panel.addEventListener('focusin', claim);

	st.el.scenarios.forEach((b, i) =>
		b.addEventListener('click', () => {
			st.scenario = SCENARIOS[st.id][i];
			restart();
		}),
	);
	for (const sp of st.setpoints) {
		q(`[data-sp="${sp.key}"]`).addEventListener('input', (e) => {
			endRun();
			sim.setSetpoint(sp.key, Number(e.target.value));
			runIsCustom = true;
			showSetpoints(st);
		});
	}
	if (st.level)
		q('[data-role="level"]').addEventListener('click', () => {
			endRun();
			for (const sp of st.setpoints) sim.setSetpoint(sp.key, st.scenario.set[sp.key]);
			runIsCustom = true;
			showSetpoints(st);
		});
	for (const k of TERMS) {
		const slider = q(`[data-gain="${k}"]`);
		// While dragging, the change applies live. Letting go starts a clean run with the new value.
		slider.addEventListener('input', () => {
			endRun();
			st.work[k] = Number(slider.value) * st.gains[k].scale;
			sim.gains[st.loop][k] = st.work[k];
			showGains(st);
		});
		slider.addEventListener('change', () => restart());
	}
	const use = (g) => {
		if (!g) return;
		Object.assign(st.work, g);
		Object.assign(sim.gains[st.loop], g);
		showGains(st);
		restart();
	};
	q('[data-use="example"]').addEventListener('click', () => use(LOOPS[st.loop].example));
	q('[data-use="zero"]').addEventListener('click', () => use({ kp: 0, ki: 0, kd: 0 }));
	q('[data-use="mine"]').addEventListener('click', () => use(mine(st.loop)));
	q('[data-role="save"]').addEventListener('click', () => {
		flash(store.write(st.loop + '.v1', st.work) ? 'Saved as your tuning.' : 'Saving is not available in this browser.');
		STAGES.forEach(showGains);
	});
	q('[data-role="again"]').addEventListener('click', () => restart());
	for (const b of st.panel.querySelectorAll('[data-prior]'))
		b.addEventListener('click', () => {
			st.priorMine = b.dataset.prior === 'mine';
			applyGains(st);
			showGains(st);
			restart();
		});
	st.el.results.addEventListener('click', (e) => {
		const b = e.target.closest('button[data-i]');
		if (!b) return;
		const r = st.results[Number(b.dataset.i)];
		st.scenario = SCENARIOS[st.id].find((sc) => sc.id === r.sc) || st.scenario;
		use(Object.fromEntries(TERMS.map((k) => [k, r.g[k] * st.gains[k].scale])));
	});
	q('[data-role="clear"]').addEventListener('click', () => {
		st.results = [];
		saveResults();
		showResults(st);
	});
}

function showGains(st) {
	for (const k of TERMS) {
		const v = Math.round(st.work[k] / st.gains[k].scale);
		st.panel.querySelector(`[data-gain="${k}"]`).value = v;
		st.panel.querySelector(`[data-out="${k}"]`).textContent = v;
	}
	const m = mine(st.loop);
	const set = (name, on) => st.panel.querySelector(`[data-use="${name}"]`).setAttribute('aria-pressed', on);
	st.panel.querySelector('[data-use="mine"]').disabled = !m;
	set('example', same(st.work, LOOPS[st.loop].example));
	set('mine', same(st.work, m));
	set('zero', same(st.work, { kp: 0, ki: 0, kd: 0 }));
	if (st.prior.length) {
		const has = st.prior.some((p) => mine(p));
		if (!has) st.priorMine = false;
		const b = (name) => st.panel.querySelector(`[data-prior="${name}"]`);
		b('mine').disabled = !has;
		b('mine').setAttribute('aria-pressed', st.priorMine);
		b('example').setAttribute('aria-pressed', !st.priorMine);
	}
}

function showSetpoints(st) {
	for (const sp of st.setpoints) {
		st.panel.querySelector(`[data-sp="${sp.key}"]`).value = sim.set[sp.key];
		st.panel.querySelector(`[data-out="${sp.key}"]`).textContent = sp.show(sim.set[sp.key]);
	}
}

/** Put this stage's gains, and the chosen gains for the loops under it, into the simulation. */
function applyGains(st) {
	Object.assign(sim.gains[st.loop], st.work);
	for (const p of st.prior) Object.assign(sim.gains[p], (st.priorMine && mine(p)) || LOOPS[p].example);
}

// ---------- runs and results ----------

let active = null;
let runGains = null; // the gains this run started with
let runOpen = false; // still worth recording when it ends
let runIsCustom = false; // the set point was moved by hand, so it is not comparable
let history = [];
let restartAt = 0;

function describeRun(st) {
	const r = sim.run;
	if (sim.crashed) return 'Crashed.';
	const parts = [r.overshoot >= st.minPast ? `Went ${st.past(r.overshoot)} past the set point` : 'No overshoot'];
	parts.push(r.settled !== null ? `settled in ${r.settled.toFixed(1)} s` : 'not settled');
	if (sim.touched) parts.push('touched the ground');
	return parts.join(' · ');
}

/** Close the current run and, if it was a clean test of one set of gains, add it to the list. */
function endRun() {
	if (!runOpen) return;
	runOpen = false;
	const st = active;
	if (runIsCustom || sim.t - sim.run.t0 < 1) return;
	const g = Object.fromEntries(TERMS.map((k) => [k, Math.round(runGains[k] / st.gains[k].scale)]));
	const entry = { sc: st.scenario.id, g, text: describeRun(st), settle: sim.crashed ? null : sim.run.settled, over: sim.run.overshoot };
	const top = st.results[0];
	if (top && top.sc === entry.sc && TERMS.every((k) => top.g[k] === g[k])) st.results[0] = entry;
	else st.results.unshift(entry);
	st.results.length = Math.min(st.results.length, 30);
	saveResults();
	showResults(st);
}

function saveResults() {
	store.write('results.v1', Object.fromEntries(STAGES.map((s) => [s.id, s.results])));
}

function showResults(st) {
	const best = {};
	st.results.forEach((r, i) => {
		if (r.settle !== null && (best[r.sc] === undefined || r.settle < st.results[best[r.sc]].settle)) best[r.sc] = i;
	});
	st.el.count.textContent = st.results.length ? `(${st.results.length})` : '';
	st.el.results.innerHTML = st.results.length
		? st.results
				.map((r, i) => {
					const sc = SCENARIOS[st.id].find((s) => s.id === r.sc);
					return `<li><button type="button" data-i="${i}"><span class="r-top"><b>${sc ? sc.name : r.sc}</b><span class="r-g">P ${r.g.kp} · I ${r.g.ki} · D ${r.g.kd}</span>${
						best[r.sc] === i ? '<span class="tag">best</span>' : ''
					}</span><span class="r-text">${r.text}</span></button></li>`;
				})
				.join('')
		: '<li class="empty">Runs you finish are listed here. Pick one to go back to its gains.</li>';
}

function restart() {
	endRun();
	const st = active;
	sim.start(st.id, st.scenario);
	runGains = { ...sim.gains[st.loop] };
	runOpen = true;
	runIsCustom = false;
	restartAt = 0;
	history = [];
	st.el.scenarios.forEach((b) => b.setAttribute('aria-pressed', b.dataset.sc === st.scenario.id));
	st.el.blurb.textContent = st.scenario.blurb;
	showSetpoints(st);
	view.parentElement.classList.add('blink');
	setTimeout(() => view.parentElement.classList.remove('blink'), 140);
}

let pinnedAt = null;
function activate(st, byHand = false) {
	if (byHand) pinnedAt = window.scrollY;
	if (st === active) return;
	if (active) endRun();
	active = st;
	applyGains(st);
	showGains(st);
	$('chip').textContent = st.section.querySelector('h2').textContent.trim().replace(/^(\d+)/, '$1 ');
	$('hud').innerHTML = st.hud().map(() => '<div><span></span> <b></b> <em></em></div>').join('');
	for (const s of STAGES) s.section.classList.toggle('live', s === st);
	view.parentElement.classList.toggle('aim', st.id === 'position');
	restart();
}

/** The stage whose section has reached the reading line is the one being flown. */
function pickStage() {
	if (pinnedAt !== null && Math.abs(window.scrollY - pinnedAt) < 220) return;
	pinnedAt = null;
	const line = window.innerWidth >= 920 ? window.innerHeight * 0.5 : $('stage').getBoundingClientRect().bottom + 90;
	let pick = STAGES[0];
	for (const st of STAGES) if (st.section.getBoundingClientRect().top <= line) pick = st;
	activate(pick);
}

// ---------- drawing ----------

const toast = $('toast');
let toastUntil = 0;
function flash(text, ms = 2200) {
	toast.textContent = text;
	toast.hidden = false;
	toastUntil = performance.now() + ms;
}

const blade = [0, 0, 0, 0];
const streaks = Array.from({ length: 18 }, () => [(Math.random() * 2 - 1) * (FIELD + 1.5), (Math.random() * 2 - 1) * (FIELD + 1.5), 0.4 + Math.random() * 2.6]);
const cam = [0, 0];
const NS = 'http://www.w3.org/2000/svg';
// Top view, nose up: front left, front right, rear right, rear left
const rotorDots = [[28, 36], [72, 36], [72, 80], [28, 80]].map(([cx, cy], i) => {
	const el = (name, attrs) => {
		const e = document.createElementNS(NS, name);
		for (const k in attrs) e.setAttribute(k, attrs[k]);
		$('rotor-svg').appendChild(e);
		return e;
	};
	el('circle', { cx, cy, r: 19, fill: 'none', stroke: '#c3ccd4', 'stroke-width': 1.5 });
	const fill = el('circle', { cx, cy, r: 0, fill: ROTORS[i].spin > 0 ? '#9fd8e8' : '#ffc9a8' });
	const text = el('text', { x: cx, y: cy });
	return { fill, text };
});

const plot = $('plot');
const pctx = plot.getContext('2d');
function sizePlot() {
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	plot.width = Math.round(plot.clientWidth * dpr);
	plot.height = Math.round(plot.clientHeight * dpr);
}
function drawPlot() {
	const cfg = active.plot;
	const w = plot.width, h = plot.height, dpr = w / plot.clientWidth;
	const top = 5 * dpr, bottom = h - 5 * dpr;
	const X = (t) => w - ((sim.t - t) / WINDOW_S) * w;
	const Y = (v) => bottom - ((Math.min(Math.max(v, cfg.min), cfg.max) - cfg.min) / (cfg.max - cfg.min)) * (bottom - top);
	pctx.clearRect(0, 0, w, h);
	pctx.lineWidth = dpr;
	pctx.strokeStyle = 'rgba(255,255,255,0.07)';
	pctx.beginPath();
	for (let v = Math.ceil(cfg.min / cfg.grid) * cfg.grid; v < cfg.max; v += cfg.grid) {
		if (v === cfg.min) continue;
		pctx.moveTo(0, Y(v));
		pctx.lineTo(w, Y(v));
	}
	pctx.stroke();
	if (history.length > 1)
		cfg.traces.forEach((tr, n) => {
			const line = (key) => {
				pctx.beginPath();
				history.forEach((p, i) => {
					const jump = cfg.wraps && i && Math.abs(p[key][n] - history[i - 1][key][n]) > 180;
					if (i && !jump) pctx.lineTo(X(p.t), Y(p[key][n]));
					else pctx.moveTo(X(p.t), Y(p[key][n]));
				});
				pctx.stroke();
			};
			pctx.strokeStyle = tr.color;
			pctx.globalAlpha = 0.5;
			pctx.lineWidth = dpr;
			pctx.setLineDash([4 * dpr, 4 * dpr]);
			line('sp');
			pctx.setLineDash([]);
			pctx.globalAlpha = 1;
			pctx.lineWidth = 1.75 * dpr;
			pctx.lineJoin = 'round';
			line('v');
		});
	pctx.fillStyle = 'rgba(255,255,255,0.42)';
	pctx.font = `${10 * dpr}px ui-monospace, Menlo, Consolas, monospace`;
	pctx.textBaseline = 'top';
	pctx.fillText(`${cfg.label}, last ${WINDOW_S} s`, 8 * dpr, 6 * dpr);
}

function render(dt) {
	const st = active;
	// The camera trails the drone, so on small screens it stays in view while the ground slides by.
	const ease = 1 - Math.exp(-dt / 0.6);
	cam[0] += (sim.pos[0] * 0.85 - cam[0]) * ease;
	cam[1] += (sim.pos[1] * 0.85 - cam[1]) * ease;
	for (let i = 0; i < 4; i++) blade[i] += ROTORS[i].spin * (sim.rotor[i] > 0.02 ? 5 + 45 * sim.rotor[i] : 0) * dt;
	// The ring shows what is being asked for. Until the last stage it rides along with the drone;
	// in the last stage it waits at the target.
	const flying = st.id === 'position';
	const ring = flying
		? { pos: [sim.set.x, sim.set.y, sim.set.height], q: attitude(sim.set.heading, 0, 0) }
		: { pos: [sim.pos[0], sim.pos[1], sim.set.height], q: attitude(sim.level >= 2 ? sim.set.heading : sim.heading, sim.set.pitch, sim.set.roll) };
	const windy = sim.wind[0] || sim.wind[1];
	if (windy)
		for (const p of streaks) {
			p[0] += sim.wind[0] * dt * 0.7;
			p[1] += sim.wind[1] * dt * 0.7;
			for (const k of [0, 1]) if (Math.abs(p[k]) > FIELD + 1.5) p[k] = -Math.sign(p[k]) * (FIELD + 1.5);
		}
	if (renderer) renderer.draw(sim, { cam, blade, locked: st.locked(), ring, target: flying ? [sim.set.x, sim.set.y] : null, streaks: windy ? streaks : [] });

	const rows = st.hud();
	[...$('hud').children].forEach((row, i) => {
		row.children[0].textContent = rows[i][0];
		row.children[1].textContent = rows[i][1];
		row.children[2].textContent = '→ ' + rows[i][2];
	});
	rotorDots.forEach((d, i) => {
		d.fill.setAttribute('r', (18 * Math.sqrt(Math.min(sim.rotor[i], 1))).toFixed(1));
		d.text.textContent = Math.round(sim.rotor[i] * 100);
	});
	st.axes.forEach((axis, a) => {
		const pid = sim.pid[axis.pid];
		['p', 'i', 'd'].forEach((term, k) => {
			st.el.bars[k][a].style.transform = `scaleX(${Math.max(-1, Math.min(1, pid[term] / st.barScale)).toFixed(3)})`;
		});
	});
	st.el.sum.innerHTML = st.sum();
	st.el.result.textContent = describeRun(st);
	showPath(st);
	drawPlot();
}

// ---------- main loop ----------

let last = 0, acc = 0, sampleAcc = 0, raf = 0, visible = true;

function frame(now) {
	raf = requestAnimationFrame(frame);
	const dt = Math.min((now - last) / 1000, 0.05);
	last = now;
	acc += dt;
	while (acc >= DT) {
		sim.step(DT);
		acc -= DT;
		sampleAcc += DT;
		if (sampleAcc >= 1 / SAMPLE_HZ) {
			sampleAcc = 0;
			history.push({ t: sim.t, v: active.plot.traces.map((tr) => tr.value()), sp: active.plot.traces.map((tr) => tr.target()) });
			if (history.length > WINDOW_S * SAMPLE_HZ + 2) history.shift();
		}
	}
	// A run that has crashed or left the field starts over by itself.
	if (!restartAt && (sim.crashed || sim.offField)) restartAt = now + (sim.crashed ? 1400 : 300);
	if (restartAt && now >= restartAt) restart();
	if (!toast.hidden && now > toastUntil) toast.hidden = true;
	render(dt);
}

function setRunning(on) {
	if (on && !raf) {
		last = performance.now();
		raf = requestAnimationFrame(frame);
	} else if (!on && raf) {
		cancelAnimationFrame(raf);
		raf = 0;
	}
}
new IntersectionObserver((entries) => {
	visible = entries[0].isIntersecting;
	setRunning(visible && !document.hidden);
}).observe(view);
document.addEventListener('visibilitychange', () => setRunning(visible && !document.hidden));
new ResizeObserver(() => {
	if (renderer) renderer.resize();
	sizePlot();
}).observe(view);
let scrollQueued = false;
addEventListener(
	'scroll',
	() => {
		if (scrollQueued) return;
		scrollQueued = true;
		requestAnimationFrame(() => {
			scrollQueued = false;
			pickStage();
		});
	},
	{ passive: true },
);

// In the last stage, tapping the field sends the drone there.
let downAt = null;
view.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
view.addEventListener('pointerup', (e) => {
	if (!downAt || !renderer || active.id !== 'position') return;
	const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
	downAt = null;
	if (moved > 8) return;
	const p = renderer.pick(e.clientX, e.clientY).map((v) => Math.max(-4, Math.min(4, Math.round(v * 4) / 4)));
	endRun();
	sim.setSetpoint('x', p[0]);
	sim.setSetpoint('y', p[1]);
	runIsCustom = true;
	showSetpoints(active);
});

if (!renderer) flash('WebGL is not available here, so the 3D view is off.', 60000);
sizePlot();
STAGES.forEach(showResults);
STAGES.forEach(showGains);
pickStage();
setRunning(true);
